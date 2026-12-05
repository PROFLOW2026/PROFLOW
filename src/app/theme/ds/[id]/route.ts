import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const runtime = 'nodejs';

const FILES = { a: 'ds-a.css', b: 'ds-b.css', c: 'ds-c.css' } as const;

/** Serves one design stylesheet. The document links this only when that design is active. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (id !== 'a' && id !== 'b' && id !== 'c') {
    return new Response('not found', { status: 404 });
  }
  const css = readFileSync(join(process.cwd(), 'src/shared/theme/ds', FILES[id]), 'utf8');
  return new Response(css, {
    headers: {
      'content-type': 'text/css; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}
