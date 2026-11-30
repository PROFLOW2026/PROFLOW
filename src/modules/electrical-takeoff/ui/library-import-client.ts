export const LIBRARY_IMPORT_PART_BYTES = 4 * 1024 * 1024;

export type LibraryImportJobState = {
  jobId: string;
  status: 'uploading' | 'queued' | 'running' | 'succeeded' | 'failed';
  percent: number;
  message: string;
  proposedCount: number;
  error?: string;
  files: { fileId: string; name: string; sizeBytes: number; partCount: number; completed: boolean }[];
  partSize?: number;
};

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

async function readJson<T>(response: Response): Promise<T | null> {
  return (await response.json().catch(() => null)) as T | null;
}

export async function importLibraryFilesIndependent(input: {
  libraryImportPath: string;
  officeId?: string;
  plannerKey?: string;
  files: FileList | File[];
  onProgress?: (state: LibraryImportJobState) => void;
}): Promise<LibraryImportJobState> {
  const files = [...input.files];
  const createdResponse = await fetch(`${input.libraryImportPath}/jobs`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      officeId: input.officeId,
      plannerKey: input.plannerKey,
      files: files.map((file) => ({ name: file.name, sizeBytes: file.size })),
    }),
  });
  const created = await readJson<LibraryImportJobState & { error?: string }>(createdResponse);
  if (!createdResponse.ok || !created?.jobId) {
    const err = new Error(created?.error ?? 'library_import_failed') as Error & { takeoffCode?: string };
    err.takeoffCode = created?.error?.replace(/^takeoff\.errors\./, '') ?? 'job_failed';
    throw err;
  }
  input.onProgress?.(created);
  const partSize = created.partSize ?? LIBRARY_IMPORT_PART_BYTES;
  for (const file of files) {
    const declared = created.files.find((row) => row.name === file.name && !row.completed) ?? created.files.find((row) => row.name === file.name);
    if (!declared) continue;
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const partCount = Math.max(1, Math.ceil(file.size / partSize));
    for (let index = 0; index < partCount; index += 1) {
      const slice = bytes.subarray(index * partSize, Math.min(bytes.byteLength, (index + 1) * partSize));
      const copy = new Uint8Array(slice.byteLength);
      copy.set(slice);
      const partResponse = await fetch(
        `${input.libraryImportPath}/jobs/${created.jobId}/files/${declared.fileId}/part?partIndex=${index}`,
        { method: 'PUT', credentials: 'same-origin', body: new Blob([copy]) },
      );
      if (!partResponse.ok) {
        const payload = await readJson<{ error?: string }>(partResponse);
        const err = new Error(payload?.error ?? 'library_import_failed') as Error & { takeoffCode?: string };
        err.takeoffCode = payload?.error?.replace(/^takeoff\.errors\./, '') ?? 'job_failed';
        throw err;
      }
    }
    const completeResponse = await fetch(
      `${input.libraryImportPath}/jobs/${created.jobId}/files/${declared.fileId}/complete`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sha256: await sha256Hex(buffer) }),
      },
    );
    if (!completeResponse.ok) {
      const payload = await readJson<{ error?: string }>(completeResponse);
      const err = new Error(payload?.error ?? 'library_import_failed') as Error & { takeoffCode?: string };
      err.takeoffCode = payload?.error?.replace(/^takeoff\.errors\./, '') ?? 'job_failed';
      throw err;
    }
  }
  const startedResponse = await fetch(`${input.libraryImportPath}/jobs/${created.jobId}/start`, {
    method: 'POST',
    credentials: 'same-origin',
  });
  const started = await readJson<LibraryImportJobState & { error?: string }>(startedResponse);
  if (!startedResponse.ok || !started) {
    const err = new Error(started?.error ?? 'library_import_failed') as Error & { takeoffCode?: string };
    err.takeoffCode = started?.error?.replace(/^takeoff\.errors\./, '') ?? 'job_failed';
    throw err;
  }
  input.onProgress?.(started);
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const poll = await fetch(`${input.libraryImportPath}/jobs/${created.jobId}`, { credentials: 'same-origin' });
    const state = await readJson<LibraryImportJobState & { error?: string }>(poll);
    if (state) {
      input.onProgress?.(state);
      if (state.status === 'succeeded') return state;
      if (state.status === 'failed') {
        const err = new Error(state.message || state.error || 'job_failed') as Error & { takeoffCode?: string };
        err.takeoffCode = (state.error ?? 'job_failed').replace(/^takeoff\.errors\./, '');
        throw err;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  const err = new Error('job_failed') as Error & { takeoffCode?: string };
  err.takeoffCode = 'job_failed';
  throw err;
}
