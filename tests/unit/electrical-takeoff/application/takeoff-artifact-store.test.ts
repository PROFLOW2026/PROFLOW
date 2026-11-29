import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StoragePort } from '@/shared/ports/storage';
import { setStoragePort } from '@/shared/ports/storage';
import { putTakeoffArtifactBytes } from '@/modules/electrical-takeoff/application/takeoff-artifact-store';

function fakeStoragePort(overrides?: Partial<StoragePort> & { configured?: boolean }): StoragePort {
  return {
    configured: true,
    buildKey: () => 'unused',
    createUploadUrl: vi.fn(async (key: string) => ({
      url: `https://storage.test/upload/${encodeURIComponent(key)}`,
      token: null,
      path: key,
      expiresAt: new Date(Date.now() + 3600_000),
    })),
    createDownloadUrl: vi.fn(async () => {
      throw new Error('not used');
    }),
    downloadBytes: vi.fn(async () => {
      throw new Error('not used');
    }),
    remove: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('putTakeoffArtifactBytes', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
    );
  });

  afterEach(() => {
    setStoragePort(undefined);
    vi.unstubAllGlobals();
  });

  it('PUTs bytes to the signed URL from StoragePort (not supabase-js)', async () => {
    const storage = fakeStoragePort();
    setStoragePort(storage);
    const bytes = Uint8Array.from([137, 80, 78, 71]);

    await putTakeoffArtifactBytes({
      organizationId: 'org-1',
      jobId: 'job-1',
      name: 'preview-p1.png',
      mimeType: 'image/png',
      bytes,
    });

    expect(storage.createUploadUrl).toHaveBeenCalledWith(
      'org-1/takeoff-artifacts/job-1/preview-p1.png',
      'image/png',
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'https://storage.test/upload/org-1%2Ftakeoff-artifacts%2Fjob-1%2Fpreview-p1.png',
      expect.objectContaining({
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
          'x-upsert': 'true',
        },
      }),
    );
    const init = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as RequestInit;
    expect(Buffer.from(init.body as Buffer).equals(Buffer.from(bytes))).toBe(true);
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('sends Bearer token when StoragePort returns one (Supabase signed upload)', async () => {
    const storage = fakeStoragePort({
      createUploadUrl: vi.fn(async (key: string) => ({
        url: `https://storage.test/upload/${encodeURIComponent(key)}`,
        token: 'signed-upload-token',
        path: key,
        expiresAt: new Date(Date.now() + 3600_000),
      })),
    });
    setStoragePort(storage);

    await putTakeoffArtifactBytes({
      organizationId: 'org-1',
      jobId: 'job-1',
      name: 'layout.png',
      mimeType: 'image/png',
      bytes: Uint8Array.from([1, 2]),
    });

    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer signed-upload-token' }),
      }),
    );
  });

  it('throws when the signed URL PUT is not ok', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    setStoragePort(fakeStoragePort());

    await expect(
      putTakeoffArtifactBytes({
        organizationId: 'org-1',
        jobId: 'job-1',
        name: 'preview-p1.png',
        mimeType: 'image/png',
        bytes: Uint8Array.from([1]),
      }),
    ).rejects.toThrow('takeoff_artifact_upload_failed:404');
  });

  it('throws when storage is not configured', async () => {
    setStoragePort(fakeStoragePort({ configured: false }));

    await expect(
      putTakeoffArtifactBytes({
        organizationId: 'org-1',
        jobId: 'job-1',
        name: 'preview-p1.png',
        mimeType: 'image/png',
        bytes: Uint8Array.from([1]),
      }),
    ).rejects.toThrow('takeoff_artifact_storage_unavailable');
    expect(fetch).not.toHaveBeenCalled();
  });
});
