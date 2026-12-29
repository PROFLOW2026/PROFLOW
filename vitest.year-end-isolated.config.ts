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
    name: 'year-end-isolated',
    environment: 'node',
    include: ['tests/integration/year-end-lifecycle/**/*.test.ts'],
    setupFiles: [
      path.resolve(rootDir, 'tests/setup/year-end-isolated-env.ts'),
      path.resolve(rootDir, 'tests/setup/next-navigation-vitest.ts'),
    ],
    testTimeout: 120_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    maxWorkers: 1,
  },
});
