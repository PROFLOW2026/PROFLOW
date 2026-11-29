import 'server-only';

import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export type LibraryScanFileInput = {
  readonly fileId: string;
  readonly name: string;
  readonly kind: 'dwg' | 'dxf';
  readonly bytes: Buffer;
};

export type LibraryScanProposal = {
  readonly fileId: string;
  readonly blockName: string;
  readonly signature: string;
  readonly signatureKind: 'dwg-block';
  readonly geometryHash: string;
  readonly label: string;
  readonly attrTags: string[];
};

export type LibraryScanFn = (files: readonly LibraryScanFileInput[]) => Promise<LibraryScanProposal[]>;

let scanOverride: LibraryScanFn | null = null;

export function setLibraryScanFnForTests(fn: LibraryScanFn | null): void {
  scanOverride = fn;
}

function workerRoot(): string {
  return path.join(process.cwd(), 'takeoff-worker');
}

async function runPythonScan(files: readonly LibraryScanFileInput[]): Promise<LibraryScanProposal[]> {
  const work = await mkdtemp(path.join(tmpdir(), 'pf-lib-import-'));
  const batch: { fileId: string; kind: string; path: string }[] = [];
  try {
    for (const f of files) {
      const ext = f.kind === 'dwg' ? '.dwg' : '.dxf';
      const dest = path.join(work, `${f.fileId}${ext}`);
      await writeFile(dest, f.bytes);
      batch.push({ fileId: f.fileId, kind: f.kind, path: dest });
    }
    const stdin = JSON.stringify({ files: batch });
    const stdout = await new Promise<string>((resolve, reject) => {
      const proc = spawn(process.env.PYTHON_PATH || 'python', ['-m', 'takeoff_worker.dwg_engine.library_import'], {
        cwd: workerRoot(),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONPATH: workerRoot() },
      });
      let out = '';
      let err = '';
      proc.stdout.on('data', (c) => {
        out += String(c);
      });
      proc.stderr.on('data', (c) => {
        err += String(c);
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code !== 0) reject(new Error(err || `library_import.py exited ${code}`));
        else resolve(out);
      });
      proc.stdin.write(stdin);
      proc.stdin.end();
    });
    const parsed = JSON.parse(stdout || '[]') as {
      file_id?: string;
      block_name?: string;
      signature?: string;
      signature_kind?: string;
      geometry_hash?: string;
      label?: string;
      attr_tags?: string[];
    }[];
    return parsed
      .map((row) => {
        const geometryHash = (row.geometry_hash || '').trim();
        const signature = (row.signature || '').trim();
        if (!geometryHash || geometryHash.length < 8 || !signature) return null;
        return {
          fileId: row.file_id || '',
          blockName: row.block_name || '',
          signature,
          signatureKind: 'dwg-block' as const,
          geometryHash,
          label: (row.label || row.block_name || signature).trim(),
          attrTags: Array.isArray(row.attr_tags) ? row.attr_tags.map(String) : [],
        };
      })
      .filter((r): r is LibraryScanProposal => r !== null);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function scanLibraryProposalsFromFiles(files: readonly LibraryScanFileInput[]): Promise<LibraryScanProposal[]> {
  if (scanOverride) return scanOverride(files);
  if (files.length === 0) return [];
  return runPythonScan(files);
}