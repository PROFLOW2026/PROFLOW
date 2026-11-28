import { describe, expect, it } from 'vitest';
import {
  collectCloudDrawingTree,
  type CloudTreeListing,
} from '@/modules/external-tools/domain/cloud-drawing-tree';
import {
  canBrowseExternalToolsCloud,
  cloudTreeErrorMessage,
  serverCloudAccessDenied,
} from '@/modules/external-tools/domain/cloud-access';
import { LOCAL_FILE_LIMIT, LOCAL_TOTAL_LIMIT } from '@/modules/external-tools/domain/local-files';
import { buildFileIndex, lookupInIndex } from '@/modules/external-storage/ui/cad/pf-cad-v3/xref-resolver';

function listing(
  folders: Array<{ id: string; name: string }>,
  files: Array<{ id: string; name: string; sizeBytes?: number }>,
  incomplete = false,
): CloudTreeListing {
  return {
    folders,
    files: files.map((file) => ({ id: file.id, name: file.name, sizeBytes: file.sizeBytes ?? 10 })),
    incomplete,
  };
}

describe('serverCloudAccessDenied', () => {
  it('rejects missing tool permission, missing documents.read, and project-scoped employees even if the button were shown', () => {
    expect(
      serverCloudAccessDenied({
        hasToolPermission: false,
        hasDocumentsRead: true,
        isEmployee: false,
        documentsReadScope: null,
      }),
    ).toBe('tools');
    expect(
      serverCloudAccessDenied({
        hasToolPermission: true,
        hasDocumentsRead: false,
        isEmployee: false,
        documentsReadScope: null,
      }),
    ).toBe('documents.read');
    expect(
      serverCloudAccessDenied({
        hasToolPermission: true,
        hasDocumentsRead: true,
        isEmployee: true,
        documentsReadScope: 'assigned_only',
      }),
    ).toBe('documents.read');
    expect(
      serverCloudAccessDenied({
        hasToolPermission: true,
        hasDocumentsRead: true,
        isEmployee: false,
        documentsReadScope: null,
      }),
    ).toBeNull();
  });
});

describe('canBrowseExternalToolsCloud', () => {
  it('allows an internal user with documents.read and a connected provider', () => {
    expect(
      canBrowseExternalToolsCloud({
        storageConfigured: true,
        hasDocumentsRead: true,
        isEmployee: false,
        documentsReadScope: null,
        isContractor: false,
      }),
    ).toBe(true);
  });

  it('hides the option without documents.read, without a connection, for contractors, and for project-scoped employees', () => {
    expect(
      canBrowseExternalToolsCloud({
        storageConfigured: true,
        hasDocumentsRead: false,
        isEmployee: false,
        documentsReadScope: null,
        isContractor: false,
      }),
    ).toBe(false);
    expect(
      canBrowseExternalToolsCloud({
        storageConfigured: false,
        hasDocumentsRead: true,
        isEmployee: false,
        documentsReadScope: null,
        isContractor: false,
      }),
    ).toBe(false);
    expect(
      canBrowseExternalToolsCloud({
        storageConfigured: true,
        hasDocumentsRead: true,
        isEmployee: false,
        documentsReadScope: null,
        isContractor: true,
      }),
    ).toBe(false);
    expect(
      canBrowseExternalToolsCloud({
        storageConfigured: true,
        hasDocumentsRead: true,
        isEmployee: true,
        documentsReadScope: 'assigned_only',
        isContractor: false,
      }),
    ).toBe(false);
    expect(
      canBrowseExternalToolsCloud({
        storageConfigured: true,
        hasDocumentsRead: true,
        isEmployee: true,
        documentsReadScope: 'all_organization',
        isContractor: false,
      }),
    ).toBe(true);
  });
});

