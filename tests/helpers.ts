import fs from 'node:fs';
import path from 'node:path';

// 测试临时目录一律收在项目内 tests/.tmp（用户定：不得向外建文件夹）
export const TMP_ROOT = path.resolve(import.meta.dirname, '.tmp');

export function mkTmpDir(prefix: string): string {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TMP_ROOT, prefix));
}
