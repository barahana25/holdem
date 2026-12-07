import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { promotionGate, type ArenaReport } from './validation';

const id = process.argv[2];
assert(id && /^[A-Za-z0-9_-]+$/.test(id));
const dir = `results/${id}`;
const summary = JSON.parse(readFileSync(`${dir}/summary.json`, 'utf8'));
const plan = JSON.parse(readFileSync(`${dir}/plan.json`, 'utf8'));
assert.equal(summary.state, 'completed');
const reportFiles = readdirSync(dir).filter((name) => /^(dev|holdout)-.*\.json$/.test(name));
const reports = reportFiles.map((name) => JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')) as ArenaReport);
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
assert.equal(hash(summary.published), summary.publicHash, 'Published model changed');
let verifiedGate = null;
if (summary.decision) {
  const selected = summary.decision.selected;
  const suite = ['hard', 'mixed', 'previous'].map((opponent) => ({
    before: JSON.parse(readFileSync(`${dir}/holdout-${opponent}-incumbent.json`, 'utf8')) as ArenaReport,
    after: JSON.parse(readFileSync(`${dir}/holdout-${opponent}-${selected.name}.json`, 'utf8')) as ArenaReport,
  }));
  if (selected.model) assert(suite.every((pair) => pair.after.model?.sha256 === hash(selected.model)));
  assert(suite.every((pair) => pair.before.model?.sha256 === summary.publicHash));
  for (const pair of suite) {
    const settings = pair.after as ArenaReport & { actionSet: string; policyMode: string; blendWeight: number; evGuard: string };
    assert.equal(settings.actionSet, selected.actions);
    assert.equal(settings.policyMode, selected.mix);
    assert.equal(settings.blendWeight, selected.blend ?? 0.25);
    assert.equal(settings.evGuard, plan.evGuard ? 'on' : selected.mix === 'legacy' ? 'on' : 'off');
  }
  verifiedGate = promotionGate(suite);
  assert.deepEqual(verifiedGate, summary.decision.gate);
}
const verification = { state: 'verified', at: new Date().toISOString(), id,
  reports: reportFiles.length, totalHands: reports.reduce((sum, report) => sum + report.rows.reduce((n, row) => n + row.hands, 0), 0),
  holdoutHands: reports.filter((r) => r.seed.includes('/holdout/')).reduce((sum, report) => sum + report.rows.reduce((n, row) => n + row.hands, 0), 0),
  gatePassed: verifiedGate?.passed ?? false, all: verifiedGate?.all, target: verifiedGate?.target,
  publishedModelUnchanged: true, actualModelSHA256: summary.decision?.actualModelSHA256 ?? null,
  groups: verifiedGate?.groups.map((g) => ({ opponent: g.opponent, all: g.all.mean, target: g.target.mean })) };
writeFileSync(`${dir}/verification.json`, JSON.stringify(verification, null, 2));
console.log(JSON.stringify(verification, null, 2));
