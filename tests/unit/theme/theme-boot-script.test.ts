import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../..');

describe('theme boot stylesheet href', () => {
  it('requests the published CSS file, including the .css suffix', () => {
    const source = readFileSync(path.join(ROOT, 'src/shared/theme/theme-boot-script.tsx'), 'utf8');
    expect(source).toContain("/theme/ds/'+ds+'.css'");
    expect(source).not.toMatch(/\/theme\/ds\/'\+ds(?!\+'\.css')/);
  });
});
