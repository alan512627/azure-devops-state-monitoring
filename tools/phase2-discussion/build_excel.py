#!/usr/bin/env python3
"""Phase 2 Discussion -> Phase1 Bug x test item x Rack Excel.

Usage:
    python3 build_excel.py phase2-discussion-2026-12-19.json [--previous older.json] [--out report.xlsx]

Input is the JSON downloaded by console-export.js (an older export with only Failed Cases also works).
Counts Phase1 Bugs (no C4143_Scale_Phase2 tag, or not readable = "Phase1 · No access") written in the
Discussion of Failed Phase 2 Cases. Sheets: Bug x Test item (R1-R5 light red where it happened),
Bug summary (with an explanation block), Changes vs previous, Not-failed Cases, Notes.
Needs: pip install openpyxl
"""
import argparse, collections, datetime, html, json, re, sys
from openpyxl import Workbook
from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
from openpyxl.utils import get_column_letter

URL = 'https://azurecsi.visualstudio.com/Dev/_workitems/edit/'
RACKS = ['R1', 'R2', 'R3', 'R4', 'R5']
NOTE_RE = re.compile(r'\bbug\s*#?\s*(\d{6,8})\b\s*[：:—–-]*\s*([^\n。【]+)', re.I)


def bug_notes(text):
    """Description written after a Bug ID in a Discussion ("Bug 4114007：0x2B PANIC_STACK_SWITCH …").
    Same rule as D.discussionBugNotes in the userscript; a "[C4143]…" title is preferred."""
    text = html.unescape(re.sub(r'<[^>]+>', ' ', re.sub(r'<br\s*/?>|</(?:p|div|li)>', '\n', text or '', flags=re.I)))
    notes = {}
    for m in NOTE_RE.finditer(text):
        raw = m.group(2).split('[LINK:')[0]
        is_title = bool(re.match(r'\s*\[C4143\]', raw, re.I))
        note = re.sub(r'[\s：:;；,，]+$', '', re.sub(r'\s+', ' ', re.sub(r'^(\s*\[[^\]]{1,20}\]\s*)+', '', raw)).strip())
        if len(note) > 70:
            note = re.sub(r'[\s：:;；,，]+$', '', re.sub(r'\s+\S*$', '', note[:68])) + '…'
        if len(note) < 3:
            continue
        if m.group(1) not in notes or (is_title and not notes[m.group(1)][1]):
            notes[m.group(1)] = (note, is_title)
    return {k: v[0] for k, v in notes.items()}


def load(path, outcomes=('failed',)):
    data = json.load(open(path, encoding='utf-8'))
    notes = {}
    for r in data['rows']:
        for c in r.get('comments') or []:
            for k, v in bug_notes(c.get('text', '')).items():
                notes.setdefault(k, v)
    bugs = {}
    for r in data['rows']:
        if r.get('outcome', 'failed') not in outcomes:
            continue
        rack = (r.get('racks') or 'R?').split()[0]
        linked = {b['id'] for b in r.get('linkedBugs', [])}
        for x in r.get('discussionIds', []):
            if x.get('how') not in ('link', 'bug N') or x.get('type') not in ('Bug', 'NO ACCESS'):
                continue
            tag = 'Phase1 · No access' if x['type'] == 'NO ACCESS' else x.get('phase', 'Phase1')
            if tag == 'Phase2':
                continue
            b = bugs.setdefault(x['id'], {'id': x['id'], 'tag': tag, 'state': x.get('state') or '—',
                                          'title': x.get('title') or notes.get(str(x['id']), ''), 'cases': {}})
            b['cases'][r['caseId']] = (rack, r['title'], x['id'] in linked)
    return data, bugs


def clean(t):
    return re.sub(r'^(\[[^\]]{1,20}\]\s*)+', '', t or '').strip() or '(Discussion only has the ID)'


