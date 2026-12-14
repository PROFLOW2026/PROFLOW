import { workerProgressSchema, workerResultSchema, type WorkerResult } from './contracts';

/**
 * JSON keys where Python `model_dump()` may emit `null` and the app must keep **null**
 * (required-nullable semantics), not coerce to `undefined`.
 */
const WIRE_PRESERVE_JSON_NULL_KEYS = new Set([
  'typeKey',
  'ratio',
  'metersPerPreviewPx',
  'previewArtifact',
  'angleDeg',
  'lengthMeters',
  'textBox',
  'template',
]);

/**
 * Postgres jsonb rejects NULs and lone surrogates. The DWG text decoder can emit both.
 * Valid surrogate pairs (emoji and other non-BMP characters) stay intact.
 */
export function sanitizeWorkerWireString(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0) {
      out += '\uFFFD';
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value.charAt(i) + value.charAt(i + 1);
        i += 1;
        continue;
      }
      out += '\uFFFD';
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\uFFFD';
      continue;
    }
    out += value.charAt(i);
  }
  return out;
}

/**
 * Coerce Python worker JSON for Zod: most Optional fields arrive as `null` but TS `.optional()`
 * expects absence. Required-nullables listed above stay `null`.
 */
export function coerceWorkerWireJson(value: unknown): unknown {
  if (value === null) return undefined;
  if (typeof value === 'string') return sanitizeWorkerWireString(value);
  if (Array.isArray(value)) return value.map(coerceWorkerWireJson);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value)) {
      if (raw === null && WIRE_PRESERVE_JSON_NULL_KEYS.has(key)) {
        out[key] = null;
        continue;
      }
      out[key] = coerceWorkerWireJson(raw);
    }
    return out;
  }
  return value;
}

export function parseWorkerResultPayload(body: unknown): WorkerResult {
  return workerResultSchema.parse(coerceWorkerWireJson(body));
}

export function parseWorkerProgressPayload(body: unknown) {
  return workerProgressSchema.parse(coerceWorkerWireJson(body));
}