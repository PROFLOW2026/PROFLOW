import 'server-only';

import { createHash } from 'node:crypto';

import type { StoragePort } from '@/shared/ports/storage';
import { DomainRuleError } from '@/shared/errors';
import { takeoffNotFound } from '../domain/errors';
import type { TakeoffFileStore } from '../ports';

const chunkParts = new Map<string, Map<number, Uint8Array>>();

export function resetTakeoffStoragePortFileStoreForTests(): void {
  chunkParts.clear();
}

function sourceKey(organizationId: string, fileId: string): string {
  return `${organizationId}/takeoff-source/${fileId}/source.bin`;
}

function requirePutBytes(storage: StoragePort): NonNullable<StoragePort['putBytes']> {
  if (!storage.putBytes) {
    throw new DomainRuleError('Takeoff storage is not writable', 'externalStorage.errors.operationFailed');
  }
  return storage.putBytes.bind(storage);
}

function concatParts(fileId: string, fallback: Uint8Array): Uint8Array {
  const bucket = chunkParts.get(fileId);
  if (!bucket || bucket.size === 0) return fallback;
  const ordered = [...bucket.entries()].sort((a, b) => a[0] - b[0]);
  const total = ordered.reduce((sum, [, bytes]) => sum + bytes.byteLength, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const [, bytes] of ordered) {
    merged.set(bytes, offset);
    offset += bytes.byteLength;
  }
  return merged;
}

/** Persistent takeoff sources on the organization StoragePort. No personal cloud account. */
export function createStoragePortTakeoffFileStore(storage: StoragePort): TakeoffFileStore {
  return {
    async putChunk(input) {
      const bucket = chunkParts.get(input.fileId) ?? new Map<number, Uint8Array>();
      bucket.set(input.offset, input.bytes);
      chunkParts.set(input.fileId, bucket);
      const nextOffset = input.offset + input.bytes.length;
      return { done: nextOffset >= input.totalBytes, nextOffset, session: `${input.fileId}:${nextOffset}` };
    },

    async finalize(input) {
      const bytes = concatParts(input.fileId, input.bytes);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sha256 !== input.sha256) {
        throw new DomainRuleError('Takeoff source checksum mismatch', 'externalStorage.errors.operationFailed');
      }
      const putBytes = requirePutBytes(storage);
      try {
        await putBytes(sourceKey(input.organizationId, input.fileId), bytes, input.mimeType, {
          replace: true,
        });
      } catch (error) {
        if (error instanceof DomainRuleError) throw error;
        throw new DomainRuleError(
          error instanceof Error ? error.message : 'Takeoff storage failed',
          'externalStorage.errors.operationFailed',
        );
      }
      chunkParts.delete(input.fileId);
      return {};
    },

    async openReadStream(input) {
      const stored = await storage.downloadBytes(sourceKey(input.organizationId, input.fileId)).catch(() => null);
      if (!stored) takeoffNotFound();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(stored.bytes);
          controller.close();
        },
      });
      return {
        body,
        contentType: stored.contentType,
        contentLength: stored.size,
      };
    },
  };
}
