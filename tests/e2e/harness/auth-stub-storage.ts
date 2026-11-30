import type { IncomingHttpHeaders } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Local TEST ENV blob store for the Playwright auth stub.
 * This is not Production Supabase Storage. Bytes live in-process only.
 */

export type HarnessBlob = { bytes: Buffer; contentType: string };

export type StubReply = {
  send: (status: number, body: unknown) => void;
  sendBinary: (status: number, body: Buffer, contentType: string) => void;
};

const UPLOAD_SIGN_PREFIX = '/storage/v1/object/upload/sign/';
const OBJECT_SIGN_PREFIX = '/storage/v1/object/sign/';
const OBJECT_PUBLIC_PREFIX = '/storage/v1/object/public/';
const OBJECT_AUTH_PREFIX = '/storage/v1/object/authenticated/';
const OBJECT_PREFIX = '/storage/v1/object/';
const E2E_STORAGE_PREFIX = '/e2e-storage/';

function decodePath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function splitBucketAndKey(rest: string): { bucket: string; objectKey: string } {
  const trimmed = rest.replace(/^\/+/, '');
  const slash = trimmed.indexOf('/');
  if (slash <= 0) {
    return { bucket: decodePath(trimmed), objectKey: '' };
  }
  return {
    bucket: decodePath(trimmed.slice(0, slash)),
    objectKey: decodePath(trimmed.slice(slash + 1)),
  };
}

/** Extract the file part from supabase-js FormData (empty name + Blob) or return raw bytes. */
export function extractUploadBytes(
  raw: Buffer,
  contentTypeHeader: string | undefined,
): { bytes: Buffer; contentType: string } {
  const header = contentTypeHeader ?? '';
  if (!header.toLowerCase().includes('multipart/form-data')) {
    const fallback = header.split(';')[0]?.trim() || 'application/octet-stream';
    return { bytes: raw, contentType: fallback };
  }
  const match = /boundary\s*=\s*(?:"([^"]+)"|([^;,\s]+))/i.exec(header);
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim();
  if (!boundary) {
    return { bytes: raw, contentType: 'application/octet-stream' };
  }

  const delim = Buffer.from(`\r\n--${boundary}`);
  const padded = Buffer.concat([Buffer.from('\r\n'), raw]);
  let searchFrom = 0;
  let filePart: { bytes: Buffer; contentType: string } | null = null;

  while (searchFrom < padded.length) {
    const start = padded.indexOf(delim, searchFrom);
    if (start < 0) break;
    const partStart = start + delim.length;
    if (padded.subarray(partStart, partStart + 2).toString('ascii') === '--') break;
    const headerStart = padded[partStart] === 0x0d && padded[partStart + 1] === 0x0a ? partStart + 2 : partStart;
    const next = padded.indexOf(delim, partStart);
    const partEnd = next < 0 ? padded.length : next;
    const headerSep = padded.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerSep < 0 || headerSep >= partEnd) {
      searchFrom = partStart;
      continue;
    }
    const partHeaders = padded.subarray(headerStart, headerSep).toString('utf8');
    const body = padded.subarray(headerSep + 4, partEnd);
    const disposition = /content-disposition:\s*form-data;\s*([^\r\n]*)/i.exec(partHeaders)?.[1] ?? '';
    const nameMatch = /name="([^"]*)"/i.exec(disposition);
    const name = nameMatch?.[1] ?? '';
    const hasFilename = /filename=/i.test(disposition);
    const partType =
      /content-type:\s*([^\r\n;]+)/i.exec(partHeaders)?.[1]?.trim() || 'application/octet-stream';

    if (name === 'cacheControl' || name === 'metadata') {
      searchFrom = partStart;
      continue;
    }
    if (hasFilename || name === '' || name === 'file') {
      filePart = { bytes: body, contentType: partType };
    }
    searchFrom = partStart;
  }

  return filePart ?? { bytes: raw, contentType: 'application/octet-stream' };
}

function signedUploadRelativeUrl(bucket: string, objectKey: string, token: string): string {
  return `/object/upload/sign/${bucket}/${objectKey}?token=${encodeURIComponent(token)}`;
}

