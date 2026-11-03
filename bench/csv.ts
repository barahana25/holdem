import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname } from 'node:path';

export function writeCsv(path: string, rows: Record<string, string | number>[]): void {
  if (rows.length === 0) return;
  const header = Object.keys(rows[0]!);
  const escape = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(','), ...rows.map((r) => header.map((h) => escape(r[h] ?? '')).join(','))];
  mkdirSync(dirname(path), { recursive: true });
  // 엑셀에서 한글이 깨지지 않도록 BOM을 붙인다
  writeFileSync(path, '﻿' + lines.join('\n') + '\n', 'utf8');
  console.log(`→ ${path} (${rows.length}행)`);
}

export const machine = {
  node: process.version,
  cpu: cpus()[0]?.model.trim() ?? 'unknown',
};
