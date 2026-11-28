import {
  LOCAL_DEPTH_LIMIT,
  LOCAL_FILE_LIMIT,
  LOCAL_FILE_LIMIT_BYTES,
  LOCAL_TOTAL_LIMIT,
  acceptRelativePath,
  isDrawingName,
} from './local-files';

export type CloudTreeFailReason = 'file_count' | 'depth' | 'size' | 'incomplete' | 'empty';

export interface CloudDrawingFile {
  readonly fileId: string;
  readonly name: string;
  readonly relativePath: string;
  readonly sizeBytes: number;
}

export interface CloudTreeListing {
  readonly folders: readonly { readonly id: string; readonly name: string }[];
  readonly files: readonly {
    readonly id: string;
    readonly name: string;
    readonly sizeBytes: number | null;
  }[];
  readonly incomplete?: boolean;
}

export type CloudTreeResult =
  | { readonly ok: true; readonly files: readonly CloudDrawingFile[] }
  | { readonly ok: false; readonly reason: CloudTreeFailReason };

export async function collectCloudDrawingTree(input: {
  rootFolderId: string;
  rootFolderName: string;
  listFolder: (folderId: string) => Promise<CloudTreeListing>;
}): Promise<CloudTreeResult> {
  const files: CloudDrawingFile[] = [];
  let totalSize = 0;
  const seen = new Set<string>();
  const queue: Array<{ folderId: string; relativePrefix: string; depth: number }> = [
    { folderId: input.rootFolderId, relativePrefix: input.rootFolderName.trim(), depth: 0 },
  ];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current.folderId)) continue;
    seen.add(current.folderId);

    if (current.depth > LOCAL_DEPTH_LIMIT) {
      return { ok: false, reason: 'depth' };
    }

    const listing = await input.listFolder(current.folderId);
    if (listing.incomplete) {
      return { ok: false, reason: 'incomplete' };
    }

    for (const file of listing.files) {
      if (!isDrawingName(file.name)) continue;
      const relativePath = joinRelative(current.relativePrefix, file.name);
      if (!acceptRelativePath(relativePath)) {
        return { ok: false, reason: 'depth' };
      }
      const sizeBytes = file.sizeBytes ?? 0;
      if (files.length + 1 > LOCAL_FILE_LIMIT) {
        return { ok: false, reason: 'file_count' };
      }
      if (sizeBytes > LOCAL_FILE_LIMIT_BYTES || totalSize + sizeBytes > LOCAL_TOTAL_LIMIT) {
        return { ok: false, reason: 'size' };
      }
      files.push({ fileId: file.id, name: file.name, relativePath, sizeBytes });
      totalSize += sizeBytes;
    }

    for (const folder of listing.folders) {
      const nextDepth = current.depth + 1;
      if (nextDepth > LOCAL_DEPTH_LIMIT) {
        return { ok: false, reason: 'depth' };
      }
      queue.push({
        folderId: folder.id,
        relativePrefix: joinRelative(current.relativePrefix, folder.name),
        depth: nextDepth,
      });
    }
  }

  if (files.length === 0) {
    return { ok: false, reason: 'empty' };
  }
  return { ok: true, files };
}

function joinRelative(prefix: string, name: string): string {
  const left = prefix.replace(/\\/g, '/').replace(/\/+$/g, '');
  const right = name.replace(/\\/g, '/').replace(/^\/+/g, '');
  return left ? `${left}/${right}` : right;
}
