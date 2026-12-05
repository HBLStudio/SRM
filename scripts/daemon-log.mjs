import {appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync} from 'node:fs';
import path from 'node:path';

export function rotatingLog(file, maxBytes = 5 * 1024 * 1024, rotated = 5) {
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || !Number.isInteger(rotated) || rotated < 1) throw new Error('日志轮转配置无效');
  mkdirSync(path.dirname(file), {recursive: true});
  // Synchronous writes serialize close/rotate/append and bound every file, including
  // a single oversized chunk. Total retention is (rotated + 1) * maxBytes.
  return value => {
    const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
    for (let offset = 0; offset < buffer.length;) {
      let size = existsSync(file) ? statSync(file).size : 0;
      if (size >= maxBytes) {
        if (existsSync(`${file}.${rotated}`)) rmSync(`${file}.${rotated}`);
        for (let i = rotated - 1; i >= 1; i--) if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`);
        renameSync(file, `${file}.1`);
        size = 0;
      }
      const end = Math.min(buffer.length, offset + maxBytes - size);
      appendFileSync(file, buffer.subarray(offset, end));
      offset = end;
    }
  };
}
