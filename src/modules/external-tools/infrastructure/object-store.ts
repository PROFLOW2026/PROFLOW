import 'server-only';

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getStoragePort, StorageNotConfiguredError } from '@/shared/ports/storage';

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function vercelRuntime(): boolean {
  return process.env.VERCEL === '1';
}

function isolatedDiskRoot(): string | null {
  if (vercelRuntime()) return null;
  const root = process.env.EXLFY_EXTERNAL_OBJECT_ROOT;
  if (!root || !root.includes('exlfy-external-tools-objects')) return null;
  return root;
}

async function putViaPort(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const storage = getStoragePort();
  if (!storage.configured) throw new StorageNotConfiguredError();
  if (storage.putBytes) {
    await storage.putBytes(key, bytes, contentType);
    return;
  }
  const upload = await storage.createUploadUrl(key, contentType);
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'x-upsert': 'true',
  };
  if (upload.token) headers.Authorization = `Bearer ${upload.token}`;
  const response = await fetch(upload.url, {
    method: 'PUT',
    headers,
    body: Buffer.from(bytes),
  });
  if (!response.ok) throw new Error('storage_unavailable');
}

async function getViaPort(key: string): Promise<Uint8Array | null> {
  const storage = getStoragePort();
  if (!storage.configured) return null;
  try {
    const stored = await storage.downloadBytes(key);
    return stored.bytes;
  } catch {
    return null;
  }
}

async function removeViaPort(key: string): Promise<void> {
  const storage = getStoragePort();
  if (!storage.configured) return;
  await storage.remove(key).catch(() => undefined);
}

function diskPath(root: string, key: string): string {
  return path.join(root, ...key.split('/'));
}

export async function putExternalObject(
  key: string,
  bytes: Uint8Array,
  contentType = 'application/octet-stream',
): Promise<void> {
  const storage = getStoragePort();
  if (storage.configured) {
    await putViaPort(key, bytes, contentType);
    return;
  }
  if (vercelRuntime()) throw new Error('storage_unavailable');
  const root = isolatedDiskRoot();
  if (!root) throw new Error('storage_unavailable');
  const file = diskPath(root, key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
}

/** Write only when missing. Skip when size+SHA256 match. Refuse a different object. */
export async function putExternalObjectIdempotent(
  key: string,
  bytes: Uint8Array,
  contentType = 'application/octet-stream',
): Promise<'written' | 'unchanged'> {
  const existing = await getExternalObject(key);
  if (existing) {
    if (existing.byteLength === bytes.byteLength && sha256Hex(existing) === sha256Hex(bytes)) {
      return 'unchanged';
    }
    throw new Error('content_conflict');
  }
  await putExternalObject(key, bytes, contentType);
  const stored = await getExternalObject(key);
  if (!stored || stored.byteLength !== bytes.byteLength || sha256Hex(stored) !== sha256Hex(bytes)) {
    throw new Error('bytes_missing');
  }
  return 'written';
}

export async function getExternalObject(key: string): Promise<Uint8Array | null> {
  const storage = getStoragePort();
  if (storage.configured) return getViaPort(key);
  const root = isolatedDiskRoot();
  if (!root) return null;
  try {
    return new Uint8Array(await readFile(diskPath(root, key)));
  } catch {
    return null;
  }
}

export async function removeExternalObject(key: string): Promise<void> {
  const storage = getStoragePort();
  if (storage.configured) {
    await removeViaPort(key);
    return;
  }
  const root = isolatedDiskRoot();
  if (!root) return;
  await rm(diskPath(root, key), { force: true });
}
