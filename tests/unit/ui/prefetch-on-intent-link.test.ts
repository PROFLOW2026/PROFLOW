import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('shared navigation pending link', () => {
  it('does not prefetch heavy project workspaces on hover', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/components/ui/prefetch-on-intent-link.tsx'),
      'utf8',
    );
    expect(source).not.toContain('router.prefetch');
    expect(source).not.toContain('onMouseEnter');
    expect(source).toContain('useDelayedPending');
    expect(source).toContain('prefetch = false');
  });

  it('reuses the shared delayed pending flag on shell, section, and submit controls', () => {
    const files = [
      'src/components/shell/shell-nav-link.tsx',
      'src/components/ui/section-nav-link.tsx',
      'src/components/ui/pending-chrome-link.tsx',
      'src/components/ui/submit-button.tsx',
    ];
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).toContain('useDelayedPending');
    }
  });
});
