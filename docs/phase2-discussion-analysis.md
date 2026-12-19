# Phase 2 Discussion analysis: which Phase1 Bugs reproduce on Phase 2 Cases

Counts the Phase1 Bugs that testers wrote in the **Discussion** of Failed Phase 2 Cases and lays them out per test item and Rack (R1–R5) in an Excel file. Many Phase 2 Cases do not link the Bug they hit, so the Discussion is the source of truth. Typical reasons: the Phase1 Bug is no longer accessible, or the Phase 2 Bug was closed as a duplicate.

Files:

| File | What it does |
|---|---|
| `tools/phase2-discussion/console-export.js` | Run in the browser DevTools Console on `azurecsi.visualstudio.com`. Read-only. Downloads `phase2-discussion-YYYY-MM-DD.json` |
| `tools/phase2-discussion/build_excel.py` | Turns that JSON into the Excel report, with an optional comparison to a previous export |

## Steps

1. Open any `https://azurecsi.visualstudio.com/…` page and make sure you are signed in. Press F5 first if the tab has been open for a while.
2. Press F12 → Console, paste `console-export.js` and press Enter. It reads 205 Discussions, which takes 1–3 minutes. It prints `Points: 205 · Cases: 205`, progress every 40 Cases, then `Outcomes: …`, and downloads the JSON.
3. Build the report:
   ```bash
   pip install openpyxl
   python3 tools/phase2-discussion/build_excel.py phase2-discussion-2026-12-19.json \
       --previous phase2-discussion-2026-12-15.json \
       --out Phase2-Discussion-Phase1-Bugs-by-Rack-2026-12-19.xlsx
   ```
   `--previous` is optional. It adds the `vs previous` column and the `Changes vs previous` sheet.

## Rules

- **Cases**: Phase 2 Execute, plan 3998844 / suite 4070370, all Test Points. The latest outcome per Case comes from `results.outcome`. Each Rack (`[Scale-RackN]` configuration) has its own Case ID per test item.
- **Do not filter on `isActive`**: points with a completed result (Passed / Failed) are `isActive: false`. Filtering on it drops every Failed and Passed point.
- **Discussion Bug IDs** count only two forms:
  - work-item mention links (`#4114007` rendered as a link);
  - `Bug 1234567`.

  `Copied from #3684783` (the original Phase 1 Case) and plain numbers in log paths or dates are **not** Bug IDs. A Bug written several times in one Case counts once.
- **Phase**:
  - A Bug with the `C4143_Scale_Phase2` tag is Phase 2. It is excluded, because the report is about Phase1 Bugs.
  - Any other readable Bug is `Phase1`.
  - A Bug that cannot be read is `Phase1 · No access`. Phase 2 Bugs are always readable.
- **Unreadable Bugs** show the description written after the ID in the Discussion (`Bug 4114007：0x2B PANIC_STACK_SWITCH …`). A `[C4143]…` title is preferred when one is written. This is the same rule as `D.discussionBugNotes` in the userscript.
- **Main sheets count Failed Cases only.** Bugs written on Passed or not-run Cases are listed in `Not-failed Cases`.

## Excel sheets

| Sheet | Content |
|---|---|
| Bug x Test item | One row per Phase1 Bug × test item. R1–R5 cells are light red with bright red text where it happened, and the value is the Phase 2 Case ID (click to open). `Racks hit`, `Linked on Case` |
| Bug summary | One row per Bug: test items, Cases, R1–R5 counts, linked count, change vs previous. An explanation block (English) sits at the top |
| Changes vs previous | New Bugs, Bugs no longer mentioned, Case count changes, state / access changes |
| Not-failed Cases | Bugs written on Cases that are not Failed |
| Notes | Source, rules, totals |

## Troubleshooting

| Console shows | Meaning / fix |
|---|---|
| `Access to fetch … _signin?realm=…` blocked by CORS, `Failed to fetch` | Sign-in expired: press F5, sign in, run again |
| `Points: 205 · Failed points: 0` | An old script that filtered on `isActive`; use `console-export.js` |
| `batch failed 400` | One batch was rejected. The rest is still exported; run again if many are missing |

## History

| Export | Failed Cases | Phase1 Bugs | Case references |
|---|---|---|---|
| 2026-12-15 19:25 | 82 | 44 | 248 |
| 2026-12-19 13:30 | 100 | 45 | 272 |

Main changes on 12-19:
- New: 4144292 (Closed in Phase 1, 12 Cases) and 4210336.
- 4113626 is no longer mentioned.
- 4216773 rose from 29 to 32 Cases.
