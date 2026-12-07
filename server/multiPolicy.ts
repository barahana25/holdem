import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseMultiPolicy, setMultiPolicy } from '../src/engine/ai/multiPolicy';

/** Works both from the source tree and the production Docker image (dist/ai). */
export function loadMultiPolicy(explicitPath?: string): { entries: number; iterations: number; path: string; sha256: string; version: number; players: number[] } | null {
  const paths = explicitPath ? [explicitPath] : ['../public/ai/multi-10max.json.gz', '../dist/ai/multi-10max.json.gz', '../public/ai/multi-6max.json.gz', '../dist/ai/multi-6max.json.gz'].map((p) => fileURLToPath(new URL(p, import.meta.url)));
  const path = paths.find(existsSync);
  if (!path) { setMultiPolicy(null); return null; }
  const bytes = readFileSync(path);
  const policy = parseMultiPolicy(JSON.parse(gunzipSync(bytes).toString('utf8')));
  setMultiPolicy(policy);
  return { entries: policy.entries.size, iterations: policy.iterations, path, sha256: createHash('sha256').update(bytes).digest('hex'), version: policy.version, players: policy.players };
}
