import 'server-only';
import { publicEnv } from '@/shared/env/public';
import { serverEnv } from '@/shared/env/server';

/**
 * File storage boundary (docs 71 §9, 74 §7).
 *
 * Object keys are always `{organizationId}/{entityType}/{entityId}/{uuid}-{filename}`.
 * The tenant prefix is not cosmetic: it is what makes a storage policy able to
 * enforce isolation, and it means a leaked key cannot be walked sideways into
 * another organization's files.
 */

export interface StoredObject {
  key: string;
  size: number;
  contentType: string;
}

export interface SignedUrl {
  url: string;
  expiresAt: Date;
}

/** Browser-facing signed upload target (token/path enable uploadToSignedUrl). */
export interface SignedUploadUrl extends SignedUrl {
  token: string | null;
  path: string;
}

export interface DownloadedObject {
  bytes: Uint8Array;
  contentType: string;
  size: number;
}

export interface StoragePort {
  readonly configured: boolean;
  buildKey(input: {
    organizationId: string;
    entityType: string;
    entityId: string;
    fileName: string;
  }): string;
  createUploadUrl(key: string, contentType: string): Promise<SignedUploadUrl>;
  createDownloadUrl(key: string, expiresInSeconds?: number): Promise<SignedUrl>;
  /**
   * Signs many keys in one storage round-trip. URL shape matches createDownloadUrl.
   * A null entry means that key could not be signed.
   */
  createDownloadUrls?(
    keys: readonly string[],
    expiresInSeconds?: number,
  ): Promise<Array<SignedUrl | null>>;
  /** Server-side byte fetch for OCR and other private processing. */
  downloadBytes(key: string): Promise<DownloadedObject>;
  /** Server-side byte write. Same tenant-prefixed keys as buildKey. */
  putBytes?(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const DEFAULT_DOWNLOAD_TTL_SECONDS = 60 * 5;

/** Strips path separators and control characters so a filename cannot escape its prefix. */
export function sanitizeFileName(fileName: string): string {
  return (
    fileName
      .replace(/[\\/]/g, '-')
       
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180) || 'file'
  );
}

const STORAGE_KEY_EXTENSIONS = new Set([
  'jpg',
  'png',
  'webp',
  'gif',
  'bmp',
  'tiff',
  'heic',
  'heif',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
]);

function asciiStorageExtension(fileName: string): string {
  const ext = fileName.trim().toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (ext === 'jpeg' || ext === 'jfif') return 'jpg';
  if (ext === 'tif') return 'tiff';
  return STORAGE_KEY_EXTENSIONS.has(ext) ? ext : 'bin';
}

export function buildStorageKey(input: {
  organizationId: string;
  entityType: string;
  entityId: string;
  fileName: string;
}): string {
  const unique = crypto.randomUUID();
  return `${input.organizationId}/${input.entityType}/${input.entityId}/${unique}.${asciiStorageExtension(input.fileName)}`;
}

class UnconfiguredStorageAdapter implements StoragePort {
  readonly configured = false;
  buildKey = buildStorageKey;

  async createUploadUrl(): Promise<SignedUploadUrl> {
    throw new StorageNotConfiguredError();
  }

  async createDownloadUrl(): Promise<SignedUrl> {
    throw new StorageNotConfiguredError();
  }

  async createDownloadUrls(): Promise<Array<SignedUrl | null>> {
    throw new StorageNotConfiguredError();
  }

  async downloadBytes(): Promise<DownloadedObject> {
    throw new StorageNotConfiguredError();
  }

  async putBytes(): Promise<void> {
    throw new StorageNotConfiguredError();
  }

  async remove(): Promise<void> {
    throw new StorageNotConfiguredError();
  }
}

export class StorageNotConfiguredError extends Error {
  constructor() {
    super('File storage is not configured in this environment.');
    this.name = 'StorageNotConfiguredError';
  }
}

class SupabaseStorageAdapter implements StoragePort {
  readonly configured = true;
  buildKey = buildStorageKey;

  constructor(
    private readonly url: string,
    private readonly serviceRoleKey: string,
    private readonly bucket: string,
  ) {}

  private async client() {
    const { createClient } = await import('@supabase/supabase-js');
    return createClient(this.url, this.serviceRoleKey, { auth: { persistSession: false } });
  }

  async createUploadUrl(key: string): Promise<SignedUploadUrl> {
    const supabase = await this.client();
    const { data, error } = await supabase.storage.from(this.bucket).createSignedUploadUrl(key);
    if (error || !data) throw new Error(`Could not create an upload URL: ${error?.message}`);
    return {
      url: data.signedUrl,
      token: data.token ?? null,
      path: data.path || key,
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
    };
  }

  async createDownloadUrl(key: string, expiresInSeconds = DEFAULT_DOWNLOAD_TTL_SECONDS): Promise<SignedUrl> {
    const supabase = await this.client();
    const { data, error } = await supabase.storage
      .from(this.bucket)
      .createSignedUrl(key, expiresInSeconds);
    if (error || !data) throw new Error(`Could not create a download URL: ${error?.message}`);
    return { url: data.signedUrl, expiresAt: new Date(Date.now() + expiresInSeconds * 1000) };
  }

