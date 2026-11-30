import { afterEach, describe, expect, it } from 'vitest';
import type { StoragePort } from '@/shared/ports/storage';
import { setStoragePort } from '@/shared/ports/storage';
import { artifactObjectKey, partObjectKey, resultObjectKey } from '@/modules/external-tools/domain/object-keys';
import {
  decideExternalTakeoffPoll,
  isWorkerCompleteMessage,
  sessionDisplayMessage,
} from '@/modules/external-tools/domain/takeoff-poll';
import {
  getExternalObject,
  putExternalObject,
  putExternalObjectIdempotent,
  removeExternalObject,
} from '@/modules/external-tools/infrastructure/object-store';
import { completeUploadErrorMessage } from '@/modules/external-tools/domain/upload-errors';
import { isAnalysisDrawingName, isCompanionName } from '@/modules/external-tools/domain/local-files';

function memoryStorage(): StoragePort & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    configured: true,
    buildKey: (input) => `${input.organizationId}/${input.entityType}/${input.entityId}/${input.fileName}`,
    async createUploadUrl(key) {
      return { url: `memory://${key}`, token: null, path: key, expiresAt: new Date(Date.now() + 60_000) };
    },
    async createDownloadUrl(key) {
      return { url: `memory://${key}`, expiresAt: new Date(Date.now() + 60_000) };
    },
    async downloadBytes(key) {
      const bytes = files.get(key);
      if (!bytes) throw new Error('missing');
      return { bytes, contentType: 'application/octet-stream', size: bytes.length };
    },
    async putBytes(key, bytes) {
      if (files.has(key)) throw new Error('Could not create an upload URL: The resource already exists');
      files.set(key, new Uint8Array(bytes));
    },
    async remove(key) {
      files.delete(key);
    },
  };
}

describe('external tools storage keys and poll', () => {
  afterEach(() => {
    setStoragePort(undefined);
  });

  it('isolates storage keys by organization and session', () => {
    const a = partObjectKey('org-a', 'sess-a', 'file-1', 0);
    const b = partObjectKey('org-b', 'sess-a', 'file-1', 0);
    const c = partObjectKey('org-a', 'sess-b', 'file-1', 0);
    expect(a.startsWith('org-a/external-tools-ephemeral/sess-a/')).toBe(true);
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(resultObjectKey('org-a', 'sess-a')).not.toBe(resultObjectKey('org-a', 'sess-b'));
  });

  it('round-trips parts, result.json and artifacts through StoragePort', async () => {
    const storage = memoryStorage();
    setStoragePort(storage);
    const org = 'org-1';
    const session = 'sess-1';
    const logical = 'file-1';
    const partKey = partObjectKey(org, session, logical, 0);
    const resultKey = resultObjectKey(org, session);
    const artifactKey = artifactObjectKey(org, session, 'preview/page#1.png');
    await putExternalObject(partKey, new Uint8Array([1, 2, 3]));
    await putExternalObject(resultKey, new TextEncoder().encode('{"sheets":[]}'), 'application/json');
    await putExternalObject(artifactKey, new Uint8Array([9, 9]));
    expect(storage.files.has(partKey)).toBe(true);
    expect(new TextDecoder().decode((await getExternalObject(resultKey))!)).toBe('{"sheets":[]}');
    expect(artifactKey).toContain('preview_page_1.png');
    await removeExternalObject(partKey);
    expect(await getExternalObject(partKey)).toBeNull();
  });

  it('stops polling on failed, expired and unreadable result, and waits while running', () => {
    expect(decideExternalTakeoffPoll({ httpStatus: 200, status: 'failed' })).toEqual({
      action: 'stop',
      error: 'הניתוח נכשל. אפשר לנסות שוב עם אותם קבצים.',
      retry: true,
    });
    expect(decideExternalTakeoffPoll({ httpStatus: 410, status: 'expired' }).action).toBe('stop');
    expect(decideExternalTakeoffPoll({ httpStatus: 409, reviewError: 'analysis_failed' }).action).toBe('stop');
    expect(decideExternalTakeoffPoll({ httpStatus: 409, reviewError: 'result_unreadable' }).action).toBe('stop');
    expect(decideExternalTakeoffPoll({ httpStatus: 200, status: 'ready' }).action).toBe('try_review');
    expect(decideExternalTakeoffPoll({ httpStatus: 200, status: 'running' }).action).toBe('wait');
    expect(decideExternalTakeoffPoll({ httpStatus: 409, status: 'queued', reviewError: 'result_missing' }).action).toBe('wait');
  });

  it('does not use a Vercel local disk path as shared storage', async () => {
    setStoragePort(undefined);
    const previousVercel = process.env.VERCEL;
    const previousRoot = process.env.EXLFY_EXTERNAL_OBJECT_ROOT;
    process.env.VERCEL = '1';
    process.env.EXLFY_EXTERNAL_OBJECT_ROOT = 'C:/tmp/exlfy-external-tools-objects';
    try {
      await expect(putExternalObject('org/external-tools-ephemeral/s/result.json', new Uint8Array([1]))).rejects.toThrow(
        'storage_unavailable',
      );
    } finally {
      process.env.VERCEL = previousVercel;
      process.env.EXLFY_EXTERNAL_OBJECT_ROOT = previousRoot;
    }
  });

  it('skips a second persist of the same part and refuses a different payload', async () => {
    const storage = memoryStorage();
    setStoragePort(storage);
    const key = partObjectKey('org-1', 'sess-1', 'file-1', 0);
    const first = new Uint8Array([1, 2, 3, 4]);
    await expect(putExternalObjectIdempotent(key, first)).resolves.toBe('written');
    await expect(putExternalObjectIdempotent(key, first)).resolves.toBe('unchanged');
    await expect(putExternalObjectIdempotent(key, new Uint8Array([9, 9, 9, 9]))).rejects.toThrow('content_conflict');
  });

  it('maps complete and companion failures to Hebrew causes', () => {
    expect(completeUploadErrorMessage('content_conflict', 409)).toContain('תוכן אחר');
    expect(completeUploadErrorMessage('bytes_missing', 422)).toContain('חסר');
    expect(completeUploadErrorMessage(undefined, 503)).toContain('האחסון');
    expect(isAnalysisDrawingName('3643-EL.dwg')).toBe(true);
    expect(isAnalysisDrawingName('plot.ctb')).toBe(false);
    expect(isCompanionName('plot.ctb')).toBe(true);
    expect(isCompanionName('DWG To PDF.pc3')).toBe(true);
    expect(isAnalysisDrawingName('DWG To PDF.pc3')).toBe(false);
  });

  it('does not present worker complete text unless the session is ready', () => {
    expect(isWorkerCompleteMessage('הושלם (6ש)')).toBe(true);
    expect(sessionDisplayMessage({ status: 'running', message: 'הושלם (6ש)' })).toBe(
      'הניתוח רץ. הסקירה נפתחת כשהתוצאה נשמרת.',
    );
    expect(sessionDisplayMessage({ status: 'failed', message: 'הושלם (6ש)' })).toBe(
      'הניתוח נכשל. אפשר לנסות שוב עם אותם קבצים.',
    );
    expect(sessionDisplayMessage({ status: 'ready', message: 'הושלם (6ש)' })).toBe('הושלם (6ש)');
  });
});
