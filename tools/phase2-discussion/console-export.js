// Phase 2 Discussion export — run in the browser DevTools Console on any azurecsi.visualstudio.com page
// while signed in. Read-only: it changes nothing in Azure DevOps.
//
// Reads every Test Point of the Phase 2 Execute suite (plan 3998844 / suite 4070370), each Case's latest
// outcome, its Child / Related Bug links and the Bug IDs written in its Discussion, then downloads
// phase2-discussion-YYYY-MM-DD.json for tools/phase2-discussion/build_excel.py.
//
// Notes
// - Do NOT filter Test Points on isActive: points with a completed result (Passed / Failed) are isActive=false.
// - Discussion Bug IDs = work-item mention links ("#4114007" rendered as a link) and "Bug 1234567".
//   "Copied from #3684783" and plain numbers in log paths are not Bug IDs.
// - "Access to fetch … _signin?realm=…" / "Failed to fetch" = the sign-in expired: press F5, sign in, run again.
(async () => {
  const base = (location.host === 'dev.azure.com' ? '/azurecsi' : '') + '/Dev/_apis';
  const PLAN = 3998844, SUITE = 4070370, P2TAG = 'c4143scalephase2';
  const j = async (u, o) => { const r = await fetch(u, Object.assign({ credentials: 'include' }, o)); if (!r.ok) throw new Error(r.status + ' ' + u); return { body: await r.json(), headers: r.headers }; };
  const batch = async (ids, body) => { const out = []; for (let i = 0; i < ids.length; i += 200) { try { const r = await j(base + '/wit/workitemsbatch?api-version=6.0', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ ids: ids.slice(i, i + 200), errorPolicy: 'Omit' }, body)) }); out.push(...r.body.value.filter(Boolean)); } catch (e) { console.warn('batch failed', e.message); } } return out; };
  const pool = async (items, n, fn) => { let k = 0; await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const i = k++; await fn(items[i]); } })); };
  const strip = t => String(t || '').replace(/<a\b[^>]*\/_workitems\/edit\/(\d+)[^>]*>/gi, ' [LINK:$1] ').replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/[ \t]+/g, ' ').trim();

  let token = '', points = [];
  do { const r = await j(base + `/testplan/Plans/${PLAN}/Suites/${SUITE}/TestPoint?isRecursive=true&includePointDetails=true&api-version=7.1` + (token ? '&continuationToken=' + encodeURIComponent(token) : '')); points.push(...r.body.value); token = r.headers.get('x-ms-continuationtoken'); } while (token);
  const cases = {};
  points.forEach(p => {
    const id = +p.testCaseReference.id, c = cases[id] = cases[id] || { caseId: id, title: p.testCaseReference.name, racks: new Set(), outcome: '', date: '' };
    c.racks.add('R' + ((/Rack(\d)/.exec((p.configuration || {}).name || '') || [])[1] || '?'));
    const d = p.lastUpdatedDate || ''; if (d >= c.date) { c.date = d; c.outcome = (p.results && p.results.outcome) || 'unspecified'; }
  });
  const caseIds = Object.keys(cases).map(Number);
  console.log('Points:', points.length, '· Cases:', caseIds.length);

  const rel = await batch(caseIds, { '$expand': 'relations' }), linkOf = {}, targets = new Set();
  rel.forEach(w => { linkOf[w.id] = (w.relations || []).filter(r => /Hierarchy-Forward|Related$/.test(r.rel)).map(r => ({ id: +r.url.split('/').pop(), rel: /Forward/.test(r.rel) ? 'Child' : 'Related' })); linkOf[w.id].forEach(l => targets.add(l.id)); });

  const comments = {}; let done = 0;
  await pool(caseIds, 4, async id => {
    try { const r = await j(base + `/wit/workItems/${id}/comments?$top=200&api-version=7.1-preview.4`); comments[id] = (r.body.comments || []).filter(c => !c.isDeleted).map(c => ({ by: (c.createdBy || {}).displayName, at: c.createdDate, text: strip(c.text) })); }
    catch (e) { comments[id] = [{ error: e.message }]; }
    if (++done % 40 === 0) console.log('Discussions read:', done, '/', caseIds.length);
  });

  const found = {}, nums = new Set();
  Object.entries(comments).forEach(([id, list]) => { found[id] = []; list.forEach(c => { const t = c.text || ''; for (const m of t.matchAll(/\[LINK:(\d{6,8})\]|\bbug\s*#?\s*(\d{6,8})\b/gi)) { const n = +(m[1] || m[2]); const how = m[1] ? 'link' : 'bug N'; if (n !== +id && !found[id].some(x => x.id === n)) { found[id].push({ id: n, how, ctx: t.slice(Math.max(0, m.index - 40), m.index + 120) }); nums.add(n); } } }); });

  const info = {};
  (await batch([...new Set([...nums, ...targets])], { fields: ['System.WorkItemType', 'System.Title', 'System.State', 'System.Tags'] })).forEach(w => {
    const f = w.fields || {};
    info[w.id] = { type: f['System.WorkItemType'], title: f['System.Title'], state: f['System.State'], phase: String(f['System.Tags'] || '').toLowerCase().replace(/[\s_-]/g, '').includes(P2TAG) ? 'Phase2' : 'Phase1' };
  });

  const rows = caseIds.map(id => {
    const c = cases[id], bugs = (linkOf[id] || []).filter(l => (info[l.id] || {}).type === 'Bug');
    return { caseId: id, title: c.title, racks: [...c.racks].join(' '), outcome: c.outcome,
      linkedBugs: bugs.map(b => ({ id: b.id, rel: b.rel, phase: info[b.id].phase, state: info[b.id].state, title: info[b.id].title })),
      discussionIds: (found[id] || []).map(x => Object.assign({}, x, info[x.id] || { type: 'NO ACCESS' })), comments: comments[id] };
  });
  console.log('Outcomes:', rows.reduce((m, r) => (m[r.outcome] = (m[r.outcome] || 0) + 1, m), {}), '· Cases with Bug IDs in Discussion:', rows.filter(r => r.discussionIds.length).length);
  const blob = new Blob([JSON.stringify({ at: new Date().toISOString(), points: points.length, cases: caseIds.length, rows }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'phase2-discussion-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
})();
