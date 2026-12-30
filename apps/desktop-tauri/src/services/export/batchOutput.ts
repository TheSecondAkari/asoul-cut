import {
  createDirectory,
  joinPath,
  pathExists,
} from '../../platform/filesystem';
import { batchDirectoryName } from '../tasks/batchDownload';

export async function getBatchOutputDirectory(
  root: string,
  title: string
): Promise<string> {
  return joinPath(root, batchDirectoryName(title));
}

export async function ensureBatchOutputDirectory(path: string): Promise<void> {
  if (!(await pathExists(path))) await createDirectory(path);
}