describe('collectCloudDrawingTree', () => {
  it('keeps 3643 nested relative paths so both architectural backgrounds resolve', async () => {
    const bgA = 'vtk-100_היתר שינויים-Sheet - 03 - חזיתות וחתכים_Layout1.dwg';
    const bgB = 'vtk-103_היתר שינויים.dwg';
    const folders: Record<string, CloudTreeListing> = {
      host: listing(
        [
          { id: 'd1', name: '02.06.26' },
          { id: 'd2', name: '15.06.26' },
        ],
        [{ id: 'host', name: '3643-EL.dwg' }],
      ),
      d1: listing([], [{ id: 'bg-a', name: bgA }]),
      d2: listing([], [{ id: 'bg-b', name: bgB }]),
    };
    const result = await collectCloudDrawingTree({
      rootFolderId: 'host',
      rootFolderName: '3643-EL - Standard',
      listFolder: async (id) => folders[id] ?? listing([], []),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.files.map((file) => file.relativePath)).toEqual([
      '3643-EL - Standard/3643-EL.dwg',
      `3643-EL - Standard/02.06.26/${bgA}`,
      `3643-EL - Standard/15.06.26/${bgB}`,
    ]);
    const index = buildFileIndex(
      result.files.map((file) => ({
        name: file.relativePath,
        logicalId: file.fileId,
        sizeBytes: file.sizeBytes,
        getBytes: async () => new Uint8Array(),
      })),
    );
    expect(
      lookupInIndex(index, '3643-EL - Standard/3643-EL.dwg', `.\\02.06.26\\${bgA}`)?.logicalId,
    ).toBe('bg-a');
    expect(
      lookupInIndex(index, '3643-EL - Standard/3643-EL.dwg', `.\\15.06.26\\${bgB}`)?.logicalId,
    ).toBe('bg-b');
  });

  it('fails out loud instead of returning a truncated tree', async () => {
    const tooMany = Array.from({ length: LOCAL_FILE_LIMIT + 1 }, (_, index) => ({
      id: `f${index}`,
      name: `plan-${index}.dwg`,
    }));
    await expect(
      collectCloudDrawingTree({
        rootFolderId: 'root',
        rootFolderName: 'root',
        listFolder: async () => listing([], tooMany),
      }),
    ).resolves.toEqual({ ok: false, reason: 'file_count' });

    await expect(
      collectCloudDrawingTree({
        rootFolderId: 'root',
        rootFolderName: 'root',
        listFolder: async () =>
          listing([], [{ id: 'big', name: 'huge.dwg', sizeBytes: LOCAL_TOTAL_LIMIT + 1 }]),
      }),
    ).resolves.toEqual({ ok: false, reason: 'size' });

    await expect(
      collectCloudDrawingTree({
        rootFolderId: 'root',
        rootFolderName: 'root',
        listFolder: async () => listing([], [], true),
      }),
    ).resolves.toEqual({ ok: false, reason: 'incomplete' });

    await expect(
      collectCloudDrawingTree({
        rootFolderId: 'root',
        rootFolderName: 'root',
        listFolder: async () => listing([], [{ id: 'txt', name: 'notes.txt' }]),
      }),
    ).resolves.toEqual({ ok: false, reason: 'empty' });

    const nested: Record<string, CloudTreeListing> = {
      root: listing([{ id: 'd1', name: '1' }], []),
    };
    for (let depth = 1; depth <= 9; depth += 1) {
      const id = `d${depth}`;
      const child = `d${depth + 1}`;
      nested[id] = listing(depth < 9 ? [{ id: child, name: String(depth + 1) }] : [], []);
    }
    await expect(
      collectCloudDrawingTree({
        rootFolderId: 'root',
        rootFolderName: 'root',
        listFolder: async (id) => nested[id] ?? listing([], []),
      }),
    ).resolves.toEqual({ ok: false, reason: 'depth' });
  });

  it('does not count non-drawing files toward the drawing cap', async () => {
    const files = [
      ...Array.from({ length: LOCAL_FILE_LIMIT }, (_, index) => ({
        id: `d${index}`,
        name: `plan-${index}.dwg`,
      })),
      { id: 'notes', name: 'readme.txt' },
    ];
    const result = await collectCloudDrawingTree({
      rootFolderId: 'root',
      rootFolderName: 'root',
      listFolder: async () => listing([], files),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.files).toHaveLength(LOCAL_FILE_LIMIT);
  });
});

describe('cloudTreeErrorMessage', () => {
  it('explains each cap instead of a generic failure', () => {
    expect(cloudTreeErrorMessage('file_count')).toContain('32');
    expect(cloudTreeErrorMessage('depth')).toContain('8');
    expect(cloudTreeErrorMessage('size')).toContain('לא נפתח חלקית');
    expect(cloudTreeErrorMessage('incomplete')).toContain('לא נפתח חלקית');
  });
});