def stamp_of(data):
    try:
        t = datetime.datetime.fromisoformat(data['at'].replace('Z', '+00:00')) + datetime.timedelta(hours=8)
        return t.strftime('%Y-%m-%d %H:%M') + ' Taipei'
    except Exception:
        return data.get('at', '')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('current'); ap.add_argument('--previous'); ap.add_argument('--out')
    a = ap.parse_args()
    cur, new = load(a.current)
    _, other = load(a.current, ('unspecified', 'passed', 'blocked', 'notApplicable'))
    prev, old = load(a.previous) if a.previous else (None, {})
    stamp, pstamp = stamp_of(cur), stamp_of(prev) if prev else ''
    out = a.out or 'Phase2-Discussion-Phase1-Bugs-by-Rack-%s.xlsx' % cur['at'][:10]
    nfail = sum(1 for r in cur['rows'] if r.get('outcome', 'failed') == 'failed')
    rows = sorted(new.values(), key=lambda b: (-len(b['cases']), b['id']))

    RED = PatternFill('solid', fgColor='FFE4E6'); REDF = Font(color='E11D48', bold=True, underline='single')
    REDF2 = Font(color='E11D48', bold=True); HEAD = PatternFill('solid', fgColor='1E293B'); HF = Font(color='FFFFFF', bold=True)
    NOTE = PatternFill('solid', fgColor='F1F5F9'); LINK = Font(color='2563EB', underline='single')
    side = Side(style='thin', color='CBD5E1'); BD = Border(left=side, right=side, top=side, bottom=side)

    def header(ws, names, row):
        for j, h in enumerate(names, 1):
            c = ws.cell(row, j, h); c.fill = HEAD; c.font = HF; c.border = BD
            c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)

    def link(cell, wid):
        cell.hyperlink = URL + str(wid); cell.font = LINK

    wb = Workbook(); ws = wb.active; ws.title = 'Bug x Test item'
    header(ws, ['Bug ID', 'Tag', 'State', 'Bug description', 'Test item'] + RACKS + ['Racks hit', 'Linked on Case'], 1)
    nrow = 0
    for b in rows:
        items = collections.defaultdict(dict)
        for cid, (rack, title, linked) in b['cases'].items():
            items[title][rack] = (cid, linked)
        for title in sorted(items, key=lambda t: (-len(items[t]), t)):
            r = items[title]; nrow += 1
            ws.append([b['id'], b['tag'], b['state'], clean(b['title']), title] + [r[k][0] if k in r else '' for k in RACKS]
                      + [len(r), sum(1 for v in r.values() if v[1])])
            i = ws.max_row; link(ws.cell(i, 1), b['id'])
            for j, k in enumerate(RACKS):
                c = ws.cell(i, 6 + j); c.alignment = Alignment(horizontal='center', vertical='top')
                if k in r:
                    c.fill = RED; c.hyperlink = URL + str(r[k][0]); c.font = REDF
    for j, w in enumerate([10, 18, 10, 55, 60, 10, 10, 10, 10, 10, 9, 13], 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.border = BD
            if c.column in (4, 5):
                c.alignment = Alignment(wrap_text=True, vertical='top')
            elif c.column < 4 or c.column > 10:
                c.alignment = Alignment(vertical='top')
    ws.freeze_panes = 'F2'; ws.auto_filter.ref = ws.dimensions

    s = wb.create_sheet('Bug summary')
    prev_label = 'vs previous'
    lines = [
        ('How to read this sheet (one row per Phase1 Bug; example: first row, #%s)' % (rows[0]['id'] if rows else '—'), None),
        ('Test items', 'Number of distinct test items (Case titles) whose Discussion mentions this Bug. A test item counts once, whatever the Rack.'),
        ('R1–R5', 'Number of Failed Cases on that Rack whose Discussion mentions this Bug. In Phase 2 each Rack has its own Case ID per test item, so this is also the number of test items on that Rack. Blank = no Failed Case on that Rack mentions the Bug.'),
        ('Cases', 'R1–R5 added up = total Failed Phase 2 Cases whose Discussion mentions this Bug.'),
        ('Linked on Case', 'Of those Cases, how many also link the Bug (Child or Related) besides mentioning it in the Discussion.'),
        (prev_label, ('Change in Cases since the export of %s (NEW = not mentioned then).' % pstamp) if prev else 'No previous export given.'),
        ('Cross-check', 'In the "Bug x Test item" sheet each row of this Bug is one test item; the number of red cells in each Rack column equals R1–R5 here.'),
        ('Scope', 'Discussions of the %d Failed Phase 2 Cases (exported %s). Bug IDs = work-item mention links and "Bug 1234567" only; a Bug written several times in one Case counts once. Phase1 = no C4143_Scale_Phase2 tag; No access = not readable, counted as Phase1.' % (nfail, stamp)),
    ]
    for i, (k, v) in enumerate(lines, 1):
        s.cell(i, 1, k).font = Font(bold=True, size=12 if v is None else 11, color='1E293B')
        if v is None:
            s.merge_cells(start_row=i, start_column=1, end_row=i, end_column=13)
        else:
            c = s.cell(i, 2, v); c.alignment = Alignment(wrap_text=True, vertical='top')
            s.merge_cells(start_row=i, start_column=2, end_row=i, end_column=13)
            s.row_dimensions[i].height = 32 if len(v) > 110 else 18
        for j in range(1, 14):
            s.cell(i, j).fill = NOTE
    start = len(lines) + 2
    header(s, ['Bug ID', 'Tag', 'State', 'Bug description', 'Test items', 'Cases'] + RACKS + ['Linked on Case', prev_label], start)
    for b in rows:
        rc = collections.Counter(v[0] for v in b['cases'].values())
        o = old.get(b['id'])
        if not prev:
            delta = ''
        elif not o:
            delta = 'NEW'
        else:
            dv = len(b['cases']) - len(o['cases']); delta = '+%d' % dv if dv > 0 else (str(dv) if dv < 0 else '=')
        s.append([b['id'], b['tag'], b['state'], clean(b['title']), len({v[1] for v in b['cases'].values()}), len(b['cases'])]
                 + [rc.get(k, '') for k in RACKS] + [sum(1 for v in b['cases'].values() if v[2]), delta])
        i = s.max_row; link(s.cell(i, 1), b['id'])
        for j in range(5):
            c = s.cell(i, 7 + j); c.alignment = Alignment(horizontal='center')
            if c.value:
                c.fill = RED; c.font = REDF2
        if delta == 'NEW' or delta.startswith('+'):
            s.cell(i, 13).font = Font(bold=True, color='B45309')
        for c in s[i]:
            c.border = BD
    for j, w in enumerate([14, 18, 10, 60, 10, 8, 7, 7, 7, 7, 7, 13, 11], 1):
        s.column_dimensions[get_column_letter(j)].width = w
    s.freeze_panes = 'E%d' % (start + 1); s.auto_filter.ref = 'A%d:M%d' % (start, s.max_row)
    s.print_title_rows = '%d:%d' % (start, start)

    if prev:
        c = wb.create_sheet('Changes vs previous')
        header(c, ['Change', 'Bug ID', 'Tag', 'State now', 'Bug description', 'Cases before', 'Cases now', 'Detail'], 1)

        def add(kind, i, b, before, now, det):
            c.append([kind, i, b.get('tag', ''), b.get('state', ''), clean(b.get('title', '')), before, now, det])
            link(c.cell(c.max_row, 2), i)
        for i in sorted((i for i in new if i not in old), key=lambda i: -len(new[i]['cases'])):
            add('New Phase1 Bug', i, new[i], 0, len(new[i]['cases']), '')
        for i in (i for i in old if i not in new):
            add('No longer mentioned', i, old[i], len(old[i]['cases']), 0, 'not in any Failed Case Discussion now')
        for i in sorted((i for i in new if i in old and len(new[i]['cases']) != len(old[i]['cases'])),
                        key=lambda i: -(len(new[i]['cases']) - len(old[i]['cases']))):
            add('Case count changed', i, new[i], len(old[i]['cases']), len(new[i]['cases']), '')
        for i in (i for i in new if i in old and new[i]['state'] != old[i]['state']):
            add('State / access changed', i, new[i], len(old[i]['cases']), len(new[i]['cases']), '%s → %s' % (old[i]['state'], new[i]['state']))
        for j, w in enumerate([22, 10, 18, 11, 60, 12, 10, 40], 1):
            c.column_dimensions[get_column_letter(j)].width = w
        for row in c.iter_rows():
            for x in row:
                x.border = BD; x.alignment = Alignment(wrap_text=x.column in (5, 8), vertical='top')
        c.freeze_panes = 'A2'

    o = wb.create_sheet('Not-failed Cases')
    header(o, ['Bug ID', 'Tag', 'State', 'Bug description', 'Rack', 'Case ID', 'Outcome', 'Test item'], 1)
    oc = {r['caseId']: r.get('outcome', '') for r in cur['rows']}
    for b in sorted(other.values(), key=lambda b: b['id']):
        for cid, (rack, title, _) in sorted(b['cases'].items(), key=lambda x: x[1][0]):
            o.append([b['id'], b['tag'], b['state'], clean(b['title']), rack, cid, oc.get(cid, ''), title])
            link(o.cell(o.max_row, 1), b['id']); link(o.cell(o.max_row, 6), cid)
    for j, w in enumerate([10, 18, 10, 55, 7, 10, 11, 55], 1):
        o.column_dimensions[get_column_letter(j)].width = w
    for row in o.iter_rows():
        for x in row:
            x.border = BD; x.alignment = Alignment(wrap_text=x.column in (4, 8), vertical='top')

    n = wb.create_sheet('Notes')
    oc_count = collections.Counter(r.get('outcome', 'failed') for r in cur['rows'])
    for line in [
        ['Source', 'Phase 2 Execute, plan 3998844 / suite 4070370: %d Cases (%s); exported %s' % (len(cur['rows']), ', '.join('%s %d' % kv for kv in oc_count.items()), stamp)],
        ['Main sheets', '"Bug x Test item" and "Bug summary" count only Failed Cases (%d)' % nfail],
        ['Bug IDs', 'Work-item mention links and "Bug 1234567" in the Discussion; Phase1 = no C4143_Scale_Phase2 tag; No access = not readable (counted as Phase1)'],
        ['R1–R5 cells', "Light red = the Bug was written in that Rack's Case Discussion for this test item; the value is the Phase 2 Case ID (click to open)"],
        ['Not-failed Cases', 'Bugs written in the Discussion of Cases whose latest outcome is not Failed (listed separately, not counted above)'],
        ['Previous export', pstamp or '—'],
        ['Totals', '%d Phase1 Bugs, %d Bug × test item rows, %d Case references on %d Failed Cases' % (
            len(rows), nrow, sum(len(b['cases']) for b in rows), len({x for b in rows for x in b['cases']}))],
    ]:
        n.append(line)
    n.column_dimensions['A'].width = 18; n.column_dimensions['B'].width = 120
    for x in n['B']:
        x.alignment = Alignment(wrap_text=True)
    wb.save(out)
    print('Saved %s · %d Phase1 Bugs · %d rows · %d Case references · %d Failed Cases' % (
        out, len(rows), nrow, sum(len(b['cases']) for b in rows), nfail))


if __name__ == '__main__':
    sys.exit(main())
