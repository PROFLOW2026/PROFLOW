import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const serverOnlyStub = path.resolve(rootDir, 'tests/setup/server-only-stub.ts');
const nextNavigationStub = path.resolve(rootDir, 'tests/setup/next-navigation-stub.ts');
const nextIntlNavigationStub = path.resolve(rootDir, 'tests/setup/next-intl-navigation-stub.ts');

function nextNavigationStubPlugin(): Plugin {
  return {
    name: 'vitest-next-navigation-stub',
    enforce: 'pre',
    resolveId(source) {
      if (source === 'next-intl/navigation') return nextIntlNavigationStub;
      if (source === 'next/navigation' || source === 'next/navigation.js') return nextNavigationStub;
      return null;
    },
  };
}

/**
 * Local private-works proofs. They require the owner container
 * exlfy-private-works-test on 127.0.0.1:55433 and are not part of CI.
 *
 * npx vitest run --config vitest.private-works-isolated.config.ts
 */
export default defineConfig({
  plugins: [nextNavigationStubPlugin()],
  resolve: {
    tsconfigPaths: true,
    alias: {
      'server-only': serverOnlyStub,
      'next-intl/navigation': nextIntlNavigationStub,
      'next/navigation': nextNavigationStub,
      'next/navigation.js': nextNavigationStub,
    },
  },
  test: {
    name: 'private-works-isolated',
    environment: 'node',
    include: ['tests/integration/private-works/**/*.test.ts'],
    setupFiles: [
      path.resolve(rootDir, 'tests/setup/next-navigation-vitest.ts'),
      path.resolve(rootDir, 'tests/setup/file-timing.ts'),
    ],
    testTimeout: 120_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    maxWorkers: 1,
  },
});
