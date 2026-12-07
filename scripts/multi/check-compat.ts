// Compare default inference with a retained release without touching either public model.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createMultiMaster } from '../../src/engine/ai/multiMaster';
import { parseMultiPolicy } from '../../src/engine/ai/multiPolicy';
import { applyMultiAction, createMultiMatch, startMultiHand, toMultiView } from '../../src/engine/multi';

const release = process.argv[2];
assert(release && /^[A-Za-z0-9_-]+$/.test(release));
const old = await import(pathToFileURL(resolve('releases', release, 'src/engine/ai/multiMaster.ts')).href) as typeof import('../../src/engine/ai/multiMaster');
const policy = parseMultiPolicy(JSON.parse(gunzipSync(readFileSync(resolve('releases', release, 'public/ai/multi-6max.json.gz'))).toString('utf8')));
let decisions = 0;
for (const n of [2, 6, 10]) for (let hand = 0; hand < 20; hand++) {
  const seed = `compat/${n}/${hand}`;
  let m = startMultiHand(createMultiMatch({ startingStack: 2000, blindLevels: [[10, 20]], handsPerLevel: null }, seed, n)).state;
  const before = Array.from({ length: n }, (_, s) => old.createMultiMaster(`${seed}/${s}`, { policy, samples: 32 }));
  const after = Array.from({ length: n }, (_, s) => createMultiMaster(`${seed}/${s}`, { policy, samples: 32 }));
  while (!m.hand!.result) {
    const seat = m.hand!.toAct!, view = toMultiView(m, seat);
    const actual = after[seat]!.decide(view);
    assert.deepEqual(actual, before[seat]!.decide(view));
    m = applyMultiAction(m, seat, actual).state; decisions++;
  }
}
console.log(JSON.stringify({ result: 'PASS', hands: 60, decisions, referenceRelease: release, defaultInferenceUnchanged: true }));
