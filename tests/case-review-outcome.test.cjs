const fs = require('fs');
const assert = require('assert');
const source = fs.readFileSync('C4143-DVScale-Dashboard.user.js', 'utf8');
const D = {};
const grab = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
eval(grab('  D.resultOutcomeKey = ', '  D.caseOutcome = '));
eval(grab('  D.reviewCaseOutcome = ', '  D.caseReviewRows = '));
const audit = { points: {
  '11': [{ rack: 2, outcome: 'Active', raw: 'unspecified', date: '2026-12-01' }],
  '12': [{ rack: 3, outcome: 'Failed', raw: 'failed', date: '2026-12-01' }, { rack: 3, outcome: 'Passed', raw: 'passed', date: '2026-12-10' }],
  '13': [{ rack: 4, outcome: 'Passed', raw: 'passed', date: '2026-12-01' }]
} };
const r = (id, k, rack) => D.reviewCaseOutcome(id, k, rack, audit);
assert.deepStrictEqual(r('10', { phase: 'Phase 2', point: { outcome: 'Failed' } }, 1).outcome, 'Failed', 'Phase tab outcome wins');
assert.deepStrictEqual(r('10', { point: { outcome: 'Unspecified' } }, 1).outcome, 'Active', 'not run = Active, like the Phase tabs');
assert.deepStrictEqual(r('11', {}, 2).outcome, 'Active', 'Execute unspecified = Active, not Unknown');
assert.deepStrictEqual([r('12', {}, 3).outcome, /latest of 2/.test(r('12', {}, 3).note)], ['Passed', true], 'two points -> latest');
assert.deepStrictEqual([r('13', {}, 1).outcome, r('13', {}, 1).note], ['Unknown', 'Test Points only on another Rack']);
assert.deepStrictEqual(r('99', {}, 1).note, 'Case not in this Query or the Phase 2 Execute suite');
audit.pointsFailed = true;
assert.deepStrictEqual(r('99', {}, 1).note, 'Execute could not be read');
console.log('PASS: Phase 2 Case Review outcomes match the Phase tabs; Unknown only with a stated reason');
