import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Mirrors src/proxy.ts matcher — static assets must bypass locale redirect. */
const PROXY_MATCHER =
  '/((?!api|auth|theme|_next/static|_next/image|favicon.ico|robots\\.txt|sitemap\\.xml|sw\\.js|manifest\\.webmanifest|offline\\.html|pdf\\.worker\\.min\\.mjs|pdf\\.worker\\.version\\.json|cad/|cad-workers/|pf-cad/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|mjs|wasm|js)$).*)';

function proxyMatches(pathname: string): boolean {
  return new RegExp(`^${PROXY_MATCHER}$`).test(pathname);
}

describe('proxy static asset exclusions', () => {
  it('does not locale-redirect the PDF.js worker', () => {
    expect(proxyMatches('/pdf.worker.min.mjs')).toBe(false);
  });

  it('does not locale-redirect the service worker', () => {
    expect(proxyMatches('/sw.js')).toBe(false);
  });

  it('does not locale-redirect pf-cad wasm and CAD worker assets', () => {
    expect(proxyMatches('/pf-cad/wasm/pf_cad_wasm_bg.wasm')).toBe(false);
    expect(proxyMatches('/cad-workers/mtext-renderer-worker.js')).toBe(false);
  });

  it('still locale-handles app routes', () => {
    expect(proxyMatches('/projects')).toBe(true);
    expect(proxyMatches('/he-IL/projects')).toBe(true);
  });

  it('does not locale-redirect DS design stylesheets', () => {
    expect(proxyMatches('/theme/ds/a.css')).toBe(false);
    expect(proxyMatches('/theme/ds/b.css')).toBe(false);
    expect(proxyMatches('/theme/ds/c.css')).toBe(false);
  });

  it('does not reserve a matcher exclusion for a missing employee manifest', () => {
    const proxySource = readFileSync(path.join(process.cwd(), 'src/proxy.ts'), 'utf8');
    expect(proxySource).not.toContain('employee.webmanifest');
    expect(proxySource).toContain('manifest\\\\.webmanifest');
    expect(proxyMatches('/employee.webmanifest')).toBe(true);
    expect(proxyMatches('/manifest.webmanifest')).toBe(false);
  });
});