function signedDownloadRelativeUrl(bucket: string, objectKey: string, token: string): string {
  return `/object/sign/${bucket}/${objectKey}?token=${encodeURIComponent(token)}`;
}

export function createHarnessBlobStore() {
  const blobs = new Map<string, HarnessBlob>();
  const uploadTokens = new Set<string>();

  function putObject(objectKey: string, bytes: Buffer, contentType: string): void {
    blobs.set(objectKey, { bytes, contentType });
  }

  function getObject(objectKey: string): HarnessBlob | undefined {
    return blobs.get(objectKey);
  }

  function issueUploadToken(): string {
    const token = `e2e-upload-${randomUUID()}`;
    uploadTokens.add(token);
    return token;
  }

  async function handle(input: {
    method: string;
    url: URL;
    headers: IncomingHttpHeaders;
    readRawBody: () => Promise<Buffer>;
    reply: StubReply;
  }): Promise<boolean> {
    const { method, url, headers, readRawBody, reply } = input;
    const pathname = url.pathname;

    if (pathname.startsWith(E2E_STORAGE_PREFIX)) {
      if (method === 'OPTIONS') {
        reply.send(204, null);
        return true;
      }
      const key = decodePath(pathname.slice(E2E_STORAGE_PREFIX.length));
      if (!key) {
        reply.send(400, { message: 'missing key' });
        return true;
      }
      if (method === 'PUT') {
        const bytes = await readRawBody();
        const contentType = String(headers['content-type'] ?? 'application/octet-stream');
        putObject(key, bytes, contentType);
        reply.send(200, { ok: true, key, size: bytes.length });
        return true;
      }
      if (method === 'GET') {
        const blob = getObject(key);
        if (!blob) {
          reply.send(404, { message: 'not found' });
          return true;
        }
        reply.sendBinary(200, blob.bytes, blob.contentType);
        return true;
      }
      if (method === 'DELETE') {
        blobs.delete(key);
        reply.send(204, null);
        return true;
      }
      reply.send(405, { message: 'method not allowed' });
      return true;
    }

    if (!pathname.startsWith('/storage/v1/')) {
      return false;
    }

    if (method === 'OPTIONS') {
      reply.send(204, null);
      return true;
    }

    if (pathname.startsWith(UPLOAD_SIGN_PREFIX)) {
      const { bucket, objectKey } = splitBucketAndKey(pathname.slice(UPLOAD_SIGN_PREFIX.length));
      if (!bucket || !objectKey) {
        reply.send(400, { statusCode: '400', error: 'InvalidKey', message: 'missing bucket or path' });
        return true;
      }
      if (method === 'POST') {
        await readRawBody();
        const token = issueUploadToken();
        const relative = signedUploadRelativeUrl(bucket, objectKey, token);
        reply.send(200, { url: relative, token });
        return true;
      }
      if (method === 'PUT') {
        const raw = await readRawBody();
        const extracted = extractUploadBytes(raw, String(headers['content-type'] ?? ''));
        putObject(objectKey, extracted.bytes, extracted.contentType);
        reply.send(200, { Key: `${bucket}/${objectKey}` });
        return true;
      }
      reply.send(405, { statusCode: '405', error: 'MethodNotAllowed', message: 'method not allowed' });
      return true;
    }

    if (pathname.startsWith(OBJECT_SIGN_PREFIX)) {
      const { bucket, objectKey } = splitBucketAndKey(pathname.slice(OBJECT_SIGN_PREFIX.length));
      if (!bucket) {
        reply.send(400, { statusCode: '400', error: 'InvalidKey', message: 'missing bucket' });
        return true;
      }
      if (method === 'POST') {
        const raw = await readRawBody();
        let body: Record<string, unknown> = {};
        try {
          body = raw.length === 0 ? {} : (JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
        } catch {
          body = {};
        }
        const token = issueUploadToken();
        if (!objectKey && Array.isArray(body.paths)) {
          const items = (body.paths as unknown[]).map((item) => {
            const path = String(item ?? '');
            if (!path) {
              return { error: 'not_found', path: null, signedURL: null };
            }
            return {
              error: null,
              path,
              signedURL: signedDownloadRelativeUrl(bucket, path, token),
            };
          });
          reply.send(200, items);
          return true;
        }
        if (!objectKey) {
          reply.send(400, { statusCode: '400', error: 'InvalidKey', message: 'missing path' });
          return true;
        }
        reply.send(200, { signedURL: signedDownloadRelativeUrl(bucket, objectKey, token) });
        return true;
      }
      if (method === 'GET') {
        if (!objectKey) {
          reply.send(400, { statusCode: '400', error: 'InvalidKey', message: 'missing path' });
          return true;
        }
        const blob = getObject(objectKey);
        if (!blob) {
          reply.send(404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
          return true;
        }
        reply.sendBinary(200, blob.bytes, blob.contentType);
        return true;
      }
      reply.send(405, { statusCode: '405', error: 'MethodNotAllowed', message: 'method not allowed' });
      return true;
    }

    if (pathname.startsWith(OBJECT_PUBLIC_PREFIX) || pathname.startsWith(OBJECT_AUTH_PREFIX)) {
      const prefix = pathname.startsWith(OBJECT_PUBLIC_PREFIX) ? OBJECT_PUBLIC_PREFIX : OBJECT_AUTH_PREFIX;
      const { objectKey } = splitBucketAndKey(pathname.slice(prefix.length));
      if (method !== 'GET') {
        reply.send(405, { statusCode: '405', error: 'MethodNotAllowed', message: 'method not allowed' });
        return true;
      }
      const blob = objectKey ? getObject(objectKey) : undefined;
      if (!blob) {
        reply.send(404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
        return true;
      }
      reply.sendBinary(200, blob.bytes, blob.contentType);
      return true;
    }

    if (pathname.startsWith(OBJECT_PREFIX)) {
      const rest = pathname.slice(OBJECT_PREFIX.length);
      if (rest.startsWith('list/') || rest.startsWith('list-v2/') || rest === 'move' || rest === 'copy' || rest.startsWith('info/')) {
        reply.send(404, { statusCode: '404', error: 'not_implemented', message: `unhandled storage route: ${pathname}` });
        return true;
      }
      const { bucket, objectKey } = splitBucketAndKey(rest);
      if (method === 'GET' || method === 'HEAD') {
        if (!objectKey) {
          reply.send(400, { statusCode: '400', error: 'InvalidKey', message: 'missing path' });
          return true;
        }
        const blob = getObject(objectKey);
        if (!blob) {
          reply.send(404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
          return true;
        }
        if (method === 'HEAD') {
          reply.send(200, null);
          return true;
        }
        reply.sendBinary(200, blob.bytes, blob.contentType);
        return true;
      }
      if (method === 'DELETE') {
        const raw = await readRawBody();
        let body: Record<string, unknown> = {};
        try {
          body = raw.length === 0 ? {} : (JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
        } catch {
          body = {};
        }
        const prefixes = Array.isArray(body.prefixes)
          ? (body.prefixes as unknown[]).map((item) => String(item))
          : objectKey
            ? [objectKey]
            : [];
        for (const key of prefixes) blobs.delete(key);
        reply.send(200, prefixes.map((name) => ({ bucket, name })));
        return true;
      }
      if (method === 'POST' || method === 'PUT') {
        if (!objectKey) {
          reply.send(400, { statusCode: '400', error: 'InvalidKey', message: 'missing path' });
          return true;
        }
        const raw = await readRawBody();
        const extracted = extractUploadBytes(raw, String(headers['content-type'] ?? ''));
        putObject(objectKey, extracted.bytes, extracted.contentType);
        reply.send(200, { Key: `${bucket}/${objectKey}` });
        return true;
      }
      reply.send(405, { statusCode: '405', error: 'MethodNotAllowed', message: 'method not allowed' });
      return true;
    }

    reply.send(404, { statusCode: '404', error: 'not_found', message: `unhandled storage route: ${pathname}` });
    return true;
  }

  return { blobs, handle };
}