  async createDownloadUrls(
    keys: readonly string[],
    expiresInSeconds = DEFAULT_DOWNLOAD_TTL_SECONDS,
  ): Promise<Array<SignedUrl | null>> {
    if (keys.length === 0) return [];
    const supabase = await this.client();
    const { data, error } = await supabase.storage
      .from(this.bucket)
      .createSignedUrls([...keys], expiresInSeconds);
    if (error || !data) {
      throw new Error(`Could not create download URLs: ${error?.message ?? 'missing data'}`);
    }
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
    const byPath = new Map(
      data.flatMap((item) => (item.path ? [[item.path, item.signedUrl] as const] : [])),
    );
    const ordered = keys.every((key) => byPath.has(key))
      ? keys.map((key) => byPath.get(key) ?? null)
      : keys.map((_, index) => data[index]?.signedUrl ?? null);
    return ordered.map((url) => (url ? { url, expiresAt } : null));
  }

  async downloadBytes(key: string): Promise<DownloadedObject> {
    const supabase = await this.client();
    const { data, error } = await supabase.storage.from(this.bucket).download(key);
    if (error || !data) throw new Error(`Could not download the file: ${error?.message}`);
    const buffer = new Uint8Array(await data.arrayBuffer());
    return {
      bytes: buffer,
      contentType: data.type || 'application/octet-stream',
      size: buffer.length,
    };
  }

  async putBytes(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const upload = await this.createUploadUrl(key);
    const headers: Record<string, string> = {
      'Content-Type': contentType || 'application/octet-stream',
      'x-upsert': 'true',
    };
    if (upload.token) headers.Authorization = `Bearer ${upload.token}`;
    const response = await fetch(upload.url, {
      method: 'PUT',
      headers,
      body: Buffer.from(bytes),
    });
    if (!response.ok) {
      throw new Error(`Could not store the file: ${response.status}`);
    }
  }

  async remove(key: string): Promise<void> {
    const supabase = await this.client();
    const { error } = await supabase.storage.from(this.bucket).remove([key]);
    if (error) throw new Error(`Could not remove the file: ${error.message}`);
  }
}

class E2eHarnessStorageAdapter implements StoragePort {
  readonly configured = true;
  buildKey = buildStorageKey;

  constructor(private readonly baseUrl: string) {}

  private objectUrl(key: string): string {
    return `${this.baseUrl.replace(/\/+$/, '')}/e2e-storage/${encodeURIComponent(key)}`;
  }

  async createUploadUrl(key: string): Promise<SignedUploadUrl> {
    return {
      url: this.objectUrl(key),
      token: null,
      path: key,
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
    };
  }

  async createDownloadUrl(key: string, expiresInSeconds = DEFAULT_DOWNLOAD_TTL_SECONDS): Promise<SignedUrl> {
    return {
      url: this.objectUrl(key),
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    };
  }

  async createDownloadUrls(
    keys: readonly string[],
    expiresInSeconds = DEFAULT_DOWNLOAD_TTL_SECONDS,
  ): Promise<Array<SignedUrl | null>> {
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
    return keys.map((key) => ({ url: this.objectUrl(key), expiresAt }));
  }

  async downloadBytes(key: string): Promise<DownloadedObject> {
    const response = await fetch(this.objectUrl(key));
    if (!response.ok) throw new Error(`Could not download the file: ${response.status}`);
    const buffer = new Uint8Array(await response.arrayBuffer());
    return {
      bytes: buffer,
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      size: buffer.length,
    };
  }

  async putBytes(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const response = await fetch(this.objectUrl(key), {
      method: 'PUT',
      headers: { 'Content-Type': contentType || 'application/octet-stream' },
      body: Buffer.from(bytes),
    });
    if (!response.ok) throw new Error(`Could not store the file: ${response.status}`);
  }

  async remove(key: string): Promise<void> {
    await fetch(this.objectUrl(key), { method: 'DELETE' });
  }
}

function envTruthy(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

let instance: StoragePort | undefined;

export function getStoragePort(): StoragePort {
  if (instance) return instance;

  if (envTruthy(process.env.E2E_INMEMORY_STORAGE)) {
    const baseUrl = publicEnv.NEXT_PUBLIC_SUPABASE_URL;
    if (!baseUrl) {
      throw new Error('E2E_INMEMORY_STORAGE requires NEXT_PUBLIC_SUPABASE_URL (auth harness URL)');
    }
    instance = new E2eHarnessStorageAdapter(baseUrl);
    return instance;
  }

  const env = serverEnv();
  const url = publicEnv.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = env.SUPABASE_STORAGE_BUCKET;

  instance =
    url && serviceRoleKey
      ? new SupabaseStorageAdapter(url, serviceRoleKey, bucket)
      : new UnconfiguredStorageAdapter();
  return instance;
}

export function setStoragePort(port: StoragePort | undefined): void {
  instance = port;
}
