const fs = require('fs');
const assert = require('assert');
const source = fs.readFileSync('C4143-DVScale-Dashboard.user.js', 'utf8');
const D = { S: {} };
const grab = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
eval(grab('  D.tagTokens = ', '\n'));
eval(grab('  D.BUG_PHASE2_TAG = ', '  D.bugListOverview = '));
const bugs = [
  { id: 1, tags: 'C4143_Scale_Phase2; Rack01' },
  { id: 2, tags: 'c4143 scale phase2' },
  { id: 3, tags: 'C4143_ScaleTest_Phase1; Rack02' },
  { id: 4, tags: '' },
  { id: 5, tags: 'C4143_Scale_Phase2x' }
];
assert.deepStrictEqual(bugs.map(D.bugPhase), ['phase2', 'phase2', 'phase1', 'phase1', 'phase1']);
const split = D.bugPhaseSummary(bugs);
assert.deepStrictEqual([split.phase1.map(b => b.id), split.phase2.map(b => b.id)], [[3, 4, 5], [1, 2]]);
const queried = [
  { id: 10, state: 'Active', tags: '', bugQuerySources: { phase1Source: true } },
  { id: 11, state: 'Closed', tags: '', bugQuerySources: { phase2Source: true } },
  { id: 12, state: 'Closed', tags: '', bugQuerySources: { phase1Source: true, phase2Source: true } },
  { id: 13, state: 'Active', tags: 'C4143_Scale_Phase2', bugQuerySources: { phase1Source: true, phase2Source: true } }
];
const querySplit = D.bugPhaseSummary(queried);
assert.deepStrictEqual(querySplit.phase1.map(b => b.id), [10, 11, 12]);
assert.deepStrictEqual(querySplit.phase2.map(b => b.id), [13]);
const closedPhase2 = { id: 14, state: 'Closed', tags: 'C4143_Scale_Phase2', bugQuerySources: { phase2Source: true } };
assert.equal(D.bugPhaseSummary([closedPhase2]).phase2[0].id, 14);
assert(source.includes("queryId: 'e3064688-38a0-4639-98fa-f944b149277a'"));
console.log('PASS: dedicated Phase 2 query membership includes Closed, handles overlap, and preserves old snapshots');
