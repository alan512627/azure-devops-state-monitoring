const fs = require('fs');
const assert = require('assert');
const source = fs.readFileSync('C4143-DVScale-Dashboard.user.js', 'utf8');
const D = {};
const grab = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
eval(grab('  D.BUG_CLOSED_STATES = ', '\n')); eval(grab('  D.bugIsOpen = ', '\n'));
eval(grab('  D.resultOutcomeKey = ', '  D.caseOutcome = '));
eval(grab('  D.reviewCaseOutcome = ', '  D.reviewMasterCell = '));
D.rackNumber = r => { const m = /(\d)/.exec((r && r.label) || ''); return m ? +m[1] : 0; };
const bug = (id, state) => ({ id, state, bugQuerySources: { phase2Source: true }, review: { cases: [] } });
// Case 1: Failed, Closed bug 11 duplicate of Phase 1 master 91 (Active) -> tracked, not highlighted
// Case 2: Failed, Closed bug 12 duplicate of master 92 (Closed) -> Closed only
// Case 3: Failed, Closed bug 13 (not duplicate) -> Closed only
// Case 4: Failed, Closed bug 14 duplicate, master unknown -> check
// Case 5: Failed, Closed 11 (master open) + Closed 13 (no master) -> highlighted as "Also open / master open"
const bugs = [bug(11, 'Closed'), bug(12, 'Closed'), bug(13, 'Closed'), bug(14, 'Closed')];
const link = { 1: [11], 2: [12], 3: [13], 4: [14], 5: [11, 13] };
Object.keys(link).forEach(c => link[c].forEach(id => bugs.find(b => b.id === id).review.cases.push({ id: +c })));
const index = {}; Object.keys(link).forEach(c => { index[c] = { title: 'Case ' + c, rack: 'Rack 1', point: { outcome: 'Failed' } }; });
const audit = { points: {}, closures: { 11: { ids: [91] }, 12: { ids: [92] }, 13: { ids: [], disposition: 'Fixed' }, 14: { ids: [], disposition: 'Duplicate' } },
  masters: { 91: { id: 91, state: 'Active' }, 92: { id: 92, state: 'Closed' } } };
const rep = D.caseReviewRows({ items: bugs, audit }, index);
const by = id => rep.cases.find(r => r.id === String(id));
assert.deepStrictEqual([1, 2, 3, 4, 5].map(i => [by(i).flag, by(i).tracked]), [['', true], ['only', false], ['only', false], ['check', false], ['open', false]]);
console.log('PASS: Closed duplicates are highlighted only when their master is also Closed');
