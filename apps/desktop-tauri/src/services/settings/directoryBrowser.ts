import {
  readDirectory,
  selectDirectory,
  type NativeDirectoryEntry,
} from '../../platform/directory';

export type DirectorySnapshot = {
  path: string;
  entries: NativeDirectoryEntry[];
};

export async function chooseDirectory(): Promise<DirectorySnapshot | null> {
  const path = await selectDirectory();
  if (!path) {
    return null;
  }

  return {
    path,
    entries: await readDirectory(path),
  };
}

export async function refreshDirectory(path: string): Promise<DirectorySnapshot> {
  return {
    path,
    entries: await readDirectory(path),
  };
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }

  return '无法读取该目录';
}
