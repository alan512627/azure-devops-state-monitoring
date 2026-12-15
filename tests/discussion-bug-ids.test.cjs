const fs = require('fs');
const assert = require('assert');
const source = fs.readFileSync('C4143-DVScale-Dashboard.user.js', 'utf8');
const D = {};
const grab = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
eval(grab('  D.discussionBugIds = ', '  D.loadCaseSide = '));
const html = 'Copied from #3684783<br>【BUG】 <a href="https://azurecsi.visualstudio.com/Dev/_workitems/edit/4114007" data-vss-mention="version:1.0">#4114007</a> Bug 4114007：0x2B PANIC'
  + ' log \\\\share\\rack1-ac-cycle-with-stress-rscm-20261203-121245\\ · see Bug 4216773 — PCIe CE · <a href="https://x/_workitems/edit/4131894">#4131894</a>';
assert.deepStrictEqual(D.discussionBugIds(html, 4131894), [4114007, 4216773], 'mentions and "Bug N" only; no "#id" text, dates or the Case itself');
console.log('PASS: Discussion Bug IDs = work item mentions and "Bug N"; plain numbers and "Copied from #id" ignored');
