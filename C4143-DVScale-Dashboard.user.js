// ==UserScript==
// @name         C4143 DV-Scale Rack Test Status Dashboard
// @namespace    local.ado.dvscale.dashboard
// @version      1.19.1
// @description  Rack dashboard with Phase 2 Case Review: cross-phase Bug links, Failed Execute points on Closed Bugs and duplicate master status.
// @homepageURL  https://github.com/alan512627/azure-devops-state-monitoring
// @supportURL   https://github.com/alan512627/azure-devops-state-monitoring/issues
// @updateURL    https://raw.githubusercontent.com/alan512627/azure-devops-state-monitoring/main/C4143-DVScale-Dashboard.user.js
// @downloadURL  https://raw.githubusercontent.com/alan512627/azure-devops-state-monitoring/main/C4143-DVScale-Dashboard.user.js
// @match        https://azurecsi.visualstudio.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/* ------------------------------------------------------------------
 How to use
  1) Install Tampermonkey, import this file, then open (bookmark it; #dvdash is optional):
     https://azurecsi.visualstudio.com/_apis/projects?api-version=6.0#dvdash
    Every open or F5 refresh re-runs the query and redraws the dashboard.

 2) Data source modes (dropdown at the top left; your choice is saved in localStorage):
    a. Live query (default): reads through the same-origin REST API with your existing browser session. Always current.
    b. Offline snapshot: no network. Reads the snapshot saved automatically after the last successful load (localStorage),
       or the data embedded in a file produced by "Export offline snapshot .html".
    c. Local proxy: sends API requests to a custom URL (default http://localhost:8080),
       useful when the dashboard is hosted on another domain or opened as a local file (the Azure DevOps API does not allow CORS).

 3) Local proxy example (Node.js 18+; save as proxy.js, set the ADO_PAT environment variable, then run node proxy.js):
    const http = require("http");
    const ORG = "https://azurecsi.visualstudio.com";
    const PAT = process.env.ADO_PAT || "";
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*",
                   "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
    http.createServer((req, res) => {
      if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
      let body = ""; req.on("data", c => body += c);
      req.on("end", async () => {
        try {
          const r = await fetch(ORG + req.url, {
            method: req.method,
            headers: { "Content-Type": "application/json",
                       Authorization: "Basic " + Buffer.from(":" + PAT).toString("base64") },
            body: req.method === "POST" ? body : undefined });
          const text = await r.text();
          res.writeHead(r.status, Object.assign({ "Content-Type": "application/json" }, cors));
          res.end(text);
        } catch (e) { res.writeHead(500, cors); res.end(JSON.stringify({ error: String(e) })); }
      });
    }).listen(8080, () => console.log("proxy on http://localhost:8080"));
    Note: create the PAT yourself in Azure DevOps (Scope: Work Items -> Read). Never store it inside this file.

 This script only reads (GET/POST WIQL, workitemsbatch, and Work Item Updates/History) and displays the result. It never modifies any work item.
------------------------------------------------------------------ */
(function () {
  "use strict";
  var extensionContext = window.__C4143_EXTENSION__ || null;
  var isDashboardEntry = !!extensionContext || location.hash.indexOf("dvdash") >= 0 ||
    /^\/_apis\/projects\/?$/i.test(location.pathname);
  if (!isDashboardEntry) return;
  var D = {};
  D.CFG = {"org":"https://azurecsi.visualstudio.com","orgName":"azurecsi","project":"Dev","queryId":"9254024e-6a97-44ed-953b-1aa07d38fb48","queryUrl":"https://azurecsi.visualstudio.com/Dev/_queries/query/9254024e-6a97-44ed-953b-1aa07d38fb48/","testResultDays":120};
  if (extensionContext) {
    D.CFG.org = String(extensionContext.org || D.CFG.org).replace(/\/+$/, '');
    D.CFG.orgName = extensionContext.orgName || D.CFG.orgName;
    D.CFG.project = extensionContext.project || D.CFG.project;
    D.CFG.queryUrl = D.CFG.org + '/' + encodeURIComponent(D.CFG.project) + '/_queries/query/' + D.CFG.queryId + '/';
  }
  D.DEFAULT_QUERIES = [
    { name: 'C4143_DV-Scale', org: 'https://azurecsi.visualstudio.com', orgName: 'azurecsi', project: 'Dev', queryId: '9254024e-6a97-44ed-953b-1aa07d38fb48', queryUrl: 'https://azurecsi.visualstudio.com/Dev/_queries/query/9254024e-6a97-44ed-953b-1aa07d38fb48/', builtin: true },
    { name: '[EchoFalls][C4142][PSE] EVT - Scale Testing', org: 'https://azurecsi.visualstudio.com', orgName: 'azurecsi', project: 'Dev', queryId: '6e06c765-2ff5-43c4-80c6-e78438eea6d9', queryUrl: 'https://azurecsi.visualstudio.com/Dev/_queries/query/6e06c765-2ff5-43c4-80c6-e78438eea6d9/', builtin: true }
  ];
  D.STATE_COLORS = {"Not Started":"#94a3b8","New":"#60a5fa","Proposed":"#f5b544","Design":"#a78bfa","In Progress":"#818cf8","Active":"#818cf8","Ready":"#38bdf8","Committed":"#22d3ee","Passed":"#34d399","Closed":"#2dd4bf","Done":"#2dd4bf","Completed":"#2dd4bf","Failed":"#f87171","Blocked":"#fb7185","Removed":"#9ca3af","Resolved":"#22d3ee","Paused":"#fbbf24","Review Result":"#fde68a"};
  D.OUTCOME_COLORS = { Passed: '#34d399', Failed: '#f87171', Blocked: '#fb923c', 'Not Applicable': '#fbbf24', Active: '#818cf8' };
  D.OUTCOME_ORDER = ['Passed', 'Failed', 'Blocked', 'Not Applicable', 'Active'];
  D.TYPE_COLORS = {"Epic":"#c084fc","Feature":"#38bdf8","System Requirement":"#fbbf24","Test Case":"#34d399","User Story":"#818cf8","Task":"#60a5fa","Bug":"#fb7185","Issue":"#fb923c"};
  D.STATE_ORDER = ["Not Started","New","Proposed","Design","Ready","Committed","Active","In Progress","Review Result","Paused","Blocked","Failed","Passed","Resolved","Closed","Done","Completed","Removed"];
  D.RANGES = [["all","All time"],["1","Last 1 day"],["3","Last 3 days"],["7","Last 7 days"],["30","Last 30 days"],["60","Last 60 days"]];
  D.FIELD_SPECS = {
    priority: { fallback: 'Microsoft.VSTS.Common.Priority', aliases: ['Case Priority', 'Priority'] },
    severity: { fallback: 'Microsoft.VSTS.Common.Severity', aliases: ['Bug Severity', 'Severity'] },
    sampleSize: { aliases: ['Sample Size', 'Test Sample Size', 'Sample Count', 'Samples'] },
    numberOfCycles: { fallback: 'Custom.Number_of_cycles', aliases: ['Number_of_cycles', 'Number of cycles', 'Number of Cycles'] },
    testDuration: { aliases: ['Test Duration', 'Estimated Test Duration', 'Duration', 'Test Time'] },
    scriptType: { aliases: ['Script type', 'Script Type'] },
    crcSdk: { aliases: ['CRC SDK', 'CRC SDK Version'] },
    igsOwner: { aliases: ['IGS Owner'] },
    comments: { aliases: ['Comments', 'Comment'] },
    actualStartDate: { aliases: ['Actual Start Date', 'Actual Start'] },
    actualCompletionDate: { aliases: ['Actual Completion Date', 'Actual Finish Date', 'Actual End Date'] },
    estimateStartDate: { aliases: ['Estimate Start Date', 'Estimated Start Date', 'Estimate Start', 'Estimated Start'] },
    estimateCompletionDate: { aliases: ['Estimate Completion Date', 'Estimated Completion Date', 'Estimate Finish Date', 'Estimated Finish Date', 'Estimate End Date', 'Estimated End Date'] }
  };
  D.CASE_TITLE_REFERENCE = [
    'Verify all HW component properties are enumerated correctly in CloudHost OS',
    'Verify PCIe devices and their properties are enumerated correctly in CloudHost OS',
    'Verify all subsystem FRU content complies with the FRU specification',
    'Verify all subsystem firmware versions are enumerated correctly',
    'Verify BIOS flavor settings can be changed correctly',
    'IFWI firmware update via Rack-SCM (R-SCM)',
    'IFWI firmware update via in-band utility under CloudHost OS',
    'BMC firmware update via R-SCM',
    'BMC Service Config update via R-SCM command with full system stress running in parallel',
    'Manticore firmware update with full system stress, followed by AC cycle via R-SCM',
    'OMC firmware update via R-SCM',
    'CMC firmware update via R-SCM',
    '[In-Band] CMC firmware update within Castle Peak SOC OS',
    'Tahoe STOS update via R-SCM',
    'E1.S storage device firmware update with full system stress under CloudHost OS',
    'Onboard boot M.2 firmware update with full system stress under CloudHost OS',
    'AC cycle test without stress using R-SCM command',
    'DC cycle test without stress using R-SCM command',
    'Warm reboot (OS) cycle test without stress using R-SCM command',
    'PXE boot + AC cycle test without stress',
    'PXE boot + DC cycle test without stress',
    'PXE boot + warm reboot (OS) cycle test without stress',
    'AC cycle test with stress in between using R-SCM command',
    'DC cycle test with stress in between using R-SCM command',
    'Warm reboot (OS) cycle test with stress in between using R-SCM command',
    'Full system stress',
    'Idle stress with BMC sensor telemetry monitoring',
    'Create virtual switch with SR-IOV under CloudHost OS',
    'Verify SR-IOV is enabled and functional',
    'Create VM with Windows guest OS',
    '[CPU_Agnostic][Stress_Platform] Run QuickStress test in VM environment',
    '[CPU_Agnostic][Stress_Platform] Verify VM-to-VM network stress stability using NTttcp across servers',
    'Verify MPF functions on E1.S devices',
    'MPF under heavy I/O stress',
    'VM performance requirement test across VM types with MPF configuration(diskspd)',
    'DiskSpd – iostat / SR / SW / RR / RW',
    'Host-to-host full-duplex, dual-port on bare metal (BM)',
    'R-SCM command to check various show system command',
    'R-SCM command to perform various show manager operations',
    'show manager / powershelf / system info looping test for 500x cycles',
    'R-SCM command to perform various set operations'
  ];
  D.EXCLUDED_CASE_TITLES = [
    '[System][Functionality] Dynamically Reconfig Glacier Peak / Castle Peak FPGA image (full link teardown)',
    '[System][Functionality] Dynamically Reconfig Castle Peak FPGA image (full link teardown)'
  ];
  D.S = {racks:[],loadedAt:null,range:"all",chartType:"pie",panels:[],active:0,phase:"phase1",mode:"live",queries:[],activeQueryKey:'',testResults:{status:"idle",runs:[]},snapshotComparison:null,view:"dashboard",bugList:{status:"idle",items:[]}};
  D.el = function (t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  D.queryKey = function (query) { return [query.orgName, query.project, query.queryId].join('|').toLowerCase(); };
  D.activeQuery = function () {
    var key = D.S.activeQueryKey || D.queryKey(D.CFG);
    return (D.S.queries || []).filter(function (query) { return D.queryKey(query) === key; })[0] || Object.assign({ name: 'Azure DevOps Query' }, D.CFG);
  };
  D.parseQueryUrl = function (value, name) {
    var parsed;
    try { parsed = new URL(String(value || '').trim()); } catch (error) { throw new Error('Enter a valid Azure DevOps Query URL.'); }
    var host = parsed.hostname.toLowerCase(), parts = parsed.pathname.split('/').filter(Boolean), orgName = '', project = '', queryId = '', org = '';
    if (host === 'dev.azure.com') {
      if (parts.length < 5) throw new Error('The Query URL is missing its organization, project, or Query ID.');
      orgName = decodeURIComponent(parts[0]); project = decodeURIComponent(parts[1]);
      if (parts[2].toLowerCase() !== '_queries' || parts[3].toLowerCase() !== 'query') throw new Error('Use an Azure DevOps URL ending in /_queries/query/{Query ID}/.');
      queryId = parts[4]; org = 'https://dev.azure.com/' + encodeURIComponent(orgName);
    } else if (/\.visualstudio\.com$/i.test(host)) {
      if (parts.length < 4) throw new Error('The Query URL is missing its project or Query ID.');
      orgName = host.split('.')[0]; project = decodeURIComponent(parts[0]);
      if (parts[1].toLowerCase() !== '_queries' || parts[2].toLowerCase() !== 'query') throw new Error('Use an Azure DevOps URL ending in /_queries/query/{Query ID}/.');
      queryId = parts[3]; org = parsed.protocol + '//' + parsed.host;
    } else throw new Error('Only dev.azure.com or visualstudio.com Query URLs are supported.');
    if (!/^[0-9a-f-]{36}$/i.test(queryId)) throw new Error('The Azure DevOps Query ID is invalid.');
    return { name: String(name || '').trim() || (project + ' Query ' + queryId.slice(0, 8)), org: org.replace(/\/+$/, ''), orgName: orgName, project: project, queryId: queryId.toLowerCase(),
      queryUrl: org.replace(/\/+$/, '') + '/' + encodeURIComponent(project) + '/_queries/query/' + queryId.toLowerCase() + '/', builtin: false };
  };
  D.loadQueryCatalog = function () {
    var map = {}, list = [];
    D.DEFAULT_QUERIES.forEach(function (query) { map[D.queryKey(query)] = Object.assign({}, query); });
    try {
      var custom = JSON.parse(localStorage.getItem('dvdashQueries') || '[]');
      if (Array.isArray(custom)) custom.forEach(function (query) {
        if (query && query.orgName && query.project && query.queryId) map[D.queryKey(query)] = Object.assign({}, query, { builtin: false });
      });
    } catch (error) { }
    Object.keys(map).forEach(function (key) { list.push(map[key]); });
    D.S.queries = list;
    var fallback = D.queryKey(D.CFG), active = fallback;
    try { active = localStorage.getItem('dvdashActiveQuery') || fallback; } catch (error) { }
    if (!map[active]) active = fallback;
    if (!map[active]) active = D.queryKey(list[0]);
    D.applyQuery(map[active] || list[0], false);
  };
  D.saveQueryCatalog = function () {
    try { localStorage.setItem('dvdashQueries', JSON.stringify((D.S.queries || []).filter(function (query) { return !query.builtin; }))); } catch (error) { }
  };
  D.applyQuery = function (query, persist) {
    if (!query) return;
    ['org', 'orgName', 'project', 'queryId', 'queryUrl'].forEach(function (key) { D.CFG[key] = query[key]; });
    D.S.activeQueryKey = D.queryKey(query);
    if (persist !== false) { try { localStorage.setItem('dvdashActiveQuery', D.S.activeQueryKey); } catch (error) { } }
  };
  D.snapshotStorageKey = function (base) { return base + ':' + encodeURIComponent(D.queryKey(D.CFG)); };
  D.safeFileName = function (value) { return String(value || 'Azure-DevOps-Query').replace(/[\\/:*?"<>|\[\]]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'Azure-DevOps-Query'; };
  D.reportPrefix = function () { return D.safeFileName(D.activeQuery().name); };
  D.svg = function (t, a) { var e = document.createElementNS('http://www.w3.org/2000/svg', t); for (var k in a) e.setAttribute(k, a[k]); return e; };
  D.colorFor = function (s) { return D.STATE_COLORS[s] || '#cbd5e1'; };
  D.outcomeColor = function (s) { return D.OUTCOME_COLORS[s] || '#cbd5e1'; };
  D.orderStates = function (keys) {
    var known = D.STATE_ORDER.filter(function (s) { return keys.indexOf(s) >= 0; });
    return known.concat(keys.filter(function (s) { return D.STATE_ORDER.indexOf(s) < 0; }).sort());
  };
  D.orderOutcomes = function (keys) { return D.OUTCOME_ORDER.filter(function (s) { return keys.indexOf(s) >= 0; }).concat(keys.filter(function (s) { return D.OUTCOME_ORDER.indexOf(s) < 0; }).sort()); };
  D.chip = function (name, count) { var c = D.el('span', 'chip'); c.style.background = D.colorFor(name); c.textContent = count == null ? name : name + ' ' + count; return c; };
  D.typeColor = function (type) { return D.TYPE_COLORS[type] || '#94a3b8'; };
  D.rgba = function (hex, alpha) {
    var value = String(hex || '#94a3b8').replace('#', '');
    if (value.length === 3) value = value.split('').map(function (x) { return x + x; }).join('');
    var n = parseInt(value, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
  };
  D.typeBadge = function (type) {
    var badge = D.el('span', 'type type-badge', type);
    var color = D.typeColor(type);
    badge.style.color = color;
    badge.style.borderColor = D.rgba(color, .55);
    badge.style.background = D.rgba(color, .12);
    return badge;
  };
  D.decorateBlock = function (el, type, state) {
    var typeColor = D.typeColor(type), stateColor = D.colorFor(state);
    el.style.borderLeft = '4px solid ' + typeColor;
    el.style.background = 'linear-gradient(90deg,' + D.rgba(typeColor, .12) + ' 0%,' + D.rgba(stateColor, .08) + ' 58%,rgba(15,26,46,.98) 100%)';
    el.setAttribute('data-work-item-type', type || 'Unknown');
    el.setAttribute('data-state', state || 'Unknown');
    return el;
  };
  D.wiUrl = function (id) { return D.CFG.org + '/' + encodeURIComponent(D.CFG.project) + '/_workitems/edit/' + id; };
  D.fmt = function (iso) { if (!iso) return '-'; var d = new Date(iso); function p(n) { return (n < 10 ? '0' : '') + n; } return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  D.setStatus = function (html, kind) {
    var b = document.getElementById('banner'); if (!b) return;
    clearTimeout(D._statusFadeTimer); clearTimeout(D._statusHideTimer);
    kind = kind || 'info';
    b.className = 'banner ' + kind; b.innerHTML = html;
    b.classList.remove('hide', 'fading');
    if (kind !== 'err') {
      D._statusFadeTimer = setTimeout(function () { b.classList.add('fading'); }, 4500);
      D._statusHideTimer = setTimeout(function () { b.classList.add('hide'); }, 5200);
    }
  };
  D.apiFetch = async function (url, opts) {
    opts = opts || {};
    var headers = {};
    if (opts.headers) for (var k in opts.headers) headers[k] = opts.headers[k];
    var init = { method: opts.method || 'GET', headers: headers };
    var pat = localStorage.getItem('adoDashPat');
    if (extensionContext && extensionContext.token) { init.credentials = 'omit'; headers['Authorization'] = 'Bearer ' + extensionContext.token; }
    else if (D.S.mode === 'proxy') { init.credentials = 'omit'; if (pat) headers['Authorization'] = 'Basic ' + btoa(':' + pat); }
    else { init.credentials = 'include'; }
    if (opts.body) init.body = opts.body;
    var res = await fetch(url, init);
    if (res.status === 401 || res.status === 203 || res.status === 302) throw new Error('AUTH');
    if (!res.ok) {
      var errorText = '';
      try { errorText = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 240); } catch (readError) { }
      throw new Error('HTTP ' + res.status + (errorText ? ': ' + errorText : ''));
    }
    if ((res.headers.get('content-type') || '').indexOf('json') < 0) throw new Error('AUTH');
    if (opts.onHeaders) opts.onHeaders(res.headers);
    return res.json();
  };
  D.normalizeFieldName = function (value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  };
  D.displayFieldValue = function (value) {
    if (value == null || value === '') return '-';
    if (Array.isArray(value)) return value.map(D.displayFieldValue).join(', ');
    if (typeof value === 'object') value = value.displayName || value.name || value.uniqueName || value.mail || JSON.stringify(value);
    return String(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || '-';
  };
  D.cacheRead = function (key, maxAge) {
    try {
      var raw = localStorage.getItem(key), entry = raw ? JSON.parse(raw) : null;
      if (!entry || !entry.savedAt || Date.now() - entry.savedAt > maxAge) return null;
      return entry.value || null;
    } catch (error) { return null; }
  };
  D.cacheWrite = function (key, value) {
    try { localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value: value })); } catch (error) { }
    return value;
  };
  D.discoverMetricFields = async function (base) {
    var map = {}, specs = D.FIELD_SPECS;
    Object.keys(specs).forEach(function (key) { map[key] = specs[key].fallback || null; });
    D.S.metricFieldWarning = '';
    var cacheKey = 'dvdashMetricFields:' + D.queryKey(D.CFG), cached = D.cacheRead(cacheKey, 86400000);
    if (cached && typeof cached === 'object') {
      Object.keys(cached).forEach(function (key) { map[key] = cached[key]; });
      return map;
    }
    try {
      var response = await D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/fields?api-version=6.0');
      var definitions = response.value || [];
      Object.keys(specs).forEach(function (key) {
        var aliases = specs[key].aliases.map(D.normalizeFieldName);
        var match = null;
        for (var i = 0; i < aliases.length && !match; i++) {
          match = definitions.filter(function (field) {
            var name = D.normalizeFieldName(field.name), reference = D.normalizeFieldName(field.referenceName);
            return name === aliases[i] || reference === aliases[i] || reference.slice(-aliases[i].length) === aliases[i];
          })[0] || null;
        }
        if (match && match.referenceName) map[key] = match.referenceName;
      });
      var missing = Object.keys(specs).filter(function (key) { return !map[key]; });
      if (missing.length) D.S.metricFieldWarning = 'Custom fields not found: ' + missing.join(', ');
      D.cacheWrite(cacheKey, map);
    } catch (fieldError) {
      D.S.metricFieldWarning = 'Field discovery failed: ' + String((fieldError && fieldError.message) || fieldError);
    }
    return map;
  };
  D.fieldValue = function (fields, referenceName) {
    if (!referenceName || !fields || fields[referenceName] == null || fields[referenceName] === '') return null;
    return fields[referenceName];
  };
  D.relationWorkItemId = function (relation) {
    var match = /\/workItems\/(\d+)(?:\?|$)/i.exec(relation && relation.url || '');
    return match ? +match[1] : null;
  };
  D.childLinksFromHistory = async function (base, childIdsOf) {
    var caseIds = Object.keys(childIdsOf).filter(function (caseId) { return Object.keys(childIdsOf[caseId] || {}).length; });
    var found = {}, failures = [];
    await D.mapLimit(caseIds, 6, async function (caseId) {
      try {
        var candidates = childIdsOf[caseId], skip = 0, pageSize = 200, updates = [];
        while (true) {
          var response = await D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/workItems/' + caseId + '/updates?$top=' + pageSize + '&$skip=' + skip + '&api-version=7.1');
          var page = response.value || [];
          updates = updates.concat(page);
          if (page.length < pageSize) break;
          skip += page.length;
        }
        updates.sort(function (a, b) { return (+a.rev || 0) - (+b.rev || 0); });
        updates.forEach(function (update) {
          var added = update.relations && update.relations.added || [];
          added.forEach(function (relation) {
            if (relation.rel !== 'System.LinkTypes.Hierarchy-Forward') return;
            var childId = D.relationWorkItemId(relation);
            if (!childId || !candidates[childId]) return;
            (found[caseId] = found[caseId] || {})[childId] = {
              addedAt: update.revisedDate || null,
              addedBy: update.revisedBy && (update.revisedBy.displayName || update.revisedBy.uniqueName) || '',
              revision: update.rev || null
            };
          });
        });
      } catch (error) {
        failures.push({ id: +caseId, error: String(error && error.message || error) });
      }
    });
    return { linksOf: found, failures: failures, inspected: caseIds.length };
  };
  D.runQuery = async function (options) {
    options = options || {};
    var deferBugHistory = !!options.deferBugHistory;
    D.S.bugLinkWarning = ''; D.S.childLinkStats = null;
    var base = D.baseFor();
    var wiql = await D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/wiql/' + D.CFG.queryId + '?api-version=6.0&$top=5000');
    var rels = wiql.workItemRelations || [];
    var ids = [], seen = {};
    rels.forEach(function (r) { [r.source, r.target].forEach(function (x) { if (x && !seen[x.id]) { seen[x.id] = 1; ids.push(x.id); } }); });
    (wiql.workItems || []).forEach(function (w) { if (!seen[w.id]) { seen[w.id] = 1; ids.push(w.id); } });
    var baseFields = ['System.Id', 'System.WorkItemType', 'System.Title', 'System.State', 'System.Tags', 'System.ChangedDate', 'System.CreatedDate', 'System.AssignedTo', 'System.CreatedBy'];
    D.S.metricFields = await D.discoverMetricFields(base);
    var extraFields = Object.keys(D.S.metricFields).map(function (key) { return D.S.metricFields[key]; }).filter(Boolean);
    var fields = baseFields.concat(extraFields.filter(function (field, index, list) { return baseFields.indexOf(field) < 0 && list.indexOf(field) === index; }));
    async function fetchCore(requestFields) {
      var chunks = [];
      for (var i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
      var responses = await D.mapLimit(chunks, 3, function (chunk) {
        return D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/workitemsbatch?api-version=6.0',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk, fields: requestFields }) });
      });
      return responses.reduce(function (result, batch) { return result.concat(batch.value || []); }, []);
    }
    var items = [];
    try {
      items = await fetchCore(fields);
    } catch (metricFieldError) {
      if (fields.length === baseFields.length) throw metricFieldError;
      D.S.metricFieldWarning = 'Custom metric fields were skipped: ' + String((metricFieldError && metricFieldError.message) || metricFieldError);
      fields = baseFields;
      items = await fetchCore(fields);
    }
    var byId = {};
    items.forEach(function (it) { byId[it.id] = it.fields; });
    var relatedIdsOf = {}, relatedFetchIds = [], relatedSeen = {}, linkedIdsOf = {}, linkedMetaOf = {}, linkedRelationsById = {}, linkedFetchIds = [], linkedSeen = {}, deferredBugContext = null;
    try {
      var testCaseIds = items.filter(function (it) {
        return it.fields && it.fields['System.WorkItemType'] === 'Test Case' && !D.excludedCaseReason({ title: it.fields['System.Title'] });
      }).map(function (it) { return it.id; });
      var relationChunks = [];
      for (var j = 0; j < testCaseIds.length; j += 200) relationChunks.push(testCaseIds.slice(j, j + 200));
      var relationBatches = await D.mapLimit(relationChunks, 3, function (chunk) {
        return D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/workitemsbatch?api-version=6.0',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk, '$expand': 'relations', errorPolicy: 'omit' }) });
      });
      relationBatches.forEach(function (relationBatch) { (relationBatch.value || []).forEach(function (it) {
          (it.relations || []).forEach(function (rel) {
            if (rel.rel === 'System.LinkTypes.Related') {
              var relatedId = D.relationWorkItemId(rel);
              if (relatedId && relatedId !== it.id) {
                (relatedIdsOf[it.id] = relatedIdsOf[it.id] || {})[relatedId] = 1;
                if (!relatedSeen[relatedId]) { relatedSeen[relatedId] = 1; relatedFetchIds.push(relatedId); }
              }
              return;
            }
            if (rel.rel !== 'System.LinkTypes.Hierarchy-Forward') return;
            var linkedId = D.relationWorkItemId(rel);
            if (!linkedId) return;
            if (linkedId === it.id) return;
            (linkedIdsOf[it.id] = linkedIdsOf[it.id] || {})[linkedId] = 1;
            if (!linkedSeen[linkedId]) { linkedSeen[linkedId] = 1; linkedFetchIds.push(linkedId); }
          });
        }); });
      var linkedChunks = [];
      for (var k = 0; k < linkedFetchIds.length; k += 200) linkedChunks.push(linkedFetchIds.slice(k, k + 200));
      // Azure DevOps rejects a workitemsbatch body that combines `fields` and
      // `$expand: relations` (ConflictingParametersException). Fetch these
      // independently, then join by work-item ID so Bug validation remains
      // strict without turning the supplemental section into a hard failure.
      var childRelRes = await D.safeBatch(base, linkedFetchIds, { '$expand': 'relations' }), linkedRelationBatches = [{ value: childRelRes.values }];
      // Child targets can live in other projects / process templates where the custom metric fields do not exist;
      // asking for those fields fails the whole batch and used to wipe every Child link. Read base fields only,
      // then add Severity / Priority for Bugs in a separate, optional request.
      var childBaseFields = baseFields.concat(['System.TeamProject']);
      var childFieldRes = await D.safeBatch(base, linkedFetchIds, { fields: childBaseFields }), linkedFieldBatches = [{ value: childFieldRes.values }];
      var childReadErrors = childRelRes.errors.concat(childFieldRes.errors);
      D.S.childLinkStats = { targets: linkedFetchIds.length, unreadable: childFieldRes.errors.map(function (e) { return e.id; }), errors: childReadErrors.slice(0, 5) };
      var childBugIds = [];
      linkedFieldBatches.forEach(function (linkedBatch) { (linkedBatch.value || []).forEach(function (it) {
        if (!it || !it.fields) return;
        if (byId[it.id]) Object.keys(it.fields).forEach(function (k) { if (byId[it.id][k] == null) byId[it.id][k] = it.fields[k]; }); else byId[it.id] = it.fields;
        if (it.fields['System.WorkItemType'] === 'Bug') childBugIds.push(it.id);
      }); });
      var childExtraFields = [D.S.metricFields && D.S.metricFields.severity, D.S.metricFields && D.S.metricFields.priority].filter(Boolean);
      if (childExtraFields.length && childBugIds.length) {
        try {
          var childExtraChunks = [];
          for (var ce = 0; ce < childBugIds.length; ce += 200) childExtraChunks.push(childBugIds.slice(ce, ce + 200));
          var childExtraBatches = await D.mapLimit(childExtraChunks, 3, function (chunk) {
            return D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/workitemsbatch?api-version=6.0',
              { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk, fields: childExtraFields, errorPolicy: 'omit' }) });
          });
          childExtraBatches.forEach(function (batch) { (batch.value || []).forEach(function (it) { if (it && it.fields && byId[it.id]) Object.assign(byId[it.id], it.fields); }); });
        } catch (childExtraError) { /* Severity / Priority are optional */ }
      }
      linkedRelationBatches.forEach(function (linkedBatch) { (linkedBatch.value || []).forEach(function (it) { linkedRelationsById[it.id] = it.relations || []; }); });
      var reciprocalChildIdsOf = {}, parentMismatchCount = 0, unavailableChildCount = 0;
      Object.keys(linkedIdsOf).forEach(function (caseId) {
        Object.keys(linkedIdsOf[caseId]).forEach(function (linkedId) {
          if (!byId[linkedId]) { unavailableChildCount++; return; }
          if (byId[linkedId]['System.WorkItemType'] !== 'Bug') return;
          var parentMatches = (linkedRelationsById[linkedId] || []).some(function (relation) {
            return relation.rel === 'System.LinkTypes.Hierarchy-Reverse' && D.relationWorkItemId(relation) === +caseId;
          });
          if (parentMatches) (reciprocalChildIdsOf[caseId] = reciprocalChildIdsOf[caseId] || {})[linkedId] = 1;
          else parentMismatchCount++;
        });
      });
      if (deferBugHistory) {
        deferredBugContext = { base: base, reciprocalChildIdsOf: reciprocalChildIdsOf, byId: byId,
          unavailableChildCount: unavailableChildCount, parentMismatchCount: parentMismatchCount };
        D.S.bugLinkWarning = 'Bug Child links are validating in the background';
      } else {
        var historyResult = await D.childLinksFromHistory(base, reciprocalChildIdsOf);
        linkedMetaOf = historyResult.linksOf;
        var failedCases = {}, historyMismatchCount = 0;
        historyResult.failures.forEach(function (failure) { failedCases[failure.id] = 1; });
        Object.keys(reciprocalChildIdsOf).forEach(function (caseId) {
          if (failedCases[caseId]) return;
          Object.keys(reciprocalChildIdsOf[caseId]).forEach(function (linkedId) {
            if (!linkedMetaOf[caseId] || !linkedMetaOf[caseId][linkedId]) historyMismatchCount++;
          });
        });
        var warningParts = [];
        if (unavailableChildCount) warningParts.push(unavailableChildCount + ' Child target(s) could not be read');
        if (parentMismatchCount) warningParts.push(parentMismatchCount + ' Bug Child link(s) had no matching Parent back to the same Case');
        if (historyMismatchCount) warningParts.push(historyMismatchCount + ' Bug Child link(s) were missing from Case History');
        if (historyResult.failures.length) warningParts.push('History lookup failed for ' + historyResult.failures.length + ' of ' + historyResult.inspected + ' candidate Case(s)');
        D.S.bugLinkWarning = warningParts.join('; ');
      }
    } catch (bugLinkError) {
      D.S.childLinkStats = Object.assign({}, D.S.childLinkStats || {}, { fatal: String((bugLinkError && bugLinkError.message) || bugLinkError) });
      linkedIdsOf = {};
      linkedMetaOf = {};
      D.S.bugLinkWarning = String((bugLinkError && bugLinkError.message) || bugLinkError);
    }
    // Related links are read separately from the Child pipeline: their targets include Test Cases in other
    // projects / process templates, where the custom metric fields do not exist, which used to fail the whole
    // batch and wipe the Child links too. Use base fields only, then add Severity/Priority for Bugs if available.
    D.S.relatedLinkWarning = '';
    try {
      var relatedTargets = relatedFetchIds.filter(function (rid) { return !byId[rid]; }), relatedChunks = [];
      for (var rc = 0; rc < relatedTargets.length; rc += 200) relatedChunks.push(relatedTargets.slice(rc, rc + 200));
      var relatedBase = ['System.Id', 'System.WorkItemType', 'System.Title', 'System.State', 'System.AssignedTo', 'System.CreatedBy', 'System.CreatedDate', 'System.TeamProject'];
      var relatedBatches = await D.mapLimit(relatedChunks, 3, function (chunk) {
        return D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/workitemsbatch?api-version=6.0',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk, fields: relatedBase, errorPolicy: 'omit' }) });
      });
      var relatedBugIds = [];
      relatedBatches.forEach(function (batch) { (batch.value || []).forEach(function (it) {
        if (!it || !it.fields || byId[it.id]) return;
        if (it.fields['System.WorkItemType'] === 'Bug') { byId[it.id] = it.fields; relatedBugIds.push(it.id); }
      }); });
      var extraFields = [D.S.metricFields && D.S.metricFields.severity, D.S.metricFields && D.S.metricFields.priority].filter(Boolean);
      if (extraFields.length && relatedBugIds.length) {
        try {
          var extraChunks = [];
          for (var ec = 0; ec < relatedBugIds.length; ec += 200) extraChunks.push(relatedBugIds.slice(ec, ec + 200));
          var extraBatches = await D.mapLimit(extraChunks, 3, function (chunk) {
            return D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/workitemsbatch?api-version=6.0',
              { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk, fields: extraFields, errorPolicy: 'omit' }) });
          });
          extraBatches.forEach(function (batch) { (batch.value || []).forEach(function (it) { if (it && it.fields && byId[it.id]) Object.assign(byId[it.id], it.fields); }); });
        } catch (extraError) { D.S.relatedLinkWarning = 'Severity / Priority of Related Bugs could not be read'; }
      }
    } catch (relatedError) {
      D.S.relatedLinkWarning = 'Related links could not be read: ' + String((relatedError && relatedError.message) || relatedError);
    }
    var childrenOf = {}, parentOf = {};
    rels.forEach(function (r) {
      if (r.source && r.target && (!r.rel || r.rel === 'System.LinkTypes.Hierarchy-Forward')) {
        (childrenOf[r.source.id] = childrenOf[r.source.id] || []).push(r.target.id);
        parentOf[r.target.id] = r.source.id;
      }
    });
    function build(id) {
      var f = byId[id] || {};
      var type = f['System.WorkItemType'] || '?';
      return { id: id, type: type, title: f['System.Title'] || ('#' + id), state: f['System.State'] || '?',
        tags: f['System.Tags'] || '', changed: f['System.ChangedDate'] || null,
        assigned: (f['System.AssignedTo'] && f['System.AssignedTo'].displayName) || '',
        metrics: {
          priority: D.fieldValue(f, D.S.metricFields && D.S.metricFields.priority),
          sampleSize: D.fieldValue(f, D.S.metricFields && D.S.metricFields.sampleSize),
          numberOfCycles: D.fieldValue(f, D.S.metricFields && D.S.metricFields.numberOfCycles),
          testDuration: D.fieldValue(f, D.S.metricFields && D.S.metricFields.testDuration)
        },
        suiteFields: {
          scriptType: D.fieldValue(f, D.S.metricFields && D.S.metricFields.scriptType),
          crcSdk: D.fieldValue(f, D.S.metricFields && D.S.metricFields.crcSdk),
          igsOwner: D.fieldValue(f, D.S.metricFields && D.S.metricFields.igsOwner),
          comments: D.fieldValue(f, D.S.metricFields && D.S.metricFields.comments)
        },
        execution: {
          actualStartDate: D.fieldValue(f, D.S.metricFields && D.S.metricFields.actualStartDate),
          actualCompletionDate: D.fieldValue(f, D.S.metricFields && D.S.metricFields.actualCompletionDate),
          estimateStartDate: D.fieldValue(f, D.S.metricFields && D.S.metricFields.estimateStartDate),
          estimateCompletionDate: D.fieldValue(f, D.S.metricFields && D.S.metricFields.estimateCompletionDate)
        },
        bugs: Object.keys(linkedMetaOf[id] || {}).map(function (linkedId) { return +linkedId; }).filter(function (linkedId) {
          return byId[linkedId] && byId[linkedId]['System.WorkItemType'] === 'Bug';
        }).filter(function (linkedId, index, list) { return list.indexOf(linkedId) === index; }).map(function (linkedId) {
          var bug = byId[linkedId] || {}, linkMeta = linkedMetaOf[id][linkedId] || {};
          return Object.assign(D.bugFromFields(linkedId, bug), { linkAddedAt: linkMeta.addedAt || null, linkAddedBy: linkMeta.addedBy || '', linkAddedRevision: linkMeta.revision || null });
        }),
        childBugsRaw: Object.keys(linkedIdsOf[id] || {}).map(function (linkedId) { return +linkedId; }).filter(function (linkedId) {
          return byId[linkedId] && byId[linkedId]['System.WorkItemType'] === 'Bug';
        }).map(function (linkedId) { return D.bugFromFields(linkedId, byId[linkedId]); }),
        relatedBugs: Object.keys(relatedIdsOf[id] || {}).map(function (linkedId) { return +linkedId; }).filter(function (linkedId) {
          return byId[linkedId] && byId[linkedId]['System.WorkItemType'] === 'Bug';
        }).map(function (linkedId) { return D.bugFromFields(linkedId, byId[linkedId]); }),
        children: (childrenOf[id] || []).map(build) };
    }
    var rackIds = ids.filter(function (id) {
      var f = byId[id]; if (!f || f['System.WorkItemType'] !== 'Feature') return false;
      if (!/rack\s*#?\s*\d+/i.test(f['System.Title'] || '')) return false;
      var p = parentOf[id]; return !p || (byId[p] && byId[p]['System.WorkItemType'] === 'Epic');
    });
    var racks = rackIds.map(build);
    racks.forEach(function (r) {
      var m = /rack\s*#?\s*(\d+)/i.exec(r.title);
      r.num = m ? +m[1] : 999;
      r.label = m ? 'Rack ' + m[1] : r.title;
      r.rackFeatureId = r.id;
    });
    racks.sort(function (a, b) { return a.num - b.num; });
    return { racks: racks, count: ids.length, deferredBugContext: deferredBugContext };
  };
  D.bugFromFields = function (linkedId, bug) {
    bug = bug || {};
    return { id: linkedId, title: bug['System.Title'] || ('Bug #' + linkedId), state: bug['System.State'] || '?',
      severity: D.fieldValue(bug, D.S.metricFields && D.S.metricFields.severity), priority: D.fieldValue(bug, D.S.metricFields && D.S.metricFields.priority),
      assignedTo: bug['System.AssignedTo'] ? (bug['System.AssignedTo'].displayName || bug['System.AssignedTo'].uniqueName || String(bug['System.AssignedTo'])) : '',
      createdBy: bug['System.CreatedBy'] ? (bug['System.CreatedBy'].displayName || bug['System.CreatedBy'].uniqueName || String(bug['System.CreatedBy'])) : '',
      created: bug['System.CreatedDate'] || null };
  };
  D.applyBugLinks = function (racks, linkedMetaOf, byId) {
    function visit(node) {
      if (node.type === 'Test Case') {
        node.bugs = Object.keys(linkedMetaOf[node.id] || {}).map(function (linkedId) { return +linkedId; })
          .filter(function (linkedId) { return byId[linkedId] && byId[linkedId]['System.WorkItemType'] === 'Bug'; })
          .filter(function (linkedId, index, list) { return list.indexOf(linkedId) === index; })
          .map(function (linkedId) {
            var bug = byId[linkedId] || {}, linkMeta = linkedMetaOf[node.id][linkedId] || {};
            return Object.assign(D.bugFromFields(linkedId, bug), { linkAddedAt: linkMeta.addedAt || null, linkAddedBy: linkMeta.addedBy || '', linkAddedRevision: linkMeta.revision || null });
          });
      }
      (node.children || []).forEach(visit);
    }
    (racks || []).forEach(visit);
  };
  D.finishDeferredBugValidation = async function (context, racks) {
    if (!context) return;
    try {
      var historyResult = await D.childLinksFromHistory(context.base, context.reciprocalChildIdsOf), linkedMetaOf = historyResult.linksOf;
      var failedCases = {}, historyMismatchCount = 0;
      historyResult.failures.forEach(function (failure) { failedCases[failure.id] = 1; });
      Object.keys(context.reciprocalChildIdsOf).forEach(function (caseId) {
        if (failedCases[caseId]) return;
        Object.keys(context.reciprocalChildIdsOf[caseId]).forEach(function (linkedId) {
          if (!linkedMetaOf[caseId] || !linkedMetaOf[caseId][linkedId]) historyMismatchCount++;
        });
      });
      var warningParts = [];
      if (context.unavailableChildCount) warningParts.push(context.unavailableChildCount + ' Child target(s) could not be read');
      if (context.parentMismatchCount) warningParts.push(context.parentMismatchCount + ' Bug Child link(s) had no matching Parent back to the same Case');
      if (historyMismatchCount) warningParts.push(historyMismatchCount + ' Bug Child link(s) were missing from Case History');
      if (historyResult.failures.length) warningParts.push('History lookup failed for ' + historyResult.failures.length + ' of ' + historyResult.inspected + ' candidate Case(s)');
      D.S.bugLinkWarning = warningParts.join('; ');
      D.applyBugLinks(racks, linkedMetaOf, context.byId);
    } catch (error) {
      D.S.bugLinkWarning = String((error && error.message) || error);
    }
  };
  D.allCases = function (racks) {
    var cases = [];
    (racks || D.phaseRacks()).forEach(function (rack) { cases = cases.concat(D.collect(rack, 'Test Case')); });
    return cases;
  };
  // workitemsbatch that never fails as a whole: a failing chunk is split in halves until the bad IDs are isolated
  // and skipped. Returns { values, errors }.
  D.safeBatch = async function (base, ids, body) {
    var values = [], errors = [], url = base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/workitemsbatch?api-version=6.0';
    async function run(chunk) {
      try {
        var res = await D.apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ ids: chunk, errorPolicy: 'omit' }, body)) });
        (res.value || []).forEach(function (v) { if (v) values.push(v); });
      } catch (error) {
        if (chunk.length > 1) { var mid = Math.ceil(chunk.length / 2); await run(chunk.slice(0, mid)); await run(chunk.slice(mid)); }
        else errors.push({ id: chunk[0], message: String((error && error.message) || error) });
      }
    }
    var chunks = [];
    for (var i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
    await D.mapLimit(chunks, 3, run);
    return { values: values, errors: errors };
  };
  D.mapLimit = async function (items, limit, worker) {
    var results = new Array(items.length), cursor = 0;
    async function run() {
      while (cursor < items.length) {
        var index = cursor++;
        results[index] = await worker(items[index], index);
      }
    }
    var workers = [];
    for (var i = 0; i < Math.min(limit, items.length); i++) workers.push(run());
    await Promise.all(workers);
    return results;
  };
  D.isoDay = function (value) {
    var date = value instanceof Date ? value : new Date(value);
    if (isNaN(date.getTime())) return '';
    return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0') + '-' + String(date.getUTCDate()).padStart(2, '0');
  };
  D.normalizedTitle = function (value) { return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase(); };
  D.testRunUrl = function (runId) {
    return D.CFG.org + '/' + encodeURIComponent(D.CFG.project) + '/_TestManagement/Runs?runId=' + encodeURIComponent(runId) + '&_a=runCharts';
  };
  D.fetchPlanTestPoints = async function (base, plan) {
    var rootSuite = plan && plan.rootSuite && plan.rootSuite.id;
    if (plan == null || plan.id == null || rootSuite == null) return [];
    var url = base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/testplan/Plans/' + encodeURIComponent(plan.id)
      + '/Suites/' + encodeURIComponent(rootSuite) + '/TestPoint?includePointDetails=true&isRecursive=true&api-version=7.1';
    var response = await D.apiFetch(url), values = response.value || [];
    if (values.length) return values;
    var suitesResponse = await D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/testplan/Plans/' + encodeURIComponent(plan.id) + '/suites?asTreeView=true&api-version=7.1');
    var suites = [];
    (function flattenSuite(list) { (list || []).forEach(function (suite) { suites.push(suite); flattenSuite(suite.children || suite.childSuites || []); }); })(suitesResponse.value || []);
    var suitePoints = await D.mapLimit(suites, 4, async function (suite) {
      if (!suite || suite.id == null) return [];
      try {
        var suiteUrl = base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/testplan/Plans/' + encodeURIComponent(plan.id)
          + '/Suites/' + encodeURIComponent(suite.id) + '/TestPoint?includePointDetails=true&api-version=7.1';
        var suiteResponse = await D.apiFetch(suiteUrl);
        return suiteResponse.value || [];
      } catch (error) { return []; }
    });
    return [].concat.apply([], suitePoints);
  };
  // Query Execute Test Points directly by Test Case ID across every plan/suite (Points - Get Points By Query).
  // Avoids scanning every Test Plan in the project, which only sees the first page of plans/points in a large org.
  D.fetchTestPointsByCaseIds = async function (base, caseIds) {
    var ids = caseIds.map(function (id) { return parseInt(id, 10); }).filter(function (id) { return !isNaN(id); });
    var batches = [];
    for (var i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
    var pages = await D.mapLimit(batches, 3, async function (batch) {
      var output = [], skip = 0, top = 1000;
      while (skip < 20000) {
        var response = await D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/test/points?$skip=' + skip + '&$top=' + top + '&api-version=7.1', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pointsFilter: { testcaseIds: batch } })
        });
        var values = response.points || response.value || [];
        output = output.concat(values);
        if (values.length < top) break;
        skip += values.length;
      }
      return output;
    });
    return [].concat.apply([], pages);
  };
  D.testPointCaseId = function (point) {
    var ref = point && (point.testCaseReference || point.testCase || point.testCaseRef) || {};
    return ref.id != null ? String(ref.id) : (point && point.testCaseId != null ? String(point.testCaseId) : '');
  };
  D.testPointResultRecord = function (point) {
    var raw = point && point.results;
    if (raw && !Array.isArray(raw)) return raw;
    var results = Array.isArray(raw) ? raw.slice() : [];
    results.sort(function (a, b) {
      return String(b.lastUpdatedDate || b.completedDate || b.dateCompleted || '').localeCompare(String(a.lastUpdatedDate || a.completedDate || a.dateCompleted || ''))
        || (+b.id || 0) - (+a.id || 0);
    });
    return results[0] || point && point.result || null;
  };
  D.testPointOutcome = function (point) {
    var latest = D.testPointResultRecord(point);
    return String((latest && latest.outcome) || (point && point.outcome) || '').trim();
  };
  D.testPointDate = function (point) {
    var latest = D.testPointResultRecord(point);
    return (point && (point.lastUpdatedDate || point.updatedDate)) || (latest && (latest.lastUpdatedDate || latest.completedDate || latest.dateCompleted || latest.lastResultDetails && latest.lastResultDetails.dateCompleted)) || (point && point.lastResultDetails && point.lastResultDetails.dateCompleted) || '';
  };
  D.testPointUrl = function (point) {
    var planId = point && (point.planId || point.testPlan && point.testPlan.id || point.plan && point.plan.id), suiteId = point && (point.suiteId || point.testSuite && point.testSuite.id || point.suite && point.suite.id), pointId = point && point.id;
    if (planId == null || suiteId == null || pointId == null) return '';
    return D.CFG.org + '/' + encodeURIComponent(D.CFG.project) + '/_testManagement?planId=' + encodeURIComponent(planId) + '&suiteId=' + encodeURIComponent(suiteId) + '&pointId=' + encodeURIComponent(pointId);
  };
  D.loadTestResults = async function (base, cases) {
    var planMap = {}, planDetails = [], planError = '';
    try {
      var planResponse = await D.apiFetch(base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/testplan/plans?filterActivePlans=false&api-version=7.1');
      planDetails = planResponse.value || [];
      planDetails.forEach(function (plan) { planMap[String(plan.id)] = plan.name || ('Plan ' + plan.id); });
    } catch (planLoadError) { planError = String((planLoadError && planLoadError.message) || planLoadError); }
    var pointSets = [], pointSource = 'case-id query';
    try {
      var byCasePoints = await D.fetchTestPointsByCaseIds(base, cases.map(function (testCase) { return testCase.id; }));
      pointSets = [{ plan: null, points: byCasePoints }];
    } catch (pointQueryError) {
      pointSource = 'plan scan (case-id query failed: ' + String((pointQueryError && pointQueryError.message) || pointQueryError) + ')';
      pointSets = await D.mapLimit(planDetails, 3, async function (plan) {
        try { return { plan: plan, points: await D.fetchPlanTestPoints(base, plan) }; }
        catch (error) { return { plan: plan, points: [], error: String((error && error.message) || error) }; }
      });
    }
    var byId = {}, byTitle = {}, pointMatches = 0, pointErrors = [], matchedCaseIds = {};
    cases.forEach(function (testCase) {
      byId[String(testCase.id)] = testCase;
      var key = D.normalizedTitle(testCase.title);
      (byTitle[key] = byTitle[key] || []).push(testCase);
      testCase.latestTestPoint = null;
    });
    pointSets.forEach(function (set) {
      if (set.error) pointErrors.push((set.plan && set.plan.name || 'Plan ' + (set.plan && set.plan.id)) + ': ' + set.error);
      (set.points || []).forEach(function (point) {
        var ref = point.testCaseReference || point.testCase || point.testCaseRef || {}, caseId = D.testPointCaseId(point);
        var testCase = byId[caseId] || null;
        if (!testCase) {
          var title = ref.name || point.testCaseTitle || point.title || '', matches = byTitle[D.normalizedTitle(title)] || [];
          if (matches.length === 1) testCase = matches[0];
        }
        if (!testCase) return;
        var planRef = set.plan || point.testPlan || point.plan || {}, planId = planRef.id != null ? String(planRef.id) : '';
        var planName = planRef.name || planMap[planId] || (planId ? 'Plan ' + planId : 'Test Plan');
        var mapped = { id: point.id, outcome: D.testPointOutcome(point) || 'Unspecified', state: point.state || '', lastUpdatedDate: D.testPointDate(point), planId: planId, planName: planName, suiteId: point.suiteId || point.testSuite && point.testSuite.id || point.suite && point.suite.id || '', url: D.testPointUrl(Object.assign({}, point, { planId: planId })),
          runId: point.lastTestRun && point.lastTestRun.id && String(point.lastTestRun.id) !== '0' ? String(point.lastTestRun.id) : (point.results && point.results.lastTestRunId ? String(point.results.lastTestRunId) : '') };
        var current = testCase.latestTestPoint;
        if (!current || String(mapped.lastUpdatedDate || '') > String(current.lastUpdatedDate || '') || (String(mapped.lastUpdatedDate || '') === String(current.lastUpdatedDate || '') && (+mapped.id || 0) > (+current.id || 0))) testCase.latestTestPoint = mapped;
        if (!matchedCaseIds[testCase.id]) { matchedCaseIds[testCase.id] = true; pointMatches++; }
      });
    });
    D.S.testResults = {
      status: 'ok', source: 'Azure DevOps Test Plans Test Points (Execute)',
      testPlans: Object.keys(planMap).map(function (id) { return { id: id, name: planMap[id] }; }), testPlanWarning: planError,
      pointMatches: pointMatches, pointErrors: pointErrors, pointSource: pointSource, summary: D.testResultSummary(cases), loadedAt: new Date().toISOString()
    };
  };
  D.isFailedTestOutcome = function (outcome) { return /^(failed|blocked|aborted|error|timeout)$/i.test(String(outcome || '').trim()); };
  D.testResultSummary = function (cases) {
    var summary = { cases: cases.length, matched: 0, passed: 0, failed: 0, blocked: 0, notApplicable: 0, active: 0, other: 0, noResult: 0, denominator: 0 };
    cases.forEach(function (testCase) {
      var result = D.caseOutcome(testCase);
      if (result) summary.matched++;
      var key = D.resultOutcomeKey(result && result.outcome);
      if (key === 'Passed') summary.passed++;
      else if (key === 'Failed') summary.failed++;
      else if (key === 'Blocked') summary.blocked++;
      else if (key === 'Not Applicable') summary.notApplicable++;
      else summary.active++;
    });
    summary.denominator = summary.cases;
    summary.passRate = D.rate(summary.passed, summary.denominator);
    summary.failRate = D.rate(summary.failed, summary.denominator);
    return summary;
  };
  D.loadSupplementalData = async function (base, cases) {
    D.S.testResults = { status: 'loading' };
    await D.loadTestResults(base, cases).catch(function (error) {
      cases.forEach(function (testCase) { testCase.latestTestPoint = null; });
      D.S.testResults = { status: 'error', error: String((error && error.message) || error), source: 'Azure DevOps Test Plans Test Points (Execute)' };
    });
  };
  D.collect = function (node, type, out) { out = out || []; if (node.type === type) out.push(node); (node.children || []).forEach(function (c) { D.collect(c, type, out); }); return out; };
  D.phaseLabel = function (phase) { return phase === 'phase2' ? 'Phase 2' : 'Phase 1'; };
  D.phaseFileLabel = function () { return D.S.phase === 'phase2' ? 'Phase-2' : 'Phase-1'; };
  D.tagTokens = function (tags) { return String(tags || '').split(/[;,]/).map(function (tag) { return String(tag || '').trim().toLowerCase().replace(/[\s_-]+/g, ''); }).filter(Boolean); };
  D.phaseFromTags = function (tags) {
    var tokens = D.tagTokens(tags), hasPhase1 = tokens.indexOf('c4143scaletestphase1') >= 0, hasPhase2 = tokens.indexOf('c4143scaletestphase2') >= 0;
    return hasPhase1 === hasPhase2 ? '' : (hasPhase2 ? 'phase2' : 'phase1');
  };
  D.casePhase = function (testCase) {
    return D.phaseFromTags(testCase && testCase.tags);
  };
  D.rackNumber = function (rack) {
    var number = rack && rack.num;
    if (+number >= 1 && +number <= 5) return +number;
    var match = /rack\s*#?\s*0?([1-5])\b/i.exec(String(rack && (rack.label || rack.title) || ''));
    return match ? +match[1] : 0;
  };
  D.placementMatch = function (testCase) {
    var phase = D.casePhase(testCase);
    var expectedPhaseTag = phase ? ('C4143_ScaleTest_' + (phase === 'phase2' ? 'Phase2' : 'Phase1')) : 'C4143_ScaleTest_Phase1 or C4143_ScaleTest_Phase2';
    if (!phase) return { inPlacement: false, phase: '', reason: 'PHASE TAG MISSING OR CONFLICT', expected: expectedPhaseTag };
    return { inPlacement: true, phase: phase, reason: 'PLACED', expected: expectedPhaseTag };
  };
  D.excludedCaseReason = function (testCase) {
    var actual = D.exclusionTitleKey(testCase && testCase.title);
    return D.EXCLUDED_CASE_TITLES.some(function (title) { return D.exclusionTitleKey(title) === actual; }) ? 'EXCLUDED BY CONFIGURED SCOPE' : '';
  };
  D.exclusionTitleKey = function (value) {
    var text = String(value || '');
    if (text.normalize) text = text.normalize('NFKC');
    return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  };
  D.caseIsIncluded = function (testCase, placement) {
    placement = placement || D.placementMatch(testCase);
    return placement.inPlacement && !D.excludedCaseReason(testCase);
  };
  D.filterNodeForPhase = function (node, phase, keepRoot) {
    if (!node) return null;
    if (node.type === 'Test Case') { var placement = D.placementMatch(node); return D.caseIsIncluded(node, placement) && placement.phase === phase ? node : null; }
    var children = (node.children || []).map(function (child) { return D.filterNodeForPhase(child, phase, false); }).filter(Boolean);
    if (!keepRoot && !children.length) return null;
    var clone = Object.assign({}, node); clone.children = children; return clone;
  };
  D.phaseRacks = function (phase) {
    phase = phase || D.S.phase || 'phase1';
    return (D.S.racks || []).map(function (rack) { return D.filterNodeForPhase(rack, phase, true); }).filter(function (rack) {
      return rack && D.collect(rack, 'Test Case').length > 0;
    });
  };
  D.phaseCounts = function () {
    var counts = { phase1: 0, phase2: 0 };
    (D.S.racks || []).forEach(function (rack) { D.collect(rack, 'Test Case').forEach(function (testCase) { var placement = D.placementMatch(testCase); if (D.caseIsIncluded(testCase, placement)) counts[placement.phase]++; }); });
    return counts;
  };
  D.rackConsistency = function () {
    var totals = { phase1: {}, phase2: {} }, expectedRacks = [1, 2, 3, 4, 5];
    ['phase1', 'phase2'].forEach(function (phase) {
      (D.S.racks || []).forEach(function (rawRack) {
        var rackNumber = D.rackNumber(rawRack);
        if (expectedRacks.indexOf(rackNumber) < 0) return;
        var filteredRack = D.filterNodeForPhase(rawRack, phase, true);
        var count = filteredRack ? D.collect(filteredRack, 'Test Case').length : 0;
        totals[phase][rackNumber] = (totals[phase][rackNumber] || 0) + count;
      });
    });
    var rows = expectedRacks.map(function (rackNumber) {
      return { rack: rackNumber, phase1: totals.phase1[rackNumber] || 0, phase2: totals.phase2[rackNumber] || 0 };
    });
    var values = [];
    rows.forEach(function (row) { values.push(row.phase1, row.phase2); });
    var baseline = values.length ? values[0] : 0;
    return { rows: rows, baseline: baseline, allEqual: baseline > 0 && values.every(function (value) { return value === baseline; }) };
  };
  D.additionalTitleReview = function (phase, rack) {
    phase = phase || D.S.phase || 'phase1';
    var reference = {};
    D.CASE_TITLE_REFERENCE.forEach(function (title) { reference[title] = 1; });
    var racks = rack ? [rack] : D.phaseRacks(phase);
    return racks.map(function (currentRack) {
      var cases = D.collect(currentRack, 'Test Case');
      return {
        rack: currentRack,
        total: cases.length,
        exceedsReference: cases.length > D.CASE_TITLE_REFERENCE.length,
        additional: cases.length > D.CASE_TITLE_REFERENCE.length ? cases.filter(function (testCase) { return !reference[testCase.title]; }) : []
      };
    });
  };
  D.scopeStats = function (phase, rack) {
    phase = phase || D.S.phase || 'phase1';
    var included = [], excluded = [];
    (D.S.racks || []).forEach(function (rawRack) {
      if (rack && String(rawRack.id || rawRack.label) !== String(rack.id || rack.label)) return;
      D.collect(rawRack, 'Test Case').forEach(function (testCase) {
        var placement = D.placementMatch(testCase), exclusionReason = D.excludedCaseReason(testCase);
        if (placement.phase && placement.phase !== phase) return;
        var match = placement.inPlacement && !exclusionReason ? { inScope: true, reason: 'INCLUDED' } : { inScope: false, reason: exclusionReason || placement.reason, expectedTitle: exclusionReason || placement.expected }, entry = { testCase: testCase, rack: rawRack, match: match, placement: placement };
        (match.inScope ? included : excluded).push(entry);
      });
    });
    return {
      included: included, excluded: excluded,
      phaseTagErrors: excluded.filter(function (entry) { return entry.placement && !entry.placement.inPlacement; }),
      configuredExclusions: excluded.filter(function (entry) { return entry.match.reason === 'EXCLUDED BY CONFIGURED SCOPE'; })
    };
  };
  D.allScopedCases = function () {
    var seen = {}, output = [];
    ['phase1', 'phase2'].forEach(function (phase) {
      D.allCases(D.phaseRacks(phase)).forEach(function (testCase) {
        var key = String(testCase.id); if (seen[key]) return; seen[key] = 1; output.push(testCase);
      });
    });
    return output;
  };
  D.phaseComparison = function (comparison, phase) {
    comparison = comparison || { status: 'first', previousAt: null, currentAt: D.S.loadedAt, added: [], removed: [], stateChanged: [], updatedThisWeek: [] };
    phase = phase || D.S.phase || 'phase1';
    function matches(item) { return (item && item.phase) ? item.phase === phase : phase === 'phase1'; }
    return {
      status: comparison.status, previousAt: comparison.previousAt, currentAt: comparison.currentAt,
      added: (comparison.added || []).filter(matches), removed: (comparison.removed || []).filter(matches),
      stateChanged: (comparison.stateChanged || []).filter(matches), updatedThisWeek: (comparison.updatedThisWeek || []).filter(matches)
    };
  };
  D.inRange = function (c) { var v = D.S.range; if (v === 'all') return true; if (!c.changed) return false; return (Date.now() - new Date(c.changed).getTime()) <= parseInt(v, 10) * 86400000; };
  D.countStates = function (cases) { var m = {}; cases.forEach(function (c) { m[c.state] = (m[c.state] || 0) + 1; }); return m; };
  D.sum = function (m) { var t = 0; for (var k in m) t += m[k]; return t; };
  D.uniqueBugs = function (cases) {
    var seen = {}, bugs = [];
    cases.forEach(function (c) { (c.bugs || []).forEach(function (bug) { if (!seen[bug.id]) { seen[bug.id] = 1; bugs.push(bug); } }); });
    return bugs;
  };
  D.bugInventory = function (racks) {
    var grouped = {}, entries = [];
    (racks || []).forEach(function (rack) {
      var rackKey = String(rack.id || rack.label || 'Rack');
      D.collect(rack, 'Test Case').forEach(function (testCase) {
        (testCase.bugs || []).forEach(function (bug) {
          var bugKey = String(bug.id || ''); if (!bugKey) return;
          if (!grouped[bugKey]) {
            grouped[bugKey] = { bug: bug, cases: [], caseIds: {}, racks: [], racksByKey: {}, links: [], linkKeys: {} };
            entries.push(grouped[bugKey]);
          }
          var entry = grouped[bugKey];
          if (!entry.caseIds[testCase.id]) { entry.caseIds[testCase.id] = 1; entry.cases.push(testCase); }
          if (!entry.racksByKey[rackKey]) {
            entry.racksByKey[rackKey] = { rack: rack, cases: [], caseIds: {} };
            entry.racks.push(entry.racksByKey[rackKey]);
          }
          var rackEntry = entry.racksByKey[rackKey];
          if (!rackEntry.caseIds[testCase.id]) { rackEntry.caseIds[testCase.id] = 1; rackEntry.cases.push(testCase); }
          var linkKey = rackKey + '|' + testCase.id;
          if (!entry.linkKeys[linkKey]) {
            entry.linkKeys[linkKey] = 1;
            var link = { rack: rack, testCase: testCase, bug: bug, addedAt: bug.linkAddedAt || null, addedBy: bug.linkAddedBy || '', revision: bug.linkAddedRevision || null };
            entry.links.push(link);
            (rackEntry.links = rackEntry.links || []).push(link);
          }
        });
      });
    });
    entries.sort(function (a, b) { return (+a.bug.id || 0) - (+b.bug.id || 0) || String(a.bug.id).localeCompare(String(b.bug.id)); });
    return entries;
  };
  D.bugEntriesForRack = function (inventory, rack) {
    var rackKey = String(rack && (rack.id || rack.label) || '');
    return (inventory || []).filter(function (entry) { return !!entry.racksByKey[rackKey]; });
  };
  D.inventoryBugView = function (entry) {
    return Object.assign({}, entry.bug, {
      rackOnly: entry.racks.length === 1,
      rackLabels: entry.racks.map(function (rackEntry) { return rackEntry.rack.label; }),
      linkAddedAt: null,
      linkAddedBy: ''
    });
  };
  D.percent = function (value) {
    var percentage = Math.min(100, Math.max(0, Number(value) || 0));
    var rounded = Math.round(percentage * 10) / 10;
    return (rounded % 1 ? rounded.toFixed(1) : rounded.toFixed(0)) + '%';
  };
  D.rate = function (count, total) {
    return !count || !total ? '0%' : D.percent(count * 100 / total);
  };
  D.outcomeValue = function (count, rate) {
    return rate || '0%';
  };
  D.outcomeSummary = function (cases) {
    var summary = { total: cases.length, pass: 0, fail: 0, inProgress: 0 };
    cases.forEach(function (c) {
      var state = String(c.state || '').trim().toLowerCase();
      if (state === 'closed') summary.pass++;
      else if (state === 'blocked') summary.fail++;
      else if (state === 'in progress') summary.inProgress++;
    });
    summary.passRate = D.rate(summary.pass, summary.total);
    summary.failRate = D.rate(summary.fail, summary.total);
    return summary;
  };
  D.resultOutcomeKey = function (outcome) {
    var value = String(outcome || '').trim().toLowerCase();
    if (value === 'passed' || value === 'pass') return 'Passed';
    if (value === 'failed' || value === 'fail') return 'Failed';
    if (value === 'blocked' || value === 'block') return 'Blocked';
    if (value === 'not applicable' || value === 'notapplicable' || value === 'n/a' || value === 'na') return 'Not Applicable';
    return 'Active';
  };
  D.caseOutcome = function (testCase) { return testCase && testCase.latestTestPoint || null; };
  D.resultOutcomeCounts = function (cases) {
    var counts = { Passed: 0, Failed: 0, Blocked: 0, 'Not Applicable': 0, Active: 0 };
    cases.forEach(function (testCase) { var outcome = D.caseOutcome(testCase); counts[D.resultOutcomeKey(outcome && outcome.outcome)]++; });
    return counts;
  };
  D.updateProgress = function (cases) {
    var counts = D.resultOutcomeCounts(cases), total = cases.length, notUpdated = counts.Active, updated = total - notUpdated;
    return { total: total, updated: updated, notUpdated: notUpdated, rate: total ? D.percent(updated * 100 / total) : '0%' };
  };
  D.resultOutcomeSummary = function (cases) {
    var counts = D.resultOutcomeCounts(cases), denominator = cases.length;
    return { counts: counts, passed: counts.Passed, failed: counts.Failed, denominator: denominator,
      passRate: D.rate(counts.Passed, denominator), failRate: D.rate(counts.Failed, denominator) };
  };
  D.hasMetric = function (value) {
    return value != null && String(value).trim() !== '';
  };
  D.priorityLevel = function (value) {
    var match = /(?:^|\D)([1-4])(?:\D|$)/.exec(String(value == null ? '' : value));
    return match ? +match[1] : null;
  };
  D.severityInfo = function (value) {
    var level = D.priorityLevel(value);
    var labels = { 1: '1 - Critical', 2: '2 - High', 3: '3 - Medium', 4: '4 - Low' };
    return { level: level, label: labels[level] || (D.hasMetric(value) ? String(value) : 'Unknown') };
  };
  D.metricBadge = function (label, value, color) {
    var badge = D.el('span', 'metric-badge', label + ': ' + value);
    badge.style.color = color; badge.style.borderColor = D.rgba(color, .55); badge.style.background = D.rgba(color, .11);
    return badge;
  };
  D.caseLinks = function (cases) {
    var wrap = D.el('span', 'case-links');
    cases.forEach(function (testCase, index) {
      if (index) wrap.appendChild(document.createTextNode(', '));
      var link = D.el('a', 'caseid', '#' + testCase.id); link.href = D.wiUrl(testCase.id); link.target = '_blank'; link.rel = 'noopener';
      link.title = testCase.title; wrap.appendChild(link);
    });
    return wrap;
  };
  D.itemLinks = function (items, kind) {
    var wrap = D.el('div', 'hbar-links');
    items.forEach(function (item) {
      if (kind === 'bug') wrap.appendChild(D.bugLink(item));
      else {
        var link = D.el('a', 'caseid', '#' + item.id);
        link.href = D.wiUrl(item.id); link.target = '_blank'; link.rel = 'noopener'; link.title = item.title || ('Test Case #' + item.id);
        wrap.appendChild(link);
      }
    });
    return wrap;
  };
  D.idDropdown = function (items, kind) {
    if (!items.length) return null;
    var details = D.el('details', 'hbar-details');
    details.appendChild(D.el('summary', null, (kind === 'bug' ? 'Bug IDs' : 'Case IDs') + ' (' + items.length + ')'));
    details.appendChild(D.itemLinks(items, kind));
    return details;
  };
  D.countLabel = function (count, noun) {
    return count + ' ' + noun + (count === 1 ? '' : 's');
  };
  D.horizontalBarChart = function (title, rows, emptyText) {
    var section = D.el('section', 'metric-section');
    section.appendChild(D.el('h4', null, title));
    if (!rows.length) {
      section.appendChild(D.el('div', 'empty', emptyText || 'No data available'));
      return section;
    }
    var list = D.el('div', 'hbar-list');
    rows.forEach(function (row) {
      var item = D.el('div', 'hbar-row' + (row.total ? ' total' : ''));
      if (row.dataRack) item.setAttribute('data-bug-rack', row.dataRack);
      if (row.dataCount != null) item.setAttribute('data-bug-count', row.dataCount);
      var head = D.el('div', 'hbar-head');
      head.appendChild(D.el('span', 'hbar-label', row.label));
      head.appendChild(D.el('span', 'hbar-value', row.valueText));
      item.appendChild(head);
      var track = D.el('div', 'hbar-track'), fill = D.el('div', 'hbar-fill');
      var width = Math.max(0, Math.min(100, +row.percent || 0));
      fill.style.width = width + '%'; fill.style.background = row.color || '#38bdf8';
      if (width > 0 && width < 1) fill.style.minWidth = '3px';
      track.setAttribute('role', 'img');
      track.setAttribute('aria-label', row.label + ': ' + row.valueText);
      track.appendChild(fill); item.appendChild(track);
      var dropdown = D.idDropdown(row.items || [], row.kind || 'case');
      if (dropdown) item.appendChild(dropdown);
      list.appendChild(item);
    });
    section.appendChild(list); return section;
  };
  D.priorityCompletionChart = function (cases) {
    var groups = { 1: [], 2: [], 3: [], 4: [], unknown: [] };
    cases.forEach(function (testCase) {
      var level = D.priorityLevel(testCase.metrics && testCase.metrics.priority);
      (level ? groups[level] : groups.unknown).push(testCase);
    });
    if (!cases.length) return D.horizontalBarChart('Case Priority completion', [], 'No Test Cases in the selected time range');
    var rows = [], totalClosed = 0;
    [1, 2, 3, 4].forEach(function (key) {
      var list = groups[key];
      var closed = list.filter(function (testCase) { return String(testCase.state || '').toLowerCase() === 'closed'; }).length;
      totalClosed += closed;
      rows.push({ label: 'P' + key, valueText: list.length ? (closed + ' / ' + list.length + ' Closed · ' + D.rate(closed, list.length)) : '0 cases', percent: list.length ? closed * 100 / list.length : 0, items: list, color: '#2dd4bf' });
    });
    if (groups.unknown.length) {
      var unknownClosed = groups.unknown.filter(function (testCase) { return String(testCase.state || '').toLowerCase() === 'closed'; }).length;
      totalClosed += unknownClosed;
      rows.push({ label: 'Not set', valueText: unknownClosed + ' / ' + groups.unknown.length + ' Closed · ' + D.rate(unknownClosed, groups.unknown.length), percent: unknownClosed * 100 / groups.unknown.length, items: groups.unknown, color: '#94a3b8' });
    }
    rows.push({ label: 'All priorities', valueText: totalClosed + ' / ' + cases.length + ' Closed · ' + D.rate(totalClosed, cases.length), percent: totalClosed * 100 / cases.length, items: cases, color: '#38bdf8', total: true });
    return D.horizontalBarChart('Case Priority completion', rows);
  };
  D.numericRank = function (value) {
    var match = /-?\d+(?:\.\d+)?/.exec(String(value == null ? '' : value).replace(/,/g, ''));
    return match ? +match[0] : -Infinity;
  };
  D.durationRank = function (value) {
    if (typeof value === 'number') return value;
    var text = String(value == null ? '' : value).toLowerCase(), total = 0, foundUnit = false;
    var re = /(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)\b/g, match;
    while ((match = re.exec(text))) {
      foundUnit = true;
      var n = +match[1], unit = match[2];
      if (/^(d|day)/.test(unit)) total += n * 86400;
      else if (/^(h|hr|hour)/.test(unit)) total += n * 3600;
      else if (/^(m|min|minute)/.test(unit)) total += n * 60;
      else total += n;
    }
    return foundUnit ? total : D.numericRank(value);
  };
  D.metricInventoryChart = function (cases, key, label, ranker, color, showCoverage) {
    var groups = {};
    cases.forEach(function (testCase) {
      var value = testCase.metrics && testCase.metrics[key]; if (!D.hasMetric(value)) return;
      var text = String(value).trim();
      (groups[text] = groups[text] || []).push(testCase);
    });
    var keys = Object.keys(groups).sort(function (a, b) {
      var delta = ranker(b) - ranker(a); return delta || a.localeCompare(b);
    });
    var total = keys.reduce(function (sum, keyName) { return sum + groups[keyName].length; }, 0);
    var rows = keys.map(function (keyName) {
      var count = groups[keyName].length, share = total ? count * 100 / total : 0;
      return { label: keyName, valueText: D.countLabel(count, 'case') + ' · ' + D.percent(share), percent: share, items: groups[keyName], color: color };
    });
    var title = showCoverage
      ? label + ' (' + total + ' set / ' + (cases.length - total) + ' empty · ' + cases.length + ' total)'
      : label + ' (' + total + ' cases)';
    return D.horizontalBarChart(title, rows, 'No ' + label + ' values found');
  };
  D.metricInventoryPanel = function (cases) {
    return D.metricInventoryChart(cases, 'numberOfCycles', 'Number_of_cycles', D.numericRank, '#a78bfa', true);
  };
  D.bugPrioritySeverityChart = function (bugs, priorityKey) {
    var priorityBugs = bugs.filter(function (bug) {
      var level = D.priorityLevel(bug.priority);
      return priorityKey === 'unknown' ? !level : level === priorityKey;
    });
    var groups = { 1: [], 2: [], 3: [], 4: [], unknown: [] };
    priorityBugs.forEach(function (bug) {
      var level = D.severityInfo(bug.severity).level;
      (level ? groups[level] : groups.unknown).push(bug);
    });
    var severityLabels = { 1: '1 - Critical', 2: '2 - High', 3: '3 - Medium', 4: '4 - Low' };
    var severityColors = { 1: '#fb7185', 2: '#fb923c', 3: '#fbbf24', 4: '#60a5fa', unknown: '#94a3b8' };
    var rows = [];
    [1, 2, 3, 4, 'unknown'].forEach(function (key) {
      var list = groups[key]; if (!list.length && key === 'unknown') return;
      var share = priorityBugs.length ? list.length * 100 / priorityBugs.length : 0;
      rows.push({
        label: key === 'unknown' ? 'Severity not set' : severityLabels[key],
        valueText: D.countLabel(list.length, 'bug') + ' · ' + D.percent(share),
        percent: share,
        items: list,
        kind: 'bug',
        color: severityColors[key]
      });
    });
    var title = priorityKey === 'unknown' ? 'Priority not set' : 'Priority P' + priorityKey;
    return D.horizontalBarChart(title + ' (' + D.countLabel(priorityBugs.length, 'bug') + ')', rows);
  };
  D.bugRackStats = function (inventory, racks) {
    var wrap = D.el('div', 'bug-rack-stats');
    var rackOnlyCount = inventory.filter(function (entry) { return entry.racks.length === 1; }).length;
    var sharedCount = inventory.length - rackOnlyCount;
    wrap.appendChild(D.el('div', 'metric-total', 'Overview unique Bugs: ' + inventory.length + ' · Rack-only: ' + rackOnlyCount + ' · Shared across Racks: ' + sharedCount));
    wrap.appendChild(D.el('div', 'small bug-highlight-note', 'Gold highlight = this Bug is linked from Test Cases in only one Rack. Rack totals include shared Bug IDs in every Rack where they occur.'));
    var rows = (racks || []).map(function (rack) {
      var entries = D.bugEntriesForRack(inventory, rack);
      var rackOnly = entries.filter(function (entry) { return entry.racks.length === 1; }).length;
      var bugs = entries.map(D.inventoryBugView);
      return {
        label: rack.label,
        valueText: entries.length + ' unique Bugs · ' + rackOnly + ' Rack-only · ' + (entries.length - rackOnly) + ' shared',
        percent: inventory.length ? entries.length * 100 / inventory.length : 0,
        items: bugs,
        kind: 'bug',
        color: rackOnly ? '#facc15' : '#38bdf8',
        dataRack: rack.label,
        dataCount: entries.length
      };
    });
    wrap.appendChild(D.horizontalBarChart('Bug distribution by Rack — expandable Bug IDs', rows, 'No verified Child Bugs found yet'));
    return wrap;
  };
  D.bugSourceLinks = function (entry, selectedRacks) {
    var wrap = D.el('div', 'bug-source-list');
    (entry.links || []).filter(function (link) {
      return selectedRacks[String(link.rack.id || link.rack.label)];
    }).forEach(function (link) {
      var row = D.el('div', 'bug-source-row');
      row.appendChild(D.el('span', 'bug-rack-chip' + (entry.racks.length === 1 ? ' rack-only' : ''), link.rack.label));
      var caseLink = D.el('a', 'caseid', 'Case #' + link.testCase.id);
      caseLink.href = D.wiUrl(link.testCase.id); caseLink.target = '_blank'; caseLink.rel = 'noopener'; caseLink.title = link.testCase.title;
      row.appendChild(caseLink);
      var metadata = 'Child ↔ Parent ↔ History matched';
      if (link.addedAt) metadata += ' · Added ' + D.fmt(link.addedAt);
      if (link.addedBy) metadata += ' by ' + link.addedBy;
      row.appendChild(D.el('span', 'bug-source-meta', metadata));
      wrap.appendChild(row);
    });
    return wrap;
  };
  D.bugStats = function (cases, inventory) {
    var bugs = inventory ? inventory.map(function (entry) { return entry.bug; }) : D.uniqueBugs(cases), wrap = D.el('div');
    wrap.appendChild(D.el('div', 'metric-total', 'Total unique Bugs: ' + bugs.length));
    var allBugIds = D.idDropdown(bugs, 'bug'); if (allBugIds) wrap.appendChild(allBugIds);
    wrap.appendChild(D.el('div', 'small', 'Severity percentages are calculated within each Bug Priority.'));
    var grid = D.el('div', 'metric-grid bug-priority-grid');
    [1, 2, 3, 4].forEach(function (priority) { grid.appendChild(D.bugPrioritySeverityChart(bugs, priority)); });
    if (bugs.some(function (bug) { return !D.priorityLevel(bug.priority); })) grid.appendChild(D.bugPrioritySeverityChart(bugs, 'unknown'));
    wrap.appendChild(grid); return wrap;
  };
  D.arcPath = function (cx, cy, R, r, a0, a1) {
    var x0 = cx + R * Math.cos(a0), y0 = cy + R * Math.sin(a0);
    var x1 = cx + R * Math.cos(a1), y1 = cy + R * Math.sin(a1);
    var x2 = cx + r * Math.cos(a1), y2 = cy + r * Math.sin(a1);
    var x3 = cx + r * Math.cos(a0), y3 = cy + r * Math.sin(a0);
    var lg = (a1 - a0) > Math.PI ? 1 : 0;
    return 'M' + x0 + ' ' + y0 + ' A' + R + ' ' + R + ' 0 ' + lg + ' 1 ' + x1 + ' ' + y1 +
      ' L' + x2 + ' ' + y2 + ' A' + r + ' ' + r + ' 0 ' + lg + ' 0 ' + x3 + ' ' + y3 + ' Z';
  };
  D.pie = function (counts, orderFn, colorFn, unitLabel) {
    orderFn = orderFn || D.orderStates; colorFn = colorFn || D.colorFor;
    var size = 300, keys = orderFn(Object.keys(counts)).filter(function (k) { return +counts[k] > 0; }), total = D.sum(counts);
    var s = D.svg('svg', { viewBox: '0 0 ' + size + ' ' + size, width: '100%', height: '100%', preserveAspectRatio: 'xMidYMid meet' });
    var cx = size / 2, cy = size / 2, R = size / 2 - 10, r = R * 0.58;
    if (!total) {
      s.appendChild(D.svg('circle', { cx: cx, cy: cy, r: R, fill: '#16243d' }));
      var t0 = D.svg('text', { x: cx, y: cy + 5, fill: '#8fa3c0', 'text-anchor': 'middle', 'font-size': '14' }); t0.textContent = 'No data in range'; s.appendChild(t0);
      return s;
    }
    if (keys.length === 1) {
      s.appendChild(D.svg('circle', { cx: cx, cy: cy, r: R, fill: colorFn(keys[0]), 'data-status': keys[0] }));
      s.appendChild(D.svg('circle', { cx: cx, cy: cy, r: r, fill: '#111d33' }));
      var tt = D.svg('title'); tt.textContent = keys[0] + ': ' + counts[keys[0]] + ' (100%)'; s.appendChild(tt);
    } else {
      var a = -Math.PI / 2;
      keys.forEach(function (k) {
        var frac = counts[k] / total, a1 = a + frac * Math.PI * 2;
        var p = D.svg('path', { d: D.arcPath(cx, cy, R, r, a, a1), fill: colorFn(k), stroke: '#0b1220', 'stroke-width': '2', 'data-status': k });
        var ti = D.svg('title'); ti.textContent = k + ': ' + counts[k] + ' (' + D.percent(frac * 100) + ')';
        p.appendChild(ti); s.appendChild(p);
        if (frac > 0.06) {
          var am = (a + a1) / 2, rr = (R + r) / 2;
          var lb = D.svg('text', { x: cx + rr * Math.cos(am), y: cy + rr * Math.sin(am) + 4, fill: '#0b1220', 'text-anchor': 'middle', 'font-size': '12', 'font-weight': '700' });
          lb.textContent = D.percent(frac * 100); s.appendChild(lb);
        }
        a = a1;
      });
    }
    var n1 = D.svg('text', { x: cx, y: cy - 2, fill: '#e2e8f0', 'text-anchor': 'middle', 'font-size': '26', 'font-weight': '700' }); n1.textContent = total;
    var n2 = D.svg('text', { x: cx, y: cy + 16, fill: '#8fa3c0', 'text-anchor': 'middle', 'font-size': '11' }); n2.textContent = unitLabel || 'test cases';
    s.appendChild(n1); s.appendChild(n2);
    return s;
  };
  D.bar = function (counts, orderFn, colorFn) {
    orderFn = orderFn || D.orderStates; colorFn = colorFn || D.colorFor;
    var W = 460, H = 300, L = 40, B = 46, T = 14, Rp = 12;
    var keys = orderFn(Object.keys(counts)), total = D.sum(counts);
    var s = D.svg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%', height: '100%', preserveAspectRatio: 'xMidYMid meet' });
    if (!total) { var t0 = D.svg('text', { x: W / 2, y: H / 2, fill: '#8fa3c0', 'text-anchor': 'middle', 'font-size': '14' }); t0.textContent = 'No data in range'; s.appendChild(t0); return s; }
    var max = Math.max(4, Math.max.apply(null, keys.map(function (k) { return counts[k]; })));
    var pw = W - L - Rp, ph = H - T - B;
    for (var g = 0; g <= 4; g++) {
      var y = T + ph - ph * g / 4;
      s.appendChild(D.svg('line', { x1: L, y1: y, x2: L + pw, y2: y, stroke: '#1c2942' }));
      var yl = D.svg('text', { x: L - 6, y: y + 4, fill: '#7d93b3', 'text-anchor': 'end', 'font-size': '10' });
      yl.textContent = Math.round(max * g / 4); s.appendChild(yl);
    }
    var slot = pw / keys.length, bw = Math.min(60, slot * 0.6);
    keys.forEach(function (k, i) {
      var v = counts[k], h = ph * v / max, x = L + slot * i + (slot - bw) / 2, y = T + ph - h;
      var rect = D.svg('rect', { x: x, y: y, width: bw, height: Math.max(h, 1), fill: colorFn(k), rx: 5, 'data-status': k });
      var ti = D.svg('title'); ti.textContent = k + ': ' + v + ' (' + D.percent(v * 100 / total) + ')'; rect.appendChild(ti);
      s.appendChild(rect);
      var vt = D.svg('text', { x: x + bw / 2, y: y - 5, fill: '#e2e8f0', 'text-anchor': 'middle', 'font-size': '11', 'font-weight': '700' }); vt.textContent = v; s.appendChild(vt);
      var lt = D.svg('text', { x: x + bw / 2, y: T + ph + 16, fill: '#9fb3d0', 'text-anchor': 'middle', 'font-size': '10' });
      lt.textContent = k.length > 12 ? k.slice(0, 11) + '…' : k; s.appendChild(lt);
    });
    return s;
  };
  D.stacked = function (labels, perRack, states, colorFn) {
    colorFn = colorFn || D.colorFor;
    var W = 460, H = 300, L = 40, B = 40, T = 14, Rp = 12;
    var s = D.svg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%', height: '100%', preserveAspectRatio: 'xMidYMid meet' });
    var totals = perRack.map(function (m) { return D.sum(m); });
    var max = Math.max.apply(null, totals.concat([1]));
    if (!totals.some(function (t) { return t > 0; })) { var t0 = D.svg('text', { x: W / 2, y: H / 2, fill: '#8fa3c0', 'text-anchor': 'middle', 'font-size': '14' }); t0.textContent = 'No data in range'; s.appendChild(t0); return s; }
    var pw = W - L - Rp, ph = H - T - B;
    for (var g = 0; g <= 4; g++) {
      var y = T + ph - ph * g / 4;
      s.appendChild(D.svg('line', { x1: L, y1: y, x2: L + pw, y2: y, stroke: '#1c2942' }));
      var yl = D.svg('text', { x: L - 6, y: y + 4, fill: '#7d93b3', 'text-anchor': 'end', 'font-size': '10' }); yl.textContent = Math.round(max * g / 4); s.appendChild(yl);
    }
    var slot = pw / labels.length, bw = Math.min(56, slot * 0.55);
    labels.forEach(function (lab, i) {
      var x = L + slot * i + (slot - bw) / 2, acc = 0;
      states.forEach(function (st) {
        var v = perRack[i][st] || 0; if (!v) return;
        var h = ph * v / max, y = T + ph - ph * (acc + v) / max;
        var rect = D.svg('rect', { x: x, y: y, width: bw, height: Math.max(h, 1), fill: colorFn(st) });
        var ti = D.svg('title'); ti.textContent = lab + ' · ' + st + ': ' + v; rect.appendChild(ti);
        s.appendChild(rect); acc += v;
      });
      var tv = D.svg('text', { x: x + bw / 2, y: T + ph - ph * totals[i] / max - 5, fill: '#e2e8f0', 'text-anchor': 'middle', 'font-size': '11', 'font-weight': '700' });
      tv.textContent = totals[i] || ''; s.appendChild(tv);
      var lt = D.svg('text', { x: x + bw / 2, y: T + ph + 16, fill: '#9fb3d0', 'text-anchor': 'middle', 'font-size': '10' }); lt.textContent = lab; s.appendChild(lt);
    });
    return s;
  };
  D.legend = function (counts, orderFn, colorFn) {
    orderFn = orderFn || D.orderStates; colorFn = colorFn || D.colorFor;
    var wrap = D.el('div', 'legend');
    var total = D.sum(counts);
    orderFn(Object.keys(counts)).forEach(function (k) {
      var c = D.chip(k, counts[k] + ' (' + D.percent(total ? counts[k] * 100 / total : 0) + ')');
      c.style.background = colorFn(k); c.setAttribute('data-status', k);
      wrap.appendChild(c);
    });
    return wrap;
  };
  D.testResultBadge = function (result) {
    if (!result) return D.metricBadge('Test Point', 'Active', D.outcomeColor('Active'));
    var color = D.outcomeColor(D.resultOutcomeKey(result.outcome));
    var badge = D.metricBadge('Test Result', result.outcome || 'Unspecified', color);
    badge.title = result.planName ? ('Execute Test Point · ' + (result.planName || '') + (result.suiteId ? ' · Suite #' + result.suiteId : '') + (result.lastUpdatedDate ? ' · ' + D.fmt(result.lastUpdatedDate) : '')) : result.runName + ' · ' + D.fmt(result.completedDate) + ' · matched by ' + result.matchMethod;
    return badge;
  };
  D.changeDetails = function (label, items, kind) {
    var details = D.el('details', 'change-group'), summary = D.el('summary', null, label + ' (' + items.length + ')'); details.appendChild(summary);
    if (!items.length) { details.appendChild(D.el('div', 'empty', 'No cases')); return details; }
    var list = D.el('div', 'change-list'); items.forEach(function (item) {
      var row = D.el('div', 'change-row'), link = D.el('a', 'caseid', '#' + item.id); link.href = D.wiUrl(item.id); link.target = '_blank'; link.rel = 'noopener'; row.appendChild(link);
      row.appendChild(D.el('span', 'change-title', item.title || ('Case #' + item.id))); row.appendChild(D.el('span', 'small', item.rack || '-'));
      if (kind === 'state') row.appendChild(D.el('span', 'change-state', item.beforeState + ' → ' + item.afterState));
      else if (item.state) row.appendChild(D.chip(item.state));
      row.appendChild(D.el('span', 'date', D.fmt(item.changed))); list.appendChild(row);
    }); details.appendChild(list); return details;
  };
  D.weeklyRows = function () {
    var comparison = D.phaseComparison(D.S.snapshotComparison), changedIds = {}, changeKinds = {};
    (comparison.updatedThisWeek || []).forEach(function (item) { changedIds[item.id] = 1; });
    (comparison.added || []).forEach(function (item) { changeKinds[item.id] = 'Added'; });
    (comparison.removed || []).forEach(function (item) { changeKinds[item.id] = 'Removed'; });
    (comparison.stateChanged || []).forEach(function (item) { changeKinds[item.id] = item.beforeState + ' -> ' + item.afterState; });
    var rows = [];
    D.phaseRacks().forEach(function (rack) { D.collect(rack, 'Test Case').forEach(function (testCase) {
      var result = D.caseOutcome(testCase) || {}, metrics = testCase.metrics || {}, execution = testCase.execution || {};
      rows.push({ rack: rack.label, id: testCase.id, title: testCase.title, state: testCase.state, changed: D.fmt(testCase.changed), changedThisWeek: changedIds[testCase.id] ? 'Yes' : 'No', snapshotChange: changeKinds[testCase.id] || '-',
        result: result.outcome || 'Active', resultDate: D.fmt(result.lastUpdatedDate || result.completedDate), runId: result.runId || '-', priority: D.displayFieldValue(metrics.priority), sampleSize: D.displayFieldValue(metrics.sampleSize), cycles: D.displayFieldValue(metrics.numberOfCycles), duration: D.displayFieldValue(metrics.testDuration),
        actualStart: D.fmt(execution.actualStartDate), actualCompletion: D.fmt(execution.actualCompletionDate), estimateStart: D.fmt(execution.estimateStartDate), estimateCompletion: D.fmt(execution.estimateCompletionDate),
        bugs: (testCase.bugs || []).map(function (bug) { return 'BUG #' + bug.id; }).join('; ') || '-', url: D.wiUrl(testCase.id) });
    }); }); return rows;
  };
  D.csvValue = function (value) { var text = String(value == null ? '' : value); return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text; };
  D.downloadBlob = function (content, type, filename) {
    var blob = new Blob([content], { type: type }), link = D.el('a'); link.href = URL.createObjectURL(blob); link.download = filename; document.body.appendChild(link); link.click(); link.remove(); setTimeout(function () { URL.revokeObjectURL(link.href); }, 5000);
  };
  D.reportStamp = function () { var now = new Date(); return now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0'); };
  D.exportWeeklyCsv = function () {
    var headers = ['Rack', 'Case ID', 'Title', 'Case State', 'Changed Date', 'Changed This Week', 'Snapshot Change', 'Latest Test Result', 'Result Date', 'Test Run ID', 'Priority', 'Sample Size', 'Number of Cycles', 'Test Duration', 'Actual Start Date', 'Actual Completion Date', 'Estimate Start Date', 'Estimate Completion Date', 'Linked Bugs', 'Azure DevOps URL'];
    var keys = ['rack', 'id', 'title', 'state', 'changed', 'changedThisWeek', 'snapshotChange', 'result', 'resultDate', 'runId', 'priority', 'sampleSize', 'cycles', 'duration', 'actualStart', 'actualCompletion', 'estimateStart', 'estimateCompletion', 'bugs', 'url'];
    var lines = [headers.map(D.csvValue).join(',')]; D.weeklyRows().forEach(function (row) { lines.push(keys.map(function (key) { return D.csvValue(row[key]); }).join(',')); });
    D.downloadBlob('\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8', D.reportPrefix() + '-' + D.phaseFileLabel() + '-Weekly-Report-' + D.reportStamp() + '.csv'); D.setStatus('Downloaded ' + D.phaseLabel(D.S.phase) + ' weekly CSV report with ' + (lines.length - 1) + ' case rows.', 'info');
  };
  D.xlsxColumnName = function (index) { var name = ''; while (index > 0) { index--; name = String.fromCharCode(65 + index % 26) + name; index = Math.floor(index / 26); } return name; };
  D.xlsxSheet = function (sheet, index) {
    var rows = [sheet.headers].concat(sheet.rows), hyperlinks = [], xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    if (sheet.widths && sheet.widths.length) { xml += '<cols>'; sheet.widths.forEach(function (width, colIndex) { xml += '<col min="' + (colIndex + 1) + '" max="' + (colIndex + 1) + '" width="' + Math.max(8, Math.min(60, Math.round(width / 7))) + '" customWidth="1"/>'; }); xml += '</cols>'; }
    xml += '<sheetData>';
    rows.forEach(function (row, rowIndex) {
      xml += '<row r="' + (rowIndex + 1) + '">';
      row.forEach(function (rawCell, colIndex) {
        var cell = rawCell && typeof rawCell === 'object' && !Array.isArray(rawCell) ? rawCell : { value: rawCell };
        var ref = D.xlsxColumnName(colIndex + 1) + (rowIndex + 1), value = cell.value == null || cell.value === '' ? '-' : cell.value;
        if (cell.href) hyperlinks.push({ ref: ref, href: cell.href });
        if (typeof value === 'number' && !cell.href) xml += '<c r="' + ref + '"' + (rowIndex === 0 ? ' s="1"' : '') + '><v>' + value + '</v></c>';
        else xml += '<c r="' + ref + '" t="inlineStr" s="' + (rowIndex === 0 ? '1' : (cell.href ? '2' : '3')) + '"><is><t xml:space="preserve">' + D.xmlEsc(value) + '</t></is></c>';
      });
      xml += '</row>';
    });
    xml += '</sheetData><autoFilter ref="A1:' + D.xlsxColumnName(sheet.headers.length) + rows.length + '"/>';
    if (hyperlinks.length) { xml += '<hyperlinks>'; hyperlinks.forEach(function (link, linkIndex) { xml += '<hyperlink ref="' + link.ref + '" r:id="rId' + (linkIndex + 1) + '"/>'; }); xml += '</hyperlinks>'; }
    xml += '</worksheet>';
    var rels = '';
    if (hyperlinks.length) { rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'; hyperlinks.forEach(function (link, linkIndex) { rels += '<Relationship Id="rId' + (linkIndex + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="' + D.xmlEsc(link.href) + '" TargetMode="External"/>'; }); rels += '</Relationships>'; }
    return { xml: xml, rels: rels };
  };
  D.zipStore = function (files) {
    var encoder = new TextEncoder(), entries = [], offset = 0, crcTable = [];
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crcTable[n] = c >>> 0; }
    function crc32(data) { var crc = 0xffffffff; for (var i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
    function record(size) { return new Uint8Array(size); }
    Object.keys(files).forEach(function (name) {
      var nameBytes = encoder.encode(name), data = typeof files[name] === 'string' ? encoder.encode(files[name]) : files[name], crc = crc32(data), local = record(30 + nameBytes.length);
      var view = new DataView(local.buffer); view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x0800, true); view.setUint16(8, 0, true); view.setUint32(14, crc, true); view.setUint32(18, data.length, true); view.setUint32(22, data.length, true); view.setUint16(26, nameBytes.length, true); local.set(nameBytes, 30);
      entries.push({ nameBytes: nameBytes, data: data, crc: crc, local: local, offset: offset }); offset += local.length + data.length;
    });
    var centralParts = [], centralSize = 0;
    entries.forEach(function (entry) { var central = record(46 + entry.nameBytes.length), view = new DataView(central.buffer); view.setUint32(0, 0x02014b50, true); view.setUint16(4, 20, true); view.setUint16(6, 20, true); view.setUint16(8, 0x0800, true); view.setUint32(16, entry.crc, true); view.setUint32(20, entry.data.length, true); view.setUint32(24, entry.data.length, true); view.setUint16(28, entry.nameBytes.length, true); view.setUint32(42, entry.offset, true); central.set(entry.nameBytes, 46); centralParts.push(central); centralSize += central.length; });
    var end = record(22), endView = new DataView(end.buffer); endView.setUint32(0, 0x06054b50, true); endView.setUint16(8, entries.length, true); endView.setUint16(10, entries.length, true); endView.setUint32(12, centralSize, true); endView.setUint32(16, offset, true);
    var output = record(offset + centralSize + end.length), cursor = 0; entries.forEach(function (entry) { output.set(entry.local, cursor); cursor += entry.local.length; output.set(entry.data, cursor); cursor += entry.data.length; }); centralParts.forEach(function (central) { output.set(central, cursor); cursor += central.length; }); output.set(end, cursor); return output;
  };
  D.xlsxWorkbook = function (sheets) {
    var files = {}, contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>', workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>', workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
    sheets.forEach(function (sheet, index) { var number = index + 1, built = D.xlsxSheet(sheet, number); files['xl/worksheets/sheet' + number + '.xml'] = built.xml; if (built.rels) files['xl/worksheets/_rels/sheet' + number + '.xml.rels'] = built.rels; contentTypes += '<Override PartName="/xl/worksheets/sheet' + number + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; workbook += '<sheet name="' + D.xmlEsc(sheet.name) + '" sheetId="' + number + '" r:id="rId' + number + '"/>'; workbookRels += '<Relationship Id="rId' + number + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + number + '.xml"/>'; });
    workbook += '</sheets></workbook>'; workbookRels += '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'; contentTypes += '</Types>';
    files['[Content_Types].xml'] = contentTypes; files['_rels/.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'; files['xl/workbook.xml'] = workbook; files['xl/_rels/workbook.xml.rels'] = workbookRels;
    files['xl/styles.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="10"/><name val="Segoe UI"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="10"/><name val="Segoe UI"/></font><font><u/><color rgb="FF0563C1"/><sz val="10"/><name val="Segoe UI"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF132039"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    return D.zipStore(files);
  };
  D.weeklyXlsx = function () {
    var caseHeaders = ['Rack', 'Case ID', 'Title', 'Case State', 'Changed Date', 'Changed This Week', 'Snapshot Change', 'Latest Test Result', 'Result Date', 'Test Run ID', 'Priority', 'Sample Size', 'Number of Cycles', 'Test Duration', 'Actual Start Date', 'Actual Completion Date', 'Estimate Start Date', 'Estimate Completion Date', 'Linked Bugs', 'Azure DevOps URL'];
    var caseRows = D.weeklyRows().map(function (row) { return [row.rack, { value: row.id, href: row.url }, row.title, row.state, row.changed, row.changedThisWeek, row.snapshotChange, row.result, row.resultDate, row.runId, row.priority, row.sampleSize, row.cycles, row.duration, row.actualStart, row.actualCompletion, row.estimateStart, row.estimateCompletion, row.bugs, { value: row.url, href: row.url }]; });
    var comparison = D.phaseComparison(D.S.snapshotComparison), changeRows = [];
    [['Added', comparison.added || []], ['Removed', comparison.removed || []], ['State changed', comparison.stateChanged || []], ['Updated this week', comparison.updatedThisWeek || []]].forEach(function (group) { group[1].forEach(function (item) { changeRows.push([group[0], { value: item.id, href: D.wiUrl(item.id) }, item.title, item.rack, item.beforeState || '-', item.afterState || item.state || '-', D.fmt(item.changed)]); }); });
    return { bytes: D.xlsxWorkbook([
      { name: 'Weekly Cases', headers: caseHeaders, rows: caseRows, widths: [70, 72, 360, 90, 110, 95, 130, 110, 110, 80, 70, 85, 100, 95, 130, 140, 130, 140, 220, 300] },
      { name: 'Snapshot Changes', headers: ['Change', 'Case ID', 'Title', 'Rack', 'Before', 'After', 'Changed'], rows: changeRows, widths: [100, 72, 360, 90, 90, 90, 110] }
    ]), count: caseRows.length };
  };
  D.exportWeeklyExcel = function () { var report = D.weeklyXlsx(); D.downloadBlob(report.bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', D.reportPrefix() + '-' + D.phaseFileLabel() + '-Weekly-Report-' + D.reportStamp() + '.xlsx'); D.setStatus('Downloaded ' + D.phaseLabel(D.S.phase) + ' XLSX workbook with ' + report.count + ' case rows and three unfrozen worksheets.', 'info'); };
  // Cross-Rack title review: Cases whose title is missing on some Rack, with the most similar Case on that Rack.
  D.looseTitle = function (value, stripBrackets) {
    var text = String(value || '');
    if (text.normalize) text = text.normalize('NFKC');
    text = text.toLowerCase();
    if (stripBrackets) text = text.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ');
    return text.replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  };
  D.titleSimilarity = function (a, b) {
    function dice(x, y) {
      if (!x || !y) return 0; if (x === y) return 1;
      var grams = {}, total = 0, hit = 0, i;
      for (i = 0; i < x.length - 1; i++) { var g = x.substr(i, 2); grams[g] = (grams[g] || 0) + 1; total++; }
      for (i = 0; i < y.length - 1; i++) { var h = y.substr(i, 2); total++; if (grams[h]) { grams[h]--; hit++; } }
      return total ? 2 * hit / total : 0;
    }
    return Math.max(dice(D.looseTitle(a), D.looseTitle(b)), dice(D.looseTitle(a, true), D.looseTitle(b, true)));
  };
  D.crossRackTitleReview = function (racks) {
    racks = racks || D.phaseRacks();
    var index = D.crossRackIndex(racks), rows = Object.keys(index).map(function (key) { return index[key]; });
    var partial = rows.filter(function (row) { return row.some(function (c) { return !c; }); });
    partial.sort(function (a, b) { return b.filter(Boolean).length - a.filter(Boolean).length; });
    var orphansByRack = racks.map(function (rack, i) { return partial.map(function (row) { return row[i]; }).filter(Boolean); });
    var claimed = {}, items = [];
    partial.forEach(function (row) {
      var present = row.filter(Boolean);
      if (present.every(function (c) { return claimed[c.id]; })) return; // already proposed as another title's counterpart
      var reference = present[0];
      row.forEach(function (c, i) {
        if (c) return;
        var best = null, bestScore = 0;
        orphansByRack[i].forEach(function (candidate) {
          if (claimed[candidate.id] || D.normalizedTitle(candidate.title) === D.normalizedTitle(reference.title)) return;
          var score = D.titleSimilarity(reference.title, candidate.title);
          if (score > bestScore) { bestScore = score; best = candidate; }
        });
        if (best && bestScore >= 0.4) claimed[best.id] = true; else best = null;
        items.push({ title: reference.title, present: racks.map(function (rack, j) { return row[j] ? { rack: rack, testCase: row[j] } : null; }).filter(Boolean), missingRack: racks[i], candidate: best, score: best ? bestScore : 0 });
      });
      present.forEach(function (c) { claimed[c.id] = claimed[c.id] || 'ref'; });
    });
    return items;
  };
  D.matchConfidence = function (score) { return score >= 0.85 ? 'High' : score >= 0.6 ? 'Medium' : score > 0 ? 'Low' : 'None'; };
  D.exportCrossRackReviewCsv = function (items) {
    var headers = ['Title', 'Present on', 'Missing Rack', 'Suggested Case ID', 'Suggested Title', 'Similarity', 'Confidence', 'Suggested Case URL'];
    var lines = [headers.map(D.csvValue).join(',')];
    items.forEach(function (item) {
      lines.push([item.title, item.present.map(function (p) { return p.rack.label + ' #' + p.testCase.id; }).join('; '), item.missingRack.label,
        item.candidate ? item.candidate.id : '', item.candidate ? item.candidate.title : '', item.candidate ? Math.round(item.score * 100) + '%' : '', D.matchConfidence(item.score), item.candidate ? D.wiUrl(item.candidate.id) : ''].map(D.csvValue).join(','));
    });
    D.downloadBlob('﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8', D.reportPrefix() + '-' + D.phaseFileLabel() + '-Cross-Rack-Title-Review-' + D.reportStamp() + '.csv');
  };
  D.crossRackReviewBox = function () {
    var racks = D.phaseRacks(), items = D.crossRackTitleReview(racks), box = D.box('Cross-Rack title review — ' + D.phaseLabel(D.S.phase));
    box.id = 'crossRackReview';
    var suggested = items.filter(function (item) { return item.candidate; }).length;
    box.appendChild(D.el('div', 'small xreview-intro', 'R1–R5 chips match the same Case across Racks by exact title. These Cases are missing on a Rack under the same title; the suggestion is the most similar title on that Rack (ignoring case, punctuation and [..]/(..) prefixes). Confirm each pair, then align the titles in Azure DevOps.'));
    if (!items.length) { box.appendChild(D.el('div', 'empty', 'Every Case title exists on all ' + racks.length + ' Racks — nothing to review.')); return box; }
    var bar = D.el('div', 'bug-toolbar'), filter = D.el('select'), csv = D.el('button', 'primary', 'Download CSV');
    [['all', 'All (' + items.length + ')'], ['High', 'High confidence'], ['Medium', 'Medium confidence'], ['Low', 'Low confidence'], ['None', 'No suggestion']].forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; filter.appendChild(opt); });
    filter.value = D.S.xreviewFilter || 'all';
    var count = D.el('span', 'small', items.length + ' missing title(s) · ' + suggested + ' with a suggested match');
    bar.appendChild(filter); bar.appendChild(csv); bar.appendChild(count); box.appendChild(bar);
    var scroll = D.el('div', 'table-scroll'), table = D.el('table', 'xreview-table'), head = D.el('tr');
    ['Case title (as on other Racks)', 'Present on', 'Missing on', 'Suggested match on that Rack', 'Similarity'].forEach(function (h) { head.appendChild(D.el('th', null, h)); });
    var thead = D.el('thead'); thead.appendChild(head); table.appendChild(thead);
    var tbody = D.el('tbody'); table.appendChild(tbody); scroll.appendChild(table); box.appendChild(scroll);
    function link(testCase, text) { var a = D.el('a', null, text || ('#' + testCase.id)); a.href = D.wiUrl(testCase.id); a.target = '_blank'; a.rel = 'noopener'; a.title = testCase.title || ''; return a; }
    function draw() {
      D.S.xreviewFilter = filter.value; tbody.innerHTML = '';
      items.filter(function (item) { return filter.value === 'all' || D.matchConfidence(item.score) === filter.value; }).forEach(function (item) {
        var tr = D.el('tr'), conf = D.matchConfidence(item.score);
        tr.appendChild(D.el('td', 'xreview-title', item.title));
        var presentCell = D.el('td', 'xreview-present');
        item.present.forEach(function (p) { var wrap = D.el('span', 'xreview-rack'); wrap.appendChild(document.createTextNode('R' + (D.rackNumber(p.rack) || '?') + ' ')); wrap.appendChild(link(p.testCase)); presentCell.appendChild(wrap); });
        tr.appendChild(presentCell);
        tr.appendChild(D.el('td', 'xreview-missing', item.missingRack.label));
        var candCell = D.el('td');
        if (item.candidate) { candCell.appendChild(link(item.candidate)); candCell.appendChild(D.el('span', 'xreview-cand-title', ' ' + item.candidate.title)); }
        else candCell.appendChild(D.el('span', 'small', 'No similar title on this Rack'));
        tr.appendChild(candCell);
        var scoreCell = D.el('td', 'num'), badge = D.el('span', 'chip xreview-conf ' + conf.toLowerCase(), item.candidate ? Math.round(item.score * 100) + '% · ' + conf : '—');
        scoreCell.appendChild(badge); tr.appendChild(scoreCell);
        tbody.appendChild(tr);
      });
      if (!tbody.children.length) { var er = D.el('tr'), ec = D.el('td', 'empty', 'Nothing in this filter.'); ec.colSpan = 5; er.appendChild(ec); tbody.appendChild(er); }
    }
    filter.addEventListener('change', draw); csv.addEventListener('click', function () { D.exportCrossRackReviewCsv(items); });
    draw();
    return box;
  };
  D.insightsPanel = function () {
    var wrap = D.el('div'), cases = D.allCases(), test = D.S.testResults || { status: 'idle', runs: [] }, summary = D.testResultSummary(cases), comparison = D.phaseComparison(D.S.snapshotComparison);
    var sticky = D.el('div', 'panel-sticky'), cards = D.el('div', 'cards');
    var resultAvailable = test.status === 'ok';
    [D.card('RESULTS / CASES', resultAvailable ? summary.matched + ' / ' + summary.cases : 'Unavailable', '#60a5fa'),
      D.card('PASS RATE', resultAvailable ? D.outcomeValue(summary.passed, summary.passRate) : 'Unavailable', '#34d399'),
      D.card('FAIL RATE', resultAvailable ? D.outcomeValue(summary.failed, summary.failRate) : 'Unavailable', '#fb7185'),
      D.card('ACTIVE / NOT UPDATED', resultAvailable ? summary.active : 'Unavailable', D.outcomeColor('Active')),
      D.card('UPDATED THIS WEEK', (comparison.updatedThisWeek || []).length, '#c084fc')].forEach(function (card) { cards.appendChild(card); });
    sticky.appendChild(cards); wrap.appendChild(sticky);
    var toolbar = D.el('div', 'insights-toolbar'), csv = D.el('button', 'primary', 'Download weekly CSV'), excel = D.el('button', 'primary', 'Download weekly Excel (.xlsx)');
    csv.addEventListener('click', D.exportWeeklyCsv); excel.addEventListener('click', D.exportWeeklyExcel); toolbar.appendChild(csv); toolbar.appendChild(excel); toolbar.appendChild(D.el('span', 'small', D.phaseLabel(D.S.phase) + ' reports include all Racks in this phase, Execute Test Point outcome, weekly changes, metrics, Bugs and hyperlinks.')); wrap.appendChild(toolbar);
    var resultGrid = D.el('div', 'grid'), resultBox = D.box('Execute Test Point outcome per Case');
    resultBox.appendChild(D.el('div', 'metric-total', resultAvailable ? ('Denominator: ' + summary.denominator + ' Test Cases · Blocked: ' + summary.blocked + ' · Not Applicable: ' + summary.notApplicable + ' · Active: ' + summary.active) : ('Unavailable: ' + (test.error || 'not loaded'))));
    resultBox.appendChild(D.horizontalBarChart('Latest Test Results', [
      { label: 'Passed', valueText: summary.passed + ' · ' + summary.passRate, percent: summary.denominator ? summary.passed * 100 / summary.denominator : 0, items: [], color: '#34d399' },
      { label: 'Failed', valueText: summary.failed + ' · ' + summary.failRate, percent: summary.denominator ? summary.failed * 100 / summary.denominator : 0, items: [], color: '#fb7185' },
      { label: 'Blocked', valueText: String(summary.blocked), percent: summary.cases ? summary.blocked * 100 / summary.cases : 0, items: [], color: D.outcomeColor('Blocked') },
      { label: 'Not Applicable', valueText: String(summary.notApplicable), percent: summary.cases ? summary.notApplicable * 100 / summary.cases : 0, items: [], color: D.outcomeColor('Not Applicable') },
      { label: 'Active', valueText: String(summary.active), percent: summary.cases ? summary.active * 100 / summary.cases : 0, items: [], color: D.outcomeColor('Active') }
    ]));
    var changesBox = D.box('Changes since previous snapshot');
    changesBox.appendChild(D.el('div', 'small', comparison.status === 'first' ? 'First snapshot captured. State comparison becomes available after the next successful query.' : 'Previous: ' + D.fmt(comparison.previousAt) + ' · Current: ' + D.fmt(comparison.currentAt)));
    changesBox.appendChild(D.changeDetails('Updated in the last 7 days', comparison.updatedThisWeek || [], 'updated'));
    changesBox.appendChild(D.changeDetails('State changed', comparison.stateChanged || [], 'state'));
    changesBox.appendChild(D.changeDetails('Added', comparison.added || [], 'added')); changesBox.appendChild(D.changeDetails('Removed', comparison.removed || [], 'removed'));
    resultGrid.appendChild(resultBox); resultGrid.appendChild(changesBox); wrap.appendChild(resultGrid);
    wrap.appendChild(D.crossRackReviewBox());
    wrap.appendChild(D.childRelatedOverlapBox());
    return wrap;
  };
  D.CSS = "*{box-sizing:border-box}\nbody{margin:0;font-family:\"Segoe UI\",Roboto,\"Noto Sans TC\",\"Microsoft JhengHei\",sans-serif;background:#0b1220;color:#e2e8f0;font-size:14px}\na{color:#7dd3fc;text-decoration:none}a:hover{text-decoration:underline}\nheader{padding:14px 20px;background:linear-gradient(90deg,#132039,#0d1729);border-bottom:1px solid #1e2b45;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}\nh1{font-size:18px;margin:0 0 4px}\n.sub{font-size:12px;color:#8fa3c0}\n.controls{display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:10px 20px;background:#0e1830;border-bottom:1px solid #1e2b45;position:sticky;top:0;z-index:20}\n.controls label{font-size:12px;color:#9fb3d0;display:flex;gap:6px;align-items:center}\nselect,button,input{background:#16243d;color:#e2e8f0;border:1px solid #27395c;border-radius:6px;padding:6px 10px;font-size:13px;font-family:inherit}\nbutton{cursor:pointer}button:hover{background:#1e3a5f}\nbutton.primary{background:#2563eb;border-color:#2563eb}button.primary:hover{background:#1d4ed8}\n.tabs{display:flex;flex-wrap:wrap;gap:4px;padding:10px 20px 0}\n.tab{padding:8px 16px;border-radius:8px 8px 0 0;background:#111d33;border:1px solid #1e2b45;border-bottom:none;color:#9fb3d0;cursor:pointer;font-size:13px}\n.tab.active{background:#16243d;color:#fff;font-weight:600;box-shadow:inset 0 3px 0 #38bdf8}\n.panel{display:none;padding:16px 20px 60px}.panel.active{display:block}\n.cards{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:14px;align-items:center}\n.card{background:#111d33;border:1px solid #1e2b45;border-radius:10px;padding:10px 16px;min-width:110px}\n.card .k{font-size:10px;color:#8fa3c0;letter-spacing:.05em}\n.card .v{font-size:22px;font-weight:700;margin-top:2px}\n.grid{display:grid;grid-template-columns:minmax(300px,1fr) minmax(320px,1.15fr);gap:14px;margin-bottom:16px}\n@media(max-width:980px){.grid{grid-template-columns:1fr}}\n.box{background:#111d33;border:1px solid #1e2b45;border-radius:10px;padding:14px}\n.box h3{margin:0 0 10px;font-size:12px;color:#cbd8ea;letter-spacing:.05em;text-transform:uppercase}\n.chartwrap{height:300px}\n.legend{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;justify-content:center}\ntable{width:100%;border-collapse:collapse;font-size:13px}\nth,td{text-align:left;padding:6px 8px;border-bottom:1px solid #1c2942}\nth{color:#8fa3c0;font-size:10px;text-transform:uppercase;letter-spacing:.05em}\ntr.total td{font-weight:700;border-top:2px solid #27395c;border-bottom:none}\ntd.num,th.num{text-align:right;font-variant-numeric:tabular-nums}\n.chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap;color:#0b1220}\n.bar{height:8px;border-radius:4px;background:#1c2942;overflow:hidden;display:flex;min-width:70px}\ndetails.node{border:1px solid #1c2942;border-radius:8px;margin:6px 0;background:#0f1a2e}\ndetails.node[open]{background:#101d33}\ndetails.node>summary{cursor:pointer;padding:8px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;list-style:none}\ndetails.node>summary::-webkit-details-marker{display:none}\ndetails.node>summary:before{content:\"\\25B8\";color:#5b7ba6;font-size:12px;transition:transform .15s}\ndetails.node[open]>summary:before{transform:rotate(90deg)}\ndetails.node>summary:hover{background:#152341}\n.nodebody{padding:2px 10px 10px 24px}\n.ntitle{font-weight:600}\n.lvl1>summary>.ntitle{color:#f0f6ff;font-size:14px}\n.lvl2>summary>.ntitle{color:#cfe3ff;font-size:13px}\n.lvl3>summary>.ntitle{color:#b7cdea;font-size:12.5px;font-weight:500}\n.type{font-size:10px;color:#7d93b3;border:1px solid #27395c;border-radius:4px;padding:1px 5px}\n.spacer{flex:1}\n.caserow{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px dashed #1c2942;font-size:13px}\n.caserow:hover{background:#152341}\n.caseid{font-family:Consolas,monospace;font-size:12px;color:#7dd3fc;min-width:64px}\n.casetitle{flex:1;min-width:200px;color:#d7e3f4}\n.date{font-size:11px;color:#7d93b3;font-variant-numeric:tabular-nums}\n.banner{margin:10px 20px;padding:10px 14px;border-radius:8px;font-size:13px;border:1px solid}\n.banner.info{background:#10233d;border-color:#27507f;color:#bcd9ff}\n.banner.warn{background:#3a2a10;border-color:#7a5a1c;color:#ffd9a0}\n.banner.err{background:#3a1620;border-color:#7f2740;color:#ffc2cf}\n.hide{display:none!important}\n.small{font-size:11px;color:#8fa3c0}\n.empty{padding:14px;text-align:center;color:#8fa3c0;font-size:13px}";
  D.CSS += "\n.type-badge{font-weight:700;letter-spacing:.02em}\n.colour-key{display:inline-flex;flex-wrap:wrap;gap:5px;align-items:center;padding-left:8px;border-left:1px solid #27395c}\n.tab{font-size:14px;padding:10px 18px;min-height:40px}\n.banner{position:fixed;right:20px;bottom:20px;z-index:100;max-width:min(680px,calc(100vw - 40px));margin:0;padding:11px 14px;box-shadow:0 14px 36px rgba(0,0,0,.38);opacity:1;transform:translateY(0);transition:opacity .7s ease,transform .7s ease;pointer-events:auto}\n.banner.fading{opacity:0;transform:translateY(10px);pointer-events:none}\n.cards{display:flex;flex-wrap:nowrap;gap:12px;width:100%;align-items:stretch;overflow-x:auto;scrollbar-width:thin}\n.cards>.card{flex:1 0 118px;width:auto;min-width:118px;max-width:none;overflow:hidden;padding-left:12px;padding-right:12px}\n.card{position:relative;transition:transform .15s,filter .15s}\n.card:hover{transform:translateY(-2px);filter:brightness(1.12)}\n.card .k{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.card .v{white-space:nowrap;overflow:visible;text-overflow:clip;font-variant-numeric:tabular-nums;line-height:1.2;min-height:28px;display:flex;align-items:center}\n.tree-toolbar{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;width:66.6667%;max-width:100%;margin-bottom:14px;align-items:center}\n.tree-toolbar>button,.tree-toolbar>input{width:100%;min-width:0}\n.bug-link{display:inline-flex;align-items:center;border:1px solid rgba(248,113,113,.72);border-radius:999px;padding:2px 8px;background:rgba(248,113,113,.14);color:#fecaca;font-size:11px;font-weight:700;white-space:nowrap}\n.bug-link:hover{background:rgba(248,113,113,.25);color:#fff;text-decoration:none}\n.caserow{margin:3px 0;border-radius:6px;border-bottom-color:transparent;transition:filter .15s,transform .15s}\n.caserow:hover{filter:brightness(1.18);transform:translateX(2px)}\ndetails.node{overflow:hidden;transition:filter .15s,border-color .15s}\ndetails.node:hover{filter:brightness(1.08)}\n@media(max-width:720px){.tab{font-size:14px;padding:9px 14px;min-height:38px;flex:1 1 auto}.banner{right:12px;bottom:12px;max-width:calc(100vw - 24px)}.colour-key{width:100%;padding:6px 0 0;border-left:0;border-top:1px solid #27395c}.casetitle{min-width:150px}.tree-toolbar{width:100%;grid-template-columns:repeat(2,minmax(0,1fr))}.tree-toolbar>input{grid-column:1/-1}}";
  D.CSS += "\n.tab{font-size:18px;padding:10px 29px;min-height:42px}\n.metric-badge{display:inline-flex;align-items:center;border:1px solid;border-radius:5px;padding:2px 6px;font-size:10.5px;font-weight:700;white-space:nowrap}\n.metric-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:10px 0 14px}\n.metric-section{min-width:0;padding:10px;border:1px solid #1c2942;border-radius:8px;background:#0f1a2e;overflow-x:auto}\n.metric-section h4{margin:0 0 8px;color:#cfe3ff;font-size:12px}\n.metric-total{font-size:12px;color:#bcd9ff;margin:2px 0 8px;font-weight:700}\n.case-links{display:inline;line-height:1.8}\n@media(max-width:980px){.metric-grid{grid-template-columns:1fr}}\n@media(max-width:720px){.tab{font-size:16px;padding:9px 18px;min-height:40px}}";
  D.CSS += "\n.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}\n.metric-stack{display:grid;gap:12px;align-content:start;min-width:0}\n.metric-section{overflow:hidden}\n.hbar-list{display:grid;gap:10px}\n.hbar-row{padding:9px 10px;border:1px solid #1c2942;border-radius:8px;background:#111d33}\n.hbar-row.total{border-color:#2d527d;background:#12223b}\n.hbar-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:6px}\n.hbar-label{min-width:0;color:#dbeafe;font-size:12px;font-weight:700;overflow-wrap:anywhere}\n.hbar-value{flex:none;color:#a9bdd8;font-size:11px;font-variant-numeric:tabular-nums;text-align:right}\n.hbar-track{height:12px;border-radius:999px;background:#1c2942;overflow:hidden}\n.hbar-fill{height:100%;border-radius:inherit;transition:width .25s ease}\n.hbar-details{margin-top:5px;color:#8fa3c0;font-size:11px}\n.hbar-details>summary{display:flex;align-items:center;min-height:32px;width:max-content;max-width:100%;cursor:pointer;color:#7dd3fc;font-weight:600;list-style:none}\n.hbar-details>summary::-webkit-details-marker{display:none}\n.hbar-details>summary:before{content:'\\25B8';margin-right:5px;color:#5b7ba6;transition:transform .15s}\n.hbar-details[open]>summary:before{transform:rotate(90deg)}\n.hbar-details>summary:hover{color:#bae6fd}\n.hbar-details>summary:focus-visible{outline:2px solid #38bdf8;outline-offset:2px;border-radius:4px}\n.hbar-links{display:flex;flex-wrap:wrap;gap:6px;padding:4px 0 2px 16px}\n@media(max-width:980px){.metric-grid{grid-template-columns:1fr}}\n@media(max-width:720px){.hbar-head{align-items:flex-start;flex-direction:column;gap:3px}.hbar-value{text-align:left}.hbar-row{padding:9px}.hbar-details>summary{min-height:40px}.hbar-links{padding-left:8px}}";
  D.CSS += "\n.box{min-width:0;max-width:100%;overflow-x:auto}\n.grid{min-width:0;max-width:100%}\n.bug-detail-scroll{max-width:100%;overflow-x:auto;margin-top:8px}\n.bug-detail-scroll>table{min-width:880px}\n.bug-rack-stats{display:grid;gap:10px;margin-bottom:16px}\n.bug-highlight-note{color:#fde68a}\n.bug-link.rack-only{border-color:#facc15;background:rgba(250,204,21,.18);color:#fef08a;box-shadow:0 0 0 1px rgba(250,204,21,.14)}\n.bug-link.rack-only:hover{background:rgba(250,204,21,.3);color:#fff}\ntr.bug-rack-only>td{background:rgba(250,204,21,.075)}\ntr.bug-rack-only>td:first-child{box-shadow:inset 3px 0 0 #facc15}\n.bug-rack-cell{display:flex;flex-wrap:wrap;gap:5px;min-width:130px}\n.bug-rack-chip{display:inline-flex;align-items:center;border:1px solid #365477;border-radius:999px;padding:2px 7px;background:#152944;color:#bfdbfe;font-size:11px;font-weight:700;white-space:nowrap}\n.bug-rack-chip.rack-only{border-color:#facc15;background:rgba(250,204,21,.16);color:#fef08a}\n.rack-bug-reconcile{margin:0 0 8px;color:#bfdbfe;font-size:12px}";
  D.CSS += "\n.bug-source-list{display:grid;gap:5px;min-width:310px}.bug-source-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:4px 0;border-bottom:1px solid rgba(53,84,119,.42)}.bug-source-row:last-child{border-bottom:0}.bug-source-meta{color:#8fa3c0;font-size:10.5px;white-space:nowrap}";
  D.CSS += "\n.suite-intro{margin:0 0 12px;color:#9fb3d0;font-size:12px}\n.suite-toolbar{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;width:min(980px,100%);margin-bottom:14px}\n.suite-toolbar>*{width:100%;min-width:0}\n.feature-groups{display:grid;gap:8px}\ndetails.feature-group{min-width:0;border:1px solid #253858;border-radius:9px;background:#0f1a2e;overflow:hidden}\ndetails.feature-group[open]{border-color:#35618f;background:#101d33}\n.feature-summary{display:flex;align-items:center;gap:8px;padding:11px 13px;cursor:pointer;list-style:none}\n.feature-summary::-webkit-details-marker{display:none}\n.feature-summary:before{content:'\\25B8';color:#7dd3fc;transition:transform .15s}\ndetails.feature-group[open]>.feature-summary:before{transform:rotate(90deg)}\n.feature-summary:hover{background:#152744}\n.feature-group-name{color:#e0f2fe;font-size:15px;font-weight:700}\n.suite-pill{display:inline-flex;padding:2px 8px;border-radius:999px;background:#193657;color:#bae6fd;border:1px solid #2d527d;font-size:11px;font-weight:700}\n.feature-group-body{padding:0 12px 12px 28px}\n.feature-table-scroll{max-width:100%;overflow:auto;border:1px solid #1c2942;border-radius:7px}\ntable.feature-table{min-width:1480px;background:#0c1729}\n.feature-table th{position:sticky;top:0;background:#132039;z-index:1}\n.feature-table td{vertical-align:top;line-height:1.4}\n.feature-table .feature-id{width:86px;font-family:Consolas,monospace}\n.feature-table .feature-title{min-width:420px;color:#d7e3f4}\n.feature-table .feature-owner{min-width:150px}\n.feature-table .feature-comments{min-width:240px;max-width:420px;white-space:normal;overflow-wrap:anywhere}\n.feature-case-row{border-left:3px solid transparent}\n.feature-case-row:hover{background:#152341}\n.feature-bugs{min-width:160px}\n.feature-bugs .bug-link{margin:1px 4px 1px 0}\n@media(max-width:720px){.suite-toolbar{grid-template-columns:repeat(2,minmax(0,1fr))}.suite-toolbar>input{grid-column:1/-1}.feature-group-body{padding-left:10px}.feature-summary{padding:12px 10px}}";
  D.CSS += "\n.dashboard-main{display:grid;grid-template-columns:64px minmax(0,1fr);align-items:start;min-width:0}\n#panels{min-width:0}\n.tabs{display:flex;flex-direction:column;flex-wrap:nowrap;align-items:center;gap:4px;width:64px;min-width:64px;padding:10px 6px 60px 8px}\n.tab{display:flex;align-items:center;justify-content:center;flex:0 0 auto;width:50px;min-width:50px;max-width:50px;min-height:72px;height:auto;padding:8px 5px;border:1px solid #1e2b45;border-radius:6px;background:#111d33;color:#9fb3d0;writing-mode:vertical-rl;text-orientation:mixed;white-space:nowrap;font-size:11px;line-height:1.1}\n.tab.active{background:#16243d;color:#fff;font-weight:600;box-shadow:inset 3px 0 0 #38bdf8}\n.panel{min-width:0;padding:16px 20px 60px 14px}\n@media(max-width:720px){.dashboard-main{grid-template-columns:54px minmax(0,1fr)}.tabs{width:54px;min-width:54px;padding:8px 4px 40px}.tab{width:44px;min-width:44px;max-width:44px;min-height:66px;padding:7px 4px;font-size:10px}.panel{padding:12px 10px 50px 8px}}";
  D.CSS += "\n:root{--dvdash-controls-height:52px}\n.tabs{position:sticky;top:calc(var(--dvdash-controls-height) + 8px);align-self:start;z-index:12;max-height:calc(100vh - var(--dvdash-controls-height) - 16px);overflow-y:auto;scrollbar-width:thin}\n.panel-sticky,.suite-sticky{position:sticky;top:var(--dvdash-controls-height);z-index:11;background:#0b1220;padding-top:8px;padding-bottom:12px;box-shadow:0 12px 18px rgba(3,8,18,.42)}\n.panel-sticky>.cards,.suite-sticky>.cards{margin-bottom:0}\n@media(max-width:980px), (max-height:700px){.panel-sticky,.suite-sticky{position:static;box-shadow:none;padding-top:0}}\n@media(max-width:720px){.tabs{top:calc(var(--dvdash-controls-height) + 6px);max-height:calc(100vh - var(--dvdash-controls-height) - 12px)}}";
  D.CSS += "\n.dvdash-top{position:sticky;top:0;z-index:30;background:#0b1220;box-shadow:0 6px 14px rgba(3,8,18,.45)}.dvdash-top header,.dvdash-top .controls{position:static}"
    + "\n.panel-sticky,.suite-sticky{z-index:25}"
    + "\n@media(max-height:560px){.dvdash-top{position:static;box-shadow:none}}";
  D.CSS += "\n.insights-toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:4px 0 14px}.trend-scroll{max-width:100%;overflow-x:auto}.trend-scroll>svg{min-width:720px}.trend-table-details,.change-group{margin-top:10px;border-top:1px solid #1c2942;padding-top:6px}.trend-table-details>summary,.change-group>summary{cursor:pointer;color:#7dd3fc;font-size:12px;font-weight:600;min-height:32px;display:flex;align-items:center}.table-scroll{max-width:100%;overflow:auto}.table-scroll>table{min-width:760px}.change-list{display:grid;gap:5px;padding:5px 0}.change-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:7px 8px;border:1px solid #1c2942;border-radius:7px;background:#0f1a2e}.change-title{flex:1;min-width:220px;color:#d7e3f4}.change-state{font-size:11px;color:#f8d4a2;font-weight:700}.result-link{white-space:nowrap}@media(max-width:720px){.insights-toolbar>*{width:100%}.trend-scroll>svg{min-width:660px}.change-title{min-width:150px}}";
  D.CSS += "\n.query-control{display:inline-flex;gap:6px;align-items:center}.query-control select{min-width:260px;max-width:420px}.query-modal-backdrop{position:fixed;inset:0;z-index:200;background:rgba(3,8,18,.78);display:flex;align-items:center;justify-content:center;padding:20px}.query-modal{width:min(760px,100%);max-height:calc(100vh - 40px);overflow:auto;background:#101b30;border:1px solid #35527a;border-radius:12px;padding:18px;box-shadow:0 24px 80px rgba(0,0,0,.58)}.query-modal-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.query-modal h2{margin:0;font-size:18px}.query-form{display:grid;grid-template-columns:minmax(160px,.7fr) minmax(300px,1.6fr) auto;gap:10px;align-items:end;padding:12px;border:1px solid #253858;border-radius:9px;background:#0c1729}.query-form label{display:grid;gap:5px;color:#9fb3d0;font-size:11px}.query-form input{width:100%;min-width:0}.query-help{margin:8px 0 12px;color:#8fa3c0;font-size:11px}.query-list{display:grid;gap:7px}.query-list-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px 12px;border:1px solid #253858;border-radius:8px;background:#0f1a2e}.query-list-name{font-weight:700;color:#dbeafe;overflow-wrap:anywhere}.query-list-meta{margin-top:3px;color:#8fa3c0;font-size:11px;overflow-wrap:anywhere}.query-error{min-height:18px;margin-top:8px;color:#fda4af;font-size:12px}@media(max-width:900px){.query-control select{min-width:190px;max-width:300px}.query-form{grid-template-columns:1fr}.query-form button{width:100%}}@media(max-width:620px){.query-control{width:100%}.query-control select{flex:1;min-width:0;max-width:none}.query-modal-backdrop{padding:8px}.query-modal{max-height:calc(100vh - 16px);padding:12px}}";
  D.CSS += "\n@media(max-width:620px){.query-control label{flex:1;min-width:0}.query-control select{width:100%}}";
  D.CSS += "\n.phase-tabs{display:flex;gap:10px;padding:12px 20px 0;border-bottom:1px solid #1e2b45;background:#0b1220}.phase-tab{flex:0 1 260px;min-height:44px;padding:9px 20px;border-radius:9px 9px 0 0;background:#111d33;color:#9fb3d0;border:1px solid #253858;border-bottom:0;font-size:14px;font-weight:700}.phase-tab[data-phase='phase1']{--phase-accent:#38bdf8}.phase-tab[data-phase='phase2']{--phase-accent:#c084fc}.phase-tab.active{background:#172742;color:#fff;box-shadow:inset 0 4px 0 var(--phase-accent)}.phase-tab:hover{background:#1b3151}@media(max-width:620px){.phase-tabs{padding:9px 10px 0;gap:6px}.phase-tab{flex:1;min-width:0;padding:8px 6px;font-size:12px}}";
  D.CSS += "\n.scope-audit-summary{margin:0 0 8px;color:#bfdbfe;font-size:12px}.scope-audit-ok{padding:8px 10px;border:1px solid #1f6f5c;border-radius:7px;background:rgba(45,212,191,.09);color:#99f6e4;font-size:12px}.scope-audit-details{border:1px solid #7a5a1c;border-radius:8px;background:rgba(245,181,68,.08);overflow:hidden}.scope-audit-details>summary{cursor:pointer;padding:10px 12px;color:#fde68a;font-weight:700;font-size:12px}.scope-audit-details .table-scroll{padding:0 10px 10px}.scope-audit-details table{min-width:1080px}.scope-audit-details td:nth-child(4),.scope-audit-details td:nth-child(5){min-width:330px}.scope-reason{font-size:10px;font-weight:800;white-space:nowrap}.scope-reason.mismatch{color:#fde68a}.scope-reason.not-approved{color:#fda4af}.rack-consistency{display:grid;gap:10px}.rack-consistency-alert{padding:8px 10px;color:#fde68a;font-size:12px}.consistency-yes{color:#99f6e4}.consistency-no{color:#fda4af}";
  D.CSS += "\n.timeline-intro{margin:2px 0 10px;color:#9fb3d0;font-size:12px}.timeline-controls{display:grid;grid-template-columns:180px 210px minmax(240px,1fr);gap:10px;margin:0 0 10px}.timeline-controls label{display:grid;gap:4px;color:#9fb3d0;font-size:11px}.timeline-controls select,.timeline-controls input{width:100%;min-width:0}.timeline-legend{display:flex;flex-wrap:wrap;gap:14px;margin:0 0 10px;color:#a9bdd8;font-size:11px}.timeline-legend-item{display:inline-flex;align-items:center;gap:6px}.timeline-swatch{display:inline-block;width:26px;height:8px;border-radius:5px}.timeline-swatch.estimate{border:2px solid #60a5fa;background:transparent}.timeline-swatch.actual{background:#2dd4bf}.timeline-swatch.invalid{border:2px dashed #fb7185;background:rgba(251,113,133,.18)}.timeline-scroll{max-height:70vh;overflow:auto;overscroll-behavior:contain;border:1px solid #253858;border-radius:9px;background:#0c1729}.timeline-canvas{--timeline-track-width:900px;width:calc(360px + var(--timeline-track-width));min-width:100%}.timeline-grid-row{display:grid;grid-template-columns:360px var(--timeline-track-width);min-height:62px;border-bottom:1px solid #1c2942}.timeline-grid-row:last-child{border-bottom:0}.timeline-grid-row:nth-child(even)>.timeline-track{background-color:rgba(21,35,65,.35)}.timeline-label{position:sticky;left:0;z-index:2;display:flex;flex-direction:column;justify-content:center;min-width:0;padding:9px 12px;background:#101d33;border-right:1px solid #253858}.timeline-case-link{font-size:12px;font-weight:700}.timeline-case-title{margin-top:3px;color:#d7e3f4;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.timeline-track{position:relative;background-image:linear-gradient(to right,rgba(53,84,119,.22) 1px,transparent 1px);background-size:10% 100%;background-position:.8% 0}.timeline-bar{position:absolute;height:12px;min-width:8px;border-radius:999px;z-index:1}.timeline-bar.estimate{top:10px;border:2px solid #60a5fa;background:rgba(96,165,250,.12)}.timeline-bar.actual{top:36px;background:#2dd4bf;box-shadow:0 0 0 1px rgba(153,246,228,.22)}.timeline-bar.invalid{border:2px dashed #fb7185!important;background:rgba(251,113,133,.24)!important}.timeline-bar.point{width:9px!important;border-radius:50%}.timeline-header{position:sticky;top:0;z-index:6;min-height:52px;background:#132039}.timeline-header .timeline-label{z-index:7;background:#132039;font-size:12px;font-weight:700;color:#dbeafe}.timeline-axis{background:#132039;background-position:.8% 0}.timeline-tick{position:absolute;top:17px;transform:translateX(-50%);color:#b7cdea;font-size:12px;font-weight:600;white-space:nowrap}.timeline-tick:first-child{transform:none}.timeline-tick:last-child{transform:translateX(-100%)}.timeline-audit{margin-top:12px;border:1px solid #7a5a1c;border-radius:8px;background:rgba(245,181,68,.06);overflow:hidden}.timeline-audit>summary{cursor:pointer;padding:10px 12px;color:#fde68a;font-size:12px;font-weight:700}.timeline-audit .table-scroll{padding:0 10px 10px}.timeline-audit table{min-width:1120px}.timeline-audit td:nth-child(2){min-width:360px}.timeline-issue{color:#fda4af;font-weight:700}@media(max-width:720px){.timeline-controls{grid-template-columns:1fr}.timeline-canvas{width:calc(250px + var(--timeline-track-width))}.timeline-grid-row{grid-template-columns:250px var(--timeline-track-width)}.timeline-case-title{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.timeline-scroll{max-height:65vh}}";
  D.CSS += "\n.timeline-label-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}.timeline-detail-toggle{flex:none;padding:3px 7px;border-radius:5px;font-size:10px;line-height:1.2;background:#193657;color:#bae6fd;border-color:#2d527d}.timeline-detail-toggle:hover{background:#214a74}.timeline-detail-toggle:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}.timeline-detail-row{display:none;grid-template-columns:360px var(--timeline-track-width);min-height:92px;border-bottom:1px solid #2d527d;background:#0d192c}.timeline-detail-row.open{display:grid}.timeline-detail-card{position:sticky;left:0;z-index:3;padding:8px 10px;background:#13243c;border-right:1px solid #35618f;box-shadow:inset 3px 0 0 #38bdf8}.timeline-detail-title{margin-bottom:7px;color:#dbeafe;font-size:11px;font-weight:700}.timeline-detail-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.timeline-detail-field{display:grid;gap:2px;padding:5px 6px;border-radius:6px;background:#0f1a2e;border:1px solid #253858}.timeline-detail-field.actual{border-left:3px solid #2dd4bf}.timeline-detail-field.estimate{border-left:3px solid #60a5fa}.timeline-detail-key{color:#8fa3c0;font-size:9px;text-transform:uppercase;letter-spacing:.03em}.timeline-detail-value{color:#f0f6ff;font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap}.timeline-detail-spacer{background-image:linear-gradient(to right,rgba(53,84,119,.16) 1px,transparent 1px);background-size:10% 100%}@media(max-width:720px){.timeline-detail-row{grid-template-columns:250px var(--timeline-track-width);min-height:154px}.timeline-detail-fields{grid-template-columns:1fr}.timeline-detail-toggle{padding:4px 6px;font-size:9px}.timeline-case-link{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.timeline-detail-value{font-size:10px}}";
  D.CSS += "\n.feature-table{min-width:1980px!important}";
  D.card = function (k, v, tone) {
    var c = D.el('div', 'card');
    if (tone) {
      c.style.borderLeft = '4px solid ' + tone;
      c.style.background = 'linear-gradient(135deg,' + D.rgba(tone, .17) + ',rgba(17,29,51,.98) 68%)';
    }
    c.appendChild(D.el('div', 'k', k));
    var val = D.el('div', 'v', v == null ? '-' : String(v)); c.appendChild(val); c._val = val;
    return c;
  };
  D.fitCardValues = function () {
    Array.prototype.forEach.call(document.querySelectorAll('.panel.active .card .v'), function (value) {
      if (!value.clientWidth) return;
      var size = 22, minimum = 15;
      value.style.fontSize = size + 'px';
      while (size > minimum && value.scrollWidth > value.clientWidth) {
        size -= 1;
        value.style.fontSize = size + 'px';
      }
    });
  };
  D.box = function (title) { var b = D.el('div', 'box'); if (title) b.appendChild(D.el('h3', null, title)); return b; };
  D.scopeAuditPanel = function (phase, rack) {
    var stats = D.scopeStats(phase, rack), wrap = D.el('div', 'scope-audit');
    wrap.setAttribute('data-scope-included', stats.included.length);
    wrap.setAttribute('data-scope-excluded', stats.excluded.length);
    wrap.appendChild(D.el('p', 'scope-audit-summary', 'Every Test Case under a Rack Feature hierarchy is included regardless of its title when it has the exact C4143_ScaleTest_Phase1 or C4143_ScaleTest_Phase2 tag, except the explicitly configured FPGA teardown Case. Rack is derived only from the enclosing Rack Feature title; Rack01-Rack05 Case tags are not used for placement. All statistics, charts, Bugs, Test Result mapping, snapshots, and exports use the included Cases.'));
    if (!stats.excluded.length) {
      wrap.appendChild(D.el('div', 'scope-audit-ok', 'No Test Cases are excluded by Phase tags or the configured scope in this view.'));
      return wrap;
    }
    var details = D.el('details', 'scope-audit-details'), summary = D.el('summary', null, stats.excluded.length + ' Test Case' + (stats.excluded.length === 1 ? '' : 's') + ' excluded: ' + stats.phaseTagErrors.length + ' Phase tag issue / ' + stats.configuredExclusions.length + ' configured scope exclusion');
    details.appendChild(summary);
    var scroll = D.el('div', 'table-scroll'), table = D.el('table'), head = D.el('thead'), headRow = D.el('tr');
    ['Rack Feature', 'Case', 'Reason', 'Current title', 'Case tags', 'Expected Phase tag / scope', 'State'].forEach(function (label) { headRow.appendChild(D.el('th', null, label)); });
    head.appendChild(headRow); table.appendChild(head);
    var body = D.el('tbody');
    stats.excluded.sort(function (a, b) { return (a.rack.num || 999) - (b.rack.num || 999) || String(a.testCase.title).localeCompare(String(b.testCase.title)); }).forEach(function (entry) {
      var row = D.el('tr'); row.setAttribute('data-excluded-case-id', entry.testCase.id);
      row.appendChild(D.el('td', null, entry.rack.label || entry.rack.title || 'Rack'));
      var caseCell = D.el('td'), link = D.el('a', null, '#' + entry.testCase.id); link.href = D.wiUrl(entry.testCase.id); link.target = '_blank'; link.rel = 'noopener'; caseCell.appendChild(link); row.appendChild(caseCell);
      row.appendChild(D.el('td', 'scope-reason mismatch', entry.match.reason));
      row.appendChild(D.el('td', null, entry.testCase.title));
      row.appendChild(D.el('td', null, entry.testCase.tags || '—'));
      row.appendChild(D.el('td', null, entry.match.expectedTitle || '—'));
      var stateCell = D.el('td'); stateCell.appendChild(D.chip(entry.testCase.state || '?')); row.appendChild(stateCell);
      body.appendChild(row);
    });
    table.appendChild(body); scroll.appendChild(table); details.appendChild(scroll); wrap.appendChild(details); return wrap;
  };
  D.rackConsistencyPanel = function () {
    var audit = D.rackConsistency(), wrap = D.el('div', 'rack-consistency');
    wrap.setAttribute('data-consistency', audit.allEqual ? 'consistent' : 'mismatch');
    wrap.setAttribute('data-case-count', audit.baseline);
    var message = audit.allEqual
      ? 'CONSISTENT — every Rack Feature has ' + audit.baseline + ' validated Case(s) in both Phase 1 and Phase 2.'
      : 'MISMATCH — actual validated Case counts differ. No Case has been added, removed, or moved to force equality.';
    wrap.appendChild(D.el('div', audit.allEqual ? 'scope-audit-ok' : 'scope-audit-details rack-consistency-alert', message));
    var scroll = D.el('div', 'table-scroll'), table = D.el('table'), head = D.el('thead'), headRow = D.el('tr');
    ['Rack Feature title', 'Phase 1 Cases', 'Phase 2 Cases', 'Consistent'].forEach(function (label) { headRow.appendChild(D.el('th', null, label)); });
    head.appendChild(headRow); table.appendChild(head);
    var body = D.el('tbody');
    audit.rows.forEach(function (row) {
      var tr = D.el('tr'); tr.setAttribute('data-rack-number', row.rack); tr.setAttribute('data-phase1-count', row.phase1); tr.setAttribute('data-phase2-count', row.phase2);
      tr.appendChild(D.el('td', null, 'Rack #' + row.rack)); tr.appendChild(D.el('td', null, row.phase1)); tr.appendChild(D.el('td', null, row.phase2));
      tr.appendChild(D.el('td', 'scope-reason ' + (row.phase1 === row.phase2 && row.phase1 === audit.baseline ? 'consistency-yes' : 'consistency-no'), row.phase1 === row.phase2 && row.phase1 === audit.baseline ? 'YES' : 'NO'));
      body.appendChild(tr);
    });
    table.appendChild(body); scroll.appendChild(table); wrap.appendChild(scroll); return wrap;
  };
  D.additionalTitleReviewPanel = function (phase, rack) {
    var reviews = D.additionalTitleReview(phase, rack), wrap = D.el('div', 'title-review'), reviewed = reviews.filter(function (item) { return item.exceedsReference; }), additional = [];
    reviews.forEach(function (item) { additional = additional.concat(item.additional.map(function (testCase) { return { rack: item.rack, testCase: testCase }; })); });
    wrap.setAttribute('data-title-review-racks', reviewed.length);
    wrap.setAttribute('data-title-review-cases', additional.length);
    if (!reviewed.length) {
      wrap.appendChild(D.el('div', 'scope-audit-ok', 'No Rack exceeds the 41-item title reference; no additional-title review is required. Case titles remain unfiltered.'));
      return wrap;
    }
    wrap.appendChild(D.el('p', 'scope-audit-summary', reviewed.map(function (item) { return item.rack.label + ': ' + item.total + ' Cases'; }).join(' · ') + '. The following titles have no exact match in the 41-item reference. They remain included until you decide otherwise.'));
    if (!additional.length) {
      wrap.appendChild(D.el('div', 'scope-audit-details rack-consistency-alert', 'The Rack count exceeds 41, but every listed title has an exact reference match. Review duplicate Cases before changing scope.'));
      return wrap;
    }
    var details = D.el('details', 'scope-audit-details'); details.open = true;
    details.appendChild(D.el('summary', null, additional.length + ' Case title' + (additional.length === 1 ? '' : 's') + ' to review — included, not excluded'));
    var scroll = D.el('div', 'table-scroll'), table = D.el('table'), head = D.el('thead'), headRow = D.el('tr');
    ['Rack Feature', 'Case', 'Title not in 41-item reference', 'State', 'Phase tag'].forEach(function (label) { headRow.appendChild(D.el('th', null, label)); });
    head.appendChild(headRow); table.appendChild(head);
    var body = D.el('tbody');
    additional.sort(function (a, b) { return (a.rack.num || 999) - (b.rack.num || 999) || (+a.testCase.id - +b.testCase.id); }).forEach(function (item) {
      var row = D.el('tr'); row.setAttribute('data-title-review-case-id', item.testCase.id);
      row.appendChild(D.el('td', null, item.rack.label || item.rack.title || 'Rack'));
      var caseCell = D.el('td'), link = D.el('a', null, '#' + item.testCase.id); link.href = D.wiUrl(item.testCase.id); link.target = '_blank'; link.rel = 'noopener'; caseCell.appendChild(link); row.appendChild(caseCell);
      row.appendChild(D.el('td', null, item.testCase.title || '—'));
      var stateCell = D.el('td'); stateCell.appendChild(D.chip(item.testCase.state || '?')); row.appendChild(stateCell);
      row.appendChild(D.el('td', null, item.testCase.tags || '—')); body.appendChild(row);
    });
    table.appendChild(body); scroll.appendChild(table); details.appendChild(scroll); wrap.appendChild(details); return wrap;
  };
  D.executionInfo = function (testCase) {
    var execution = testCase && testCase.execution || {};
    function time(value) { var date = value ? new Date(value) : null; return date && !isNaN(date.getTime()) ? date.getTime() : null; }
    var info = {
      actualStart: time(execution.actualStartDate), actualEnd: time(execution.actualCompletionDate),
      estimateStart: time(execution.estimateStartDate), estimateEnd: time(execution.estimateCompletionDate),
      raw: execution
    };
    info.hasActual = info.actualStart != null || info.actualEnd != null;
    info.hasEstimate = info.estimateStart != null || info.estimateEnd != null;
    info.hasAny = info.hasActual || info.hasEstimate;
    info.actualIncomplete = info.hasActual && (info.actualStart == null || info.actualEnd == null);
    info.estimateIncomplete = info.hasEstimate && (info.estimateStart == null || info.estimateEnd == null);
    info.actualInvalid = info.actualStart != null && info.actualEnd != null && info.actualEnd < info.actualStart;
    info.estimateInvalid = info.estimateStart != null && info.estimateEnd != null && info.estimateEnd < info.estimateStart;
    info.invalid = info.actualInvalid || info.estimateInvalid;
    info.incomplete = info.actualIncomplete || info.estimateIncomplete;
    info.order = info.actualStart != null ? info.actualStart : (info.estimateStart != null ? info.estimateStart : (info.actualEnd != null ? info.actualEnd : info.estimateEnd));
    return info;
  };
  D.executionTimelinePanel = function () {
    var wrap = D.el('div', 'execution-timeline'), phaseRacks = D.phaseRacks(), allRows = [];
    phaseRacks.forEach(function (rack) { D.collect(rack, 'Test Case').forEach(function (testCase) { allRows.push({ rack: rack, testCase: testCase, info: D.executionInfo(testCase) }); }); });
    var sticky = D.el('div', 'panel-sticky'), cards = D.el('div', 'cards');
    var cCases = D.card('APPROVED CASES', allRows.length, '#38bdf8'), cEstimate = D.card('WITH ESTIMATE', 0, '#60a5fa'), cActual = D.card('WITH ACTUAL', 0, '#2dd4bf'), cUndated = D.card('NO EXECUTION DATES', 0, '#f5b544'), cInvalid = D.card('INVALID DATE RANGES', 0, '#fb7185');
    [cCases, cEstimate, cActual, cUndated, cInvalid].forEach(function (card) { cards.appendChild(card); }); sticky.appendChild(cards); wrap.appendChild(sticky);
    wrap.appendChild(D.el('p', 'timeline-intro', 'Cases are ordered by Actual Start, then Estimated Start, then available Completion date. Estimated bars are outlined; Actual bars are solid. All dates come directly from each Test Case Execution fields.'));
    var controls = D.el('div', 'timeline-controls');
    var rackLabel = D.el('label', null, 'Rack'), rackSelect = D.el('select'); rackSelect.appendChild(D.el('option', null, 'All Racks')); rackSelect.firstChild.value = 'all';
    phaseRacks.forEach(function (rack) { var option = D.el('option', null, rack.label); option.value = String(rack.id || rack.label); rackSelect.appendChild(option); }); rackLabel.appendChild(rackSelect);
    var modeLabel = D.el('label', null, 'Timeframe'), modeSelect = D.el('select');
    [['both', 'Actual + Estimate'], ['actual', 'Actual only'], ['estimate', 'Estimate only']].forEach(function (item) { var option = D.el('option', null, item[1]); option.value = item[0]; modeSelect.appendChild(option); }); modeLabel.appendChild(modeSelect);
    var searchLabel = D.el('label', null, 'Search'), search = D.el('input'); search.placeholder = 'Case ID / title / state'; searchLabel.appendChild(search);
    controls.appendChild(rackLabel); controls.appendChild(modeLabel); controls.appendChild(searchLabel); wrap.appendChild(controls);
    var legend = D.el('div', 'timeline-legend');
    [['estimate', 'Estimate'], ['actual', 'Actual'], ['invalid', 'Completion before Start']].forEach(function (item) { var key = D.el('span', 'timeline-legend-item'), swatch = D.el('span', 'timeline-swatch ' + item[0]); key.appendChild(swatch); key.appendChild(document.createTextNode(item[1])); legend.appendChild(key); });
    wrap.appendChild(legend);
    var host = D.el('div', 'timeline-host'); wrap.appendChild(host);
    var audit = D.el('details', 'timeline-audit'), auditSummary = D.el('summary'); audit.appendChild(auditSummary); var auditHost = D.el('div', 'table-scroll'); audit.appendChild(auditHost); wrap.appendChild(audit);
    function dateLabel(value) { return value == null ? '-' : D.fmt(new Date(value).toISOString()); }
    function renderBar(track, start, end, kind, title, min, span) {
      if (start == null && end == null) return;
      var point = start != null ? start : end, finish = end != null ? end : point, invalid = finish < point;
      var low = Math.min(point, finish), high = Math.max(point, finish), left = (low - min) * 100 / span, width = (high - low) * 100 / span;
      if (Math.abs(low - min) < 1000) { left += .8; width = Math.max(0, width - .8); }
      var bar = D.el('div', 'timeline-bar ' + kind + (invalid ? ' invalid' : '') + (width < .65 ? ' point' : ''));
      bar.style.left = Math.max(0, Math.min(100, left)) + '%'; bar.style.width = Math.max(.65, Math.min(100 - left, width)) + '%'; bar.title = title; track.appendChild(bar);
    }
    function renderAudit(rows) {
      var issues = rows.filter(function (row) { return !row.info.hasAny || row.info.incomplete || row.info.invalid; });
      auditSummary.textContent = issues.length + ' Case' + (issues.length === 1 ? '' : 's') + ' need Execution date review'; audit.style.display = issues.length ? '' : 'none'; auditHost.innerHTML = '';
      if (!issues.length) return;
      var table = D.el('table'), head = D.el('thead'), headRow = D.el('tr');
      ['Rack', 'Case', 'Issue', 'Actual Start', 'Actual Completion', 'Estimate Start', 'Estimate Completion'].forEach(function (label) { headRow.appendChild(D.el('th', null, label)); }); head.appendChild(headRow); table.appendChild(head);
      var body = D.el('tbody'); issues.forEach(function (row) {
        var tr = D.el('tr'), issue = !row.info.hasAny ? 'No execution dates' : [row.info.actualIncomplete ? 'Actual pair incomplete' : '', row.info.estimateIncomplete ? 'Estimate pair incomplete' : '', row.info.actualInvalid ? 'Actual completion before start' : '', row.info.estimateInvalid ? 'Estimate completion before start' : ''].filter(Boolean).join('; ');
        tr.appendChild(D.el('td', null, row.rack.label)); var caseCell = D.el('td'), link = D.el('a', null, '#' + row.testCase.id + ' · ' + row.testCase.title); link.href = D.wiUrl(row.testCase.id); link.target = '_blank'; link.rel = 'noopener'; caseCell.appendChild(link); tr.appendChild(caseCell); tr.appendChild(D.el('td', 'timeline-issue', issue));
        [row.info.actualStart, row.info.actualEnd, row.info.estimateStart, row.info.estimateEnd].forEach(function (value) { tr.appendChild(D.el('td', null, dateLabel(value))); }); body.appendChild(tr);
      }); table.appendChild(body); auditHost.appendChild(table);
    }
    function render() {
      var rackValue = rackSelect.value, query = search.value.trim().toLowerCase(), mode = modeSelect.value;
      var rows = allRows.filter(function (row) { return (rackValue === 'all' || String(row.rack.id || row.rack.label) === rackValue) && (!query || [row.testCase.id, row.testCase.title, row.testCase.state, row.rack.label].join(' ').toLowerCase().indexOf(query) >= 0); });
      rows.sort(function (a, b) { var ao = a.info.order == null ? Infinity : a.info.order, bo = b.info.order == null ? Infinity : b.info.order; return ao - bo || (a.rack.num || 999) - (b.rack.num || 999) || (+a.testCase.id - +b.testCase.id); });
      cCases._val.textContent = rows.length; cEstimate._val.textContent = rows.filter(function (row) { return row.info.hasEstimate; }).length; cActual._val.textContent = rows.filter(function (row) { return row.info.hasActual; }).length; cUndated._val.textContent = rows.filter(function (row) { return !row.info.hasAny; }).length; cInvalid._val.textContent = rows.filter(function (row) { return row.info.invalid; }).length;
      renderAudit(rows); host.innerHTML = '';
      var dated = rows.filter(function (row) { return (mode !== 'actual' && row.info.hasEstimate) || (mode !== 'estimate' && row.info.hasActual); });
      var values = [];
      dated.forEach(function (row) { if (mode !== 'actual') values.push(row.info.estimateStart, row.info.estimateEnd); if (mode !== 'estimate') values.push(row.info.actualStart, row.info.actualEnd); }); values = values.filter(function (value) { return value != null; });
      if (!values.length) { host.appendChild(D.el('div', 'empty', 'No valid Execution dates are available for this filter.')); return; }
      var min = Math.min.apply(Math, values), max = Math.max.apply(Math, values);
      if (D.S.phase === 'phase1') max = Math.max(max, new Date('2026-11-11T23:59:59Z').getTime());
      if (max === min) max = min + 86400000; var span = max - min;
      var days = Math.max(1, Math.ceil(span / 86400000)), trackWidth = Math.max(900, Math.min(3200, days * 30));
      var scroll = D.el('div', 'timeline-scroll'), canvas = D.el('div', 'timeline-canvas'); canvas.style.setProperty('--timeline-track-width', trackWidth + 'px');
      var header = D.el('div', 'timeline-grid-row timeline-header'), headerLabel = D.el('div', 'timeline-label', 'Execution order · ' + dated.length + ' dated Case(s)'), axis = D.el('div', 'timeline-track timeline-axis'); header.appendChild(headerLabel); header.appendChild(axis);
      var tickCount = Math.min(10, Math.max(2, Math.ceil(days / 7)));
      for (var tick = 0; tick <= tickCount; tick++) { var ratio = tick / tickCount, tickDate = new Date(min + span * ratio), tickNode = D.el('span', 'timeline-tick', D.isoDay(tickDate)); tickNode.style.left = (ratio === 0 ? .8 : ratio * 100) + '%'; axis.appendChild(tickNode); }
      canvas.appendChild(header);
      dated.forEach(function (row, index) {
        var line = D.el('div', 'timeline-grid-row'), label = D.el('div', 'timeline-label'), labelHead = D.el('div', 'timeline-label-head'), caseLink = D.el('a', 'timeline-case-link', row.rack.label + ' · #' + row.testCase.id); caseLink.href = D.wiUrl(row.testCase.id); caseLink.target = '_blank'; caseLink.rel = 'noopener'; labelHead.appendChild(caseLink);
        var detailId = 'timeline-detail-' + D.S.phase + '-' + row.testCase.id, toggle = D.el('button', 'timeline-detail-toggle', 'Show date & time'); toggle.type = 'button'; toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-controls', detailId); labelHead.appendChild(toggle); label.appendChild(labelHead); var caseTitle = D.el('div', 'timeline-case-title', row.testCase.title); caseTitle.title = row.testCase.title; label.appendChild(caseTitle);
        var track = D.el('div', 'timeline-track'); track.setAttribute('data-case-id', row.testCase.id); track.style.setProperty('--row-index', index);
        var tooltip = 'Actual: ' + dateLabel(row.info.actualStart) + ' → ' + dateLabel(row.info.actualEnd) + '\nEstimate: ' + dateLabel(row.info.estimateStart) + ' → ' + dateLabel(row.info.estimateEnd);
        track.title = tooltip; track.setAttribute('aria-label', row.rack.label + ' Case ' + row.testCase.id + '. ' + tooltip.replace(/\n/g, '. '));
        if (mode !== 'actual') renderBar(track, row.info.estimateStart, row.info.estimateEnd, 'estimate', tooltip, min, span);
        if (mode !== 'estimate') renderBar(track, row.info.actualStart, row.info.actualEnd, 'actual', tooltip, min, span);
        line.appendChild(label); line.appendChild(track); canvas.appendChild(line);
        var detailRow = D.el('div', 'timeline-detail-row'); detailRow.id = detailId; detailRow.setAttribute('data-detail-case-id', row.testCase.id); detailRow.setAttribute('aria-hidden', 'true');
        var detailCard = D.el('div', 'timeline-detail-card'), detailTitle = D.el('div', 'timeline-detail-title', row.rack.label + ' · Case #' + row.testCase.id + ' Execution date & time'), detailFields = D.el('div', 'timeline-detail-fields'); detailCard.appendChild(detailTitle);
        [['Actual Start', row.info.actualStart, 'actual'], ['Actual Completion', row.info.actualEnd, 'actual'], ['Estimate Start', row.info.estimateStart, 'estimate'], ['Estimate Completion', row.info.estimateEnd, 'estimate']].forEach(function (field) {
          var fieldNode = D.el('div', 'timeline-detail-field ' + field[2]); fieldNode.appendChild(D.el('span', 'timeline-detail-key', field[0])); fieldNode.appendChild(D.el('span', 'timeline-detail-value', dateLabel(field[1]))); detailFields.appendChild(fieldNode);
        });
        detailCard.appendChild(detailFields); detailRow.appendChild(detailCard); detailRow.appendChild(D.el('div', 'timeline-detail-spacer')); canvas.appendChild(detailRow);
        toggle.addEventListener('click', function () { var open = !detailRow.classList.contains('open'); detailRow.classList.toggle('open', open); detailRow.setAttribute('aria-hidden', open ? 'false' : 'true'); toggle.setAttribute('aria-expanded', open ? 'true' : 'false'); toggle.textContent = open ? 'Hide date & time' : 'Show date & time'; });
      }); scroll.appendChild(canvas); host.appendChild(scroll);
    }
    [rackSelect, modeSelect].forEach(function (control) { control.addEventListener('change', render); }); search.addEventListener('input', render); render(); return wrap;
  };
  D.bugTable = function (racks, inventory) {
    racks = racks || D.phaseRacks();
    inventory = inventory || D.bugInventory(racks);
    var selectedRacks = {};
    racks.forEach(function (rack) { selectedRacks[String(rack.id || rack.label)] = 1; });
    var entries = inventory.filter(function (entry) {
      return entry.racks.some(function (rackEntry) { return selectedRacks[String(rackEntry.rack.id || rackEntry.rack.label)]; });
    });
    var t = D.el('table'), thead = D.el('thead'), hr = D.el('tr');
    ['Bug', 'State', 'Severity', 'Priority', 'Title', 'Racks', 'Verified Child sources (Rack → Case)'].forEach(function (h) { hr.appendChild(D.el('th', null, h)); });
    thead.appendChild(hr); t.appendChild(thead);
    var tb = D.el('tbody');
    if (!entries.length) {
      var er = D.el('tr'), td = D.el('td', 'empty', 'No Bug passed the Test Case Child ↔ Bug Parent ↔ Case History validation.');
      td.colSpan = 7; er.appendChild(td); tb.appendChild(er);
    }
    entries.forEach(function (entry) {
      var tr = D.el('tr', entry.racks.length === 1 ? 'bug-rack-only' : '');
      tr.setAttribute('data-bug-id', entry.bug.id); tr.setAttribute('data-rack-count', entry.racks.length);
      var bugCell = D.el('td'); bugCell.appendChild(D.bugLink(D.inventoryBugView(entry))); tr.appendChild(bugCell);
      var stateCell = D.el('td'); stateCell.appendChild(D.chip(entry.bug.state)); tr.appendChild(stateCell);
      tr.appendChild(D.el('td', null, D.severityInfo(entry.bug.severity).label));
      var priority = D.priorityLevel(entry.bug.priority);
      tr.appendChild(D.el('td', null, priority ? 'P' + priority : 'Not set'));
      tr.appendChild(D.el('td', null, entry.bug.title));
      var racksCell = D.el('td', 'bug-rack-cell');
      entry.racks.forEach(function (rackEntry) {
        var rackChip = D.el('span', 'bug-rack-chip' + (entry.racks.length === 1 ? ' rack-only' : ''), rackEntry.rack.label);
        rackChip.title = rackEntry.cases.length + ' linked Test Case' + (rackEntry.cases.length === 1 ? '' : 's'); racksCell.appendChild(rackChip);
      });
      tr.appendChild(racksCell);
      var casesCell = D.el('td'); casesCell.appendChild(D.bugSourceLinks(entry, selectedRacks));
      tr.appendChild(casesCell); tb.appendChild(tr);
    });
    t.appendChild(tb); return t;
  };
  D.statsTable = function (counts, orderFn, colorFn, label) {
    orderFn = orderFn || D.orderStates; colorFn = colorFn || D.colorFor;
    var total = D.sum(counts), t = D.el('table'), thead = D.el('thead'), hr = D.el('tr');
    [label || 'State', 'Count', 'Share', ''].forEach(function (h, i) { hr.appendChild(D.el('th', (i === 1 || i === 2) ? 'num' : null, h)); });
    thead.appendChild(hr); t.appendChild(thead);
    var tb = D.el('tbody'), keys = orderFn(Object.keys(counts));
    if (!keys.length) { var er = D.el('tr'), td = D.el('td', 'empty', 'No data in the selected time range'); td.colSpan = 4; er.appendChild(td); tb.appendChild(er); }
    keys.forEach(function (k) {
      var tr = D.el('tr'), td1 = D.el('td'), chip = D.chip(k); chip.style.background = colorFn(k); td1.appendChild(chip); tr.appendChild(td1);
      tr.appendChild(D.el('td', 'num', String(counts[k])));
      tr.appendChild(D.el('td', 'num', total ? D.percent(counts[k] * 100 / total) : '-'));
      var td4 = D.el('td'), bar = D.el('div', 'bar'), seg = D.el('div');
      seg.style.width = (total ? counts[k] * 100 / total : 0) + '%'; seg.style.background = colorFn(k);
      bar.appendChild(seg); td4.appendChild(bar); tr.appendChild(td4); tb.appendChild(tr);
    });
    var tr2 = D.el('tr', 'total');
    tr2.appendChild(D.el('td', null, 'Total'));
    tr2.appendChild(D.el('td', 'num', String(total)));
    tr2.appendChild(D.el('td', 'num', total ? '100%' : '-'));
    tr2.appendChild(D.el('td'));
    tb.appendChild(tr2); t.appendChild(tb); return t;
  };
  D.bugLink = function (bug) {
    var link = D.el('a', 'bug-link' + (bug.rackOnly ? ' rack-only' : ''), 'BUG #' + bug.id);
    link.href = D.wiUrl(bug.id); link.target = '_blank'; link.rel = 'noopener';
    link.title = (bug.state || 'Unknown state') + ' · ' + (bug.title || ('Bug #' + bug.id)) + (bug.rackLabels && bug.rackLabels.length ? ' · ' + bug.rackLabels.join(', ') + (bug.rackOnly ? ' only' : '') : '') + (bug.linkAddedAt ? ' · Verified Child link added ' + D.fmt(bug.linkAddedAt) + (bug.linkAddedBy ? ' by ' + bug.linkAddedBy : '') : '');
    if (bug.rackOnly) link.setAttribute('aria-label', 'BUG #' + bug.id + ' — linked in ' + bug.rackLabels[0] + ' only');
    return link;
  };
  D.caseRow = function (n) {
    var row = D.el('div', 'caserow'); row._case = n;
    D.decorateBlock(row, n.type || 'Test Case', n.state);
    var a = D.el('a', 'caseid', '#' + n.id); a.href = D.wiUrl(n.id); a.target = '_blank'; a.rel = 'noopener'; row.appendChild(a);
    row.appendChild(D.typeBadge(n.type || 'Test Case'));
    row.appendChild(D.el('span', 'casetitle', n.title));
    row.appendChild(D.chip(n.state));
    var outcomeBadge = D.testResultBadge(D.caseOutcome(n));
    outcomeBadge.classList.add('case-outcome-badge');
    row.appendChild(outcomeBadge);
    var metrics = n.metrics || {};
    if (D.hasMetric(metrics.priority)) row.appendChild(D.metricBadge('Priority', 'P' + (D.priorityLevel(metrics.priority) || metrics.priority), '#c084fc'));
    (n.bugs || []).forEach(function (bug) { row.appendChild(D.bugLink(bug)); });
    if (n.assigned) row.appendChild(D.el('span', 'date', n.assigned));
    row.appendChild(D.el('span', 'date', D.fmt(n.changed)));
    return row;
  };
  D.tree = function (node, level) {
    if (node.type === 'Test Case') return D.caseRow(node);
    var d = D.el('details', 'node lvl' + Math.min(level, 3)), sm = D.el('summary');
    D.decorateBlock(d, node.type, node.state);
    sm.appendChild(D.el('span', 'ntitle', node.title));
    sm.appendChild(D.typeBadge(node.type));
    sm.appendChild(D.el('span', 'spacer'));
    var cases = D.collect(node, 'Test Case');
    if (cases.length) {
      var m = D.countStates(cases);
      D.orderStates(Object.keys(m)).forEach(function (k) { sm.appendChild(D.chip(k, m[k])); });
      sm.appendChild(D.el('span', 'small', cases.length + ' cases'));
    } else { sm.appendChild(D.chip(node.state)); }
    var lk = D.el('a', 'small', '↗'); lk.href = D.wiUrl(node.id); lk.target = '_blank'; lk.rel = 'noopener';
    lk.title = 'Open in Azure DevOps #' + node.id;
    lk.addEventListener('click', function (e) { e.stopPropagation(); });
    sm.appendChild(lk); d.appendChild(sm);
    var body = D.el('div', 'nodebody');
    (node.children || []).forEach(function (c) { body.appendChild(D.tree(c, level + 1)); });
    d.appendChild(body); return d;
  };
  D.applyFilter = function (panel, text) {
    text = (text || '').trim().toLowerCase();
    panel.querySelectorAll('.caserow').forEach(function (row) {
      var n = row._case;
      var bugText = (n.bugs || []).map(function (bug) { return ' bug #' + bug.id + ' ' + bug.title + ' ' + bug.state; }).join('');
      var metricText = Object.keys(n.metrics || {}).map(function (key) { return ' ' + key + ' ' + n.metrics[key]; }).join('');
      var outcome = D.caseOutcome(n), resultText = outcome ? (' test point outcome ' + outcome.outcome + ' ' + (outcome.planName || '') + ' ' + (outcome.runId || '')) : ' no test point outcome';
      var hit = !text || (n.title + ' #' + n.id + ' ' + n.state + bugText + metricText + resultText).toLowerCase().indexOf(text) >= 0;
      row.classList.toggle('hide', !hit);
    });
    var ds = panel.querySelectorAll('details.node');
    for (var j = ds.length - 1; j >= 0; j--) {
      var vis = ds[j].querySelectorAll('.caserow:not(.hide)').length;
      ds[j].classList.toggle('hide', !!text && vis === 0);
      if (text && vis > 0) ds[j].open = true;
    }
  };
  D.featureInventory = function () {
    var rack = D.phaseRacks()[0], groups = [], byKey = {};
    if (!rack) return groups;
    function groupFor(feature) {
      var key = feature ? String(feature.id) : 'unmapped';
      if (!byKey[key]) {
        var name = feature ? feature.title.replace(/^(\[[^\]]*\]\s*)+/, '').trim() : 'Unmapped';
        byKey[key] = { id: key, name: name || ('Feature #' + feature.id), feature: feature, cases: [] };
        groups.push(byKey[key]);
      }
      return byKey[key];
    }
    function visit(node, currentFeature) {
      var feature = currentFeature;
      if (node !== rack && node.type === 'Feature') feature = node;
      if (node.type === 'Test Case') groupFor(feature).cases.push({ testCase: node, rack: rack, feature: feature });
      (node.children || []).forEach(function (child) { visit(child, feature); });
    }
    visit(rack, null);
    return groups;
  };
  D.xmlEsc = function (value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  };
  D.suiteExportRows = function () {
    var rows = [];
    D.featureInventory().forEach(function (group) {
      group.cases.forEach(function (entry) {
        var testCase = entry.testCase, fields = testCase.suiteFields || {}, metrics = testCase.metrics || {}, execution = testCase.execution || {};
        rows.push({
          rack: entry.rack.label, id: testCase.id, title: testCase.title, feature: group.name, state: testCase.state,
          changed: D.fmt(testCase.changed),
          priority: D.hasMetric(metrics.priority) ? ('P' + (D.priorityLevel(metrics.priority) || metrics.priority)) : '-',
          sampleSize: D.displayFieldValue(metrics.sampleSize), cycles: D.displayFieldValue(metrics.numberOfCycles), duration: D.displayFieldValue(metrics.testDuration),
          actualStart: D.fmt(execution.actualStartDate), actualCompletion: D.fmt(execution.actualCompletionDate), estimateStart: D.fmt(execution.estimateStartDate), estimateCompletion: D.fmt(execution.estimateCompletionDate),
          scriptType: D.displayFieldValue(fields.scriptType), crcSdk: D.displayFieldValue(fields.crcSdk), igsOwner: D.displayFieldValue(fields.igsOwner),
          bugs: (testCase.bugs || []).map(function (bug) { return 'BUG #' + bug.id + (bug.title ? ' - ' + bug.title : ''); }).join('; ') || '-',
          comments: D.displayFieldValue(fields.comments), url: D.wiUrl(testCase.id)
        });
      });
    });
    return rows;
  };
  D.suiteXlsx = function () {
    var rows = D.suiteExportRows();
    var headers = ['Rack', 'Case ID', 'Title', 'Test Feature', 'State', 'Changed Date', 'Priority', 'Sample Size', 'Number of Cycles', 'Test Duration', 'Actual Start Date', 'Actual Completion Date', 'Estimate Start Date', 'Estimate Completion Date', 'Script type', 'CRC SDK', 'IGS Owner', 'Linked Bugs', 'Comments', 'Azure DevOps URL'];
    var widths = [70, 72, 360, 90, 90, 110, 60, 80, 90, 95, 130, 140, 130, 140, 80, 80, 110, 240, 260, 300];
    var dataRows = rows.map(function (row) { return [row.rack, { value: row.id, href: row.url }, row.title, row.feature, row.state, row.changed, row.priority, row.sampleSize, row.cycles, row.duration, row.actualStart, row.actualCompletion, row.estimateStart, row.estimateCompletion, row.scriptType, row.crcSdk, row.igsOwner, row.bugs, row.comments, { value: row.url, href: row.url }]; });
    return { bytes: D.xlsxWorkbook([{ name: 'Rack 1 Features', headers: headers, rows: dataRows, widths: widths }]), count: rows.length };
  };
  D.exportSuiteExcel = function () {
    var result = D.suiteXlsx(), now = new Date();
    function pad(value) { return value < 10 ? '0' + value : String(value); }
    var stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes());
    D.downloadBlob(result.bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', D.reportPrefix() + '-' + D.phaseFileLabel() + '-Rack1-Test-Features-' + stamp + '.xlsx');
    D.setStatus('Downloaded ' + D.phaseLabel(D.S.phase) + ' unfrozen XLSX workbook with ' + result.count + ' Rack 1 Test Feature case rows.', 'info');
  };
  D.featureCaseTable = function (entries, featureName) {
    var scroll = D.el('div', 'feature-table-scroll');
    var table = D.el('table', 'feature-table'), thead = D.el('thead'), header = D.el('tr');
    ['ID', 'Title', 'State', 'Latest Test Result', 'Changed', 'Priority', 'Actual Start', 'Actual Completion', 'Estimate Start', 'Estimate Completion', 'Script type', 'CRC SDK', 'IGS Owner', 'Linked Bugs', 'Comments'].forEach(function (label) { header.appendChild(D.el('th', null, label)); });
    thead.appendChild(header); table.appendChild(thead);
    var tbody = D.el('tbody');
    entries.forEach(function (entry) {
      var testCase = entry.testCase, fields = testCase.suiteFields || {}, metrics = testCase.metrics || {}, execution = testCase.execution || {};
      var row = D.el('tr', 'feature-case-row'); row.style.borderLeftColor = D.colorFor(testCase.state);
      row.title = 'Rack: ' + entry.rack.label + ' · Feature: ' + featureName + ' · State: ' + testCase.state;
      var idCell = D.el('td', 'feature-id'), idLink = D.el('a', 'caseid', String(testCase.id));
      idLink.href = D.wiUrl(testCase.id); idLink.target = '_blank'; idLink.rel = 'noopener'; idCell.appendChild(idLink); row.appendChild(idCell);
      row.appendChild(D.el('td', 'feature-title', testCase.title));
      var stateCell = D.el('td'); stateCell.appendChild(D.chip(testCase.state)); row.appendChild(stateCell);
      var resultCell = D.el('td', 'result-link');
      var caseOutcome = D.caseOutcome(testCase);
      if (caseOutcome) { var resultLink = D.el('a', null, caseOutcome.outcome + (caseOutcome.planName ? ' · Execute Test Point' : ' · Run #' + caseOutcome.runId)); resultLink.href = caseOutcome.url || caseOutcome.runUrl || D.wiUrl(testCase.id); resultLink.target = '_blank'; resultLink.rel = 'noopener'; resultCell.appendChild(resultLink); }
      else resultCell.textContent = 'Active';
      row.appendChild(resultCell);
      row.appendChild(D.el('td', null, D.fmt(testCase.changed)));
      var priority = D.priorityLevel(metrics.priority);
      row.appendChild(D.el('td', null, D.hasMetric(metrics.priority) ? (priority ? 'P' + priority : D.displayFieldValue(metrics.priority)) : '-'));
      row.appendChild(D.el('td', null, D.fmt(execution.actualStartDate)));
      row.appendChild(D.el('td', null, D.fmt(execution.actualCompletionDate)));
      row.appendChild(D.el('td', null, D.fmt(execution.estimateStartDate)));
      row.appendChild(D.el('td', null, D.fmt(execution.estimateCompletionDate)));
      row.appendChild(D.el('td', null, D.displayFieldValue(fields.scriptType)));
      row.appendChild(D.el('td', null, D.displayFieldValue(fields.crcSdk)));
      row.appendChild(D.el('td', 'feature-owner', D.displayFieldValue(fields.igsOwner)));
      var bugs = D.el('td', 'feature-bugs');
      if ((testCase.bugs || []).length) (testCase.bugs || []).forEach(function (bug) { bugs.appendChild(D.bugLink(bug)); });
      else bugs.textContent = '-';
      row.appendChild(bugs);
      var comments = D.displayFieldValue(fields.comments), commentsCell = D.el('td', 'feature-comments', comments);
      commentsCell.title = comments === '-' ? '' : comments; row.appendChild(commentsCell);
      row._featureSearch = [testCase.id, testCase.title, featureName, entry.rack.label, testCase.state, caseOutcome && caseOutcome.outcome, caseOutcome && (caseOutcome.runId || caseOutcome.planName), metrics.priority,
        metrics.sampleSize, metrics.numberOfCycles, metrics.testDuration, D.fmt(testCase.changed), D.fmt(execution.actualStartDate), D.fmt(execution.actualCompletionDate), D.fmt(execution.estimateStartDate), D.fmt(execution.estimateCompletionDate),
        (testCase.bugs || []).map(function (bug) { return 'BUG #' + bug.id + ' ' + bug.title + ' ' + bug.state; }).join(' '),
        D.displayFieldValue(fields.scriptType), D.displayFieldValue(fields.crcSdk), D.displayFieldValue(fields.igsOwner), comments].join(' ').toLowerCase();
      tbody.appendChild(row);
    });
    table.appendChild(tbody); scroll.appendChild(table); return scroll;
  };
  D.suitePanel = function () {
    var wrap = D.el('div'), groups = D.featureInventory(), allEntries = [];
    groups.forEach(function (group) { allEntries = allEntries.concat(group.cases); });
    var phaseRacks = D.phaseRacks(), rackCaseCount = phaseRacks[0] ? D.collect(phaseRacks[0], 'Test Case').length : 0;
    var unmapped = (groups.filter(function (group) { return group.name === 'Unmapped'; })[0] || { cases: [] }).cases.length;
    var sticky = D.el('div', 'suite-sticky'), cards = D.el('div', 'cards');
    [
      D.card('RACK 1 TEST FEATURES', groups.filter(function (group) { return group.name !== 'Unmapped'; }).length, '#38bdf8'),
      D.card('RACK 1 CASES', rackCaseCount, '#34d399'),
      D.card('LISTED / RACK 1 CASES', allEntries.length + ' / ' + rackCaseCount, allEntries.length === rackCaseCount ? '#34d399' : '#fb7185'),
      D.card('UNMAPPED CASES', unmapped, unmapped ? '#fb7185' : '#2dd4bf')
    ].forEach(function (card) { cards.appendChild(card); });
    sticky.appendChild(cards); wrap.appendChild(sticky);
    wrap.appendChild(D.el('p', 'suite-intro', 'This ' + D.phaseLabel(D.S.phase) + ' list is rebuilt directly from the current Rack 1 Feature hierarchy after every query. Every Rack 1 Test Case in this phase is grouped under its nearest parent Test Feature and uses the same live State, Outcome, Bug and metric data as the Rack 1 tab.'));
    var toolbar = D.el('div', 'suite-toolbar');
    var expand = D.el('button', null, 'Expand all'), collapse = D.el('button', null, 'Collapse all');
    var download = D.el('button', 'primary', 'Download Excel (.xlsx)'), search = D.el('input');
    download.id = 'suiteExcelBtn'; download.title = 'Download all Rack 1 Test Feature case fields for Excel';
    search.placeholder = 'Search feature / case / state / field …';
    toolbar.appendChild(expand); toolbar.appendChild(collapse); toolbar.appendChild(download); toolbar.appendChild(search); wrap.appendChild(toolbar);
    var groupsHost = D.el('div', 'feature-groups'); wrap.appendChild(groupsHost);
    groups.forEach(function (group, index) {
      var details = D.el('details', 'feature-group'); if (index === 0) details.open = true;
      var summary = D.el('summary', 'feature-summary');
      summary.appendChild(D.el('span', 'feature-group-name', group.name)); summary.appendChild(D.el('span', 'suite-pill', group.cases.length + ' cases'));
      details.appendChild(summary);
      var body = D.el('div', 'feature-group-body'); body.appendChild(D.featureCaseTable(group.cases, group.name)); details.appendChild(body);
      groupsHost.appendChild(details);
    });
    expand.addEventListener('click', function () { wrap.querySelectorAll('details.feature-group').forEach(function (details) { details.open = true; }); });
    collapse.addEventListener('click', function () { wrap.querySelectorAll('details.feature-group').forEach(function (details) { details.open = false; }); });
    download.addEventListener('click', function () { D.exportSuiteExcel(); });
    search.addEventListener('input', function () { D.applySuiteFilter(wrap, search.value); });
    return wrap;
  };
  D.applySuiteFilter = function (panel, text) {
    text = String(text || '').trim().toLowerCase();
    panel.querySelectorAll('.feature-case-row').forEach(function (row) { row.classList.toggle('hide', !!text && row._featureSearch.indexOf(text) < 0); });
    panel.querySelectorAll('.feature-group').forEach(function (group) {
      var visible = group.querySelectorAll('.feature-case-row:not(.hide)').length;
      group.classList.toggle('hide', !!text && !visible);
      if (text && visible) group.open = true;
    });
  };
  D.rackTable = function (racks) {
    var stateSet = {};
    var rows = (racks || D.phaseRacks()).map(function (r) {
      var m = D.countStates(D.collect(r, 'Test Case').filter(D.inRange));
      for (var k in m) stateSet[k] = 1; return { r: r, m: m };
    });
    var states = D.orderStates(Object.keys(stateSet));
    if (!states.length) return D.el('div', 'empty', 'No data in the selected time range');
    var t = D.el('table'), thead = D.el('thead'), hr = D.el('tr');
    hr.appendChild(D.el('th', null, 'Rack'));
    states.forEach(function (s) { hr.appendChild(D.el('th', 'num', s)); });
    hr.appendChild(D.el('th', 'num', 'Total')); thead.appendChild(hr); t.appendChild(thead);
    var tb = D.el('tbody'), totals = {}, grand = 0;
    rows.forEach(function (row) {
      var tr = D.el('tr'), td0 = D.el('td');
      var a = D.el('a', null, row.r.label + ' — ' + row.r.title.replace(/^(\[[^\]]*\]\s*)+/, ''));
      a.href = D.wiUrl(row.r.id); a.target = '_blank'; a.rel = 'noopener'; td0.appendChild(a); tr.appendChild(td0);
      var tot = 0;
      states.forEach(function (s) { var v = row.m[s] || 0; tot += v; totals[s] = (totals[s] || 0) + v; tr.appendChild(D.el('td', 'num', String(v))); });
      grand += tot; tr.appendChild(D.el('td', 'num', String(tot))); tb.appendChild(tr);
    });
    var tr2 = D.el('tr', 'total'); tr2.appendChild(D.el('td', null, 'Total'));
    states.forEach(function (s) { tr2.appendChild(D.el('td', 'num', String(totals[s] || 0))); });
    tr2.appendChild(D.el('td', 'num', String(grand))); tb.appendChild(tr2); t.appendChild(tb); return t;
  };
  D.updateStickyOffset = function () {
    var top = document.getElementById('dvdashTop'), controls = top || document.querySelector('.controls');
    var pinned = top ? getComputedStyle(top).position === 'sticky' : true;
    if (controls) document.documentElement.style.setProperty('--dvdash-controls-height', (pinned ? Math.ceil(controls.getBoundingClientRect().height) : 0) + 'px');
    requestAnimationFrame(D.fitCardValues);
  };
  D.installStickyOffset = function () {
    if (window.__dvdashControlsObserver && window.__dvdashControlsObserver.disconnect) window.__dvdashControlsObserver.disconnect();
    if (window.__dvdashStickyResize) window.removeEventListener('resize', window.__dvdashStickyResize);
    window.__dvdashStickyResize = D.updateStickyOffset; window.addEventListener('resize', window.__dvdashStickyResize);
    if (window.ResizeObserver) {
      window.__dvdashControlsObserver = new ResizeObserver(D.updateStickyOffset);
      var controls = document.getElementById('dvdashTop') || document.querySelector('.controls'); if (controls) window.__dvdashControlsObserver.observe(controls);
    }
    D.updateStickyOffset(); requestAnimationFrame(D.updateStickyOffset);
  };
  D.refreshQuerySelector = function () {
    var select = document.getElementById('querySel'); if (!select) return;
    select.innerHTML = '';
    (D.S.queries || []).forEach(function (query) {
      var option = D.el('option', null, query.name + ' · ' + query.project); option.value = D.queryKey(query);
      if (option.value === D.S.activeQueryKey) option.selected = true;
      select.appendChild(option);
    });
  };
  D.refreshPhaseTabs = function () {
    var counts = D.phaseCounts();
    ['phase1', 'phase2'].forEach(function (phase) {
      var button = document.querySelector('.phase-tab[data-phase="' + phase + '"]'); if (!button) return;
      var active = (!D.S.view || D.S.view === 'dashboard') && D.S.phase === phase;
      button.textContent = D.phaseLabel(phase) + ' · ' + counts[phase] + ' Cases';
      button.classList.toggle('active', active); button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    var extras = typeof D.queryExtras === 'function' ? D.queryExtras() : null;
    Array.prototype.forEach.call(document.querySelectorAll('.phase-tab[data-view]'), function (button) {
      var view = button.getAttribute('data-view'), available = view.indexOf('links:') === 0 || !!(extras && (view === 'bugs' ? extras.bugQuery : extras.portal)), active = D.S.view === view;
      button.style.display = available ? '' : 'none';
      if (view === 'bugs') { var list = D.S.bugList || {}; button.textContent = 'Bug List' + (list.status === 'ok' ? ' · ' + list.items.length + ' Bugs' : list.status === 'loading' ? ' · …' : ''); }
      button.classList.toggle('active', active); button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  };
  D.switchPhase = function (phase) {
    if (phase !== 'phase1' && phase !== 'phase2') return;
    D.S.phase = phase; D.S.active = 0; D.S.view = 'dashboard';
    try { localStorage.setItem('dvdashPhase', phase); localStorage.setItem('dvdashView', 'dashboard'); } catch (error) { }
    D.updateIdentity(); D.refreshPhaseTabs(); D.renderExtraView(); D.buildPanels(); D.refresh();
  };
  D.updateIdentity = function () {
    var query = D.activeQuery(), phaseRacks = D.phaseRacks(), rackText = phaseRacks.length ? (' — ' + D.phaseLabel(D.S.phase) + ' — ' + phaseRacks.length + ' Racks Test Status Dashboard') : (' — ' + D.phaseLabel(D.S.phase) + ' Test Status Dashboard');
    document.title = query.name + ' Test Status Dashboard';
    var title = document.getElementById('dashboardTitle'); if (title) title.textContent = query.name + rackText;
    var source = document.getElementById('querySource');
    if (source) { source.textContent = 'Azure DevOps Query: ' + query.name; source.href = query.queryUrl; }
    D.refreshQuerySelector(); D.refreshPhaseTabs();
  };
  D.switchQuery = function (key) {
    var query = (D.S.queries || []).filter(function (item) { return D.queryKey(item) === key; })[0]; if (!query) return;
    D.applyQuery(query, true); D.S.active = 0; D.S.racks = []; D.S.loadedAt = null; D.S.snapshotComparison = null; D.S.bugList = { status: 'idle', items: [] };
    if ((D.S.view === 'bugs' || D.S.view === 'portal') && !D.queryExtras()) D.S.view = 'dashboard';
    D.updateIdentity(); D.renderExtraView(); D.buildPanels(); D.load();
  };
  D.openQueryManager = function () {
    var old = document.querySelector('.query-modal-backdrop'); if (old) old.remove();
    var backdrop = D.el('div', 'query-modal-backdrop'), modal = D.el('section', 'query-modal');
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'queryManagerTitle');
    var head = D.el('div', 'query-modal-head'), title = D.el('h2', null, 'Manage Azure DevOps Queries'); title.id = 'queryManagerTitle'; head.appendChild(title);
    var close = D.el('button', null, 'Close'); close.addEventListener('click', function () { backdrop.remove(); }); head.appendChild(close); modal.appendChild(head);
    var form = D.el('div', 'query-form'), nameLabel = D.el('label', null, 'Display name (optional)'), nameInput = D.el('input'); nameInput.placeholder = 'Example: C4144 DV-Scale'; nameLabel.appendChild(nameInput);
    var urlLabel = D.el('label', null, 'Azure DevOps Query URL'), urlInput = D.el('input'); urlInput.placeholder = 'https://azurecsi.visualstudio.com/Project/_queries/query/{id}/'; urlLabel.appendChild(urlInput);
    var add = D.el('button', 'primary', 'Add Query'); form.appendChild(nameLabel); form.appendChild(urlLabel); form.appendChild(add); modal.appendChild(form);
    modal.appendChild(D.el('p', 'query-help', 'Queries are saved only in this browser. The dashboard performs read-only API calls and never changes the Query or any work item.'));
    var error = D.el('div', 'query-error'); modal.appendChild(error);
    var list = D.el('div', 'query-list'); modal.appendChild(list);
    function renderList() {
      list.innerHTML = '';
      (D.S.queries || []).forEach(function (query) {
        var row = D.el('div', 'query-list-row'), info = D.el('div'), name = D.el('div', 'query-list-name', query.name + (D.queryKey(query) === D.S.activeQueryKey ? ' · Active' : ''));
        info.appendChild(name); info.appendChild(D.el('div', 'query-list-meta', query.orgName + ' / ' + query.project + ' / ' + query.queryId)); row.appendChild(info);
        if (query.builtin) row.appendChild(D.el('span', 'small', 'Built in'));
        else {
          var remove = D.el('button', null, 'Remove'); remove.addEventListener('click', function () {
            var wasActive = D.queryKey(query) === D.S.activeQueryKey;
            D.S.queries = D.S.queries.filter(function (item) { return D.queryKey(item) !== D.queryKey(query); }); D.saveQueryCatalog();
            if (wasActive) { D.applyQuery(D.S.queries[0], true); D.S.active = 0; D.updateIdentity(); D.load(); }
            renderList(); D.refreshQuerySelector();
          }); row.appendChild(remove);
        }
        list.appendChild(row);
      });
    }
    add.addEventListener('click', function () {
      error.textContent = '';
      try {
        var query = D.parseQueryUrl(urlInput.value, nameInput.value), key = D.queryKey(query);
        if ((D.S.queries || []).some(function (item) { return D.queryKey(item) === key; })) throw new Error('This Query is already in the selector.');
        D.S.queries.push(query); D.saveQueryCatalog(); D.refreshQuerySelector(); renderList(); nameInput.value = ''; urlInput.value = '';
        D.setStatus('Added Query "' + query.name + '" to this browser. Select it from the Query menu to load its dashboard.', 'info');
      } catch (addError) { error.textContent = String((addError && addError.message) || addError); }
    });
    backdrop.addEventListener('click', function (event) { if (event.target === backdrop) backdrop.remove(); });
    renderList(); backdrop.appendChild(modal); document.body.appendChild(backdrop); urlInput.focus();
  };
  D.buildShell = function () {
    document.head.innerHTML = ''; document.body.innerHTML = '';
    document.title = D.activeQuery().name + ' Test Status Dashboard';
    var st = D.el('style'); st.textContent = D.CSS; document.head.appendChild(st);
    var mc = D.el('meta'); mc.setAttribute('charset', 'utf-8'); document.head.appendChild(mc);

    // Title bar, controls and Phase / Bug List / Portal tabs stay pinned at the top; the summary cards pin below them.
    var topBar = D.el('div', 'dvdash-top'); topBar.id = 'dvdashTop'; document.body.appendChild(topBar);
    var header = D.el('header');
    var left = D.el('div');
    var dashboardTitle = D.el('h1', null, D.activeQuery().name + ' — Test Status Dashboard'); dashboardTitle.id = 'dashboardTitle'; left.appendChild(dashboardTitle);
    var sub = D.el('div', 'sub');
    sub.appendChild(document.createTextNode('Source: '));
    var qa = D.el('a', null, 'Azure DevOps Query: ' + D.activeQuery().name); qa.id = 'querySource';
    qa.href = D.CFG.queryUrl; qa.target = '_blank'; qa.rel = 'noopener'; sub.appendChild(qa);
    sub.appendChild(document.createTextNode(' ·  Every open / refresh of this page re-runs the query using the selected mode'));
    left.appendChild(sub); header.appendChild(left);
    var right = D.el('div'); right.style.display = 'flex'; right.style.gap = '8px'; right.style.alignItems = 'center'; right.style.flexWrap = 'wrap';
    var upd = D.el('span', 'sub', 'Updated: —'); upd.id = 'updated'; right.appendChild(upd);
    var rb = D.el('button', 'primary', 'Re-run query'); rb.id = 'reloadBtn'; right.appendChild(rb);
    var eb = D.el('button', null, 'Export offline snapshot .html'); eb.id = 'exportBtn'; right.appendChild(eb);
    header.appendChild(right); topBar.appendChild(header);

    var ctl = D.el('div', 'controls');
    var queryControl = D.el('span', 'query-control'), queryLabel = D.el('label', null, 'Query'), querySelect = D.el('select'); querySelect.id = 'querySel'; queryLabel.appendChild(querySelect);
    var queryManage = D.el('button', null, 'Add / manage'); queryManage.id = 'queryManageBtn'; queryControl.appendChild(queryLabel); queryControl.appendChild(queryManage); ctl.appendChild(queryControl); D.refreshQuerySelector();
    var l0 = D.el('label', null, 'Data source');
    var ms = D.el('select'); ms.id = 'modeSel';
    D.MODES.forEach(function (o) { var op = D.el('option', null, o[1]); op.value = o[0]; if (o[0] === D.S.mode) op.selected = true; ms.appendChild(op); });
    l0.appendChild(ms); ctl.appendChild(l0);

    var pw = D.el('span'); pw.id = 'proxyWrap';
    pw.style.display = D.S.mode === 'proxy' ? 'inline-flex' : 'none';
    pw.style.gap = '6px'; pw.style.alignItems = 'center';
    var pi = D.el('input'); pi.id = 'proxyInput'; pi.value = D.getProxy(); pi.placeholder = 'http://localhost:8080'; pi.style.minWidth = '210px';
    var ps = D.el('button', null, 'Save proxy'); ps.id = 'proxySave';
    pw.appendChild(pi); pw.appendChild(ps); ctl.appendChild(pw);

    var l1 = D.el('label', null, 'Time range (by Changed Date)');
    var rs = D.el('select'); rs.id = 'rangeSel';
    D.RANGES.forEach(function (o) { var op = D.el('option', null, o[1]); op.value = o[0]; if (o[0] === D.S.range) op.selected = true; rs.appendChild(op); });
    l1.appendChild(rs); ctl.appendChild(l1);
    var l2 = D.el('label', null, 'Chart type');
    var ts = D.el('select'); ts.id = 'typeSel';
    [['pie', 'Pie chart'], ['bar', 'Bar chart']].forEach(function (o) { var op = D.el('option', null, o[1]); op.value = o[0]; if (o[0] === D.S.chartType) op.selected = true; ts.appendChild(op); });
    l2.appendChild(ts); ctl.appendChild(l2);
    var l3 = D.el('label', null, ' Auto refresh every 5 min');
    var cb = D.el('input'); cb.type = 'checkbox'; cb.id = 'autoRef'; cb.style.minWidth = 'auto';
    l3.insertBefore(cb, l3.firstChild); ctl.appendChild(l3);
    ctl.appendChild(D.el('span', 'spacer'));
    var lg = D.el('span', 'small'); lg.appendChild(document.createTextNode('State colours: '));
    ['Not Started', 'In Progress', 'Review Result', 'Closed', 'Blocked'].forEach(function (s) { lg.appendChild(D.chip(s)); lg.appendChild(document.createTextNode(' ')); });
    ctl.appendChild(lg);
    var tl = D.el('span', 'small colour-key'); tl.appendChild(document.createTextNode('Work item colours: '));
    ['Feature', 'System Requirement', 'Test Case'].forEach(function (type) { tl.appendChild(D.typeBadge(type)); });
    ctl.appendChild(tl);
    topBar.appendChild(ctl); D.refreshQuerySelector();
    D.installStickyOffset();

    var phaseTabs = D.el('nav', 'phase-tabs'); phaseTabs.id = 'phaseTabs'; phaseTabs.setAttribute('role', 'tablist'); phaseTabs.setAttribute('aria-label', 'Test phase');
    ['phase1', 'phase2'].forEach(function (phase) {
      var phaseButton = D.el('button', 'phase-tab', D.phaseLabel(phase)); phaseButton.setAttribute('role', 'tab'); phaseButton.setAttribute('data-phase', phase);
      phaseButton.addEventListener('click', function () { D.switchPhase(phase); }); phaseTabs.appendChild(phaseButton);
    });
    [['links:phase1', 'Phase 1 Bug Links'], ['links:phase2', 'Phase 2 Bug Links'], ['bugs', 'Bug List'], ['portal', 'MSFT-Misc Portal']].forEach(function (view) {
      var viewButton = D.el('button', 'phase-tab extra-tab', view[1]); viewButton.setAttribute('role', 'tab'); viewButton.setAttribute('data-view', view[0]);
      viewButton.addEventListener('click', function () { D.switchView(view[0]); }); phaseTabs.appendChild(viewButton);
    });
    topBar.appendChild(phaseTabs); D.refreshPhaseTabs();

    var banner = D.el('div', 'banner info', 'Preparing to load…'); banner.id = 'banner'; document.body.appendChild(banner);
    var main = D.el('main', 'dashboard-main');
    var tabs = D.el('div', 'tabs'); tabs.id = 'tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-orientation', 'vertical'); main.appendChild(tabs);
    var panels = D.el('div'); panels.id = 'panels'; main.appendChild(panels);
    document.body.appendChild(main);
    var extraView = D.el('div'); extraView.id = 'extraView'; extraView.style.display = 'none'; document.body.appendChild(extraView);

    querySelect.addEventListener('change', function (event) { D.switchQuery(event.target.value); });
    queryManage.addEventListener('click', D.openQueryManager);
    ms.addEventListener('change', function (e) {
      D.S.mode = e.target.value;
      try { localStorage.setItem('dvdashMode', D.S.mode); } catch (err) { }
      document.getElementById('proxyWrap').style.display = D.S.mode === 'proxy' ? 'inline-flex' : 'none';
      D.updateStickyOffset();
      D.load();
    });
    ps.addEventListener('click', function () {
      var v = document.getElementById('proxyInput').value.trim();
      if (v) { try { localStorage.setItem('dvdashProxy', v); } catch (err) { } D.load(); }
    });
    rs.addEventListener('change', function (e) { D.S.range = e.target.value; D.refresh(); });
    ts.addEventListener('change', function (e) { D.S.chartType = e.target.value; D.refresh(); });
    rb.addEventListener('click', function () { D.load(); });
    eb.addEventListener('click', function () { D.exportHtml(); });
    if (!D._timer) D._timer = setInterval(function () { var c = document.getElementById('autoRef'); if (c && c.checked && D.S.mode !== 'snapshot') D.load(); }, 300000);
  };
  // ---------------------------------------------------------------------------
  // Extra top-level views next to the Phase tabs: Bug List (read-only Bug query)
  // and MSFT-Misc Portal (program links). Keyed by the main Test Case query ID.
  // ---------------------------------------------------------------------------
  D.QUERY_EXTRAS = {
    '9254024e-6a97-44ed-953b-1aa07d38fb48': {
      bugQuery: { name: 'C4143 Scale Test Bugs', org: 'https://azurecsi.visualstudio.com', project: 'Dev', queryId: '6f1d299f-eaa4-4d06-9d7f-0b6161f04788' },
      phase2BugQuery: { name: 'C4143 Phase 2 Bugs', org: 'https://azurecsi.visualstudio.com', project: 'Dev', queryId: 'e3064688-38a0-4639-98fa-f944b149277a' },
      reviewSuite: { plan: 3998844, suite: 4070370 },
      portal: [
        { key: 'outline', title: 'C4143 Outline on SharePoint', note: 'SharePoint outline document', url: '' },
        { key: 'testQuery', title: 'Test plan query (Phase1/Phase2)', note: 'Azure DevOps Query', url: 'https://azurecsi.visualstudio.com/Dev/_queries/query/9254024e-6a97-44ed-953b-1aa07d38fb48/' },
        { key: 'testPlan', title: 'Test Plan (Phase1/Phase2)', note: 'Azure Test Plans · Plan 3998844 · Suite 3998931', url: 'https://azurecsi.visualstudio.com/Dev/_testPlans/define?planId=3998844&suiteId=3998931' },
        { key: 'bugQuery', title: 'Bug query', note: 'Azure DevOps Query used by the Bug List tab', url: 'https://azurecsi.visualstudio.com/Dev/_queries/query/6f1d299f-eaa4-4d06-9d7f-0b6161f04788/' },
        { key: 'logs', title: 'Azure storage account (Logs container)', note: 'npiautoingrasys / logs', url: 'https://ms.portal.azure.com/#view/Microsoft_Azure_Storage/ContainerMenuBlade/~/overview/storageAccountId/%2Fsubscriptions%2F94f4f5c5-3526-4f0d-83e5-2e7946a41b75%2FresourceGroups%2Fnpiautomation%2Fproviders%2FMicrosoft.Storage%2FstorageAccounts%2Fnpiautoingrasys/path/logs/etag/%220x8DF17ED8EFEF525%22/defaultId//publicAccessVal/None' },
        { key: 'crcSdk', title: 'CRC-SDK-Repo', note: 'GitHub · microsoft/CRC-SDK-Ingrasys', url: 'https://github.com/microsoft/CRC-SDK-Ingrasys' }
      ]
    }
  };
  D.queryExtras = function () { var query = D.activeQuery(); return D.QUERY_EXTRAS[String(query && query.queryId || '').toLowerCase()] || null; };
  D.BUG_FIELDS = ['System.Id', 'System.Title', 'System.State', 'System.Reason', 'System.WorkItemType', 'System.AssignedTo', 'System.CreatedBy', 'System.CreatedDate', 'System.ChangedDate', 'System.Tags', 'System.AreaPath', 'Microsoft.VSTS.Common.Severity', 'Microsoft.VSTS.Common.Priority'];
  D.BUG_CLOSED_STATES = ['closed', 'done', 'removed', 'resolved', 'cut'];
  D.bugIsOpen = function (bug) { return D.BUG_CLOSED_STATES.indexOf(String(bug.state || '').trim().toLowerCase()) < 0; };
  D.loadBugList = async function () {
    var extras = D.queryExtras();
    if (!extras || !extras.bugQuery) { D.S.bugList = { status: 'none', items: [] }; return; }
    var cfg = extras.bugQuery, base = D.S.mode === 'proxy' ? D.getProxy() : cfg.org.replace(/\/+$/, '');
    var apiBase = base + '/' + encodeURIComponent(cfg.project) + '/_apis/wit/';
    var pending = D.S.bugList = Object.assign({}, D.S.bugList || {}, { status: 'loading', query: cfg });
    try {
      var configs = [cfg].concat(extras.phase2BugQuery ? [extras.phase2BugQuery] : []), ids = [], seen = {}, memberships = {};
      var queries = await Promise.all(configs.map(function (q) { return D.apiFetch(apiBase + 'wiql/' + q.queryId + '?api-version=6.0&$top=5000'); }));
      queries.forEach(function (wiql, queryIndex) {
        function add(w) { if (!w || w.id == null) return; (memberships[w.id] = memberships[w.id] || {})[queryIndex === 0 ? 'phase1Source' : 'phase2Source'] = true; if (!seen[w.id]) { seen[w.id] = 1; ids.push(w.id); } }
        (wiql.workItems || []).forEach(add);
        (wiql.workItemRelations || []).forEach(function (r) { add(r && r.target); });
      });
      var batches = []; for (var i = 0; i < ids.length; i += 200) batches.push(ids.slice(i, i + 200));
      var fetchBatch = function (batch, fields) {
        return D.apiFetch(apiBase + 'workitemsbatch?api-version=6.0', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: batch, fields: fields, errorPolicy: 'Omit' }) });
      };
      var pages;
      try { pages = await D.mapLimit(batches, 3, function (batch) { return fetchBatch(batch, D.BUG_FIELDS); }); }
      catch (fieldError) { // Severity / Priority may not exist in every process template.
        pages = await D.mapLimit(batches, 3, function (batch) { return fetchBatch(batch, D.BUG_FIELDS.filter(function (f) { return f.indexOf('Microsoft.VSTS') !== 0; })); });
      }
      var byId = {};
      pages.forEach(function (page) { (page.value || []).forEach(function (w) { if (w && w.id != null) byId[w.id] = w; }); });
      var items = ids.map(function (id) { return byId[id]; }).filter(Boolean).map(function (w) {
        var f = w.fields || {};
        return {
          id: w.id, title: f['System.Title'] || '', state: f['System.State'] || '', reason: f['System.Reason'] || '', type: f['System.WorkItemType'] || '', bugQuerySources: memberships[w.id] || {},
          assignedTo: D.displayFieldValue(f['System.AssignedTo']), createdBy: D.displayFieldValue(f['System.CreatedBy']),
          created: f['System.CreatedDate'] || null, changed: f['System.ChangedDate'] || null, tags: f['System.Tags'] || '', area: f['System.AreaPath'] || '',
          severity: f['Microsoft.VSTS.Common.Severity'] || '', priority: f['Microsoft.VSTS.Common.Priority'] != null ? String(f['Microsoft.VSTS.Common.Priority']) : '',
          url: cfg.org.replace(/\/+$/, '') + '/' + encodeURIComponent(cfg.project) + '/_workitems/edit/' + w.id
        };
      }).filter(function (item) { return (!item.type || /bug/i.test(item.type)) && (D.bugPhase(item) === 'phase1' ? (item.bugQuerySources.phase1Source || item.bugQuerySources.phase2Source) : item.bugQuerySources.phase2Source); });
      // Each Bug's own links: Parent (Hierarchy-Reverse), Child (Hierarchy-Forward) and Related, to Test Cases only.
      try {
        var relPages = await D.mapLimit(batches, 3, function (batch) {
          return D.apiFetch(apiBase + 'workitemsbatch?api-version=6.0', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: batch, '$expand': 'relations', errorPolicy: 'Omit' }) });
        });
        var relOf = {}, targets = {}, known = D.caseIndexAll(), reviewFields = {};
        relPages.forEach(function (page) { (page.value || []).forEach(function (w) {
          if (!w) return;
          var fields = w.fields || {};
          var disposition = Object.keys(fields).find(function (key) { return /(?:^|\.)Disposition$/i.test(key); });
          reviewFields[w.id] = disposition ? String(fields[disposition] || '') : '';
          relOf[w.id] = (w.relations || []).map(function (r) {
            var kind = r.rel === 'System.LinkTypes.Hierarchy-Reverse' ? 'parent' : r.rel === 'System.LinkTypes.Hierarchy-Forward' ? 'child' : r.rel === 'System.LinkTypes.Related' ? 'related' : '';
            if (!kind && !/^System\.LinkTypes\.Remote/i.test(r.rel)) kind = r.rel === 'System.LinkTypes.Duplicate-Reverse' ? 'master' : 'other';
            var tid = kind ? D.relationWorkItemId(r) : null; if (!tid) return null;
            if (!known[tid]) targets[tid] = 1;
            return { id: tid, link: kind };
          }).filter(Boolean);
        }); });
        var unknown = Object.keys(targets).map(Number), info = {}, uChunks = [];
        for (var u = 0; u < unknown.length; u += 200) uChunks.push(unknown.slice(u, u + 200));
        var uPages = await D.mapLimit(uChunks, 3, function (chunk) {
          return fetchBatch(chunk, ['System.Id', 'System.WorkItemType', 'System.Title', 'System.TeamProject', 'System.Tags']);
        });
        uPages.forEach(function (page) { (page.value || []).forEach(function (w) { if (w && w.fields) info[w.id] = { type: w.fields['System.WorkItemType'], title: w.fields['System.Title'], project: w.fields['System.TeamProject'], tags: w.fields['System.Tags'] }; }); });
        items.forEach(function (item) {
          var rels = relOf[item.id]; if (!rels) return;
          var isCase = function (r) { return known[r.id] || (info[r.id] && info[r.id].type === 'Test Case'); };
          var dec = function (r) { var k = known[r.id], i = info[r.id] || {}; return { id: r.id, link: r.link, title: k ? k.title : i.title || '', project: i.project || '' }; };
          if (item.bugQuerySources.phase2Source) {
            item.review = {
              disposition: reviewFields[item.id],
              masters: rels.filter(function (r) { return r.link === 'master'; }).map(function (r) { return r.id; }),
              cases: rels.filter(function (r) {
                return known[r.id] ? known[r.id].phase === 'Phase 2' : isCase(r) && D.phaseFromTags(info[r.id].tags) === 'phase2';
              }).map(dec),
              unreadable: rels.filter(function (r) { return !known[r.id] && !info[r.id] && r.link !== 'master'; }).length
            };
          }
          rels = rels.filter(function (r) { return r.link !== 'master' && r.link !== 'other'; });
          item.relCases = { parent: rels.filter(function (r) { return r.link === 'parent' && isCase(r); }).map(dec), other: rels.filter(function (r) { return r.link !== 'parent' && isCase(r); }).map(dec),
            parentOther: rels.filter(function (r) { return r.link === 'parent' && !isCase(r); }).map(function (r) { var i = info[r.id] || {}; return { id: r.id, type: i.type || '?', title: i.title || '' }; }) };
        });
      } catch (relError) { D.S.bugListRelWarning = 'Bug links could not be read: ' + String((relError && relError.message) || relError); }
      if (D.S.bugList !== pending) return;
      D.S.bugList = { status: 'ok', items: items, query: cfg, loadedAt: new Date().toISOString(),
        reviewMissing: ids.filter(function (id) { return memberships[id].phase2Source && !byId[id]; }).length };
    } catch (error) {
      if (D.S.bugList !== pending) return;
      D.S.bugList = { status: 'error', items: (D.S.bugList && D.S.bugList.items) || [], query: cfg, error: String((error && error.message) || error) };
    }
  };
  D.caseIndexAll = function () {
    var map = {};
    ['phase1', 'phase2'].forEach(function (phase) { D.phaseRacks(phase).forEach(function (rack) { D.collect(rack, 'Test Case').forEach(function (c) { map[c.id] = { id: c.id, title: c.title, rack: rack.label, phase: D.phaseLabel(phase), point: c.latestTestPoint || null }; }); }); });
    return map;
  };
  // Test Cases linked to a Bug, from the Bug's own links: Parent (expected exactly one) and Child / Related.
  // Falls back to the Case-side links when the Bug's relations could not be read.
  // Order linked Cases by Phase, then Rack 1 → 5, then Case ID; Cases outside the Query go last.
  D.sortCaseLinks = function (list) {
    function rackNo(l) { var m = /(\d+)\s*$/.exec(l.rack || ''); return l.rack ? (m ? +m[1] : 98) : 99; }
    return list.slice().sort(function (a, b) { return ((a.phase === 'Phase 2') - (b.phase === 'Phase 2')) || rackNo(a) - rackNo(b) || (+a.caseId - +b.caseId); });
  };
  D.bugLinkedCases = function (bug, fallback, index) {
    var res = D.bugLinkedCasesRaw(bug, fallback, index);
    res.parent = D.sortCaseLinks(res.parent); res.other = D.sortCaseLinks(res.other);
    return res;
  };
  D.bugLinkedCasesRaw = function (bug, fallback, index) {
    index = index || D.caseIndexAll();
    function dec(r) { var k = index[r.id] || {}; return { caseId: r.id, link: r.link, title: k.title || r.title || '', rack: k.rack || '', phase: k.phase || '', project: r.project || '' }; }
    if (bug.relCases) return { parent: bug.relCases.parent.map(dec), other: bug.relCases.other.map(dec), parentOther: bug.relCases.parentOther || [], source: 'bug' };
    var list = (fallback || {})[String(bug.id)] || [];
    return { parent: list.filter(function (l) { return l.link !== 'related'; }).map(function (l) { return Object.assign({}, l, { link: 'parent' }); }),
      other: list.filter(function (l) { return l.link !== 'child'; }).map(function (l) { return Object.assign({}, l, { link: 'related' }); }), parentOther: [], source: 'case' };
  };
  D.caseLinkLabel = function (l) { return (l.rack ? (l.phase === 'Phase 2' ? 'P2 · ' : '') + l.rack + ' · ' : (l.project ? l.project + ' · ' : 'Not in query · ')) + '#' + l.caseId; };
  // Every Case a Bug is linked to, as Child (any Child link, verified or not) or Related, across both Phases.
  D.bugCaseLinks = function () {
    var map = {};
    ['phase1', 'phase2'].forEach(function (phase) {
      D.phaseRacks(phase).forEach(function (rack) {
        D.collect(rack, 'Test Case').forEach(function (testCase) {
          var kinds = {};
          (testCase.childBugsRaw || []).concat(testCase.bugs || []).forEach(function (b) { (kinds[b.id] = kinds[b.id] || {}).child = true; });
          (testCase.relatedBugs || []).forEach(function (b) { (kinds[b.id] = kinds[b.id] || {}).related = true; });
          Object.keys(kinds).forEach(function (id) {
            var list = map[id] = map[id] || [];
            if (list.some(function (l) { return l.caseId === testCase.id; })) return;
            var k = kinds[id];
            list.push({ caseId: testCase.id, rack: rack.label, phase: D.phaseLabel(phase), title: testCase.title, link: k.child && k.related ? 'both' : k.child ? 'child' : 'related' });
          });
        });
      });
    });
    Object.keys(map).forEach(function (id) { map[id].sort(function (a, b) { return String(a.phase).localeCompare(String(b.phase)) || String(a.rack).localeCompare(String(b.rack), undefined, { numeric: true }); }); });
    return map;
  };
  // Bug states get their own palette with clearly separated hues (the Case palette reuses blue/cyan/teal).
  D.BUG_STATE_COLORS = { 'New': '#60a5fa', 'Proposed': '#60a5fa', 'Approved': '#a3e635', 'Committed': '#f472b6', 'Active': '#c4b5fd', 'In Progress': '#fb923c', 'Resolved': '#facc15', 'Closed': '#34d399', 'Done': '#34d399', 'Removed': '#94a3b8', 'Unknown': '#94a3b8' };
  D.BUG_STATE_ORDER = ['New', 'Proposed', 'Approved', 'Committed', 'Active', 'In Progress', 'Resolved', 'Closed', 'Done', 'Removed', 'Unknown'];
  D.BUG_STATE_FALLBACK = ['#2dd4bf', '#a3e635', '#e879f9', '#38bdf8', '#fda4af'];
  D.bugStateColor = function (state) {
    if (D.BUG_STATE_COLORS[state]) return D.BUG_STATE_COLORS[state];
    var h = 0, text = String(state || ''); for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
    return D.BUG_STATE_FALLBACK[h % D.BUG_STATE_FALLBACK.length];
  };
  D.orderBugStates = function (keys) {
    return D.BUG_STATE_ORDER.filter(function (s) { return keys.indexOf(s) >= 0; }).concat(keys.filter(function (s) { return D.BUG_STATE_ORDER.indexOf(s) < 0; }).sort());
  };
  D.severityColor = function (s) {
    var v = String(s || '').toLowerCase();
    if (v.indexOf('1') === 0 || v.indexOf('critical') >= 0) return '#f87171';
    if (v.indexOf('2') === 0 || v.indexOf('high') >= 0) return '#fb923c';
    if (v.indexOf('3') === 0 || v.indexOf('medium') >= 0) return '#fbbf24';
    if (v.indexOf('4') === 0 || v.indexOf('low') >= 0) return '#34d399';
    return '#94a3b8';
  };
  // Bug List exports (current filter and sort): CSV, Excel (.xlsx) and a print-ready PDF.
  D.BUG_EXPORT_HEADERS = ['Bug ID', 'Title', 'State', 'Reason', 'Severity', 'Priority', 'Assigned To', 'Created By', 'Created', 'Changed', 'Parent Test Case', 'Child / Related Test Cases', 'Tags', 'Area Path', 'URL'];
  D.bugExportRow = function (bug, caseLinks) {
    var c = caseLinks && !Array.isArray(caseLinks) ? caseLinks : { parent: (caseLinks || []).filter(function (l) { return l.link !== 'related'; }), other: (caseLinks || []).filter(function (l) { return l.link === 'related'; }) };
    var fmtL = function (l) { return D.caseLinkLabel(l) + (l.link && l.link !== 'parent' ? ' (' + (l.link === 'child' ? 'Child' : 'Related') + ')' : ''); };
    return [bug.id, bug.title, bug.state, bug.reason, bug.severity, bug.priority, bug.assignedTo && bug.assignedTo !== '-' ? bug.assignedTo : 'Unassigned', bug.createdBy && bug.createdBy !== '-' ? bug.createdBy : '',
      D.fmt(bug.created), D.fmt(bug.changed), (c.parent || []).map(fmtL).join('; '), (c.other || []).map(fmtL).join('; '), bug.tags, bug.area, bug.url];
  };
  D.bugExportName = function (ext) { var sub = D.S.bugSub === 'phase2' ? 'Phase-2-' : D.S.bugSub === 'phase1' ? 'Phase-1-' : ''; return D.reportPrefix() + '-Bug-List-' + sub + D.reportStamp() + '.' + ext; };
  // Phase of a Bug: Phase 2 when its Tags contain C4143_Scale_Phase2 (case, space, _ and - ignored); otherwise Phase 1.
  D.BUG_PHASE2_TAG = 'C4143_Scale_Phase2';
  D.bugPhase = function (bug) {
    var want = D.tagTokens(D.BUG_PHASE2_TAG)[0];
    return D.tagTokens(bug && bug.tags).indexOf(want) >= 0 ? 'phase2' : 'phase1';
  };
  D.bugPhaseSummary = function (items) {
    var res = { phase1: [], phase2: [] };
    (items || []).forEach(function (b) {
      if (!b.bugQuerySources) { res[D.bugPhase(b)].push(b); return; }
      if (D.bugPhase(b) === 'phase1' && (b.bugQuerySources.phase1Source || b.bugQuerySources.phase2Source)) res.phase1.push(b);
      if (D.bugPhase(b) === 'phase2' && b.bugQuerySources.phase2Source) res.phase2.push(b);
    });
    return res;
  };
  D.bugListOverview = function (all, linkedOf) {
    var wrap = D.el('div'), split = D.bugPhaseSummary(all), sets = [['Phase 1', split.phase1], ['Phase 2', split.phase2], ['Total', all]];
    var cards = D.el('div', 'cards');
    [D.card('TOTAL BUGS', all.length, '#fb923c'), D.card('PHASE 1 BUGS', split.phase1.length, '#38bdf8'), D.card('PHASE 2 BUGS', split.phase2.length, '#c084fc'),
      D.card('PHASE 1 OPEN', split.phase1.filter(D.bugIsOpen).length, '#f87171'), D.card('PHASE 2 OPEN', split.phase2.filter(D.bugIsOpen).length, '#f87171')].forEach(function (c) { cards.appendChild(c); });
    wrap.appendChild(cards);
    wrap.appendChild(D.el('div', 'small fb-note', 'Phase 2: Bugs tagged ' + D.BUG_PHASE2_TAG + ' from the new query. Phase 1: Bugs without this tag from either query. Closed Bugs returned by either query are included; total counts unique Bug IDs.'));
    var states = D.orderBugStates(Object.keys(all.reduce(function (m, b) { m[b.state || 'Unknown'] = 1; return m; }, {})));
    var sevs = Object.keys(all.reduce(function (m, b) { m[b.severity || 'Not set'] = 1; return m; }, {})).sort();
    var rows = [['Bugs', function (l) { return l.length; }, 'bold'], ['Open', function (l) { return l.filter(D.bugIsOpen).length; }],
      ['With parent Test Case', function (l) { return l.filter(function (b) { return linkedOf[b.id].parent.length; }).length; }],
      ['No parent Test Case', function (l) { return l.filter(function (b) { return !linkedOf[b.id].parent.length; }).length; }, 'warn']]
      .concat([['State', null, 'section']]).concat(states.map(function (st) { return ['· ' + st, function (l) { return l.filter(function (b) { return (b.state || 'Unknown') === st; }).length; }]; }))
      .concat([['Severity', null, 'section']]).concat(sevs.map(function (sv) { return ['· ' + sv, function (l) { return l.filter(function (b) { return (b.severity || 'Not set') === sv; }).length; }]; }));
    var box = D.box('Phase 1 vs Phase 2'), sc = D.el('div', 'table-scroll'), t = D.el('table', 'fb-sum bug-phase-sum'), hr = D.el('tr'), th = D.el('thead');
    hr.appendChild(D.el('th', null, '')); sets.forEach(function (x) { hr.appendChild(D.el('th', 'num', x[0])); }); th.appendChild(hr); t.appendChild(th);
    var tb = D.el('tbody');
    rows.forEach(function (r) {
      var tr = D.el('tr', r[2] === 'section' ? 'bug-phase-section' : null); tr.appendChild(D.el('td', r[2] === 'bold' ? 'bold' : null, r[0]));
      sets.forEach(function (x) { var v = r[1] ? r[1](x[1]) : ''; tr.appendChild(D.el('td', 'num' + (r[2] === 'warn' && v ? ' conv-bad' : '') + (r[2] === 'bold' ? ' bold' : ''), String(v))); });
      tb.appendChild(tr);
    });
    t.appendChild(tb); sc.appendChild(t); box.appendChild(sc); wrap.appendChild(box);
    var grid = D.el('div', 'grid');
    [['Phase 1', split.phase1], ['Phase 2', split.phase2]].forEach(function (x) {
      var counts = {}; x[1].forEach(function (b) { var st = b.state || 'Unknown'; counts[st] = (counts[st] || 0) + 1; });
      var b = D.box(x[0] + ' — Bug state (' + x[1].length + ')');
      if (!x[1].length) b.appendChild(D.el('div', 'empty', 'No Bugs'));
      else { var c = D.el('div', 'chartwrap'); c.appendChild(D.pie(counts, D.orderBugStates, D.bugStateColor, 'bugs')); b.appendChild(c); b.appendChild(D.legend(counts, D.orderBugStates, D.bugStateColor)); }
      grid.appendChild(b);
    });
    wrap.appendChild(grid);
    return wrap;
  };
  D.bugFilterLabel = function () {
    var st = D.S.bugFilterState || '__all', q = String(D.S.bugFilterText || '').trim();
    return (st === '__all' ? 'All states' : st === '__open' ? 'Open only' : 'State = ' + st) + (q ? ' · search "' + q + '"' : '');
  };
  D.bugExportQuery = function () {
    var extras = D.queryExtras() || {};
    return D.S.bugSub === 'phase2' && extras.phase2BugQuery ? extras.phase2BugQuery : extras.bugQuery;
  };
  D.exportBugCsv = function (visible) {
    var lines = [D.BUG_EXPORT_HEADERS.map(D.csvValue).join(',')];
    visible.forEach(function (v) { lines.push(D.bugExportRow(v.bug, v.links).map(D.csvValue).join(',')); });
    D.downloadBlob('﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8', D.bugExportName('csv'));
    D.setStatus('Downloaded Bug List CSV with ' + visible.length + ' Bug(s) (' + D.bugFilterLabel() + ').', 'info');
  };
  D.exportBugExcel = function (visible, all) {
    var rows = visible.map(function (v) { var r = D.bugExportRow(v.bug, v.links); r[0] = { value: v.bug.id, href: v.bug.url }; r[14] = { value: v.bug.url, href: v.bug.url }; return r; });
    function countBy(list, fn, order) { var m = {}; list.forEach(function (b) { var k = fn(b) || 'Not set'; m[k] = (m[k] || 0) + 1; }); return (order ? order(Object.keys(m)) : Object.keys(m).sort()).map(function (k) { return [k, m[k]]; }); }
    var bugs = visible.map(function (v) { return v.bug; }), summary = [
      ['Query', D.bugExportQuery() ? D.bugExportQuery().name : ''], ['Generated', D.fmt(new Date().toISOString())], ['Filter', D.bugFilterLabel()],
      ['Bugs in export', bugs.length], ['Bugs in query', all.length], ['Open', bugs.filter(D.bugIsOpen).length], ['', '']
    ].concat([['State', 'Count']]).concat(countBy(bugs, function (b) { return b.state; }, D.orderBugStates)).concat([['', ''], ['Severity', 'Count']]).concat(countBy(bugs, function (b) { return b.severity; }));
    var bytes = D.xlsxWorkbook([
      { name: 'Bugs', headers: D.BUG_EXPORT_HEADERS, rows: rows, widths: [70, 420, 90, 110, 110, 70, 160, 160, 120, 120, 220, 300, 200, 220, 320] },
      { name: 'Summary', headers: ['Item', 'Value'], rows: summary, widths: [160, 360] }
    ]);
    D.downloadBlob(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', D.bugExportName('xlsx'));
    D.setStatus('Downloaded Bug List Excel with ' + visible.length + ' Bug(s) (' + D.bugFilterLabel() + ').', 'info');
  };
  D.exportBugPdf = function (visible, charts) {
    var esc = D.xmlEsc, bugs = visible.map(function (v) { return v.bug; });
    var open = bugs.filter(D.bugIsOpen).length, resolved = bugs.filter(function (b) { return /^resolved$/i.test(b.state); }).length, closed = bugs.filter(function (b) { return /^(closed|done)$/i.test(b.state); }).length;
    var query = D.bugExportQuery();
    var rowsHtml = visible.map(function (v) {
      var b = v.bug;
      return '<tr><td class="n"><a href="' + esc(b.url) + '">' + esc(b.id) + '</a></td><td>' + esc(b.title) + '</td>'
        + '<td><span class="chip" style="background:' + D.bugStateColor(b.state || 'Unknown') + '">' + esc(b.state || 'Unknown') + '</span></td>'
        + '<td>' + (b.severity ? '<span class="chip" style="background:' + D.severityColor(b.severity) + '">' + esc(b.severity) + '</span>' : '-') + '</td>'
        + '<td class="n">' + esc(b.priority || '-') + '</td><td>' + esc(b.assignedTo && b.assignedTo !== '-' ? b.assignedTo : 'Unassigned') + '</td><td>' + esc(b.createdBy && b.createdBy !== '-' ? b.createdBy : '-') + '</td>'
        + '<td>' + esc(D.fmt(b.created)) + '</td><td>' + esc(D.fmt(b.changed)) + '</td>'
        + '<td>' + esc(((v.links && v.links.parent) || []).map(D.caseLinkLabel).join(', ') || 'None') + '</td><td>' + esc(((v.links && v.links.other) || []).map(function (l) { return D.caseLinkLabel(l) + (l.link === 'child' ? ' C' : ' R'); }).join(', ') || '-') + '</td></tr>';
    }).join('');
    var css = '@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:"Segoe UI",Roboto,"Noto Sans TC","Microsoft JhengHei",sans-serif;color:#111827;font-size:10px;margin:0}'
      + 'h1{font-size:18px;margin:0 0 2px}.meta{color:#4b5563;margin-bottom:10px}.cards{display:flex;gap:8px;margin-bottom:10px}.card{flex:1;border:1px solid #d1d5db;border-left:4px solid var(--c);border-radius:6px;padding:6px 10px}.card b{display:block;font-size:18px}.card span{color:#6b7280;font-size:9px;letter-spacing:.05em}'
      + '.charts{display:flex;gap:12px;margin-bottom:10px;page-break-inside:avoid}.chart{flex:1;border:1px solid #d1d5db;border-radius:6px;padding:6px;background:#0f1a2e}.chart h3{margin:0 0 4px;font-size:11px;color:#e2e8f0}.chart svg{width:100%;height:210px}'
      + '.legend{display:flex;flex-wrap:wrap;gap:4px;justify-content:center;margin-top:4px}.chip{display:inline-block;border-radius:999px;padding:1px 7px;font-weight:700;color:#0b1220;font-size:9px;white-space:nowrap}'
      + 'table{width:100%;border-collapse:collapse;font-size:10px}th{background:#1f2937;color:#fff;text-align:left;padding:4px 5px;font-size:9px}td{border-bottom:1px solid #e5e7eb;padding:3px 5px;vertical-align:top}tr{page-break-inside:avoid}td.n{text-align:right;white-space:nowrap}a{color:#1d4ed8;text-decoration:none}thead{display:table-header-group}';
    var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(D.bugExportName('pdf').replace(/\.pdf$/, '')) + '</title><style>' + css + '</style></head><body>'
      + '<h1>Bug List — ' + esc(query ? query.name : 'Bugs') + '</h1>'
      + '<div class="meta">Generated ' + esc(D.fmt(new Date().toISOString())) + ' · ' + esc(D.bugFilterLabel()) + ' · ' + bugs.length + ' Bug(s)' + (D.S.bugList && D.S.bugList.loadedAt ? ' · data loaded ' + esc(D.fmt(D.S.bugList.loadedAt)) : '') + '</div>'
      + '<div class="cards">' + [['TOTAL BUGS', bugs.length, '#fb923c'], ['OPEN', open, '#f87171'], ['RESOLVED', resolved, '#fbbf24'], ['CLOSED', closed, '#34d399']].map(function (c) { return '<div class="card" style="--c:' + c[2] + '"><span>' + c[0] + '</span><b>' + c[1] + '</b></div>'; }).join('') + '</div>'
      + '<div class="charts">' + (charts || []).map(function (c) { return '<div class="chart"><h3>' + esc(c.title) + '</h3>' + c.html + '</div>'; }).join('') + '</div>'
      + '<table><thead><tr><th>ID</th><th>Title</th><th>State</th><th>Severity</th><th>Priority</th><th>Assigned To</th><th>Created By</th><th>Created</th><th>Changed</th><th>Parent Test Case</th><th>Child / Related Test Cases</th></tr></thead><tbody>' + (rowsHtml || '<tr><td colspan="11">No Bugs match the filter.</td></tr>') + '</tbody></table>'
      + '</body></html>';
    var frame = D.el('iframe'); frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
    var doc = frame.contentWindow.document; doc.open(); doc.write(html); doc.close();
    var cleanup = function () { setTimeout(function () { frame.remove(); }, 1000); };
    setTimeout(function () {
      try { frame.contentWindow.focus(); frame.contentWindow.addEventListener('afterprint', cleanup); frame.contentWindow.print(); setTimeout(cleanup, 120000); }
      catch (error) { cleanup(); var w = window.open('', '_blank'); if (w) { w.document.write(html); w.document.close(); w.focus(); w.print(); } }
    }, 300);
    D.setStatus('Opening the print dialog for the Bug List PDF (' + bugs.length + ' Bug(s)) — choose "Save as PDF" as the destination.', 'info');
  };
  // This review follows the linked Case's phase, not the Bug's phase or the in-test date window.
  D.reviewPoints = async function (base, suite) {
    var url = base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/testplan/Plans/' + suite.plan
      + '/Suites/' + suite.suite + '/TestPoint?isRecursive=true&includePointDetails=true&api-version=7.1';
    var points = {}, tokens = new Set(), token = '';
    do {
      var next = '';
      var page = await D.apiFetch(url + (token ? '&continuationToken=' + encodeURIComponent(token) : ''), {
        onHeaders: function (headers) { next = headers.get('x-ms-continuationtoken'); }
      });
      if (!Array.isArray(page.value)) throw new Error('No Test Point list');
      page.value.forEach(function (p) {
        var id = D.testPointCaseId(p), raw = D.testPointOutcome(p);
        // isActive is false once a point has a completed result (Passed / Failed); it does not mean the point was removed.
        if (!id) return;
        var rack = D.rackNumber({ title: (p.configuration || {}).name || '' });
        // Same mapping as the Phase tabs: anything that is not Passed / Failed / Blocked / Not Applicable (Unspecified, None,
        // In progress, not run …) counts as Active.
        (points[id] = points[id] || []).push({ rack: rack, outcome: D.resultOutcomeKey(raw), raw: raw || 'Unspecified', date: D.testPointDate(p) || '', title: (p.testCaseReference || {}).name || '', suite: (p.testSuite || {}).name || '' });
      });
      token = next || page.continuationToken;
      if (token && tokens.has(token)) throw new Error('Repeated page');
      tokens.add(token);
    } while (token);
    return points;
  };
  D.duplicateReference = function (text) {
    // Never infer a master from a plain Related link, a matching title or a bare ID.
    var plain = String(text || '').replace(/<a\b[^>]*\/_workitems\/edit\/(\d+)[^>]*>/gi, ' #$1 ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ');
    var m = /\bdup(?:licate)?\s+of\s*:?\s*(?:bug\s*)?#?\s*(\d+)\b/i.exec(plain);
    if (!m || /\b(?:not|never|isn't)\s+(?:a\s+)?$/i.test(plain.slice(0, m.index))) return null;
    return Number(m[1]);
  };
  D.reviewClosure = async function (bug, api) {
    var data = bug.review;
    var ids = data.masters.slice(), source = 'Duplicate Of';
    if (!ids.length && D.duplicateReference(bug.reason)) {
      ids.push(D.duplicateReference(bug.reason)); source = 'Reason';
    }
    var disposition = data.disposition, incomplete = false;
    if (!ids.length && (!disposition || /^duplicate$/i.test(disposition))) {
      try {
        var skip = 0, changes = [], boundary = '';
        do {
          var page = await D.apiFetch(api + bug.id + '/updates?$top=200&$skip=' + skip + '&api-version=7.1');
          changes = changes.concat(page.value); skip += page.value.length;
        } while (page.value.length === 200);
        changes.sort(function (a, b) { return b.rev - a.rev; });
        for (var update of changes) {
          var f = update.fields || {}, state = f['System.State'] || {};
          if (state.oldValue && state.newValue && !/^(closed|resolved)$/i.test(state.newValue)) {
            boundary = (f['System.ChangedDate'] || {}).newValue || update.revisedDate || 'unknown';
            break;
          }
          var key = Object.keys(f).find(function (k) { return /(?:^|\.)Disposition$/i.test(k); });
          if (!disposition && key) disposition = f[key].newValue;
          if (disposition && !/^duplicate$/i.test(disposition)) break;
          var ref = D.duplicateReference((f['System.History'] || {}).newValue);
          if (ref) { ids.push(ref); source = 'History'; break; }
        }
        // Some Discussion entries are not copied into System.History.
        if (!ids.length && /^duplicate$/i.test(disposition || bug.reason)) {
          var comments = await D.apiFetch(api + bug.id + '/comments?$top=100&order=desc&api-version=7.1-preview.4');
          for (var comment of comments.comments || []) {
            if (comment.isDeleted || (boundary && !(Date.parse(comment.createdDate) >= Date.parse(boundary)))) continue;
            var mentioned = D.duplicateReference(comment.text);
            if (mentioned) { ids.push(mentioned); source = 'Discussion'; break; }
          }
          if (!ids.length && comments.continuationToken) incomplete = true;
        }
      } catch (error) { incomplete = true; }
    }
    return { ids: ids.filter(function (id) { return +id !== +bug.id; }), source: source, disposition: disposition, incomplete: incomplete };
  };
  D.loadCaseReview = async function (list, suite) {
    var base = D.baseFor(), api = base + '/' + encodeURIComponent(D.CFG.project) + '/_apis/wit/';
    var review = list.audit = { status: 'loading', points: {}, closures: {}, masters: {} };
    try { review.points = await D.reviewPoints(base, suite); } catch (error) { review.pointsFailed = true; }
    var closed = list.items.filter(function (b) { return b.review && b.review.cases.length && /^closed$/i.test(b.state); });
    await D.mapLimit(closed, 3, async function (b) {
      if (D.S.bugList === list) review.closures[b.id] = await D.reviewClosure(b, api + 'workItems/');
    });
    if (D.S.bugList === list) await D.loadCaseSide(list, base, api, review);
    var listById = {}; list.items.forEach(function (b) { listById[b.id] = b; });
    Object.values(review.closures).forEach(function (c) { c.ids.forEach(function (id) { var b = listById[id]; if (b && !review.masters[id]) review.masters[id] = { id: b.id, title: b.title, state: b.state, tags: b.tags, type: 'Bug' }; }); });
    if (D.S.bugList === list) await D.loadMasters(list, base, review);
    review.status = 'ok';
    review.at = new Date().toISOString();
  };
  // Outcome of one linked Case: the same Test Point the Phase tabs show when the Case is on the dashboard; otherwise the
  // Phase 2 Execute suite (latest point on the Case's Rack). Unknown only when no Test Point is found, with the reason.
  D.reviewCaseOutcome = function (id, k, rack, audit) {
    if (k.point) return { outcome: D.resultOutcomeKey(k.point.outcome), note: 'Phase tab · ' + (k.point.outcome || 'Unspecified'), rack: 0 };
    var all = audit.points[id] || [], points = all.filter(function (p) { return !rack || !p.rack || p.rack === rack; });
    if (points.length) {
      var latest = points.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })[0];
      var same = points.every(function (p) { return p.outcome === latest.outcome; });
      return { outcome: latest.outcome, note: 'Execute · ' + latest.raw + (points.length > 1 ? ' · latest of ' + points.length + ' Test Points' + (same ? '' : ' (different outcomes)') : ''), rack: points.length === 1 || same ? latest.rack : 0 };
    }
    if (audit.pointsFailed) return { outcome: 'Unknown', note: 'Execute could not be read', rack: 0 };
    if (all.length) return { outcome: 'Unknown', note: 'Test Points only on another Rack', rack: 0 };
    return { outcome: 'Unknown', note: k.phase ? k.phase + ' Case with no Test Point' : 'Case not in this Query or the Phase 2 Execute suite', rack: 0 };
  };
  // A Closed Bug closed as a duplicate is still tracked while its master (the unique Bug ID, in Phase 1 or Phase 2) is
  // not Closed. 'tracked' = some master not Closed; 'closed' = no duplicate master, or every master Closed;
  // 'unknown' = closed as Duplicate but the master could not be identified or read.
  D.reviewClosedTracking = function (b, audit) {
    var c = audit.closures[b.id];
    if (!c) return 'unknown';
    if (!c.ids.length) return c.incomplete || /^duplicate$/i.test(c.disposition || '') ? 'unknown' : 'closed';
    var masters = c.ids.map(function (id) { return audit.masters[id] || {}; });
    if (masters.some(function (m) { return m.state && !/^closed$/i.test(m.state); })) return 'tracked';
    if (masters.some(function (m) { return !m.state; })) return 'unknown';
    return 'closed';
  };
  D.caseReviewRows = function (list, index) {
    var audit = list.audit, rows = new Map(), missing = list.reviewMissing || 0, unreadable = 0;
    var bugs = list.items.filter(function (b) { return b.bugQuerySources && b.bugQuerySources.phase2Source; });
    bugs.forEach(function (b) {
      if (!b.review) { missing++; return; }
      unreadable += b.review.unreadable || 0;
      b.review.cases.forEach(function (c) {
        var id = String(c.id), k = index[id] || {}, rack = D.rackNumber({ label: k.rack });
        if (!rows.has(id)) {
          var res = D.reviewCaseOutcome(id, k, rack, audit);
          rows.set(id, { id: id, title: k.title || c.title, rack: rack || res.rack || 0, outcome: res.outcome, outcomeNote: res.note, bugs: [] });
        }
        var row = rows.get(id);
        if (!row.bugs.some(function (x) { return +x.id === +b.id; })) row.bugs.push(b);
      });
    });
    var cases = Array.from(rows.values());
    cases.forEach(function (r) {
      r.closed = r.bugs.filter(function (b) { return /^closed$/i.test(b.state); });
      r.flag = ''; r.tracked = false;
      if (r.closed.length && r.outcome === 'Failed') {
        var track = r.closed.map(function (b) { return D.reviewClosedTracking(b, audit); });
        var realClosed = track.filter(function (t) { return t === 'closed'; }).length, unknownClosed = track.filter(function (t) { return t === 'unknown'; }).length;
        if (!realClosed && !unknownClosed) { r.tracked = true; return; } // every Closed Bug is a duplicate of a master that is not Closed
        var trackedByMaster = track.indexOf('tracked') >= 0;
        if (r.bugs.some(function (b) { return b.state && D.bugIsOpen(b); })) r.flag = 'open';
        else if (missing || unknownClosed || r.bugs.some(function (b) { return !b.state || !/^(closed|resolved)$/i.test(b.state); })) r.flag = 'check';
        else if (trackedByMaster) r.flag = 'open';
        else r.flag = r.closed.length === r.bugs.length ? 'only' : 'resolved';
      }
    });
    var order = ['only', 'resolved', 'open', 'check', ''];
    cases.sort(function (a, b) { return order.indexOf(a.flag) - order.indexOf(b.flag) || a.rack - b.rack || a.id - b.id; });
    return { cases: cases, missing: missing, unreadable: unreadable, bugs: bugs.filter(function (b) { return b.review && b.review.cases.length; }) };
  };
  D.reviewMasterCell = function (b, audit) {
    var cell = D.el('td'), closure = audit.closures[b.id];
    if (!closure) return D.el('td', 'small', '—');
    if (!closure.ids.length) {
      cell.textContent = closure.incomplete ? 'History unavailable' : /^duplicate$/i.test(closure.disposition) ? 'Duplicate · ID unknown' : closure.disposition || 'No duplicate identified';
    }
    closure.ids.forEach(function (id) {
      var m = audit.masters[id] || { id: id }, line = D.el('div');
      var status = !m.state ? (m.missing ? 'Not found / no access' : 'Not loaded') : (m.type && m.type !== 'Bug' ? m.type + ' · ' : '') + (D.bugIsOpen(m) ? 'Open · ' + m.state : m.state);
      var label = D.el('strong', null, status);
      label.style.color = !m.state ? '#fbbf24' : D.bugStateColor(m.state);
      line.append(D.bugAnchor(m), ' ', label, D.el('div', 'small', closure.source + (m.title ? ' · ' + m.title : ' · unavailable')));
      cell.appendChild(line);
    });
    return cell;
  };
  // ---- Phase 2 Case Review (case side) -------------------------------------------------------------------------
  // Reads every Case of the Phase 2 Execute suite: its latest outcome, its Child / Related Bug links and, for Failed
  // Cases, the Bug IDs written in its Discussion (mention links "#id" rendered as links and "Bug 1234567"). Plain numbers
  // (log paths, dates) and "#id" text ("Copied from #3684783") are not Bug IDs.
  D.discussionBugIds = function (html, selfId) {
    var text = String(html || '').replace(/<a\b[^>]*\/_workitems\/edit\/(\d+)[^>]*>/gi, ' [LINK:$1] ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ');
    var ids = [], m, re = /\[LINK:(\d{6,8})\]|\bbug\s*#?\s*(\d{6,8})\b/gi;
    while ((m = re.exec(text))) { var id = +(m[1] || m[2]); if (id !== +selfId && ids.indexOf(id) < 0) ids.push(id); }
    return ids;
  };
  // Short description the tester wrote after a Bug ID ("Bug 4114007：0x2B PANIC_STACK_SWITCH Slot2／C7 。"), used when the
  // Bug itself cannot be read.
  D.discussionBugNotes = function (html) {
    var text = String(html || '').replace(/<a\b[^>]*\/_workitems\/edit\/(\d+)[^>]*>[^<]*<\/a>/gi, ' [LINK:$1] ').replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ').replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
    var notes = {}, m, re = /\bbug\s*#?\s*(\d{6,8})\b\s*[：:—–-]*\s*([^\n。【]+)/gi;
    while ((m = re.exec(text))) {
      var raw = m[2].split('[LINK:')[0], isTitle = /^\s*\[C4143\]/i.test(raw);
      var note = raw.replace(/^(\s*\[[^\]]{1,20}\]\s*)+/, '').replace(/\s+/g, ' ').trim().replace(/[\s：:;；,，]+$/, '');
      if (note.length > 70) note = note.slice(0, 68).replace(/\s+\S*$/, '').replace(/[\s：:;；,，]+$/, '') + '…';
      if (note.length < 3) continue;
      if (!notes[m[1]] || (isTitle && !notes[m[1]].title)) notes[m[1]] = { text: note, title: isTitle };
    }
    Object.keys(notes).forEach(function (k) { notes[k] = notes[k].text; });
    return notes;
  };
  D.loadCaseSide = async function (list, base, api, review) {
    var caseIds = Object.keys(review.points).map(Number);
    review.cases = {}; review.links = {}; review.disc = {}; review.bugInfo = {};
    caseIds.forEach(function (id) {
      var pts = review.points[id].slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }), p = pts[0];
      review.cases[id] = { id: id, title: p.title || '', rack: p.rack || 0, outcome: p.outcome, raw: p.raw, suite: p.suite || '' };
    });
    var rel = await D.safeBatch(base, caseIds, { '$expand': 'relations' }), targets = new Set();
    rel.values.forEach(function (w) {
      if (!w) return;
      review.links[w.id] = (w.relations || []).filter(function (r) { return /Hierarchy-Forward|Related$/.test(r.rel); }).map(function (r) {
        var id = D.relationWorkItemId(r); if (id) targets.add(+id); return { id: +id, rel: /Forward/.test(r.rel) ? 'Child' : 'Related' };
      }).filter(function (l) { return l.id; });
    });
    var failedIds = caseIds.filter(function (id) { return review.cases[id].outcome === 'Failed'; });
    await D.mapLimit(failedIds, 4, async function (id) {
      try {
        var res = await D.apiFetch(api + 'workItems/' + id + '/comments?$top=200&api-version=7.1-preview.4'), ids = [];
        (res.comments || []).forEach(function (c) {
          if (c.isDeleted) return;
          D.discussionBugIds(c.text, id).forEach(function (b) { if (ids.indexOf(b) < 0) ids.push(b); });
          var notes = D.discussionBugNotes(c.text); review.discNotes = review.discNotes || {};
          Object.keys(notes).forEach(function (b) { if (!review.discNotes[b]) review.discNotes[b] = notes[b]; });
        });
        review.disc[id] = ids; ids.forEach(function (b) { targets.add(b); });
      } catch (error) { review.disc[id] = null; review.discFailed = (review.discFailed || 0) + 1; }
    });
    var info = await D.safeBatch(base, Array.from(targets), { fields: ['System.WorkItemType', 'System.Title', 'System.State', 'System.Tags', 'System.Reason'] });
    info.values.forEach(function (w) {
      if (!w || !w.fields) return;
      var f = w.fields;
      review.bugInfo[w.id] = { id: w.id, type: f['System.WorkItemType'], title: f['System.Title'] || '', state: f['System.State'] || '', tags: f['System.Tags'] || '', reason: f['System.Reason'] || '' };
    });
    targets.forEach(function (id) { if (!review.bugInfo[id]) review.bugInfo[id] = { id: id, noAccess: true, title: '', state: '' }; });
    // Closed Phase 2 Bugs referenced by Phase 2 Cases: find their duplicate master.
    var listById = {}; list.items.forEach(function (b) { listById[b.id] = b; });
    var closedP2 = Object.values(review.bugInfo).filter(function (b) { return b.type === 'Bug' && /^closed$/i.test(b.state) && D.bugPhase(b) === 'phase2' && !review.closures[b.id]; });
    var needRel = closedP2.filter(function (b) { return !(listById[b.id] && listById[b.id].review); }).map(function (b) { return b.id; }), mastersOf = {};
    if (needRel.length) (await D.safeBatch(base, needRel, { '$expand': 'relations' })).values.forEach(function (w) {
      if (w) mastersOf[w.id] = (w.relations || []).filter(function (r) { return r.rel === 'System.LinkTypes.Duplicate-Reverse'; }).map(function (r) { return +D.relationWorkItemId(r); });
    });
    await D.mapLimit(closedP2, 3, async function (b) {
      var src = listById[b.id] && listById[b.id].review ? listById[b.id] : { id: b.id, reason: b.reason, review: { masters: mastersOf[b.id] || [], disposition: '' } };
      review.closures[b.id] = await D.reviewClosure(src, api + 'workItems/');
    });
  };
  D.loadMasters = async function (list, base, review) {
    var ids = new Set();
    Object.values(review.closures).forEach(function (c) { c.ids.forEach(function (id) { if (!review.masters[id]) ids.add(id); }); });
    if (!ids.size) return;
    var res = await D.safeBatch(base, Array.from(ids), { fields: ['System.Title', 'System.State', 'System.WorkItemType', 'System.TeamProject', 'System.Tags'] });
    res.values.forEach(function (w) {
      if (!w || !w.fields) return;
      review.masters[w.id] = { id: w.id, title: w.fields['System.Title'], state: w.fields['System.State'], type: w.fields['System.WorkItemType'], project: w.fields['System.TeamProject'], tags: w.fields['System.Tags'] || '' };
    });
    ids.forEach(function (id) { if (!review.masters[id]) review.masters[id] = { id: id, missing: true }; });
    if (res.errors.length) review.masterWarning = true;
  };
  // Phase label of a Bug in the review: [Phase1], [Phase1 · No access] (unreadable; Phase 2 Bugs are readable),
  // [Phase2] (closed as a duplicate of another Bug) or [Phase2 unique].
  D.reviewBugTag = function (b, audit) {
    if (!b || b.noAccess || b.missing) return 'Phase1 · No access';
    if (D.bugPhase(b) !== 'phase2') return 'Phase1';
    var c = audit.closures[b.id];
    return c && (c.ids.length || /^duplicate$/i.test(c.disposition || '')) ? 'Phase2' : 'Phase2 unique';
  };
  D.shortCaseTitle = function (title) {
    var t = String(title || '').replace(/^\s*Test\s*&\s*verify\s+/i, '').replace(/\s+using\s+R-?SCM\s+command\b/i, ' (R-SCM)').replace(/\s+/g, ' ').trim();
    return t.length > 48 ? t.slice(0, 46).replace(/\s+\S*$/, '') + '…' : t;
  };
  D.caseSideReport = function (audit) {
    var cases = Object.values(audit.cases || {}), bugsOf = {};
    cases.forEach(function (c) {
      var m = {};
      (audit.links[c.id] || []).forEach(function (l) { var b = audit.bugInfo[l.id]; if (b && (b.type === 'Bug' || b.noAccess)) (m[l.id] = m[l.id] || { bug: b, link: '', disc: false }).link = l.rel; });
      (audit.disc[c.id] || []).forEach(function (id) { var b = audit.bugInfo[id]; if (b && (b.type === 'Bug' || b.noAccess)) (m[id] = m[id] || { bug: b, link: '', disc: false }).disc = true; });
      bugsOf[c.id] = Object.values(m).map(function (x) { x.tag = D.reviewBugTag(x.bug, audit); return x; }).sort(function (a, b) { return a.bug.id - b.bug.id; });
    });
    var isP1 = function (x) { return /^Phase1/.test(x.tag); };
    var a = cases.filter(function (c) { return bugsOf[c.id].some(isP1); });
    var failed = cases.filter(function (c) { return c.outcome === 'Failed'; });
    var b = failed.filter(function (c) { var linked = bugsOf[c.id].filter(function (x) { return x.link; }).length, inDisc = bugsOf[c.id].filter(function (x) { return x.disc; }).length; c.linkedCount = linked; c.discCount = inDisc; return !linked || inDisc > linked; });
    var dupBugs = {}, refCases = {};
    cases.forEach(function (c) { bugsOf[c.id].forEach(function (x) {
      (refCases[x.bug.id] = refCases[x.bug.id] || []).push({ c: c, link: x.link, disc: x.disc });
      if (x.tag === 'Phase2' && /^closed$/i.test(x.bug.state)) dupBugs[x.bug.id] = x.bug;
    }); });
    var dups = Object.values(dupBugs).map(function (bug) {
      var cl = audit.closures[bug.id] || { ids: [] }, masters = cl.ids.map(function (id) { return audit.masters[id] || { id: id }; });
      return { bug: bug, closure: cl, masters: masters, cases: refCases[bug.id], allMastersClosed: masters.length > 0 && masters.every(function (m) { return /^closed$/i.test(m.state || ''); }) };
    }).sort(function (x, y) { return Number(y.allMastersClosed) - Number(x.allMastersClosed) || x.bug.id - y.bug.id; });
    var masterMap = {}; dups.forEach(function (d) { d.masters.forEach(function (m) { masterMap[m.id] = m; }); });
    var closedP1 = {};
    cases.forEach(function (c) { bugsOf[c.id].forEach(function (x) { if (x.tag === 'Phase1' && /^closed$/i.test(x.bug.state)) closedP1[x.bug.id] = x.bug; }); });
    var e = Object.values(closedP1).map(function (bug) { return { bug: bug, cases: refCases[bug.id] }; }).sort(function (x, y) { return y.cases.length - x.cases.length || x.bug.id - y.bug.id; });
    return { cases: cases, bugsOf: bugsOf, a: a, failed: failed, b: b, dups: dups, masters: Object.values(masterMap), e: e };
  };
  D.caseReviewView = function (list, index, suite) {
    var root = D.el('div', 'case-review'), audit = list.audit;
    function notice(msg) { root.appendChild(D.el('div', 'review-note', msg)); return root; }
    if (list.status !== 'ok') return notice('Review unavailable until the Bug queries finish successfully.');
    if (!audit && D.S.mode !== 'snapshot') {
      D.loadCaseReview(list, suite).catch(function () { list.audit.status = 'error'; }).then(function () {
        if (D.S.bugList !== list) return;
        if (D.S.view === 'bugs' && D.S.bugSub === 'review') D.renderExtraView();
      });
      audit = list.audit;
    }
    if (!audit || (D.S.mode === 'snapshot' && audit.status !== 'ok')) return notice('No completed review in this snapshot. Open the live review before exporting.');
    if (audit.status === 'loading') return notice('Reading Phase 2 Execute outcomes, Case links and Discussions, and duplicate masters …');
    if (audit.status !== 'ok' || !audit.cases) return notice('Review unavailable. Reload bugs to retry.');
    if (audit.pointsFailed) notice('Execute could not be read · outcomes are unknown. Reload bugs to retry.');
    if (audit.discFailed) notice(audit.discFailed + ' Case Discussion(s) could not be read.');
    if (audit.masterWarning) notice('Some duplicate masters could not be loaded.');
    var R = D.caseSideReport(audit), state = D.S.reviewFilter2 || (D.S.reviewFilter2 = { rack: '', search: '' });
    var RACKS = [1, 2, 3, 4, 5];
    function rl(c) { return c.rack ? 'R' + c.rack : '—'; }
    function outcomeChip(o) { var s = D.el('span', 'rv-outcome', o === 'Not Applicable' ? 'NA' : (o || '?').charAt(0)); s.style.background = D.outcomeColor ? D.outcomeColor(o) : '#64748b'; s.title = o; return s; }
    function tagChip(tag) { return D.el('span', 'rv-tag rv-' + tag.replace(/[^a-z0-9]+/gi, '-').toLowerCase(), '[' + tag + ']'); }
    function stateChip(st) { var s = D.el('span', 'rv-state', st || '—'); if (st) s.style.color = D.bugStateColor(st); return s; }
    function bugLine(b, tag, extra) {
      var line = D.el('div', 'rv-bug'); line.append(D.bugAnchor(b), ' ', tagChip(tag || D.reviewBugTag(b, audit)), ' ', stateChip(b.noAccess || b.missing ? '' : b.state), ' ');
      var note = (audit.discNotes || {})[b.id];
      line.appendChild(b.noAccess || b.missing ? D.el('span', 'rv-title rv-note', note ? note + ' (from Discussion)' : '(no access)') : D.el('span', 'rv-title', b.title || ''));
      if (extra) line.appendChild(D.el('span', 'rv-src', extra));
      return line;
    }
    function caseCell(c) { var td = D.el('td', 'rv-case'); td.append(D.caseAnchor(c), ' ', D.el('span', 'rv-title', c.title)); return td; }
    function src(x) { return [x.link ? 'Link' + (x.link === 'Child' ? ' (Child)' : '') : '', x.disc ? 'Discussion' : ''].filter(Boolean).join(' + '); }
    function caseRefs(list) {
      var td = D.el('td', 'rv-refs');
      list.slice().sort(function (a, b) { return a.c.rack - b.c.rack || a.c.id - b.c.id; }).forEach(function (r) {
        var p = D.el('div', 'review-pair rv-caseref', rl(r.c) + ' '); p.appendChild(D.caseAnchor(r.c));
        p.appendChild(D.el('span', 'rv-ctitle', ' ' + D.shortCaseTitle(r.c.title))); p.lastChild.title = r.c.title || '';
        p.appendChild(D.el('span', 'rv-src', ' ' + src(r))); p.appendChild(outcomeChip(r.c.outcome)); td.appendChild(p);
      });
      return td;
    }
    function keepCase(c) {
      if (state.rack && String(c.rack) !== state.rack) return false;
      var q = state.search.trim().toLowerCase().replace(/^#/, ''); if (!q) return true;
      var hay = [c.id, c.title].concat((R.bugsOf[c.id] || []).map(function (x) { return x.bug.id + ' ' + x.bug.title; })).join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    }
    function table(parent, names) {
      var wrap = D.el('div', 'review-scroll'), t = D.el('table', 'rv-table'), head = t.createTHead().insertRow();
      names.forEach(function (name) { head.appendChild(D.el('th', null, name)); });
      wrap.appendChild(t); parent.appendChild(wrap); return t.createTBody();
    }
    var sectionsEl = {};
    function section(id, title, lead) { var box = D.box(title); box.dataset.review = id; box.appendChild(D.el('div', 'review-lead', lead)); sectionsEl[id] = box; return box; }
    function tally(items, fn) { var m = {}; items.forEach(function (x) { var k = fn(x) || '—'; m[k] = (m[k] || 0) + 1; }); return Object.keys(m).map(function (k) { return k + ' ' + m[k]; }).join(' · '); }
    // Cards
    var aBugs = {}; R.a.forEach(function (c) { R.bugsOf[c.id].forEach(function (x) { if (/^Phase1/.test(x.tag)) aBugs[x.bug.id] = x; }); });
    var bNoLink = R.b.filter(function (c) { return !c.linkedCount; }), bMore = R.b.filter(function (c) { return c.linkedCount; });
    var bIds = {}; R.b.forEach(function (c) { R.bugsOf[c.id].forEach(function (x) { if (x.disc && !x.link) bIds[x.bug.id] = x; }); });
    var mClosed = R.masters.filter(function (m) { return /^closed$/i.test(m.state || ''); }).length, mNA = R.masters.filter(function (m) { return !m.state; }).length;
    var eCases = {}; R.e.forEach(function (x) { x.cases.forEach(function (r) { eCases[r.c.id] = 1; }); });
    var cards = D.el('div', 'cards rv-cards');
    [['a', 'A · Phase2 Cases still on Phase1 Bugs', R.a.length + ' Cases', Object.keys(aBugs).length + ' Phase1 Bugs · Cases ' + tally(R.a, function (c) { return c.outcome; }) + ' · Bugs ' + tally(Object.values(aBugs), function (x) { return x.bug.noAccess ? 'No access' : x.bug.state; }), '#c084fc'],
     ['b', 'B · Failed without a Bug link', bNoLink.length + ' Cases', '+ ' + bMore.length + ' Cases with more Bugs in Discussion than links · Discussion-only Bugs ' + tally(Object.values(bIds), function (x) { return x.tag; }), '#f87171'],
     ['c', 'C · Phase2 Bugs closed as duplicate', R.dups.length + ' Bugs', 'referenced by ' + Object.keys(R.dups.reduce(function (s, d) { d.cases.forEach(function (r) { s[r.c.id] = 1; }); return s; }, {})).length + ' Phase2 Cases', '#2dd4bf'],
     ['c', 'D · Their master Bugs', R.masters.length + ' Bugs', 'Closed ' + mClosed + ' · Not closed ' + (R.masters.length - mClosed - mNA) + (mNA ? ' · No access ' + mNA : ''), '#38bdf8'],
     ['e', 'E · Closed Phase1 Bugs still referenced', R.e.length + ' Bugs', Object.keys(eCases).length + ' Phase2 Cases (Link or Discussion)', '#fb7185']].forEach(function (c) {
      var card = D.card(c[1], c[2], c[4]); card.appendChild(D.el('div', 'rv-card-sub', c[3])); card.classList.add('rv-card'); card.title = 'Show section';
      card.addEventListener('click', function () { var t = sectionsEl[c[0]]; if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      cards.appendChild(card);
    });
    var execute = D.el('a', null, 'Phase 2 Execute ↗');
    execute.href = D.CFG.org + '/' + encodeURIComponent(D.CFG.project) + '/_testPlans/execute?planId=' + suite.plan + '&suiteId=' + suite.suite; execute.target = '_blank'; execute.rel = 'noopener';
    var meta = D.el('div', 'small'); meta.append(execute, ' · ' + D.fmt(audit.at) + ' · ' + R.cases.length + ' Phase 2 Cases (' + tally(R.cases, function (c) { return c.outcome; }) + ') · Bugs from Case links and from Bug IDs written in the Discussion of Failed Cases · [Phase1 · No access] = Bug not readable (Phase 2 Bugs are readable).');
    root.append(cards, meta);
    var bar = D.el('div', 'bug-toolbar'), rack = D.el('select'), search = D.el('input'), count = D.el('span', 'small');
    [['', 'All racks']].concat(RACKS.map(function (n) { return [String(n), 'Rack ' + n]; })).forEach(function (o) { var op = D.el('option', null, o[1]); op.value = o[0]; rack.appendChild(op); });
    rack.value = state.rack; search.type = 'search'; search.placeholder = 'Search Case or Bug ID / title'; search.value = state.search;
    bar.append(rack, search, count); root.appendChild(bar);
    var sections = D.el('div', 'review-sections'); root.appendChild(sections);
    function draw() {
      sections.textContent = ''; sectionsEl = {};
      // 01
      var aRows = R.a.filter(keepCase).map(function (c) {
        var p1 = R.bugsOf[c.id].filter(function (x) { return /^Phase1/.test(x.tag); }), closed = p1.some(function (x) { return /^closed$/i.test(x.bug.state); });
        var note = c.outcome === 'Failed' ? (closed ? 'Failed + Phase1 Bug Closed' : 'Failed · Phase1 Bug still open') : c.outcome === 'Passed' ? 'Passed but still on a Phase1 Bug' : '';
        return { c: c, p1: p1, note: note, hot: c.outcome === 'Failed' && closed };
      }).sort(function (x, y) { return Number(y.hot) - Number(x.hot) || Number(y.c.outcome === 'Failed') - Number(x.c.outcome === 'Failed') || x.c.rack - y.c.rack || x.c.id - y.c.id; });
      var s1 = section('a', '01 · Phase2 Cases still on Phase1 Bugs', aRows.length + ' Cases · outcome ' + tally(aRows.map(function (r) { return r.c; }), function (c) { return c.outcome; }) + ' · Failed + Phase1 Bug Closed first');
      var t1 = table(s1, ['Rack', 'Case', 'Outcome', 'Phase1 Bugs (state · Link / Discussion)', 'Note']);
      aRows.forEach(function (r) {
        var tr = t1.insertRow(); if (r.hot) tr.className = 'review-failed';
        tr.insertCell().textContent = rl(r.c); tr.appendChild(caseCell(r.c));
        tr.insertCell().appendChild(outcomeChip(r.c.outcome));
        var bc = tr.insertCell(); r.p1.forEach(function (x) { bc.appendChild(bugLine(x.bug, x.tag, src(x))); });
        tr.insertCell().textContent = r.note;
      });
      sections.appendChild(s1);
      // 02
      var bRows = R.b.filter(keepCase).sort(function (x, y) { return Number(!!x.linkedCount) - Number(!!y.linkedCount) || x.rack - y.rack || x.id - y.id; });
      var s2 = section('b', '02 · Failed Cases: Bugs in the Discussion that are not linked', bNoLink.filter(keepCase).length + ' Failed Cases without a Bug link · ' + bMore.filter(keepCase).length + ' with more Bugs in the Discussion than links (the Discussion is used)');
      var t2 = table(s2, ['Rack', 'Case', 'Linked Bugs', 'Bugs written in the Discussion only', 'Note']);
      bRows.forEach(function (c) {
        var tr = t2.insertRow(); if (!c.linkedCount) tr.className = 'review-failed';
        tr.insertCell().textContent = rl(c); tr.appendChild(caseCell(c));
        var lc = tr.insertCell(); R.bugsOf[c.id].filter(function (x) { return x.link; }).forEach(function (x) { lc.appendChild(bugLine(x.bug, x.tag)); }); if (!c.linkedCount) lc.textContent = 'None';
        var dc = tr.insertCell(), only = R.bugsOf[c.id].filter(function (x) { return x.disc && !x.link; }); only.forEach(function (x) { dc.appendChild(bugLine(x.bug, x.tag)); });
        if (!only.length) dc.textContent = audit.disc[c.id] === null ? 'Discussion not readable' : 'No Bug ID in the Discussion';
        tr.insertCell().textContent = !c.linkedCount ? 'No Bug link' : 'Discussion ' + c.discCount + ' > links ' + c.linkedCount;
      });
      sections.appendChild(s2);
      // 03
      var dRows = R.dups.filter(function (d) { return d.cases.some(function (r) { return keepCase(r.c); }) || (state.search && (d.bug.id + ' ' + d.bug.title + ' ' + d.masters.map(function (m) { return m.id + ' ' + (m.title || ''); }).join(' ')).toLowerCase().indexOf(state.search.toLowerCase().replace(/^#/, '')) >= 0); });
      var s3 = section('c', '03 · Phase2 Bugs closed as duplicate → the Bug they duplicate', dRows.length + ' Phase2 Bugs · masters ' + tally(R.masters, function (m) { return m.state ? (/^closed$/i.test(m.state) ? 'Closed' : 'Not closed') : 'No access'; }) + ' · highlighted when the master is also Closed');
      var t3 = table(s3, ['Phase2 Bug (Closed)', 'Duplicate of (master)', 'Phase2 Cases still on it']);
      dRows.forEach(function (d) {
        var tr = t3.insertRow(); if (d.allMastersClosed) tr.className = 'review-failed';
        tr.insertCell().appendChild(bugLine(d.bug, 'Phase2'));
        var mc = tr.insertCell();
        d.masters.forEach(function (m) { mc.appendChild(bugLine(m, m.missing ? 'Phase1 · No access' : D.bugPhase(m) === 'phase2' ? 'Phase2' : 'Phase1', d.closure.source ? 'via ' + d.closure.source : '')); });
        if (!d.masters.length) mc.textContent = d.closure.incomplete ? 'History unavailable' : 'Duplicate · master ID not found';
        tr.appendChild(caseRefs(d.cases.filter(function (r) { return keepCase(r.c); })));
      });
      sections.appendChild(s3);
      // 04
      var eRows = R.e.filter(function (x) { return x.cases.some(function (r) { return keepCase(r.c); }); });
      var s4 = section('e', '04 · Closed Phase1 Bugs still linked or written on Phase2 Cases', eRows.length + ' Closed Phase1 Bugs · ' + Object.keys(eCases).length + ' Phase2 Cases');
      var t4 = table(s4, ['Phase1 Bug (Closed)', 'Linked on', 'Written in the Discussion of']);
      eRows.forEach(function (x) {
        var tr = t4.insertRow(); tr.className = 'review-failed';
        tr.insertCell().appendChild(bugLine(x.bug, 'Phase1'));
        var vis = x.cases.filter(function (r) { return keepCase(r.c); });
        tr.appendChild(caseRefs(vis.filter(function (r) { return r.link; }).map(function (r) { return { c: r.c, link: r.link, disc: false }; })));
        tr.appendChild(caseRefs(vis.filter(function (r) { return r.disc; }).map(function (r) { return { c: r.c, link: '', disc: true }; })));
      });
      sections.appendChild(s4);
      count.textContent = R.cases.filter(keepCase).length + ' Cases shown';
      sections.querySelectorAll('tbody').forEach(function (tbody) { var h = tbody.parentNode.tHead.rows[0].cells; for (var row of tbody.rows) for (var cell of row.cells) cell.dataset.label = h[cell.cellIndex].textContent; });
    }
    function filter() { state.rack = rack.value; state.search = search.value; draw(); }
    rack.addEventListener('change', filter); search.addEventListener('input', filter);
    draw(); return root;
  };
  D.CSS += "\n.rv-cards .rv-card{cursor:pointer}.rv-card-sub{font-size:11px;color:#94a3b8;margin-top:4px;line-height:1.4}.rv-table td{vertical-align:top}.rv-table{width:100%;table-layout:auto}.rv-table td{overflow-wrap:anywhere}.rv-bug{margin:2px 0;white-space:normal;line-height:1.45}.rv-title{color:#cbd5e1}.rv-src{color:#7dd3fc;font-size:11px;margin-left:6px}.rv-tag{font-size:11px;font-weight:700;border-radius:4px;padding:0 4px}.rv-phase1{color:#fbbf24}.rv-phase1-no-access{color:#fb923c}.rv-phase2{color:#a78bfa}.rv-phase2-unique{color:#34d399}.rv-state{font-weight:700;font-size:12px}.rv-outcome{display:inline-block;min-width:18px;text-align:center;border-radius:4px;color:#0b1220;font-weight:800;font-size:11px;margin-left:4px;padding:0 3px}.rv-refs .rv-caseref{display:block;margin:0 0 3px;white-space:normal}.rv-ctitle{color:#cbd5e1}.rv-note{font-style:italic;color:#fdba74}";
  D.CSS += "\n.bug-subtabs{flex-wrap:wrap}.case-review{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}.case-review .cards{margin:0;overflow:auto}.case-review .box{min-width:0}.review-scroll{overflow:auto;max-height:54vh}.review-scroll table{min-width:940px;width:100%;border-collapse:separate;border-spacing:0}.review-scroll th{position:sticky;top:0;background:#1b2a42;z-index:1}.review-scroll td{white-space:normal;overflow-wrap:anywhere;vertical-align:top;max-width:320px;line-height:1.5}.review-scroll td a{white-space:nowrap}.review-scroll td>div+div{margin-top:5px}.review-scroll tr[data-flag]:not([data-flag='']) td:first-child{border-left:3px solid currentColor;font-weight:700}.review-scroll tr[data-flag=only] td:first-child{color:#fda4af;background:#491e30}.review-scroll tr[data-flag=resolved] td:first-child{color:#fdba74;background:#422816}.review-scroll tr[data-flag=open] td:first-child,.review-scroll tr[data-flag=check] td:first-child{color:#fde68a;background:#3b321b}.review-note{color:#fcd58e;padding:8px 12px;background:#342916;border-radius:6px}.case-review .bug-toolbar>*{min-width:0;max-width:100%}";
  D.CSS += "\n.review-sections{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}.review-sections .box{margin:0}.review-lead{color:#c2d6ed;line-height:1.6;margin-bottom:10px}.review-breakdown{display:flex;gap:18px;flex-wrap:wrap;font-size:13px;margin-bottom:10px}.review-pair{white-space:nowrap;display:inline-block;margin-right:6px}.review-failed td:first-child{border-left:3px solid #fda4af;background:#491e30}.case-review>.bug-toolbar{margin:0}.review-sections [data-review=only]{border-color:#81465b}"
    + "\n@media(max-width:760px){body:has(.case-review) .dvdash-top,body:has(.case-review) .bug-sticky{position:static}.dvdash-top .phase-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.phase-tabs .phase-tab.portal-sep{margin:0}.case-review .bug-toolbar input{width:100%}.case-review .bug-toolbar select{flex:1}.case-review .cards .card{min-width:145px}}";
  D.CSS += "\n@media(max-width:760px){.review-scroll{max-height:none}.review-scroll table,.review-scroll tbody,.review-scroll tr{display:block;min-width:0}.review-scroll thead{position:absolute;clip-path:inset(100%);width:1px;height:1px;overflow:hidden}.review-scroll tr{border:1px solid #283a55;border-radius:8px;overflow:hidden;margin-bottom:10px}.review-scroll td{display:block;max-width:none;padding:7px 10px}.review-scroll td::before{content:attr(data-label);display:block;color:#9fb3d0;font-size:10px;text-transform:uppercase}.review-scroll td:nth-child(-n+2){display:inline-block;width:50%}}";
  D.CSS += "\n@media(max-width:760px){.case-review>.bug-toolbar{display:grid;grid-template-columns:minmax(0,1fr) auto}.case-review>.bug-toolbar select,.case-review>.bug-toolbar span{grid-column:1/-1;width:100%}}";
  D.bugListView = function () {
    var wrap = D.el('div', 'extra-view'), list = D.S.bugList || { status: 'idle', items: [] }, extras = D.queryExtras();
    var head = D.el('div', 'extra-head'), h = D.el('h2', null, 'Bug List');
    head.appendChild(h);
    if (extras && extras.bugQuery) {
      var src = D.el('a', 'small', 'Source query: ' + extras.bugQuery.name + ' ↗'); src.href = extras.bugQuery.org + '/' + encodeURIComponent(extras.bugQuery.project) + '/_queries/query/' + extras.bugQuery.queryId + '/'; src.target = '_blank'; src.rel = 'noopener'; head.appendChild(src);
      if (extras.phase2BugQuery) { var p2src = D.el('a', 'small', 'Phase 2 source query ↗'); p2src.href = extras.phase2BugQuery.org + '/' + encodeURIComponent(extras.phase2BugQuery.project) + '/_queries/query/' + extras.phase2BugQuery.queryId + '/'; p2src.target = '_blank'; p2src.rel = 'noopener'; head.appendChild(p2src); }
    }
    var reload = D.el('button', 'primary', 'Reload bugs'); reload.addEventListener('click', function () { D.S.bugList = { status: 'loading', items: [] }; D.renderExtraView(); D.loadBugList().then(D.renderExtraView); }); head.appendChild(reload);
    // Title, sub-tabs and cards stay pinned under the top bar; only the content below scrolls.
    var stickyTop = D.el('div', 'panel-sticky bug-sticky'); stickyTop.appendChild(head); wrap.appendChild(stickyTop);
    if (!extras || !extras.bugQuery) { wrap.appendChild(D.el('div', 'empty', 'No Bug query is configured for this Query.')); return wrap; }
    if (list.status === 'loading' && !list.items.length) { wrap.appendChild(D.el('div', 'empty', 'Loading Bugs from the query …')); return wrap; }
    if (list.status === 'error') wrap.appendChild(D.el('div', 'empty', 'Bug query failed: ' + list.error));
    if (list.status === 'idle') { wrap.appendChild(D.el('div', 'empty', 'Bugs load after the main query finishes.')); return wrap; }
    var allItems = list.items || [], fallbackLinks = D.bugCaseLinks(), caseIndex = D.caseIndexAll(), linkedOf = {};
    allItems.forEach(function (b) { linkedOf[b.id] = D.bugLinkedCases(b, fallbackLinks, caseIndex); });
    // Sub-tabs: Overview / Phase 1 Bugs / Phase 2 Bugs (Phase 2 = Tags contain C4143_Scale_Phase2).
    var sub = D.S.bugSub || (function () { try { return localStorage.getItem('dvdashBugSub'); } catch (e) { return null; } })() || 'overview';
    if (['overview', 'phase1', 'phase2', 'review'].indexOf(sub) < 0 || (sub === 'review' && !extras.reviewSuite)) sub = 'overview';
    D.S.bugSub = sub;
    var split = D.bugPhaseSummary(allItems), subBar = D.el('div', 'bug-subtabs');
    var tabs = [['overview', 'Overview · ' + allItems.length], ['phase1', 'Phase 1 Bugs · ' + split.phase1.length], ['phase2', 'Phase 2 Bugs · ' + split.phase2.length]];
    if (extras.reviewSuite) tabs.push(['review', 'Phase 2 Case Review']);
    tabs.forEach(function (t) {
      var btn = D.el('button', 'bug-subtab' + (sub === t[0] ? ' active' : ''), t[1]); btn.type = 'button'; btn.setAttribute('data-sub', t[0]);
      btn.addEventListener('click', function () { D.S.bugSub = t[0]; try { localStorage.setItem('dvdashBugSub', t[0]); } catch (e) {} D.renderExtraView(); });
      subBar.appendChild(btn);
    });
    stickyTop.appendChild(subBar);
    if (sub === 'review') {
      reload.disabled = D.S.mode === 'snapshot';
      wrap.appendChild(D.caseReviewView(list, caseIndex, extras.reviewSuite));
      return wrap;
    }
    if (sub === 'overview') { var ov = D.bugListOverview(allItems, linkedOf), ovCards = ov.querySelector('.cards'); if (ovCards) stickyTop.appendChild(ovCards); wrap.appendChild(ov); return wrap; }
    var items = split[sub] || [], phaseName = sub === 'phase2' ? 'Phase 2' : 'Phase 1';
    var open = items.filter(D.bugIsOpen).length, linked = items.filter(function (b) { return linkedOf[b.id].parent.length; }).length, noParent = items.length - linked;
    var resolved = items.filter(function (b) { return /^resolved$/i.test(b.state); }).length, closed = items.filter(function (b) { return /^(closed|done)$/i.test(b.state); }).length;
    var cards = D.el('div', 'cards');
    [D.card('TOTAL BUGS', items.length, '#fb923c'), D.card('OPEN', open, '#f87171'), D.card('RESOLVED', resolved, '#fbbf24'), D.card('CLOSED', closed, '#34d399'), D.card('WITH PARENT CASE', linked + ' / ' + items.length, '#60a5fa'), D.card('NO PARENT CASE', noParent, noParent ? '#f87171' : '#34d399')]
      .forEach(function (c) { cards.appendChild(c); });
    stickyTop.appendChild(cards);
    var stateCounts = {}, sevCounts = {};
    items.forEach(function (b) { var s = b.state || 'Unknown'; stateCounts[s] = (stateCounts[s] || 0) + 1; var v = b.severity || 'Not set'; sevCounts[v] = (sevCounts[v] || 0) + 1; });
    var grid = D.el('div', 'grid'), b1 = D.box('Bug state distribution'), b2 = D.box('Bug severity');
    var c1 = D.el('div', 'chartwrap'); c1.appendChild(D.pie(stateCounts, D.orderBugStates, D.bugStateColor, 'bugs')); b1.appendChild(c1); b1.appendChild(D.legend(stateCounts, D.orderBugStates, D.bugStateColor));
    var sevOrder = function (keys) { return keys.slice().sort(); };
    var c2 = D.el('div', 'chartwrap'); c2.appendChild(D.bar(sevCounts, sevOrder, D.severityColor)); b2.appendChild(c2); b2.appendChild(D.legend(sevCounts, sevOrder, D.severityColor));
    grid.appendChild(b1); grid.appendChild(b2); wrap.appendChild(grid);

    var box = D.box(phaseName + ' Bugs (' + items.length + ')'), toolbar = D.el('div', 'bug-toolbar');
    var search = D.el('input'); search.type = 'search'; search.placeholder = 'Search ID, title, assignee, creator, tag, Case …'; search.value = D.S.bugFilterText || '';
    var stateSel = D.el('select'), states = D.orderBugStates(Object.keys(stateCounts));
    [['__all', 'All states'], ['__open', 'Open only'], ['__noparent', 'No parent Test Case']].concat(states.map(function (s) { return [s, s]; })).forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; stateSel.appendChild(opt); });
    stateSel.value = D.S.bugFilterState || '__all';
    var count = D.el('span', 'small'), visible = [];
    var exportBox = D.el('span', 'bug-export'), csvBtn = D.el('button', null, 'Download CSV'), xlsxBtn = D.el('button', null, 'Download Excel'), pdfBtn = D.el('button', null, 'Download PDF');
    csvBtn.title = 'Bugs in the current filter and sort order'; xlsxBtn.title = 'Bugs sheet (current filter and sort) + Summary sheet'; pdfBtn.title = 'Summary, charts and Bug table — opens the print dialog; choose "Save as PDF"';
    csvBtn.addEventListener('click', function () { D.exportBugCsv(visible); });
    xlsxBtn.addEventListener('click', function () { D.exportBugExcel(visible, items); });
    csvBtn.title += ' (' + phaseName + ')'; xlsxBtn.title += ' (' + phaseName + ')'; pdfBtn.title += ' (' + phaseName + ')';
    pdfBtn.addEventListener('click', function () {
      var shownStates = {}, shownSev = {};
      visible.forEach(function (v) { var s = v.bug.state || 'Unknown'; shownStates[s] = (shownStates[s] || 0) + 1; var sv = v.bug.severity || 'Not set'; shownSev[sv] = (shownSev[sv] || 0) + 1; });
      var pieHost = D.el('div'); pieHost.appendChild(D.pie(shownStates, D.orderBugStates, D.bugStateColor, 'bugs')); pieHost.appendChild(D.legend(shownStates, D.orderBugStates, D.bugStateColor));
      var barHost = D.el('div'); barHost.appendChild(D.bar(shownSev, sevOrder, D.severityColor)); barHost.appendChild(D.legend(shownSev, sevOrder, D.severityColor));
      D.exportBugPdf(visible, [{ title: 'Bug state distribution', html: pieHost.innerHTML }, { title: 'Bug severity', html: barHost.innerHTML }]);
    });
    exportBox.appendChild(csvBtn); exportBox.appendChild(xlsxBtn); exportBox.appendChild(pdfBtn);
    toolbar.appendChild(search); toolbar.appendChild(stateSel); toolbar.appendChild(count); toolbar.appendChild(exportBox); box.appendChild(toolbar);
    var scroll = D.el('div', 'table-scroll'), table = D.el('table', 'bug-list-table'), thead = D.el('thead'), hr = D.el('tr');
    var cols = [['id', 'ID'], ['title', 'Title'], ['state', 'State'], ['severity', 'Severity'], ['priority', 'Priority'], ['assignedTo', 'Assigned To'], ['createdBy', 'Created By'], ['created', 'Created'], ['changed', 'Changed'], ['parentCase', 'Parent Test Case'], ['otherCases', 'Child / Related Test Cases']];
    var sort = D.S.bugSort || { key: 'id', dir: -1 };
    cols.forEach(function (col) {
      var th = D.el('th', 'sortable', col[1] + (sort.key === col[0] ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''));
      if (col[0] !== 'parentCase' && col[0] !== 'otherCases') th.addEventListener('click', function () { D.S.bugSort = { key: col[0], dir: sort.key === col[0] ? -sort.dir : 1 }; D.renderExtraView(); });
      hr.appendChild(th);
    });
    thead.appendChild(hr); table.appendChild(thead);
    var tbody = D.el('tbody'); table.appendChild(tbody); scroll.appendChild(table); box.appendChild(scroll); wrap.appendChild(box);
    var sorted = items.slice().sort(function (a, b) {
      var x = a[sort.key], y = b[sort.key];
      if (sort.key === 'id') return (x - y) * sort.dir;
      return String(x || '').localeCompare(String(y || ''), undefined, { numeric: true }) * sort.dir;
    });
    function draw() {
      var q = search.value.trim().toLowerCase(), st = stateSel.value, shown = 0;
      D.S.bugFilterText = search.value; D.S.bugFilterState = st;
      tbody.innerHTML = ''; visible = [];
      sorted.forEach(function (bug) {
        if (st === '__open' && !D.bugIsOpen(bug)) return;
        if (st === '__noparent' && linkedOf[bug.id].parent.length) return;
        if (st !== '__all' && st !== '__open' && st !== '__noparent' && bug.state !== st) return;
        var caseLinks = linkedOf[bug.id], allCaseLinks = caseLinks.parent.concat(caseLinks.other);
        var hay = [bug.id, bug.title, bug.state, bug.severity, bug.priority, bug.assignedTo, bug.createdBy, bug.tags, bug.area].concat(allCaseLinks.map(function (l) { return l.caseId + ' ' + l.rack + ' ' + l.title; })).join(' ').toLowerCase();
        if (q && hay.indexOf(q) < 0) return;
        shown++; visible.push({ bug: bug, links: caseLinks });
        var tr = D.el('tr'), idCell = D.el('td', 'num'), a = D.el('a', null, String(bug.id)); a.href = bug.url; a.target = '_blank'; a.rel = 'noopener'; idCell.appendChild(a); tr.appendChild(idCell);
        var titleCell = D.el('td', 'bug-title', bug.title); if (bug.tags) titleCell.title = 'Tags: ' + bug.tags; tr.appendChild(titleCell);
        var stCell = D.el('td'), stChip = D.el('span', 'chip', bug.state || 'Unknown'); stChip.style.background = D.bugStateColor(bug.state || 'Unknown'); stCell.appendChild(stChip); tr.appendChild(stCell);
        var sevCell = D.el('td'); if (bug.severity) { var sv = D.el('span', 'chip', bug.severity); sv.style.background = D.severityColor(bug.severity); sevCell.appendChild(sv); } else sevCell.textContent = '-'; tr.appendChild(sevCell);
        tr.appendChild(D.el('td', 'num', bug.priority || '-')); tr.appendChild(D.el('td', null, bug.assignedTo && bug.assignedTo !== '-' ? bug.assignedTo : 'Unassigned'));
        tr.appendChild(D.el('td', null, bug.createdBy && bug.createdBy !== '-' ? bug.createdBy : '-'));
        tr.appendChild(D.el('td', null, D.fmt(bug.created))); tr.appendChild(D.el('td', null, D.fmt(bug.changed)));
        function caseChip(l, tag) {
          var w = D.el('span', 'bug-case-link'), ca = D.el('a', null, D.caseLinkLabel(l)); ca.href = D.wiUrl(l.caseId); ca.target = '_blank'; ca.rel = 'noopener';
          ca.title = (l.phase || 'Not in this Query') + ' · ' + (l.title || ''); w.appendChild(ca); if (tag) w.appendChild(D.el('span', 'itb-kind fb-' + tag, tag === 'child' ? 'C' : 'R')); return w;
        }
        var parentCell = D.el('td', 'bug-cases');
        if (!caseLinks.parent.length) { parentCell.appendChild(D.el('span', 'bug-noparent', 'No parent Case')); parentCell.title = caseLinks.parentOther.length ? 'Parent is ' + caseLinks.parentOther.map(function (x) { return x.type + ' #' + x.id; }).join(', ') + ', not a Test Case' : 'This Bug has no Parent Test Case link'; }
        caseLinks.parent.forEach(function (l) { parentCell.appendChild(caseChip(l)); });
        if (caseLinks.parent.length > 1) parentCell.appendChild(D.el('span', 'small', ' (' + caseLinks.parent.length + ' parents)'));
        tr.appendChild(parentCell);
        var linkCell = D.el('td', 'bug-cases');
        if (!caseLinks.other.length) linkCell.textContent = '-';
        // Rack 1 → 5, filled top to bottom, then left to right.
        var grid = D.el('div', 'bug-case-grid'); if (caseLinks.other.length >= 4) { grid.className += ' two'; grid.style.gridTemplateRows = 'repeat(' + Math.ceil(caseLinks.other.length / 2) + ', auto)'; }
        caseLinks.other.forEach(function (l) { grid.appendChild(caseChip(l, l.link === 'child' ? 'child' : 'related')); });
        if (caseLinks.other.length) linkCell.appendChild(grid);
        tr.appendChild(linkCell); tbody.appendChild(tr);
      });
      if (!shown) { var er = D.el('tr'), ec = D.el('td', 'empty', 'No Bugs match the filter.'); ec.colSpan = cols.length; er.appendChild(ec); tbody.appendChild(er); }
      count.textContent = shown + ' of ' + items.length + ' ' + phaseName + ' Bugs' + (list.loadedAt ? ' · loaded ' + D.fmt(list.loadedAt) : '');
    }
    search.addEventListener('input', draw); stateSel.addEventListener('change', draw); draw();
    return wrap;
  };
  D.portalLinks = function () {
    var extras = D.queryExtras(); if (!extras || !extras.portal) return [];
    var store = {}; try { store = JSON.parse(localStorage.getItem('dvdashPortalLinks:' + D.activeQuery().queryId) || '{}') || {}; } catch (error) { store = {}; }
    return extras.portal.map(function (item) { return Object.assign({}, item, { url: store[item.key] != null ? store[item.key] : item.url, custom: store[item.key] != null }); });
  };
  D.savePortalLink = function (key, url) {
    var storeKey = 'dvdashPortalLinks:' + D.activeQuery().queryId, store = {};
    try { store = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch (error) { store = {}; }
    if (url == null) delete store[key]; else store[key] = url;
    try { localStorage.setItem(storeKey, JSON.stringify(store)); } catch (error) { }
  };
  D.portalView = function () {
    var wrap = D.el('div', 'extra-view'), head = D.el('div', 'extra-head');
    head.appendChild(D.el('h2', null, 'MSFT-Misc Portal')); head.appendChild(D.el('span', 'small', 'Program links. Use Edit to change a link; edits are saved in this browser only.'));
    wrap.appendChild(head);
    var items = D.portalLinks();
    if (!items.length) { wrap.appendChild(D.el('div', 'empty', 'No portal links are configured for this Query.')); return wrap; }
    var grid = D.el('div', 'portal-grid');
    items.forEach(function (item) {
      var card = D.el('div', 'portal-card' + (item.url ? '' : ' unset'));
      card.appendChild(D.el('div', 'portal-title', item.title));
      card.appendChild(D.el('div', 'small', item.note || ''));
      var host = ''; try { host = item.url ? new URL(item.url).hostname : ''; } catch (error) { host = ''; }
      card.appendChild(D.el('div', 'portal-host', item.url ? host + (item.custom ? ' · edited' : '') : 'Link not set — click Edit to add it'));
      var actions = D.el('div', 'portal-actions');
      if (item.url) { var open = D.el('a', 'portal-open', 'Open ↗'); open.href = item.url; open.target = '_blank'; open.rel = 'noopener'; actions.appendChild(open); }
      var edit = D.el('button', null, 'Edit'); actions.appendChild(edit);
      if (item.custom) { var reset = D.el('button', null, 'Reset'); reset.addEventListener('click', function () { D.savePortalLink(item.key, null); D.renderExtraView(); }); actions.appendChild(reset); }
      card.appendChild(actions);
      var form = D.el('div', 'portal-edit'), input = D.el('input'), save = D.el('button', 'primary', 'Save'), cancel = D.el('button', null, 'Cancel');
      input.type = 'url'; input.placeholder = 'https://…'; input.value = item.url || '';
      form.appendChild(input); form.appendChild(save); form.appendChild(cancel); form.style.display = 'none'; card.appendChild(form);
      edit.addEventListener('click', function () { form.style.display = 'flex'; input.focus(); input.select(); });
      cancel.addEventListener('click', function () { form.style.display = 'none'; });
      save.addEventListener('click', function () {
        var v = input.value.trim();
        if (v && !/^https?:\/\//i.test(v)) { input.setCustomValidity('Enter an http(s) URL'); input.reportValidity(); return; }
        D.savePortalLink(item.key, v); D.renderExtraView();
      });
      input.addEventListener('input', function () { input.setCustomValidity(''); });
      grid.appendChild(card);
    });
    wrap.appendChild(grid);
    return wrap;
  };
  D.renderExtraView = function () {
    var host = document.getElementById('extraView'), main = document.querySelector('.dashboard-main');
    var view = D.S.view === 'bugs' || D.S.view === 'portal' || D.S.view === 'links:phase1' || D.S.view === 'links:phase2' ? D.S.view : 'dashboard';
    if (main) main.style.display = view === 'dashboard' ? '' : 'none';
    if (!host) return;
    host.style.display = view === 'dashboard' ? 'none' : '';
    if (view === 'dashboard') return;
    var keepScroll = window.scrollY;
    host.innerHTML = '';
    host.appendChild(view === 'bugs' ? D.bugListView() : view === 'portal' ? D.portalView() : D.bugLinkCheckView(view.split(':')[1]));
    window.scrollTo(0, keepScroll);
  };
  D.switchView = function (view) {
    D.S.view = view;
    try { localStorage.setItem('dvdashView', view); } catch (error) { }
    D.refreshPhaseTabs(); D.renderExtraView();
    if (view === 'dashboard') D.refresh();
    if (view === 'bugs' && (!D.S.bugList || D.S.bugList.status === 'idle' || D.S.bugList.status === 'none')) D.loadBugList().then(D.renderExtraView);
  };
  D.CSS += "\n.phase-tab[data-view='bugs']{--phase-accent:#fb923c}.phase-tab[data-view='portal']{--phase-accent:#34d399}.phase-tab.extra-tab{flex:0 1 220px}.phase-tab.portal-sep{margin-left:auto}@media(max-width:620px){.phase-tab.portal-sep{margin-left:0}}"
    + "\n.extra-view{padding:16px 20px 28px;min-width:0}.extra-head{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin:0 0 14px}.extra-head h2{margin:0;font-size:20px;color:#e2e8f0}.extra-head a{color:#93c5fd}.extra-head button{margin-left:auto}"
    + "\n.bug-toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 10px}.bug-toolbar input{flex:1 1 280px;min-width:200px;padding:7px 10px;border-radius:8px;border:1px solid #253858;background:#0c1729;color:#e2e8f0}.bug-toolbar select{min-width:160px}"
    + "\n.bug-export{display:inline-flex;gap:6px;margin-left:auto}.bug-export button{width:auto;white-space:nowrap}.bug-list-table{min-width:1500px}.bug-list-table th.sortable{cursor:pointer;user-select:none;white-space:nowrap}.bug-list-table td.bug-title{max-width:460px}.bug-list-table td.bug-cases a{white-space:nowrap}.bug-noparent{display:inline-block;padding:0 7px;border-radius:999px;border:1px dashed #f87171;color:#f87171;font-size:10.5px;font-weight:700;cursor:help}.bug-case-link{display:inline-flex;align-items:center;gap:2px;margin:0 8px 2px 0;white-space:nowrap}.bug-sticky .extra-head{margin-bottom:10px}.bug-sticky .bug-subtabs{margin-bottom:10px}.bug-subtabs{display:flex;gap:6px;margin:0 0 12px}.bug-subtab{background:#0f1a2e;border:1px solid #1e2b45;color:#94a3b8;border-radius:8px;padding:6px 16px;font:inherit;font-weight:700;cursor:pointer}.bug-subtab.active{background:#1e3a5f;border-color:#38bdf8;color:#e0f2fe}.bug-phase-sum td.bold{font-weight:800}.bug-phase-section td{color:#94a3b8;font-size:11px;text-transform:uppercase;letter-spacing:.05em;padding-top:10px}.bug-case-grid{display:grid;grid-auto-flow:row;justify-content:start}.bug-case-grid.two{grid-auto-flow:column;column-gap:4px}.bug-list-table td{vertical-align:top}"
    + "\n.portal-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}.portal-card{display:flex;flex-direction:column;gap:6px;padding:14px 16px;border-radius:12px;background:#111d33;border:1px solid #253858;border-left:4px solid #34d399}.portal-card.unset{border-left-color:#fbbf24}"
    + "\n.portal-title{font-size:15px;font-weight:700;color:#e2e8f0}.portal-host{font-size:12px;color:#93c5fd;word-break:break-all}.portal-card.unset .portal-host{color:#fbbf24}.portal-actions{display:flex;gap:8px;margin-top:6px;align-items:center}.portal-actions button{width:auto}"
    + "\n.portal-open{display:inline-block;padding:6px 14px;border-radius:8px;background:#2563eb;color:#fff!important;text-decoration:none;font-weight:600;font-size:13px}.portal-edit{display:flex;gap:6px;margin-top:6px}.portal-edit input{flex:1;min-width:0;padding:6px 8px;border-radius:8px;border:1px solid #253858;background:#0c1729;color:#e2e8f0}.portal-edit button{width:auto}";
  // Collapsible "status → Rack 1–5 → Cases" breakdown rendered under the Overview pie charts.
  // Open/closed state survives D.refresh() via D.S.breakdownOpen.
  // Same Case (matched by title) on every Rack of the phase → its Execute Test Point outcome per Rack.
  D.crossRackIndex = function (racks) {
    var index = {};
    (racks || []).forEach(function (rack, i) {
      D.collect(rack, 'Test Case').forEach(function (testCase) {
        var key = D.normalizedTitle(testCase.title); if (!key) return;
        var row = index[key] = index[key] || racks.map(function () { return null; });
        if (!row[i]) row[i] = testCase;
      });
    });
    return index;
  };
  // Like crossRackIndex, but keeps every Case: when a Rack has several Cases with the same title, extra rows are added
  // (paired by Case ID order) so every Case shown on the Phase tab appears exactly once.
  D.crossRackRows = function (racks) {
    var groups = {}, order = [];
    (racks || []).forEach(function (rack, i) {
      D.collect(rack, 'Test Case').forEach(function (testCase) {
        var key = D.normalizedTitle(testCase.title) || ('#' + testCase.id);
        if (!groups[key]) { groups[key] = racks.map(function () { return []; }); order.push(key); }
        groups[key][i].push(testCase);
      });
    });
    var rows = [];
    order.forEach(function (key) {
      var per = groups[key].map(function (list) { return list.slice().sort(function (a, b) { return +a.id - +b.id; }); });
      var n = Math.max.apply(null, per.map(function (l) { return l.length; }));
      for (var j = 0; j < n; j++) rows.push({ key: j ? key + '#' + (j + 1) : key, dup: n > 1 ? j + 1 : 0, dupOf: n, cases: per.map(function (l) { return l[j] || null; }) });
    });
    return rows;
  };
  // mode 'state' colours each Rack chip by that Case's Work Item State; otherwise by its Test Point outcome.
  D.crossRackOutcomeChips = function (testCase, racks, index, ready, mode) {
    var wrap = D.el('span', 'xrack'), row = index[D.normalizedTitle(testCase.title)] || [], byState = mode === 'state';
    racks.forEach(function (rack, i) {
      var other = row[i], label = 'R' + (D.rackNumber(rack) || (i + 1)), outcome = other && ready ? D.resultOutcomeKey(D.caseOutcome(other) && D.caseOutcome(other).outcome) : '';
      var chip = D.el(other ? 'a' : 'span', 'xrack-chip' + (other === testCase ? ' current' : '') + (other ? '' : ' missing'), label);
      if (other) {
        chip.href = D.wiUrl(other.id); chip.target = '_blank'; chip.rel = 'noopener';
        if (byState) chip.style.background = D.colorFor(other.state || '');
        else if (outcome) chip.style.background = D.outcomeColor(outcome);
        chip.title = byState
          ? rack.label + ' · #' + other.id + ' · State: ' + (other.state || '-') + (outcome ? ' · Outcome: ' + outcome : '')
          : rack.label + ' · #' + other.id + ' · ' + (outcome || 'Outcome loading …') + ' · State: ' + (other.state || '-');
      } else chip.title = rack.label + ' · no Case with this exact title (see Insights → Cross-Rack title review)';
      wrap.appendChild(chip);
    });
    return wrap;
  };
  D.statusRackBreakdown = function (scope, phaseRacks, keyFn, orderFn, colorFn, detailFn, options) {
    options = options || {};
    var flat = !!options.flat; // single-Rack view: status → Cases (no Rack level)
    D.S.breakdownOpen = D.S.breakdownOpen || {};
    var wrap = D.el('div', 'status-break'), groups = {}, total = 0;
    phaseRacks.forEach(function (rack, rackIndex) {
      D.collect(rack, 'Test Case').filter(D.inRange).forEach(function (testCase) {
        var key = keyFn(testCase) || 'Unknown', group = groups[key] = groups[key] || { count: 0, racks: phaseRacks.map(function () { return []; }) };
        group.count++; group.racks[rackIndex].push(testCase); total++;
      });
    });
    var keys = orderFn(Object.keys(groups));
    if (!keys.length) return wrap;
    var tools = D.el('div', 'status-break-tools'), expand = D.el('button', null, 'Expand all'), collapse = D.el('button', null, 'Collapse all');
    tools.appendChild(D.el('span', 'small', (flat ? 'Cases by status' : 'Rack breakdown by status') + ' · R1–R5 = the same Case\'s ' + (options.chipMode === 'state' ? 'State' : 'Test Point outcome') + ' on each Rack (white outline = this Case) · click a chart slice or legend chip to jump here')); tools.appendChild(expand); tools.appendChild(collapse); wrap.appendChild(tools);
    function remember(details, id) {
      id = (D.S.phase || 'phase1') + '|' + id; // open/closed state is kept per Phase
      details.open = !!D.S.breakdownOpen[id];
      details.addEventListener('toggle', function () { if (details.open) D.S.breakdownOpen[id] = 1; else delete D.S.breakdownOpen[id]; });
    }
    function caseList(list) {
      var ul = D.el('ul', 'status-break-cases' + (flat ? ' flat' : ''));
      list.slice().sort(function (a, b) { return (+a.id || 0) - (+b.id || 0); }).forEach(function (testCase) {
        var li = D.el('li'), a = D.el('a', null, '#' + testCase.id); a.href = D.wiUrl(testCase.id); a.target = '_blank'; a.rel = 'noopener';
        li.appendChild(a); li.appendChild(D.el('span', 'status-break-case-title', testCase.title || ''));
        var extra = detailFn ? detailFn(testCase) : '';
        if (extra && typeof extra === 'object') li.appendChild(extra);
        else if (extra) li.appendChild(D.el('span', 'status-break-case-extra', extra));
        li.title = (testCase.title || '') + ' · State: ' + (testCase.state || '-');
        ul.appendChild(li);
      });
      return ul;
    }
    keys.forEach(function (key) {
      var group = groups[key], statusId = scope + '|' + key, details = D.el('details', 'status-break-item'), summary = D.el('summary');
      details.setAttribute('data-status', key);
      var dot = D.el('span', 'status-break-dot'); dot.style.background = colorFn(key); summary.appendChild(dot);
      summary.appendChild(D.el('span', 'status-break-name', key));
      summary.appendChild(D.el('span', 'status-break-count', group.count + ' · ' + D.percent(total ? group.count * 100 / total : 0)));
      var mini = D.el('span', 'status-break-mini' + (flat ? ' hide' : ''));
      group.racks.forEach(function (list, i) { var seg = D.el('i'); seg.style.flexGrow = String(list.length); seg.style.background = colorFn(key); seg.style.opacity = String(0.45 + 0.55 * (i % 2 ? 0.6 : 1)); seg.title = phaseRacks[i].label + ': ' + list.length; if (list.length) mini.appendChild(seg); });
      summary.appendChild(mini);
      details.appendChild(summary); remember(details, statusId);
      if (flat) { var flatBody = D.el('div', 'status-break-racks flat'); flatBody.appendChild(caseList(group.racks[0] || [])); details.appendChild(flatBody); wrap.appendChild(details); return; }
      var body = D.el('div', 'status-break-racks'), maxRack = Math.max.apply(null, group.racks.map(function (list) { return list.length; }).concat([1]));
      group.racks.forEach(function (list, i) {
        var rack = phaseRacks[i], rackId = statusId + '|' + rack.label, rd = D.el(list.length ? 'details' : 'div', 'status-break-rack' + (list.length ? '' : ' is-empty')), rs = D.el(list.length ? 'summary' : 'div', 'status-break-rack-row');
        rs.appendChild(D.el('span', 'status-break-rack-name', rack.label));
        var bar = D.el('span', 'status-break-bar'), fill = D.el('i'); fill.style.width = (list.length * 100 / maxRack) + '%'; fill.style.background = colorFn(key); bar.appendChild(fill); rs.appendChild(bar);
        rs.appendChild(D.el('span', 'status-break-rack-count', String(list.length)));
        rd.appendChild(rs);
        if (list.length) {
          remember(rd, rackId);
          rd.appendChild(caseList(list));
        }
        body.appendChild(rd);
      });
      details.appendChild(body); wrap.appendChild(details);
    });
    expand.addEventListener('click', function () { Array.prototype.forEach.call(wrap.querySelectorAll('details'), function (d) { d.open = true; }); });
    collapse.addEventListener('click', function () { Array.prototype.forEach.call(wrap.querySelectorAll('details'), function (d) { d.open = false; }); });
    return wrap;
  };
  // Clicking a pie slice / bar / legend chip opens that status in the breakdown below and scrolls to it.
  D.linkChartToBreakdown = function (hosts, breakHost) {
    hosts.forEach(function (host) {
      if (!host || host._breakLinked) return; host._breakLinked = true;
      host.addEventListener('click', function (event) {
        var target = event.target && event.target.closest ? event.target.closest('[data-status]') : null; if (!target) return;
        var key = target.getAttribute('data-status'), items = breakHost.querySelectorAll('details.status-break-item'), match = null;
        Array.prototype.forEach.call(items, function (d) { if (d.getAttribute('data-status') === key) match = d; });
        if (!match) return;
        match.open = true;
        match.scrollIntoView({ behavior: 'smooth', block: 'center' });
        match.classList.remove('status-break-flash'); void match.offsetWidth; match.classList.add('status-break-flash');
      });
    });
  };
  D.CSS += "\n.chartwrap svg text{pointer-events:none}.chartwrap [data-status],.legend .chip[data-status]{cursor:pointer}.chartwrap path[data-status]:hover,.chartwrap circle[data-status]:hover,.chartwrap rect[data-status]:hover{filter:brightness(1.15)}.status-break-flash{animation:statusBreakFlash 1.4s ease-out}@keyframes statusBreakFlash{0%{box-shadow:0 0 0 3px #fbbf24}100%{box-shadow:0 0 0 0 transparent}}";
  D.CSS += "\n.status-break{margin-top:12px;border-top:1px solid #1e2b45;padding-top:10px}.status-break-tools{display:flex;align-items:center;gap:8px;margin:0 0 6px}.status-break-tools .small{margin-right:auto}.status-break-tools button{width:auto;padding:3px 10px;font-size:11px;white-space:nowrap;flex:0 0 auto}"
    + "\n.status-break-item{border:1px solid #1e2b45;border-radius:8px;margin:0 0 6px;background:#0f1a2e}.status-break-item>summary{display:flex;align-items:center;gap:8px;padding:7px 10px;cursor:pointer;list-style:none;font-size:13px;color:#e2e8f0}.status-break-item>summary::-webkit-details-marker{display:none}"
    + "\n.status-break-item>summary::before{content:'▸';color:#8fa3c0;font-size:11px;width:10px;transition:transform .15s}.status-break-item[open]>summary::before{transform:rotate(90deg)}"
    + "\n.status-break-dot{width:10px;height:10px;border-radius:50%;flex:0 0 auto}.status-break-name{font-weight:700}.status-break-count{color:#9fb3d0;font-size:12px;white-space:nowrap}.status-break-mini{display:flex;gap:2px;margin-left:auto;width:120px;height:6px}.status-break-mini i{display:block;height:100%;border-radius:2px;min-width:3px}"
    + "\n.status-break-racks{padding:2px 10px 8px 28px}.status-break-rack-row{display:grid;grid-template-columns:70px 1fr 36px;align-items:center;gap:10px;padding:4px 0;cursor:pointer;list-style:none;font-size:12px;color:#cbd5e1}.status-break-rack-row::-webkit-details-marker{display:none}.status-break-rack.is-empty>.status-break-rack-row{cursor:default;color:#5f7391}.status-break-rack[open]>.status-break-rack-row{color:#fff;font-weight:600}"
    + "\n.status-break-bar{height:8px;background:#16243d;border-radius:4px;overflow:hidden}.status-break-bar i{display:block;height:100%;border-radius:4px}.status-break-rack-count{text-align:right;font-weight:700}"
    + "\n.status-break-cases{margin:2px 0 6px 0;padding:0 0 0 80px;list-style:none;font-size:12px;max-height:220px;overflow:auto}.status-break-cases li{display:flex;gap:8px;padding:2px 0;border-bottom:1px dashed #1c2942}.status-break-cases a{color:#93c5fd;white-space:nowrap}.status-break-case-title{color:#cbd5e1;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.status-break-case-extra{color:#8fa3c0;white-space:nowrap}"
    + "\n.xrack{display:inline-flex;gap:3px;flex:0 0 auto}.xrack-chip{display:inline-block;min-width:24px;padding:1px 4px;border-radius:4px;text-align:center;font-size:10px;font-weight:700;line-height:15px;color:#0b1220!important;background:#334155;text-decoration:none}.xrack-chip.current{outline:2px solid #fff;outline-offset:0}.xrack-chip.missing{background:transparent;color:#5f7391!important;border:1px dashed #33435f}"
    + "\n.status-break-mini.hide{display:none}.status-break-racks.flat{padding:2px 10px 8px 28px}.status-break-cases.flat{padding-left:0;max-height:320px}"
    + "\n@media(max-width:620px){.status-break-mini{display:none}.status-break-cases{padding-left:10px}}";
  D.CSS += "\n.xreview-intro{margin:0 0 10px}.xreview-table{min-width:1100px}.xreview-table td{vertical-align:top}.xreview-title{max-width:380px}.xreview-present{max-width:220px}.xreview-rack{display:inline-block;margin:0 8px 2px 0;white-space:nowrap;color:#9fb3d0}.xreview-missing{white-space:nowrap;color:#fbbf24;font-weight:700}.xreview-cand-title{color:#e2e8f0}"
    + "\n.xreview-conf{white-space:nowrap}.xreview-conf.high{background:#34d399}.xreview-conf.medium{background:#fbbf24}.xreview-conf.low{background:#fb923c}.xreview-conf.none{background:#475569;color:#e2e8f0}";
  // Test item × Rack outcome matrix: one row per test item (same title across Racks), one cell per Rack.
  // Test categories. `refs` are 1-based positions in D.CASE_TITLE_REFERENCE; live titles are matched to the closest
  // reference title first, then to the keyword rules (checked in this order), otherwise they fall into Other.
  D.TEST_CATEGORIES = [
    { name: 'BIOS OpMode', reviewer: '', refs: [5], keywords: [/\bbios\b/] },
    { name: 'Enumeration', reviewer: 'Penny', reviewerByPhase: { phase2: 'Rayden' }, refs: [1, 2, 3, 4], keywords: [/enumerat/, /\bfru\b/] },
    { name: 'FW update', reviewer: 'Paul', refs: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], keywords: [/firmware update|fw update|\bfw\b.*\bupdate|update.*\b(fw|firmware|ifwi|bmc|cmc|omc|stos)\b|service config update/] },
    { name: 'Power cycling', reviewer: 'Raymond', refs: [17, 18, 19, 20, 21, 22, 23, 24, 25], keywords: [/\b(ac|dc)\b.*cycle|warm reboot|\bpxe\b/] },
    { name: 'Stress', reviewer: 'Rex', refs: [26, 27], keywords: [/stress/] },
    { name: 'Virtualization', reviewer: 'Rex', refs: [28, 29, 30, 31, 32, 35], keywords: [/\bvms?\b|sr-?iov|virtual|guest os/] },
    { name: 'MPF', reviewer: 'Youyu', refs: [33, 34], keywords: [/\bmpf\b/] },
    { name: 'Performance', reviewer: 'Youyu', refs: [36, 37], keywords: [/diskspd|full-?duplex|performance|ntttcp|iostat/] },
    { name: 'RSCM CLI', reviewer: 'Penny', reviewerByPhase: { phase2: 'Rayden' }, refs: [38, 39, 40, 41], keywords: [/r-?scm command to|show manager|powershelf|show system|set operations/] }
  ];
  D.CATEGORY_KEYWORD_ORDER = ['BIOS OpMode', 'Enumeration', 'RSCM CLI', 'FW update', 'Power cycling', 'MPF', 'Virtualization', 'Performance', 'Stress'];
  D.CATEGORY_OTHER = 'Other';
  // Log reviewer of a category; reviewerByPhase overrides it for one Phase (default: the Phase being shown).
  D.categoryReviewer = function (name, phase) {
    var c = D.TEST_CATEGORIES.filter(function (x) { return x.name === name; })[0]; if (!c) return '';
    phase = phase || (D.S && D.S.phase) || 'phase1';
    return (c.reviewerByPhase && c.reviewerByPhase[phase]) || c.reviewer || '';
  };
  D.categoryNames = function () { return D.TEST_CATEGORIES.map(function (c) { return c.name; }).concat([D.CATEGORY_OTHER]); };
  D.caseCategory = function (title) {
    var key = D.normalizedTitle(title); D._categoryCache = D._categoryCache || {};
    if (D._categoryCache[key]) return D._categoryCache[key];
    var best = '', bestScore = 0;
    D.TEST_CATEGORIES.forEach(function (category) {
      category.refs.forEach(function (n) {
        var score = D.titleSimilarity(title, D.CASE_TITLE_REFERENCE[n - 1] || '');
        if (score > bestScore) { bestScore = score; best = category.name; }
      });
    });
    var result = bestScore >= 0.6 ? best : '';
    if (!result) {
      var loose = D.looseTitle(title).replace(/\s+/g, ' '), raw = String(title || '').toLowerCase();
      D.CATEGORY_KEYWORD_ORDER.some(function (name) {
        var category = D.TEST_CATEGORIES.filter(function (c) { return c.name === name; })[0];
        if (category && category.keywords.some(function (re) { return re.test(raw) || re.test(loose); })) { result = name; return true; }
        return false;
      });
    }
    return (D._categoryCache[key] = result || D.CATEGORY_OTHER);
  };
  D.OUTCOME_ABBR = { Passed: 'P', Failed: 'F', Blocked: 'B', 'Not Applicable': 'NA', Active: 'A' };
  D.outcomeMatrixRows = function (racks) {
    // Same Racks and Case IDs as the Phase tab; same-title Cases on one Rack get their own row (see D.crossRackRows).
    return D.crossRackRows(racks).map(function (xr) {
      var key = xr.key, cells = xr.cases.map(function (testCase) {
        if (!testCase) return null;
        var o = D.caseOutcome(testCase);
        return { testCase: testCase, outcome: D.resultOutcomeKey(o && o.outcome) };
      });
      var counts = { Passed: 0, Failed: 0, Blocked: 0, 'Not Applicable': 0, Active: 0 };
      cells.forEach(function (cell) { if (cell) counts[cell.outcome]++; });
      var first = cells.filter(Boolean)[0];
      var baseTitle = first ? first.testCase.title : key;
      return { key: key, baseTitle: baseTitle, dup: xr.dup, dupOf: xr.dupOf, title: baseTitle + (xr.dup ? ' (same title ' + xr.dup + '/' + xr.dupOf + ')' : ''), cells: cells, counts: counts, present: cells.filter(Boolean).length };
    });
  };
  D.sortOutcomeMatrix = function (rows, mode) {
    var sorted = rows.slice();
    var byTitle = function (a, b) { return String(a.title).localeCompare(String(b.title)); };
    if (mode === 'failed') sorted.sort(function (a, b) { return (b.counts.Failed + b.counts.Blocked) - (a.counts.Failed + a.counts.Blocked) || b.counts.Failed - a.counts.Failed || byTitle(a, b); });
    else if (mode === 'passed') sorted.sort(function (a, b) { return b.counts.Passed - a.counts.Passed || byTitle(a, b); });
    else if (mode === 'pending') sorted.sort(function (a, b) { return (b.counts.Active + b.cells.length - b.present) - (a.counts.Active + a.cells.length - a.present) || byTitle(a, b); });
    else sorted.sort(byTitle);
    return sorted;
  };
  // Test item × Rack matrix export: the rows as shown (filter, sort and grouping applied; collapsed groups included).
  D.outcomeMatrixExportTable = function (rowsInOrder, racks, phase) {
    var rl = racks.map(function (r, i) { return 'R' + (D.rackNumber(r) || i + 1); });
    var headers = ['#', 'Category', 'Log reviewer', 'Test item'].concat(rl.map(function (x) { return x + ' outcome'; })).concat(rl.map(function (x) { return x + ' Case ID'; }))
      .concat(['Passed', 'Failed', 'Blocked', 'Not Applicable', 'Active', 'No Case', 'Done']);
    var rows = rowsInOrder.map(function (row, n) {
      return [n + 1, row.category || '', D.categoryReviewer ? D.categoryReviewer(row.category, phase) : '', row.title]
        .concat(row.cells.map(function (c) { return c ? c.outcome : 'No Case'; }))
        .concat(row.cells.map(function (c) { return c ? { value: c.testCase.id, href: D.wiUrl(c.testCase.id) } : ''; }))
        .concat([row.counts.Passed, row.counts.Failed, row.counts.Blocked, row.counts['Not Applicable'], row.counts.Active, racks.length - row.present, (row.present - row.counts.Active) + '/' + racks.length]);
    });
    return { headers: headers, rows: rows };
  };
  D.outcomeMatrixExportName = function (ext, phase) { return D.reportPrefix() + '-' + (phase === 'phase2' ? 'Phase-2' : 'Phase-1') + '-Test-Item-Matrix-' + D.reportStamp() + '.' + ext; };
  D.exportOutcomeMatrixCsv = function (rowsInOrder, racks, phase) {
    var t = D.outcomeMatrixExportTable(rowsInOrder, racks, phase), lines = [t.headers.map(D.csvValue).join(',')];
    t.rows.forEach(function (r) { lines.push(r.map(function (v) { return D.csvValue(v && typeof v === 'object' ? v.value : v); }).join(',')); });
    D.downloadBlob('\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8', D.outcomeMatrixExportName('csv', phase));
    D.setStatus('Downloaded Test item × Rack CSV with ' + t.rows.length + ' test item(s).', 'info');
  };
  D.exportOutcomeMatrixExcel = function (rowsInOrder, racks, filterLabel, phase) {
    var t = D.outcomeMatrixExportTable(rowsInOrder, racks, phase), rl = racks.map(function (r, i) { return 'R' + (D.rackNumber(r) || i + 1); });
    var totals = racks.map(function (r, i) { var c = { Passed: 0, Failed: 0, Blocked: 0, 'Not Applicable': 0, Active: 0 }, none = 0; rowsInOrder.forEach(function (row) { var cell = row.cells[i]; if (cell) c[cell.outcome]++; else none++; }); return [rl[i] + ' · ' + r.label, c.Passed, c.Failed, c.Blocked, c['Not Applicable'], c.Active, none]; });
    var summary = [['Phase', D.phaseLabel(phase)], ['Generated', D.fmt(new Date().toISOString())], ['View', filterLabel || ''], ['Test items', rowsInOrder.length]];
    var widths = [40, 130, 110, 420].concat(rl.map(function () { return 110; })).concat(rl.map(function () { return 90; })).concat([70, 70, 70, 100, 70, 70, 70]);
    var bytes = D.xlsxWorkbook([
      { name: 'Test items', headers: t.headers, rows: t.rows, widths: widths },
      { name: 'Rack totals', headers: ['Rack', 'Passed', 'Failed', 'Blocked', 'Not Applicable', 'Active', 'No Case'], rows: totals, widths: [200, 80, 80, 80, 110, 80, 80] },
      { name: 'Summary', headers: ['Item', 'Value'], rows: summary, widths: [120, 420] }
    ]);
    D.downloadBlob(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', D.outcomeMatrixExportName('xlsx', phase));
    D.setStatus('Downloaded Test item × Rack Excel with ' + t.rows.length + ' test item(s).', 'info');
  };
  D.outcomeMatrix = function (racks) {
    var wrap = D.el('div', 'omatrix'), rows = D.outcomeMatrixRows(racks), mode = D.S.matrixSort || 'failed', only = D.S.matrixFilter || 'all', group = D.S.matrixGroup || 'category';
    D.S.matrixCatCollapsedByPhase = D.S.matrixCatCollapsedByPhase || {};
    var collapsedMap = D.S.matrixCatCollapsedByPhase[D.S.phase || 'phase1'] = D.S.matrixCatCollapsedByPhase[D.S.phase || 'phase1'] || {};
    rows.forEach(function (row) { row.category = D.caseCategory(row.baseTitle || row.title); });
    var tools = D.el('div', 'bug-toolbar'), sortSel = D.el('select'), filterSel = D.el('select'), groupSel = D.el('select');
    [['category', 'Group: by category'], ['none', 'Group: none']].forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; groupSel.appendChild(opt); });
    groupSel.value = group;
    [['failed', 'Sort: most Failed / Blocked'], ['passed', 'Sort: most Passed'], ['pending', 'Sort: most Active / missing'], ['title', 'Sort: title']].forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; sortSel.appendChild(opt); });
    [['all', 'All test items'], ['failed', 'Has Failed / Blocked'], ['done', 'Completed on every Rack'], ['mixed', 'Different outcomes across Racks'], ['gap', 'Missing on a Rack']].forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; filterSel.appendChild(opt); });
    sortSel.value = mode; filterSel.value = only;
    var legend = D.el('span', 'omatrix-legend');
    D.OUTCOME_ORDER.forEach(function (k) { var c = D.el('span', 'omatrix-cell mini', D.OUTCOME_ABBR[k]); c.style.background = D.outcomeColor(k); legend.appendChild(c); legend.appendChild(D.el('span', 'small', k)); });
    var gap = D.el('span', 'omatrix-cell mini gap', '–'); legend.appendChild(gap); legend.appendChild(D.el('span', 'small', 'No Case with this title'));
    var mExport = D.el('span', 'bug-export'), mCsv = D.el('button', null, 'Download CSV'), mXlsx = D.el('button', null, 'Download Excel');
    mCsv.type = 'button'; mXlsx.type = 'button'; mCsv.title = mXlsx.title = 'Test items as shown (current group, sort and filter), with each Rack\'s outcome and Case ID';
    mExport.appendChild(mCsv); mExport.appendChild(mXlsx);
    tools.appendChild(groupSel); tools.appendChild(sortSel); tools.appendChild(filterSel); tools.appendChild(legend); tools.appendChild(mExport); wrap.appendChild(tools);
    var scroll = D.el('div', 'table-scroll'), table = D.el('table', 'omatrix-table'), thead = D.el('thead'), hr = D.el('tr');
    hr.appendChild(D.el('th', 'omatrix-idx', '#')); hr.appendChild(D.el('th', null, 'Test item (' + rows.length + ')'));
    racks.forEach(function (rack) { hr.appendChild(D.el('th', 'omatrix-rack', 'R' + (D.rackNumber(rack) || '?'))); });
    hr.appendChild(D.el('th', null, 'Distribution across Racks'));
    thead.appendChild(hr); table.appendChild(thead);
    var tbody = D.el('tbody'), tfoot = D.el('tfoot'); table.appendChild(tbody); table.appendChild(tfoot); scroll.appendChild(table); wrap.appendChild(scroll);
    function distBar(counts, total) {
      var bar = D.el('span', 'omatrix-dist');
      D.OUTCOME_ORDER.forEach(function (k) { if (!counts[k]) return; var seg = D.el('i'); seg.style.flexGrow = String(counts[k]); seg.style.background = D.outcomeColor(k); seg.title = k + ': ' + counts[k]; bar.appendChild(seg); });
      var missing = total - D.sum(counts); if (missing > 0) { var m = D.el('i', 'gap'); m.style.flexGrow = String(missing); m.title = 'Missing: ' + missing; bar.appendChild(m); }
      return bar;
    }
    function keep(row) {
      if (only === 'failed') return row.counts.Failed + row.counts.Blocked > 0;
      if (only === 'done') return row.present === racks.length && row.counts.Active === 0;
      if (only === 'gap') return row.present < racks.length;
      if (only === 'mixed') { var kinds = {}; row.cells.forEach(function (c) { if (c) kinds[c.outcome] = 1; }); return Object.keys(kinds).length > 1; }
      return true;
    }
    var shown = D.sortOutcomeMatrix(rows, mode).filter(keep), colCounts = racks.map(function () { return { Passed: 0, Failed: 0, Blocked: 0, 'Not Applicable': 0, Active: 0 }; });
    var ordered = shown;
    if (group === 'category') {
      var names = D.categoryNames();
      ordered = [];
      names.forEach(function (name) {
        var members = shown.filter(function (row) { return row.category === name; });
        if (!members.length) return;
        var catCounts = { Passed: 0, Failed: 0, Blocked: 0, 'Not Applicable': 0, Active: 0 }, cells = 0;
        members.forEach(function (row) { Object.keys(catCounts).forEach(function (k) { catCounts[k] += row.counts[k]; }); cells += racks.length; });
        ordered.push({ header: name, members: members, counts: catCounts, cells: cells });
        members.forEach(function (row) { ordered.push(row); });
      });
    }
    var exportRows = ordered.filter(function (row) { return !row.header; });
    var viewLabel = [groupSel, sortSel, filterSel].map(function (sel) { return sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : ''; }).join(' · ');
    var matrixPhase = D.S.phase || 'phase1';
    mCsv.addEventListener('click', function () { D.exportOutcomeMatrixCsv(exportRows, racks, matrixPhase); });
    mXlsx.addEventListener('click', function () { D.exportOutcomeMatrixExcel(exportRows, racks, viewLabel, matrixPhase); });
    var n = 0, currentCat = null;
    ordered.forEach(function (row) {
      if (row.header) {
        currentCat = row.header;
        var collapsed = !!collapsedMap[row.header], htr = D.el('tr', 'omatrix-cat' + (collapsed ? ' collapsed' : '')), hname = D.el('td', 'omatrix-cat-name');
        hname.colSpan = 2 + racks.length;
        hname.appendChild(D.el('span', 'omatrix-cat-caret', collapsed ? '▸' : '▾'));
        hname.appendChild(document.createTextNode(row.header + ' '));
        var reviewer = D.categoryReviewer(row.header);
        hname.appendChild(D.el('span', 'omatrix-cat-owner' + (reviewer ? '' : ' unset'), 'Log reviewer: ' + (reviewer || '—')));
        hname.appendChild(D.el('span', 'omatrix-cat-count', row.members.length + ' item' + (row.members.length === 1 ? '' : 's')));
        htr.appendChild(hname);
        var hdist = D.el('td', 'omatrix-distcell'); hdist.appendChild(distBar(row.counts, row.cells));
        var done = row.cells - row.counts.Active - (row.cells - D.sum(row.counts));
        hdist.appendChild(D.el('span', 'omatrix-distnum', 'P ' + row.counts.Passed + ' · F ' + row.counts.Failed + ' · ' + done + '/' + row.cells + ' done'));
        htr.appendChild(hdist);
        htr.addEventListener('click', function () { if (collapsedMap[row.header]) delete collapsedMap[row.header]; else collapsedMap[row.header] = 1; wrap.parentNode && wrap.parentNode.replaceChild(D.outcomeMatrix(racks), wrap); });
        tbody.appendChild(htr);
        return;
      }
      n++;
      row.cells.forEach(function (cell, i) { if (cell) colCounts[i][cell.outcome]++; });
      if (group === 'category' && collapsedMap[currentCat]) return;
      var tr = D.el('tr');
      tr.appendChild(D.el('td', 'omatrix-idx', String(n)));
      var t = D.el('td', 'omatrix-title', row.title); t.title = row.title; tr.appendChild(t);
      row.cells.forEach(function (cell, i) {
        var td = D.el('td', 'omatrix-rack');
        if (cell) {
          var a = D.el('a', 'omatrix-cell', D.OUTCOME_ABBR[cell.outcome] || '?'); a.href = D.wiUrl(cell.testCase.id); a.target = '_blank'; a.rel = 'noopener';
          a.style.background = D.outcomeColor(cell.outcome); a.title = racks[i].label + ' · #' + cell.testCase.id + ' · ' + cell.outcome + ' · State: ' + (cell.testCase.state || '-');
          td.appendChild(a);
        } else { var g = D.el('span', 'omatrix-cell gap', '–'); g.title = racks[i].label + ' · no Case with this title (see Insights → Cross-Rack title review)'; td.appendChild(g); }
        tr.appendChild(td);
      });
      var dist = D.el('td', 'omatrix-distcell'); dist.appendChild(distBar(row.counts, racks.length));
      dist.appendChild(D.el('span', 'omatrix-distnum', (row.present - row.counts.Active) + '/' + racks.length + ' done'));
      tr.appendChild(dist); tbody.appendChild(tr);
    });
    if (!shown.length) { var er = D.el('tr'), ec = D.el('td', 'empty', 'No test items match this filter.'); ec.colSpan = racks.length + 3; er.appendChild(ec); tbody.appendChild(er); }
    var fr = D.el('tr'); fr.appendChild(D.el('td', 'omatrix-idx', '')); fr.appendChild(D.el('td', 'omatrix-title omatrix-foot', 'Rack totals (' + shown.length + ' items)'));
    colCounts.forEach(function (counts) {
      var td = D.el('td', 'omatrix-rack omatrix-foot');
      td.title = D.OUTCOME_ORDER.map(function (k) { return k + ': ' + counts[k]; }).join(' · ');
      td.appendChild(D.el('div', 'omatrix-footnum', counts.Passed + 'P / ' + (counts.Failed) + 'F'));
      td.appendChild(distBar(counts, D.sum(counts))); fr.appendChild(td);
    });
    var allCounts = { Passed: 0, Failed: 0, Blocked: 0, 'Not Applicable': 0, Active: 0 };
    colCounts.forEach(function (c) { Object.keys(c).forEach(function (k) { allCounts[k] += c[k]; }); });
    var tot = D.el('td', 'omatrix-distcell omatrix-foot'); tot.appendChild(distBar(allCounts, D.sum(allCounts)));
    tot.appendChild(D.el('span', 'omatrix-distnum', D.OUTCOME_ORDER.map(function (k) { return D.OUTCOME_ABBR[k] + ' ' + allCounts[k]; }).join(' · ')));
    fr.appendChild(tot); tfoot.appendChild(fr);
    groupSel.addEventListener('change', function () { D.S.matrixGroup = groupSel.value; wrap.parentNode && wrap.parentNode.replaceChild(D.outcomeMatrix(racks), wrap); });
    sortSel.addEventListener('change', function () { D.S.matrixSort = sortSel.value; wrap.parentNode && wrap.parentNode.replaceChild(D.outcomeMatrix(racks), wrap); });
    filterSel.addEventListener('change', function () { D.S.matrixFilter = filterSel.value; wrap.parentNode && wrap.parentNode.replaceChild(D.outcomeMatrix(racks), wrap); });
    return wrap;
  };
  D.CSS += "\n.omatrix-table{min-width:880px;font-size:12px}.omatrix-table th,.omatrix-table td{padding:3px 6px}.omatrix-idx{width:30px;color:#5f7391;text-align:right}.omatrix-title{max-width:520px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e2e8f0}.omatrix-rack{width:48px;text-align:center}"
    + "\n.omatrix-cell{display:inline-block;min-width:30px;padding:2px 0;border-radius:4px;text-align:center;font-weight:800;font-size:11px;color:#0b1220!important;text-decoration:none}.omatrix-cell.gap{background:transparent;border:1px dashed #33435f;color:#5f7391!important}.omatrix-cell.mini{min-width:22px;padding:0 3px;margin-left:8px}.omatrix-legend{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px}"
    + "\n.omatrix-distcell{min-width:220px}.omatrix-dist{display:inline-flex;width:130px;height:10px;border-radius:3px;overflow:hidden;background:#16243d;vertical-align:middle}.omatrix-dist i{display:block;height:100%}.omatrix-dist i.gap{background:repeating-linear-gradient(45deg,#33435f 0 3px,transparent 3px 6px)}.omatrix-distnum{margin-left:8px;color:#9fb3d0;white-space:nowrap}"
    + "\n.omatrix-cat{cursor:pointer;background:#13213a}.omatrix-cat td{border-top:2px solid #253858;padding-top:6px!important;padding-bottom:6px!important}.omatrix-cat-name{font-weight:800;color:#e2e8f0;font-size:13px}.omatrix-cat-caret{display:inline-block;width:16px;color:#8fa3c0}.omatrix-cat-count{font-weight:400;color:#9fb3d0;font-size:11px}.omatrix-cat-owner{display:inline-block;margin:0 10px 0 4px;padding:1px 8px;border-radius:999px;background:#1e3a5f;color:#bfdbfe;font-size:11px;font-weight:700}.omatrix-cat-owner.unset{background:transparent;border:1px dashed #33435f;color:#5f7391}"
    + "\n.omatrix-table tbody tr:hover{background:#15233b}.omatrix-foot{border-top:2px solid #253858;font-weight:700;color:#cbd5e1}.omatrix-footnum{font-size:10px;color:#9fb3d0;margin-bottom:2px;white-space:nowrap}.omatrix-foot .omatrix-dist{width:100%;min-width:40px}.omatrix-distcell.omatrix-foot .omatrix-dist{width:130px}";
  // Bugs on Failed / Blocked test items, per Rack, split by link type (Child = verified Child link, Related = Related link to a Bug).
  D.FAILBUG_LINK = { child: 'Child', related: 'Related', both: 'Child + Related' };
  D.caseBugLinks = function (testCase) {
    var map = {};
    (testCase.bugs || []).forEach(function (bug) { map[bug.id] = { bug: bug, child: true, related: false }; });
    (testCase.relatedBugs || []).forEach(function (bug) {
      if (map[bug.id]) map[bug.id].related = true; else map[bug.id] = { bug: bug, child: false, related: true };
    });
    return Object.keys(map).map(function (id) {
      var e = map[id]; e.link = e.child && e.related ? 'both' : e.child ? 'child' : 'related'; return e;
    }).sort(function (a, b) { return (+a.bug.id || 0) - (+b.bug.id || 0); });
  };
  D.failBugReport = function (racks) {
    var total = { failed: 0, blocked: 0, withBug: 0, withoutBug: 0, child: {}, related: {}, both: {}, all: {} };
    var rows = (racks || []).map(function (rack) {
      var row = { rack: rack, failed: 0, blocked: 0, withBug: 0, withoutBug: 0, child: {}, related: {}, both: {}, all: {}, items: [] };
      D.collect(rack, 'Test Case').forEach(function (testCase) {
        var o = D.caseOutcome(testCase), outcome = D.resultOutcomeKey(o && o.outcome);
        if (outcome !== 'Failed' && outcome !== 'Blocked') return;
        var links = D.caseBugLinks(testCase);
        row.items.push({ testCase: testCase, outcome: outcome, links: links });
        if (outcome === 'Failed') { row.failed++; total.failed++; } else { row.blocked++; total.blocked++; }
        if (links.length) { row.withBug++; total.withBug++; } else { row.withoutBug++; total.withoutBug++; }
        links.forEach(function (l) {
          [row, total].forEach(function (t) { t.all[l.bug.id] = l.bug; if (l.child) t.child[l.bug.id] = 1; if (l.related) t.related[l.bug.id] = 1; if (l.link === 'both') t.both[l.bug.id] = 1; });
        });
      });
      row.items.sort(function (a, b) { return (a.outcome === b.outcome ? 0 : a.outcome === 'Failed' ? -1 : 1) || (+a.testCase.id || 0) - (+b.testCase.id || 0); });
      return row;
    });
    function n(m) { return Object.keys(m).length; }
    rows.concat([total]).forEach(function (t) { t.childCount = n(t.child); t.relatedCount = n(t.related); t.bothCount = n(t.both); t.uniqueCount = n(t.all); });
    return { rows: rows, total: total };
  };
  // Bugs that are linked to the same or different Cases both as Child and as Related (all Cases in the phase, any outcome).
  D.childRelatedOverlap = function (racks) {
    var byBug = {};
    (racks || []).forEach(function (rack) {
      D.collect(rack, 'Test Case').forEach(function (testCase) {
        (testCase.bugs || []).forEach(function (bug) { var e = byBug[bug.id] = byBug[bug.id] || { bug: bug, child: [], related: [] }; e.child.push({ rack: rack, testCase: testCase }); });
        (testCase.relatedBugs || []).forEach(function (bug) { var e = byBug[bug.id] = byBug[bug.id] || { bug: bug, child: [], related: [] }; e.related.push({ rack: rack, testCase: testCase }); });
      });
    });
    return Object.keys(byBug).map(function (id) { return byBug[id]; }).filter(function (e) { return e.child.length && e.related.length; })
      .sort(function (a, b) { return (+a.bug.id || 0) - (+b.bug.id || 0); });
  };
  D.linkTag = function (link) { return D.el('span', 'fb-tag fb-' + link, D.FAILBUG_LINK[link] || link); };
  D.bugAnchor = function (bug) { var a = D.el('a', null, '#' + bug.id); a.href = D.wiUrl(bug.id); a.target = '_blank'; a.rel = 'noopener'; a.title = bug.title || ''; return a; };
  D.caseAnchor = function (testCase) { var a = D.el('a', null, '#' + testCase.id); a.href = D.wiUrl(testCase.id); a.target = '_blank'; a.rel = 'noopener'; a.title = testCase.title || ''; return a; };
  D.failBugDetailTable = function (items, withCategory) {
    var filter = D.S.failBugFilter || 'all', wrap = D.el('div'), bar = D.el('div', 'bug-toolbar'), sel = D.el('select');
    [['all', 'All Failed / Blocked items'], ['failed', 'Failed only'], ['blocked', 'Blocked only'], ['child', 'Has Child bug'], ['related', 'Has Related bug'], ['both', 'Has Child + Related bug'], ['none', 'No bug']].forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; sel.appendChild(opt); });
    sel.value = filter; bar.appendChild(sel); wrap.appendChild(bar);
    var scroll = D.el('div', 'table-scroll'), table = D.el('table', 'fb-table'), hr = D.el('tr'), thead = D.el('thead');
    ['Outcome', 'Test Case'].concat(withCategory ? ['Category'] : []).concat(['Bug', 'Link', 'Bug state', 'Severity', 'Assigned to']).forEach(function (h) { hr.appendChild(D.el('th', null, h)); });
    thead.appendChild(hr); table.appendChild(thead); var tbody = D.el('tbody'); table.appendChild(tbody); scroll.appendChild(table); wrap.appendChild(scroll);
    function keep(item) {
      if (filter === 'failed') return item.outcome === 'Failed';
      if (filter === 'blocked') return item.outcome === 'Blocked';
      if (filter === 'none') return !item.links.length;
      if (filter === 'child') return item.links.some(function (l) { return l.child; });
      if (filter === 'related') return item.links.some(function (l) { return l.related; });
      if (filter === 'both') return item.links.some(function (l) { return l.link === 'both'; });
      return true;
    }
    function draw() {
      tbody.innerHTML = ''; var shown = 0;
      items.filter(keep).forEach(function (item) {
        var links = item.links.length ? item.links : [null];
        links.forEach(function (l, i) {
          var tr = D.el('tr', i ? 'fb-cont' : '');
          var oc = D.el('td'); if (!i) { var chip = D.el('span', 'chip', item.outcome); chip.style.background = D.outcomeColor(item.outcome); oc.appendChild(chip); } tr.appendChild(oc);
          var cc = D.el('td', 'fb-case'); if (!i) { cc.appendChild(D.caseAnchor(item.testCase)); cc.appendChild(document.createTextNode(' ' + (item.testCase.title || ''))); } tr.appendChild(cc);
          if (withCategory) tr.appendChild(D.el('td', 'small', i ? '' : (D.caseCategory ? D.caseCategory(item.testCase.title) : '')));
          if (l) {
            var bc = D.el('td', 'fb-bug'); bc.appendChild(D.bugAnchor(l.bug)); bc.appendChild(document.createTextNode(' ' + (l.bug.title || ''))); tr.appendChild(bc);
            var lc = D.el('td'); lc.appendChild(D.linkTag(l.link)); tr.appendChild(lc);
            var sc = D.el('td'), st = D.el('span', 'chip', l.bug.state || '?'); st.style.background = D.bugStateColor ? D.bugStateColor(l.bug.state || 'Unknown') : D.colorFor(l.bug.state); sc.appendChild(st); tr.appendChild(sc);
            tr.appendChild(D.el('td', null, l.bug.severity ? D.displayFieldValue(l.bug.severity) : '-'));
            tr.appendChild(D.el('td', null, l.bug.assignedTo || '-'));
          } else {
            tr.appendChild(D.el('td', 'small', '—')); var nc = D.el('td'); nc.appendChild(D.el('span', 'fb-tag fb-none', 'No bug')); tr.appendChild(nc);
            tr.appendChild(D.el('td')); tr.appendChild(D.el('td')); tr.appendChild(D.el('td'));
          }
          tbody.appendChild(tr);
        });
        shown++;
      });
      if (!shown) { var er = D.el('tr'), ec = D.el('td', 'empty', 'No Failed / Blocked items match this filter.'); ec.colSpan = withCategory ? 8 : 7; er.appendChild(ec); tbody.appendChild(er); }
    }
    sel.addEventListener('change', function () { filter = D.S.failBugFilter = sel.value; draw(); });
    draw();
    return wrap;
  };
  D.failBugNote = function () {
    var validating = /validating in the background/i.test(D.S.bugLinkWarning || ''), childProblem = !validating && D.S.bugLinkWarning ? ' Child link warning: ' + D.S.bugLinkWarning + '.' : '', relatedProblem = D.S.relatedLinkWarning ? ' ' + D.S.relatedLinkWarning + '.' : '';
    return D.el('div', 'small fb-note', 'Failed and Blocked are counted separately (Execute Test Point outcome). Child = verified Test Case Child link (Child ↔ Parent ↔ History); Related = Related link from the Case to a Bug; Child + Related = the same Bug is linked both ways on that Case. Bug counts are unique within each Rack and across all Racks. Uses every Case in the phase (time range not applied).' + (validating ? ' Child links are still validating — Child counts will update when it finishes.' : '') + childProblem + relatedProblem);
  };
  D.failBugOverview = function (racks) {
    var wrap = D.el('div'), report = D.failBugReport(racks), t = report.total;
    var cards = D.el('div', 'cards fb-cards');
    [['FAILED ITEMS', t.failed, '#f87171'], ['BLOCKED ITEMS', t.blocked, '#fb923c'], ['CHILD BUGS', t.childCount, '#f59e0b'], ['RELATED BUGS', t.relatedCount, '#38bdf8'], ['CHILD + RELATED', t.bothCount, '#a78bfa'], ['UNIQUE BUGS', t.uniqueCount, '#c4b5fd'], ['FAILED/BLOCKED W/O BUG', t.withoutBug, '#94a3b8']]
      .forEach(function (c) { cards.appendChild(D.card(c[0], c[1], c[2])); });
    wrap.appendChild(cards);
    var scroll = D.el('div', 'table-scroll'), table = D.el('table', 'fb-sum'), thead = D.el('thead'), hr = D.el('tr');
    ['Rack', 'Failed', 'Blocked', 'With bug', 'Without bug', 'Child bugs', 'Related bugs', 'Child + Related', 'Unique bugs', 'Child / Related'].forEach(function (h, i) { hr.appendChild(D.el('th', i && i < 9 ? 'num' : null, h)); });
    thead.appendChild(hr); table.appendChild(thead);
    var tbody = D.el('tbody'), maxBugs = Math.max.apply(null, report.rows.map(function (r) { return r.childCount + r.relatedCount; }).concat([1]));
    function line(r, label, cls) {
      var tr = D.el('tr', cls || '');
      tr.appendChild(D.el('td', null, label));
      [r.failed, r.blocked, r.withBug, r.withoutBug, r.childCount, r.relatedCount, r.bothCount, r.uniqueCount].forEach(function (v) { tr.appendChild(D.el('td', 'num', String(v))); });
      var bc = D.el('td'), bar = D.el('span', 'fb-bar');
      if (cls) bc.appendChild(D.el('span', 'small', 'A Bug on several Racks counts once'));
      else {
        var c = D.el('i'); c.style.width = (r.childCount * 100 / maxBugs) + '%'; c.style.background = '#f59e0b'; c.title = 'Child: ' + r.childCount; bar.appendChild(c);
        var rl = D.el('i'); rl.style.width = (r.relatedCount * 100 / maxBugs) + '%'; rl.style.background = '#38bdf8'; rl.title = 'Related: ' + r.relatedCount; bar.appendChild(rl);
        bc.appendChild(bar);
      }
      tr.appendChild(bc); return tr;
    }
    report.rows.forEach(function (r) { tbody.appendChild(line(r, r.rack.label)); });
    table.appendChild(tbody); var tfoot = D.el('tfoot'); tfoot.appendChild(line(t, 'All Racks', 'fb-total')); table.appendChild(tfoot);
    scroll.appendChild(table); wrap.appendChild(scroll); wrap.appendChild(D.failBugNote());
    D.S.failBugOpen = D.S.failBugOpen || {};
    var list = D.el('div', 'fb-racks');
    report.rows.forEach(function (r) {
      var id = (D.S.phase || 'phase1') + '|' + r.rack.label, d = D.el('details', 'status-break-item'), s = D.el('summary');
      s.appendChild(D.el('span', 'status-break-name', r.rack.label));
      s.appendChild(D.el('span', 'status-break-count', r.failed + ' Failed · ' + r.blocked + ' Blocked · ' + r.childCount + ' Child · ' + r.relatedCount + ' Related' + (r.bothCount ? ' · ' + r.bothCount + ' Child + Related' : '') + ' · ' + r.withoutBug + ' without bug'));
      d.appendChild(s); d.open = !!D.S.failBugOpen[id];
      d.addEventListener('toggle', function () { if (d.open) D.S.failBugOpen[id] = 1; else delete D.S.failBugOpen[id]; if (d.open && !d._filled) { d._filled = true; var body = D.el('div', 'status-break-racks flat'); body.appendChild(D.failBugDetailTable(r.items, true)); d.appendChild(body); } });
      if (d.open) { d._filled = true; var body = D.el('div', 'status-break-racks flat'); body.appendChild(D.failBugDetailTable(r.items, true)); d.appendChild(body); }
      list.appendChild(d);
    });
    wrap.appendChild(list);
    return wrap;
  };
  D.failBugRack = function (rack) {
    var wrap = D.el('div'), report = D.failBugReport([rack]), r = report.rows[0];
    wrap.appendChild(D.failBugDetailTable(r.items, true)); wrap.appendChild(D.failBugNote());
    return { el: wrap, row: r };
  };
  D.childRelatedOverlapBox = function () {
    var racks = D.phaseRacks(), items = D.childRelatedOverlap(racks), box = D.box('Bugs linked as both Child and Related — ' + D.phaseLabel(D.S.phase));
    box.id = 'childRelatedOverlap';
    box.appendChild(D.el('div', 'small', 'The same Bug appears as a verified Child link on some Case(s) and as a Related link on some Case(s) (all Cases in the phase, any outcome). In the Failed / Blocked bug report a Bug that is both on the same Case is shown as "Child + Related" and counted in both Child and Related.'));
    if (!items.length) { box.appendChild(D.el('div', 'empty', 'No Bug is linked both as Child and as Related.')); return box; }
    var scroll = D.el('div', 'table-scroll'), table = D.el('table', 'fb-table'), hr = D.el('tr'), thead = D.el('thead');
    ['Bug', 'State', 'Child link on (Rack · Case)', 'Related link on (Rack · Case)', 'Same Case?'].forEach(function (h) { hr.appendChild(D.el('th', null, h)); });
    thead.appendChild(hr); table.appendChild(thead); var tbody = D.el('tbody'); table.appendChild(tbody);
    function cell(list) { var td = D.el('td'); list.forEach(function (x) { var s = D.el('span', 'xreview-rack'); s.appendChild(document.createTextNode('R' + (D.rackNumber(x.rack) || '?') + ' ')); s.appendChild(D.caseAnchor(x.testCase)); td.appendChild(s); }); return td; }
    items.forEach(function (e) {
      var tr = D.el('tr'), bc = D.el('td', 'fb-bug'); bc.appendChild(D.bugAnchor(e.bug)); bc.appendChild(document.createTextNode(' ' + (e.bug.title || ''))); tr.appendChild(bc);
      var sc = D.el('td'), st = D.el('span', 'chip', e.bug.state || '?'); st.style.background = D.bugStateColor ? D.bugStateColor(e.bug.state || 'Unknown') : D.colorFor(e.bug.state); sc.appendChild(st); tr.appendChild(sc);
      tr.appendChild(cell(e.child)); tr.appendChild(cell(e.related));
      var childIds = {}; e.child.forEach(function (x) { childIds[x.testCase.id] = 1; });
      tr.appendChild(D.el('td', null, e.related.some(function (x) { return childIds[x.testCase.id]; }) ? 'Yes' : 'No'));
      tbody.appendChild(tr);
    });
    scroll.appendChild(table); box.appendChild(scroll);
    return box;
  };
  D.CSS += "\n.fb-tag{display:inline-block;border-radius:999px;padding:1px 8px;font-size:10.5px;font-weight:700;color:#0b1220;white-space:nowrap}.fb-child{background:#f59e0b}.fb-related{background:#38bdf8}.fb-both{background:#a78bfa}.fb-none{background:transparent;border:1px dashed #475569;color:#94a3b8}"
    + "\n.fb-sum{min-width:900px}.fb-sum tfoot td{font-weight:700;border-top:2px solid #253858}.fb-bar{display:flex;width:180px;height:10px;border-radius:4px;overflow:hidden;background:#16243d}.fb-bar i{display:block;height:100%}"
    + "\n.fb-table{min-width:1100px;font-size:12.5px}.fb-table td{vertical-align:top}.fb-table tr.fb-cont td{border-top:0}.fb-case{max-width:420px}.fb-bug{max-width:420px}.fb-note{margin:8px 0 10px}.fb-racks{margin-top:6px}.fb-cards{margin-bottom:12px}";
  // "Bugs found in this test": per test item (same title on Rack 1–5), the Bugs linked to each Rack's Case either as
  // Child (any Child link, not only History-verified) or as Related, created inside the test window, compared with the Bug List query.
  D.TEST_WINDOW = { from: '2026-10-08', to: '2026-11-13', tz: '+08:00' };
  D.testWindowRange = function () {
    var w = (D.queryExtras() && D.queryExtras().testWindow) || D.TEST_WINDOW;
    return { from: Date.parse(w.from + 'T00:00:00' + w.tz), to: Date.parse(w.to + 'T23:59:59.999' + w.tz), label: w.from + ' – ' + w.to };
  };
  D.inTestWindow = function (iso, range) { var t = Date.parse(iso || ''); return !isNaN(t) && t >= range.from && t <= range.to; };
  D.caseAllBugLinks = function (testCase) {
    var map = {};
    function add(bug, kind) { if (!bug) return; var e = map[bug.id] = map[bug.id] || { bug: bug, child: false, related: false }; e[kind] = true; if (!e.bug.created && bug.created) e.bug = bug; }
    (testCase.childBugsRaw || testCase.bugs || []).forEach(function (b) { add(b, 'child'); });
    (testCase.bugs || []).forEach(function (b) { add(b, 'child'); });
    (testCase.relatedBugs || []).forEach(function (b) { add(b, 'related'); });
    return Object.keys(map).map(function (id) { var e = map[id]; e.link = e.child && e.related ? 'both' : e.child ? 'child' : 'related'; return e; })
      .sort(function (a, b) { return String(a.bug.created || '').localeCompare(String(b.bug.created || '')) || (+a.bug.id - +b.bug.id); });
  };
  D.inTestReport = function (racks) {
    var range = D.testWindowRange(), xrows = D.crossRackRows(racks), bugList = D.S.bugList && D.S.bugList.status === 'ok' ? D.S.bugList.items : null;
    var listIds = {}; (bugList || []).forEach(function (b) { listIds[b.id] = b; });
    var allLinked = {}, rows = xrows.map(function (xr) {
      var key = xr.key, itemBugs = {}, cells = xr.cases.map(function (testCase, rackIndex) {
        if (!testCase) return null;
        var o = D.caseOutcome(testCase), outcome = D.resultOutcomeKey(o && o.outcome), links = D.caseAllBugLinks(testCase);
        var inTest = links.filter(function (l) { return D.inTestWindow(l.bug.created, range); }), older = links.length - inTest.length;
        inTest.forEach(function (l) {
          itemBugs[l.bug.id] = l.bug;
          var e = allLinked[l.bug.id] = allLinked[l.bug.id] || { bug: l.bug, where: [], racks: {}, items: {}, links: {} };
          e.where.push({ testCase: testCase, rackIndex: rackIndex, outcome: outcome, link: l.link });
          e.racks[rackIndex] = (e.racks[rackIndex] || []).concat([{ testCase: testCase, outcome: outcome, link: l.link }]);
          e.items[key] = 1; e.links[l.link] = 1;
        });
        return { testCase: testCase, outcome: outcome, inTest: inTest, older: older, gap: outcome === 'Failed' && !inTest.length };
      });
      var first = cells.filter(Boolean)[0];
      return { key: key, dup: xr.dup, dupOf: xr.dupOf, title: (first ? first.testCase.title : key) + (xr.dup ? ' (same title ' + xr.dup + '/' + xr.dupOf + ')' : ''), category: D.caseCategory ? D.caseCategory(first ? first.testCase.title : key) : '', cells: cells,
        bugs: Object.keys(itemBugs).map(function (id) { return itemBugs[id]; }),
        failed: cells.filter(function (c) { return c && c.outcome === 'Failed'; }).length, gaps: cells.filter(function (c) { return c && c.gap; }).length };
    });
    var linkedIds = Object.keys(allLinked);
    var byBug = linkedIds.map(function (id) {
      var e = allLinked[id]; e.rackCount = Object.keys(e.racks).length; e.itemCount = Object.keys(e.items).length; e.caseCount = e.where.length; e.inList = !!listIds[id];
      return e;
    }).sort(function (a, b) { return b.rackCount - a.rackCount || b.caseCount - a.caseCount || (+a.bug.id - +b.bug.id); });
    var notInList = bugList ? linkedIds.filter(function (id) { return !listIds[id]; }).map(function (id) { return allLinked[id]; }) : [];
    var listOnly = bugList ? bugList.filter(function (b) { return D.inTestWindow(b.created, range) && !allLinked[b.id]; }) : [];
    return { range: range, rows: rows, byBug: byBug, linked: linkedIds.length, bugListReady: !!bugList, inList: bugList ? linkedIds.length - notInList.length : 0, notInList: notInList, listOnly: listOnly,
      failedCells: rows.reduce(function (n, r) { return n + r.failed; }, 0), gapCells: rows.reduce(function (n, r) { return n + r.gaps; }, 0) };
  };
  D.exportInTestCsv = function (report, racks) {
    var header = ['Category', 'Test item'].concat(racks.map(function (r) { return 'R' + (D.rackNumber(r) || '?') + ' outcome'; })).concat(racks.map(function (r) { return 'R' + (D.rackNumber(r) || '?') + ' in-test bugs'; })).concat(['Unique in-test bugs', 'Failed Racks without in-test bug']);
    var lines = [header.map(D.csvValue).join(',')];
    report.rows.forEach(function (row) {
      lines.push([row.category, row.title].concat(row.cells.map(function (c) { return c ? c.outcome : 'No Case'; }))
        .concat(row.cells.map(function (c) { return c ? c.inTest.map(function (l) { return '#' + l.bug.id + ' (' + D.FAILBUG_LINK[l.link] + ', ' + String(l.bug.created || '').slice(0, 10) + ')'; }).join('; ') : ''; }))
        .concat([row.bugs.map(function (b) { return '#' + b.id; }).join('; '), row.cells.map(function (c, i) { return c && c.gap ? 'R' + (D.rackNumber(racks[i]) || i + 1) : ''; }).filter(Boolean).join(' ')]).map(D.csvValue).join(','));
    });
    D.downloadBlob('﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8', D.reportPrefix() + '-' + D.phaseFileLabel() + '-In-Test-Bugs-' + D.reportStamp() + '.csv');
  };
  D.inTestBugView = function (racks) {
    var wrap = D.el('div'), report = D.inTestReport(racks), filter = D.S.inTestFilter || 'all';
    wrap.appendChild(D.el('div', 'small fb-note', 'Rules · Test window ' + report.range.label + ' (Taipei time), by Bug Created Date · A Bug counts when it is linked to the Case as Child or Related (any Child link, verified or not) · Rows are test items matched by title across Racks · "Missing bug" = the Rack\'s outcome is Failed but no Bug in the window is linked · Compared with the Bug List query by Bug ID; a yellow Bug ID is not in the Bug List · Tags: C = Child, R = Related, C+R = both · "+n older" = linked Bugs created outside the window (not listed) · Every Case in the phase (time range not applied).'));
    var cards = D.el('div', 'cards fb-cards');
    [['TEST ITEMS', report.rows.length, '#60a5fa'], ['FAILED (ITEM × RACK)', report.failedCells, '#f87171'], ['FAILED WITHOUT IN-TEST BUG', report.gapCells, '#fb923c'],
      ['IN-TEST BUGS (UNIQUE)', report.linked, '#a78bfa'], ['ALSO IN BUG LIST', report.bugListReady ? report.inList : '…', '#34d399'],
      ['LINKED, NOT IN BUG LIST', report.bugListReady ? report.notInList.length : '…', '#fbbf24'], ['BUG LIST ONLY (NOT LINKED)', report.bugListReady ? report.listOnly.length : '…', '#94a3b8']]
      .forEach(function (c) { cards.appendChild(D.card(c[0], c[1], c[2])); });
    wrap.appendChild(cards);
    var bar = D.el('div', 'bug-toolbar'), sel = D.el('select'), csv = D.el('button', null, 'Download CSV');
    [['all', 'All test items'], ['gap', 'Failed without in-test bug'], ['bugs', 'Has in-test bugs'], ['none', 'No in-test bugs']].forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; sel.appendChild(opt); });
    sel.value = filter; bar.appendChild(sel); bar.appendChild(csv); wrap.appendChild(bar);
    csv.addEventListener('click', function () { D.exportInTestCsv(report, racks); });
    var listIds = {}; ((D.S.bugList && D.S.bugList.items) || []).forEach(function (b) { listIds[b.id] = 1; });
    var scroll = D.el('div', 'table-scroll'), table = D.el('table', 'itb-table'), hr = D.el('tr'), thead = D.el('thead');
    hr.appendChild(D.el('th', null, 'Test item'));
    racks.forEach(function (r) { hr.appendChild(D.el('th', null, 'R' + (D.rackNumber(r) || '?'))); });
    hr.appendChild(D.el('th', null, 'Unique in-test bugs (all Racks)'));
    thead.appendChild(hr); table.appendChild(thead); var tbody = D.el('tbody'); table.appendChild(tbody); scroll.appendChild(table); wrap.appendChild(scroll);
    function bugChip(l) {
      var span = D.el('span', 'itb-bug' + (report.bugListReady && !listIds[l.bug.id] ? ' not-in-list' : '')), a = D.bugAnchor(l.bug);
      span.appendChild(a); span.appendChild(D.el('span', 'itb-kind fb-' + l.link, l.link === 'both' ? 'C+R' : l.link === 'child' ? 'C' : 'R'));
      span.title = '#' + l.bug.id + ' ' + (l.bug.title || '') + ' · ' + D.FAILBUG_LINK[l.link] + ' · created ' + String(l.bug.created || '').slice(0, 10) + ' · ' + (l.bug.state || '') + (report.bugListReady && !listIds[l.bug.id] ? ' · NOT in Bug List' : '');
      return span;
    }
    function keep(row) { if (filter === 'gap') return row.gaps > 0; if (filter === 'bugs') return row.bugs.length > 0; if (filter === 'none') return !row.bugs.length; return true; }
    var rows = report.rows.filter(keep), names = D.categoryNames ? D.categoryNames() : [''];
    names.forEach(function (name) {
      var members = rows.filter(function (r) { return (r.category || '') === name || (!D.categoryNames && true); }).sort(function (a, b) { return b.gaps - a.gaps || String(a.title).localeCompare(String(b.title)); });
      if (!members.length) return;
      var h = D.el('tr', 'omatrix-cat'), hc = D.el('td', 'omatrix-cat-name'); hc.colSpan = racks.length + 2;
      hc.appendChild(document.createTextNode(name + ' '));
      var reviewer = D.categoryReviewer ? D.categoryReviewer(name) : ''; hc.appendChild(D.el('span', 'omatrix-cat-owner' + (reviewer ? '' : ' unset'), 'Log reviewer: ' + (reviewer || '—')));
      hc.appendChild(D.el('span', 'omatrix-cat-count', members.length + ' item(s) · ' + members.reduce(function (n, r) { return n + r.gaps; }, 0) + ' Failed without in-test bug'));
      h.appendChild(hc); tbody.appendChild(h);
      members.forEach(function (row) {
        var tr = D.el('tr'); tr.appendChild(D.el('td', 'itb-title', row.title));
        row.cells.forEach(function (c, i) {
          var td = D.el('td', 'itb-cell');
          if (!c) { td.appendChild(D.el('span', 'omatrix-cell gap', '–')); tr.appendChild(td); return; }
          var oc = D.el('span', 'omatrix-cell', D.OUTCOME_ABBR[c.outcome] || '?'); oc.style.background = D.outcomeColor(c.outcome); oc.title = racks[i].label + ' · #' + c.testCase.id + ' · ' + c.outcome; td.appendChild(oc);
          c.inTest.forEach(function (l) { td.appendChild(bugChip(l)); });
          if (c.gap) { td.classList.add('lc-missing'); td.title = 'Failed, but no Bug created ' + report.range.label + ' is linked to this Case (Child or Related)'; }
          if (c.older) { var o = D.el('span', 'itb-older', '+' + c.older + ' older'); o.title = c.older + ' linked Bug(s) created outside ' + report.range.label; td.appendChild(o); }
          tr.appendChild(td);
        });
        var uc = D.el('td', 'itb-unique');
        if (!row.bugs.length) uc.textContent = '—';
        row.bugs.forEach(function (b) { var a = D.bugAnchor(b); a.title = (b.title || '') + ' · ' + (b.state || ''); uc.appendChild(a); uc.appendChild(document.createTextNode(' ')); });
        tr.appendChild(uc); tbody.appendChild(tr);
      });
    });
    if (!rows.length) { var er = D.el('tr'), ec = D.el('td', 'empty', 'No test items match this filter.'); ec.colSpan = racks.length + 2; er.appendChild(ec); tbody.appendChild(er); }
    sel.addEventListener('change', function () { D.S.inTestFilter = sel.value; wrap.parentNode && wrap.parentNode.replaceChild(D.inTestBugView(racks), wrap); });
    // By Bug: on which Racks / Cases each in-test Bug appears
    var bb = D.el('div', 'itb-bybug'); bb.appendChild(D.el('h4', null, 'By Bug — on which Racks each in-test Bug appears (' + report.byBug.length + ')'));
    var spread = {}; report.byBug.forEach(function (e) { spread[e.rackCount] = (spread[e.rackCount] || 0) + 1; });
    bb.appendChild(D.el('div', 'small', Object.keys(spread).sort(function (a, b) { return b - a; }).map(function (k) { return spread[k] + ' Bug(s) on ' + k + ' Rack' + (+k === 1 ? '' : 's'); }).join(' · ') || 'No in-test Bugs linked.'));
    if (report.byBug.length) {
      var bs = D.el('div', 'table-scroll'), bt = D.el('table', 'itb-table'), bh = D.el('tr'), bth = D.el('thead');
      ['Bug', 'State', 'Created', 'In Bug List'].concat(racks.map(function (r) { return 'R' + (D.rackNumber(r) || '?'); })).concat(['Racks', 'Cases', 'Test items']).forEach(function (h) { bh.appendChild(D.el('th', null, h)); });
      bth.appendChild(bh); bt.appendChild(bth); var bb2 = D.el('tbody');
      report.byBug.forEach(function (e) {
        var tr = D.el('tr'), bc = D.el('td', 'itb-title'); bc.appendChild(D.bugAnchor(e.bug)); bc.appendChild(document.createTextNode(' ' + (e.bug.title || ''))); tr.appendChild(bc);
        var sc = D.el('td'), st = D.el('span', 'chip', e.bug.state || '?'); st.style.background = D.bugStateColor ? D.bugStateColor(e.bug.state || 'Unknown') : D.colorFor(e.bug.state); sc.appendChild(st); tr.appendChild(sc);
        tr.appendChild(D.el('td', null, String(e.bug.created || '').slice(0, 10)));
        tr.appendChild(D.el('td', null, report.bugListReady ? (e.inList ? 'Yes' : 'No') : '…'));
        racks.forEach(function (rack, i) {
          var td = D.el('td', 'itb-cell'), hits = e.racks[i];
          if (!hits) { td.appendChild(D.el('span', 'small', '·')); tr.appendChild(td); return; }
          hits.forEach(function (h) {
            var a = D.caseAnchor(h.testCase); a.title = (h.testCase.title || '') + ' · ' + h.outcome + ' · ' + D.FAILBUG_LINK[h.link];
            var oc = D.el('span', 'omatrix-cell mini', D.OUTCOME_ABBR[h.outcome] || '?'); oc.style.background = D.outcomeColor(h.outcome); oc.style.marginLeft = '0';
            td.appendChild(oc); td.appendChild(document.createTextNode(' ')); td.appendChild(a);
            td.appendChild(D.el('span', 'itb-kind fb-' + h.link, h.link === 'both' ? 'C+R' : h.link === 'child' ? 'C' : 'R'));
            td.appendChild(D.el('br'));
          });
          tr.appendChild(td);
        });
        tr.appendChild(D.el('td', 'num', String(e.rackCount))); tr.appendChild(D.el('td', 'num', String(e.caseCount))); tr.appendChild(D.el('td', 'num', String(e.itemCount)));
        bb2.appendChild(tr);
      });
      bt.appendChild(bb2); bs.appendChild(bt); bb.appendChild(bs);
    }
    wrap.appendChild(bb);
    // Comparison with the Bug List query
    var cmp = D.el('div', 'grid itb-cmp');
    function listBox(title, items, render) {
      var b = D.el('div', 'itb-cmp-box'); b.appendChild(D.el('h4', null, title + ' (' + items.length + ')'));
      if (!report.bugListReady) { b.appendChild(D.el('div', 'small', 'Bug List is still loading …')); return b; }
      if (!items.length) { b.appendChild(D.el('div', 'small', 'None')); return b; }
      var ul = D.el('ul', 'status-break-cases flat'); items.forEach(function (x) { ul.appendChild(render(x)); }); b.appendChild(ul); return b;
    }
    cmp.appendChild(listBox('Linked in-test bugs not in the Bug List query', report.notInList, function (x) {
      var li = D.el('li'); li.appendChild(D.bugAnchor(x.bug)); li.appendChild(D.el('span', 'status-break-case-title', x.bug.title || ''));
      li.appendChild(D.el('span', 'status-break-case-extra', x.where.map(function (w) { return '#' + w.testCase.id; }).join(', '))); return li;
    }));
    cmp.appendChild(listBox('Bug List bugs created in the window but not linked to any Case', report.listOnly, function (b) {
      var li = D.el('li'), a = D.el('a', null, '#' + b.id); a.href = b.url; a.target = '_blank'; a.rel = 'noopener'; li.appendChild(a);
      li.appendChild(D.el('span', 'status-break-case-title', b.title || '')); li.appendChild(D.el('span', 'status-break-case-extra', String(b.created || '').slice(0, 10) + ' · ' + (b.state || ''))); return li;
    }));
    wrap.appendChild(cmp);
    return wrap;
  };
  D.CSS += "\n.itb-table{min-width:1250px;font-size:12px}.itb-table td{vertical-align:top;padding:5px 6px}.itb-title{max-width:340px;color:#e2e8f0}.itb-cell{min-width:120px}.itb-cell.gap{background:rgba(251,146,60,.08)}"
    + "\n.itb-bug{display:inline-flex;align-items:center;gap:2px;margin:0 0 2px 4px;white-space:nowrap}.itb-bug.not-in-list a{color:#fbbf24!important}.itb-kind{border-radius:4px;padding:0 3px;font-size:9px;font-weight:800;color:#0b1220}"
    + "\n.itb-missing{display:inline-block;margin-left:4px;padding:0 6px;border-radius:999px;border:1px dashed #f87171;color:#f87171;font-size:10px;font-weight:700}.itb-older{display:inline-block;margin-left:4px;color:#5f7391;font-size:10px}"
    + "\n.itb-unique a{margin-right:4px}.itb-cmp{margin-top:12px}.itb-bybug{margin-top:14px}.itb-bybug h4{margin:0 0 4px;font-size:12px;color:#cbd5e1}.itb-bybug .itb-table{margin-top:6px}.itb-cmp-box{border:1px solid #1e2b45;border-radius:8px;padding:8px 10px;background:#0f1a2e}.itb-cmp-box h4{margin:0 0 6px;font-size:12px;color:#cbd5e1}";
  // Bug link check (per Phase tab). Reads the links the team has already placed; nothing is written to Azure DevOps.
  // Rules (recomputed on every load from the current links and outcomes; only Bugs created in the test window):
  //  - Azure DevOps allows one Parent per Bug, so each Bug has exactly one Child link: its "home" Case. Every other
  //    Case (any Rack, any test item) must link the Bug as Related.
  //  - The home Case must be on Rack 1 when the Bug appears on Rack 1 (any test item); otherwise on the lowest-numbered
  //    Rack where the Bug appears.
  //  - No Child in this Phase: OK if the Bug's Parent is a Case outside this Phase (from the Bug List relations);
  //    otherwise "no Child" and the first Case on the expected Rack (test-item order) is suggested.
  //  - A Failed Case with no Bug from the window is "missing bug". Blocked is not required to have a Bug.
  D.bugLinkCheck = function (racks) {
    var report = D.inTestReport(racks);
    function rl(i) { return 'R' + (D.rackNumber(racks[i]) || i + 1); }
    var catOrder = D.categoryNames ? D.categoryNames() : [];
    var rowOrder = report.rows.slice().sort(function (a, b) {
      return (catOrder.indexOf(a.category || '') - catOrder.indexOf(b.category || '')) || String(a.title).localeCompare(String(b.title));
    }).map(function (r) { return r.key; });
    var phaseCaseIds = {}; report.rows.forEach(function (r) { r.cells.forEach(function (c) { if (c) phaseCaseIds[c.testCase.id] = 1; }); });
    var parentOf = {}, caseIndex = D.caseIndexAll ? D.caseIndexAll() : {};
    ((D.S.bugList && D.S.bugList.items) || []).forEach(function (b) { if (b.relCases) parentOf[b.id] = b.relCases.parent.map(function (p) { return p.id; }); });
    var byBug = {}, order = [];
    report.rows.forEach(function (row) {
      row.cells.forEach(function (c, i) { if (!c) return; c.inTest.forEach(function (l) {
        var e = byBug[l.bug.id]; if (!e) { e = byBug[l.bug.id] = { bug: l.bug, hits: [], racks: {}, items: {} }; order.push(l.bug.id); }
        var h = { key: row.key, title: row.title, i: i, testCase: c.testCase, outcome: c.outcome, link: l.link };
        e.hits.push(h); e.items[row.key] = 1; (e.racks[i] = e.racks[i] || []).push(h);
      }); });
    });
    var all = [], common = [], single = [], issues = [], r1Common = [], expectedOf = {}, tipOf = {};
    var perRack = racks.map(function (rack) { return { rack: rack, failed: 0, missing: 0, home: 0, related: 0, issues: 0 }; });
    order.forEach(function (id) {
      var e = byBug[id];
      e.hits.sort(function (a, b) { return a.i - b.i || rowOrder.indexOf(a.key) - rowOrder.indexOf(b.key); });
      var idx = Object.keys(e.racks).map(Number).sort(function (a, b) { return a - b; }), anchor = idx[0];
      var homes = e.hits.filter(function (h) { return h.link !== 'related'; }), home = homes[0] || null;
      var entry = { e: e, idx: idx, anchor: anchor, home: home, problems: [], status: 'ok', expected: '', suggest: null, elsewhere: null };
      var k = function (h) { return id + '|' + h.key + '|' + h.i; };
      e.hits.forEach(function (h) { expectedOf[k(h)] = 'related'; tipOf[k(h)] = home ? 'Related — Child (Parent) is ' + rl(home.i) + ' · ' + home.title + ' #' + home.testCase.id : 'Related'; });
      if (home) {
        expectedOf[k(home)] = 'child'; tipOf[k(home)] = 'Child (Parent Case of this Bug)';
        entry.expected = 'Child on ' + rl(anchor) + (anchor ? ' (not on R1 — lowest Rack)' : '') + ' · Related everywhere else';
        if (home.i !== anchor) {
          expectedOf[k(home)] = 'related';
          tipOf[k(home)] = 'Child is on ' + rl(home.i) + ' but this Bug is also on ' + rl(anchor) + ' — move the Child to ' + rl(anchor) + ' and make this Related';
          entry.problems.push('Child on ' + rl(home.i) + ' — should be on ' + rl(anchor));
          entry.suggest = e.hits.filter(function (h) { return h.i === anchor; })[0];
        }
        if (homes.length > 1) entry.problems.push(homes.length + ' Child links found');
      } else {
        var parents = parentOf[id] || [], outside = parents.filter(function (p) { return !phaseCaseIds[p]; });
        if (outside.length) {
          var ci = caseIndex[outside[0]];
          entry.elsewhere = ci ? ci.phase + ' · ' + ci.rack + ' · #' + outside[0] : '#' + outside[0] + ' (not in this Query)';
          entry.expected = 'Related here · Child is ' + entry.elsewhere;
          e.hits.forEach(function (h) { tipOf[k(h)] = 'Related — Child (Parent) is ' + entry.elsewhere; });
        } else {
          entry.suggest = e.hits.filter(function (h) { return h.i === anchor; })[0];
          entry.expected = 'Child on ' + rl(anchor) + ' · ' + entry.suggest.title + ' #' + entry.suggest.testCase.id + ' (suggested) · Related everywhere else';
          entry.problems.push('No Child (Parent) Case');
        }
      }
      if (entry.suggest) { expectedOf[k(entry.suggest)] = 'child'; tipOf[k(entry.suggest)] = 'Suggested Child (Parent) Case for this Bug: ' + rl(entry.suggest.i) + (anchor ? ' is the lowest Rack with this Bug' : ' — Rack 1 has this Bug') + '; Related everywhere else'; }
      if (entry.problems.length) { entry.status = 'issue'; issues.push(entry); idx.forEach(function (i) { perRack[i].issues++; }); }
      e.hits.forEach(function (h) { if (h.link !== 'related') perRack[h.i].home++; if (h.link !== 'child') perRack[h.i].related++; });
      all.push(entry);
      (e.hits.length >= 2 ? common : single).push(entry);
      if (e.racks[0] && e.hits.length >= 2) r1Common.push(entry);
    });
    report.rows.forEach(function (row) { row.cells.forEach(function (c, i) { if (c && c.outcome === 'Failed') { perRack[i].failed++; if (!c.inTest.length) perRack[i].missing++; } }); });
    return { report: report, all: all, common: common, single: single, issues: issues, r1Common: r1Common, perRack: perRack, expectedOf: expectedOf, tipOf: tipOf,
      commonOk: common.filter(function (x) { return x.status === 'ok'; }).length, noChild: all.filter(function (x) { return !x.home && !x.elsewhere; }).length, missing: report.gapCells };
  };
  // Bug Links export: test items as shown (filter / Bug focus applied, category order) + one row per Bug.
  D.bugLinksExportTables = function (chk, rowsInOrder, racks, phase) {
    var rl = racks.map(function (r, i) { return 'R' + (D.rackNumber(r) || i + 1); });
    function linkText(l, key) {
      var exp = chk.expectedOf[key], ok = !exp || (exp === 'child' ? l.link !== 'related' : l.link !== 'child');
      var kind = l.link === 'both' ? 'C+R' : l.link === 'child' ? 'C' : 'R';
      return '#' + l.bug.id + ' ' + kind + (ok && exp === 'child' ? '★' : '') + (ok ? '' : ' (should be ' + (exp === 'child' ? 'Child' : 'Related') + ')');
    }
    var headers = ['#', 'Category', 'Log reviewer', 'Test item'];
    rl.forEach(function (x) { headers.push(x + ' outcome', x + ' Case ID', x + ' Bugs', x + ' check'); });
    headers.push('Failed without bug', 'Link issues');
    var itemRows = rowsInOrder.map(function (row, n) {
      var out = [n + 1, row.category || '', D.categoryReviewer ? D.categoryReviewer(row.category, phase) : '', row.title], gaps = [], issues = 0;
      row.cells.forEach(function (c, i) {
        if (!c) { out.push('No Case', '', '', ''); return; }
        var problems = [];
        var texts = c.inTest.map(function (l) {
          var key = l.bug.id + '|' + row.key + '|' + i, t = linkText(l, key);
          if (/should be/.test(t)) { problems.push(t); issues++; }
          return t;
        });
        if (c.gap) { gaps.push(rl[i]); problems.unshift('Failed without bug'); }
        out.push(c.outcome, { value: c.testCase.id, href: D.wiUrl(c.testCase.id) }, texts.join('; '), problems.length ? problems.join('; ') : 'OK');
      });
      out.push(gaps.join(' '), issues);
      return out;
    });
    var listIds = {}; ((D.S.bugList && D.S.bugList.items) || []).forEach(function (b) { listIds[b.id] = 1; });
    var bugRows = chk.all.map(function (x) {
      var e = x.e, home = x.home ? rl[x.home.i] + ' · ' + x.home.title + ' #' + x.home.testCase.id : x.elsewhere || ('None' + (x.suggest ? ' — suggest ' + rl[x.suggest.i] + ' · ' + x.suggest.title + ' #' + x.suggest.testCase.id : ''));
      var linked = e.hits.map(function (h) { return rl[h.i] + ' #' + h.testCase.id + ' ' + (h.link === 'both' ? 'C+R' : h.link === 'child' ? 'C' : 'R'); }).join('; ');
      return [{ value: e.bug.id, href: D.wiUrl(e.bug.id) }, e.bug.title || '', e.bug.state || '', String(e.bug.created || '').slice(0, 10), D.S.bugList && D.S.bugList.status === 'ok' ? (listIds[e.bug.id] ? 'Yes' : 'No') : '',
        e.hits.length, Object.keys(e.items).length, (e.racks[0] || []).length, home, x.expected, linked, x.problems.length ? x.problems.join('; ') : 'OK'];
    });
    return { itemHeaders: headers, itemRows: itemRows,
      bugHeaders: ['Bug ID', 'Title', 'State', 'Created', 'In Bug List', 'Cases', 'Test items', 'R1 Cases', 'Child (Parent) Case', 'Expected', 'Linked on (Rack · Case · link)', 'Check'], bugRows: bugRows };
  };
  D.bugLinksExportName = function (ext, phase) { return D.reportPrefix() + '-' + (phase === 'phase2' ? 'Phase-2' : 'Phase-1') + '-Bug-Links-' + D.reportStamp() + '.' + ext; };
  D.exportBugLinksCsv = function (chk, rowsInOrder, racks, phase) {
    var t = D.bugLinksExportTables(chk, rowsInOrder, racks, phase), lines = [t.itemHeaders.map(D.csvValue).join(',')];
    t.itemRows.forEach(function (r) { lines.push(r.map(function (v) { return D.csvValue(v && typeof v === 'object' ? v.value : v); }).join(',')); });
    D.downloadBlob('\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8', D.bugLinksExportName('csv', phase));
    D.setStatus('Downloaded Bug Links CSV with ' + t.itemRows.length + ' test item(s).', 'info');
  };
  D.exportBugLinksExcel = function (chk, rowsInOrder, racks, phase, viewLabel) {
    var t = D.bugLinksExportTables(chk, rowsInOrder, racks, phase), rl = racks.map(function (r, i) { return 'R' + (D.rackNumber(r) || i + 1); });
    var widths = [40, 130, 110, 380]; rl.forEach(function () { widths.push(100, 90, 260, 220); }); widths.push(140, 90);
    var rackRows = chk.perRack.map(function (r, i) { return [rl[i] + ' · ' + r.rack.label, r.failed, r.missing, r.home, r.related, r.issues]; });
    var summary = [['Phase', D.phaseLabel(phase)], ['Generated', D.fmt(new Date().toISOString())], ['View', viewLabel || ''], ['Test window', chk.report.range.label + ' (Taipei)'], ['Test items in export', t.itemRows.length],
      ['Bugs in this Phase', chk.all.length], ['R1 common Bugs', chk.r1Common.length], ['Common Bugs (2+ Cases)', chk.common.length], ['Linked correctly', chk.all.length - chk.issues.length],
      ['No Child (Parent)', chk.noChild], ['Link issues', chk.issues.length], ['Failed without bug', chk.missing],
      ['Rule', 'One Parent per Bug: Child on exactly one Case (★), Related on every other Case; that Case is on Rack 1 when the Bug appears on Rack 1, otherwise on the lowest-numbered Rack with the Bug.']];
    var bytes = D.xlsxWorkbook([
      { name: 'Test items', headers: t.itemHeaders, rows: t.itemRows, widths: widths },
      { name: 'Bugs', headers: t.bugHeaders, rows: t.bugRows, widths: [80, 380, 90, 90, 80, 60, 70, 70, 360, 380, 420, 260] },
      { name: 'Per Rack', headers: ['Rack', 'Failed', 'Failed without bug', 'Child (Parent)', 'Related', 'Bugs with link issues'], rows: rackRows, widths: [200, 70, 130, 110, 80, 160] },
      { name: 'Summary', headers: ['Item', 'Value'], rows: summary, widths: [170, 620] }
    ]);
    D.downloadBlob(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', D.bugLinksExportName('xlsx', phase));
    D.setStatus('Downloaded Bug Links Excel with ' + t.itemRows.length + ' test item(s) and ' + t.bugRows.length + ' Bug(s).', 'info');
  };
  D.bugLinkCheckView = function (phase) {
    var racks = D.phaseRacks(phase), wrap = D.el('div', 'extra-view'), head = D.el('div', 'extra-head');
    head.appendChild(D.el('h2', null, D.phaseLabel(phase) + ' Bug Links')); wrap.appendChild(head);
    if (!D.S.testResults || D.S.testResults.status !== 'ok') { wrap.appendChild(D.el('div', 'empty', 'Waiting for Test Point outcomes …')); return wrap; }
    var chk = D.bugLinkCheck(racks), rep = chk.report;
    var allCasesHere = racks.reduce(function (list, r) { return list.concat(D.collect(r, 'Test Case')); }, []), childLinkCount = allCasesHere.reduce(function (n, c) { return n + (c.childBugsRaw || []).length; }, 0), relLinkCount = allCasesHere.reduce(function (n, c) { return n + (c.relatedBugs || []).length; }, 0), cls = D.S.childLinkStats || {};
    var diag = 'Links read: ' + childLinkCount + ' Child Bug link(s), ' + relLinkCount + ' Related Bug link(s) on ' + allCasesHere.length + ' Cases';
    if (cls.fatal) diag += ' · Child links could not be read: ' + cls.fatal;
    if (cls.unreadable && cls.unreadable.length) diag += ' · ' + cls.unreadable.length + ' Child target(s) skipped (no access / error): #' + cls.unreadable.slice(0, 10).join(', #') + (cls.errors && cls.errors[0] ? ' — ' + cls.errors[0].message : '');
    if (D.S.bugLinkWarning && !/validating in the background/i.test(D.S.bugLinkWarning)) diag += ' · Validation: ' + D.S.bugLinkWarning;
    wrap.appendChild(D.el('div', 'small fb-note' + (cls.fatal || (!childLinkCount && relLinkCount) ? ' conv-bad' : ''), diag));
    var phaseCaseCount = racks.reduce(function (n, r) { return n + D.collect(r, 'Test Case').length; }, 0), coveredCount = rep.rows.reduce(function (n, r) { return n + r.cells.filter(Boolean).length; }, 0);
    wrap.appendChild(D.el('div', 'small fb-note' + (coveredCount === phaseCaseCount ? '' : ' conv-bad'), 'Cases checked: ' + coveredCount + ' / ' + phaseCaseCount + ' on the ' + D.phaseLabel(phase) + ' tab (same Rack → Case IDs; Cases sharing a title on one Rack get their own row, marked "same title n/N")'));
    function rl(i) { return 'R' + (D.rackNumber(racks[i]) || i + 1); }
    wrap.appendChild(D.el('div', 'small fb-note', 'Only Bugs created ' + rep.range.label + ' (Taipei) · Recomputed from the current links and outcomes on every load · One Parent per Bug: each Bug is Child on exactly one Case (C★) and Related on every other Case · That Child Case is on Rack 1 when the Bug appears on Rack 1, otherwise on the lowest-numbered Rack with the Bug · Orange = suggested Child when the Bug has none · Failed without a Bug is marked red · Blocked does not need a Bug.'));
    var cards = D.el('div', 'cards fb-cards');
    [['BUGS IN THIS PHASE', chk.all.length, '#a78bfa'], ['R1 COMMON BUGS', chk.r1Common.length, '#38bdf8'], ['COMMON (2+ CASES)', chk.common.length, '#818cf8'],
      ['LINKED CORRECTLY', chk.all.length - chk.issues.length, '#34d399'], ['NO CHILD (PARENT)', chk.noChild, '#fb923c'], ['LINK ISSUES', chk.issues.length, '#fb923c'],
      ['FAILED WITHOUT BUG', chk.missing, '#f87171'], ['NOT IN BUG LIST', rep.bugListReady ? rep.notInList.length : '…', '#fde68a']].forEach(function (c) { cards.appendChild(D.card(c[0], c[1], c[2])); });
    wrap.appendChild(cards);
    // Per Rack
    var pr = D.box('Per Rack'), ps = D.el('div', 'table-scroll'), pt = D.el('table', 'fb-sum'), ph = D.el('tr'), pth = D.el('thead');
    ['Rack', 'Failed', 'Failed without bug', 'Child (Parent)', 'Related', 'Bugs with link issues'].forEach(function (h, i) { ph.appendChild(D.el('th', i ? 'num' : null, h)); });
    pth.appendChild(ph); pt.appendChild(pth); var pb = D.el('tbody');
    chk.perRack.forEach(function (r) {
      var tr = D.el('tr'); tr.appendChild(D.el('td', null, r.rack.label));
      [r.failed, r.missing, r.home, r.related, r.issues].forEach(function (v, k) { tr.appendChild(D.el('td', 'num' + ((k === 1 || k === 4) && v ? ' conv-bad' : ''), String(v))); });
      pb.appendChild(tr);
    });
    pt.appendChild(pb); ps.appendChild(pt); pr.appendChild(ps); wrap.appendChild(pr);
    function homeLabel(x) {
      if (x.home) return rl(x.home.i) + ' · ' + x.home.title + ' #' + x.home.testCase.id;
      if (x.elsewhere) return x.elsewhere;
      return 'None' + (x.suggest ? ' — suggest ' + rl(x.suggest.i) + ' · ' + x.suggest.title + ' #' + x.suggest.testCase.id : '');
    }
    function focusBug(id) { D.S.linkCheckBug = D.S.linkCheckBug === id ? null : id; D.renderExtraView(); }
    // Rack 1 common Bugs
    var rb = D.box('Rack 1 common Bugs — on Rack 1 and on 2+ Cases (' + chk.r1Common.length + ')');
    rb.appendChild(D.el('div', 'small', 'Click a Bug to show only its test items in the table below.'));
    if (!chk.r1Common.length) rb.appendChild(D.el('div', 'small', 'None'));
    else {
      var rs = D.el('div', 'table-scroll'), rt = D.el('table', 'fb-table'), rh = D.el('tr'), rth = D.el('thead');
      ['Bug', 'State', 'Child (Parent) Case', 'R1 test items'].concat(racks.map(function (r, i) { return rl(i) + ' Cases'; })).concat(['Check']).forEach(function (h, k) { rh.appendChild(D.el('th', k >= 3 && k < 4 + racks.length ? 'num' : null, h)); });
      rth.appendChild(rh); rt.appendChild(rth); var rbody = D.el('tbody');
      chk.r1Common.slice().sort(function (a, b) { return Object.keys(b.e.items).length - Object.keys(a.e.items).length || b.e.hits.length - a.e.hits.length || (+a.e.bug.id - +b.e.bug.id); }).forEach(function (x) {
        var tr = D.el('tr', 'lc-r1row' + (D.S.linkCheckBug === x.e.bug.id ? ' lc-focus-row' : '')), bc = D.el('td', 'fb-bug'), fb = D.el('button', 'lc-focus-btn', '#' + x.e.bug.id);
        fb.type = 'button'; fb.title = 'Show only this Bug in the table'; fb.addEventListener('click', function () { focusBug(x.e.bug.id); });
        bc.appendChild(fb); bc.appendChild(document.createTextNode(' ' + (x.e.bug.title || ''))); tr.appendChild(bc);
        var sc = D.el('td'), st = D.el('span', 'chip', x.e.bug.state || '?'); st.style.background = D.bugStateColor ? D.bugStateColor(x.e.bug.state || 'Unknown') : D.colorFor(x.e.bug.state); sc.appendChild(st); tr.appendChild(sc);
        tr.appendChild(D.el('td', x.home || x.elsewhere ? null : 'conv-issue', homeLabel(x)));
        tr.appendChild(D.el('td', 'num', String((x.e.racks[0] || []).length)));
        racks.forEach(function (r, i) { tr.appendChild(D.el('td', 'num', String((x.e.racks[i] || []).length || '–'))); });
        tr.appendChild(D.el('td', x.status === 'issue' ? 'conv-issue' : 'conv-ok', x.problems.length ? x.problems.join('; ') : 'OK'));
        rbody.appendChild(tr);
      });
      rt.appendChild(rbody); rs.appendChild(rt); rb.appendChild(rs);
    }
    wrap.appendChild(rb);
    // Test item × Rack
    var listIds = {}; ((D.S.bugList && D.S.bugList.items) || []).forEach(function (b) { listIds[b.id] = 1; });
    var mb = D.box('Test item × Rack — red = Failed without a Bug'), filterSel = D.el('select'), filter = D.S.linkCheckFilter || 'all', bar = D.el('div', 'bug-toolbar');
    [['all', 'All test items'], ['missing', 'Has Failed without bug'], ['issue', 'Has link type issue']].forEach(function (o) { var opt = D.el('option', null, o[1]); opt.value = o[0]; filterSel.appendChild(opt); });
    filterSel.value = filter; bar.appendChild(filterSel);
    var focus = D.S.linkCheckBug || null;
    if (focus) { var fc = D.el('button', 'lc-focus-btn on', 'Showing Bug #' + focus + ' ✕'); fc.type = 'button'; fc.addEventListener('click', function () { focusBug(focus); }); bar.appendChild(fc); }
    var lExport = D.el('span', 'bug-export'), lCsv = D.el('button', null, 'Download CSV'), lXlsx = D.el('button', null, 'Download Excel'), linkExportRows = [];
    lCsv.type = 'button'; lXlsx.type = 'button'; lCsv.title = 'Test items as shown, with each Rack\'s outcome, Case ID, Bugs and check'; lXlsx.title = lCsv.title + ' + Bugs, Per Rack and Summary sheets';
    var lView = function () { return filterSel.options[filterSel.selectedIndex].textContent + (focus ? ' · Bug #' + focus : ''); };
    lCsv.addEventListener('click', function () { D.exportBugLinksCsv(chk, linkExportRows, racks, phase); });
    lXlsx.addEventListener('click', function () { D.exportBugLinksExcel(chk, linkExportRows, racks, phase, lView()); });
    lExport.appendChild(lCsv); lExport.appendChild(lXlsx); bar.appendChild(lExport);
    mb.appendChild(bar);
    var issueIds = {}; chk.issues.forEach(function (x) { issueIds[x.e.bug.id] = 1; });
    var ms = D.el('div', 'table-scroll'), mt = D.el('table', 'itb-table'), mh = D.el('tr'), mth = D.el('thead');
    mh.appendChild(D.el('th', null, 'Test item')); racks.forEach(function (r, i) { mh.appendChild(D.el('th', null, rl(i))); });
    mth.appendChild(mh); mt.appendChild(mth); var mbody = D.el('tbody'); mt.appendChild(mbody); ms.appendChild(mt); mb.appendChild(ms); wrap.appendChild(mb);
    function keep(row) {
      if (focus && !row.bugs.some(function (b) { return String(b.id) === String(focus); })) return false;
      if (filter === 'missing') return row.gaps > 0;
      if (filter === 'issue') return row.bugs.some(function (b) { return issueIds[b.id]; });
      return true;
    }
    (D.categoryNames ? D.categoryNames() : ['']).forEach(function (name) {
      var members = rep.rows.filter(function (r) { return (r.category || '') === name && keep(r); }).sort(function (a, b) { return String(a.title).localeCompare(String(b.title)); });
      if (!members.length) return;
      var h = D.el('tr', 'omatrix-cat'), hc = D.el('td', 'omatrix-cat-name'); hc.colSpan = racks.length + 1; hc.appendChild(document.createTextNode(name + ' '));
      var reviewer = D.categoryReviewer ? D.categoryReviewer(name, phase) : ''; hc.appendChild(D.el('span', 'omatrix-cat-owner' + (reviewer ? '' : ' unset'), 'Log reviewer: ' + (reviewer || '—')));
      h.appendChild(hc); mbody.appendChild(h);
      members.forEach(function (row) {
        linkExportRows.push(row);
        var tr = D.el('tr'); tr.appendChild(D.el('td', 'itb-title', row.title));
        row.cells.forEach(function (c, i) {
          var td = D.el('td', 'itb-cell' + (c && c.gap ? ' lc-missing' : ''));
          if (!c) { td.appendChild(D.el('span', 'omatrix-cell gap', '–')); tr.appendChild(td); return; }
          var oc = D.el('span', 'omatrix-cell', D.OUTCOME_ABBR[c.outcome] || '?'); oc.style.background = D.outcomeColor(c.outcome); oc.title = racks[i].label + ' · #' + c.testCase.id + ' · ' + c.outcome; td.appendChild(oc);
          c.inTest.forEach(function (l) {
            var span = D.el('span', 'itb-bug' + (rep.bugListReady && !listIds[l.bug.id] ? ' not-in-list' : '')); span.appendChild(D.bugAnchor(l.bug));
            var lk = l.bug.id + '|' + row.key + '|' + i, exp = chk.expectedOf[lk], ok = !exp || (exp === 'child' ? l.link !== 'related' : l.link !== 'child');
            var suggest = !ok && exp === 'child', isHome = ok && exp === 'child';
            if (focus && String(l.bug.id) === String(focus)) span.className += ' lc-focus';
            var tag = D.el('span', 'itb-kind fb-' + l.link + (ok ? '' : suggest ? ' lc-suggest' : ' conv-wrong'), (l.link === 'both' ? 'C+R' : l.link === 'child' ? 'C' : 'R') + (isHome ? '★' : ''));
            tag.title = (ok ? '' : suggest ? 'Should be Child — ' : 'Should be Related — ') + (chk.tipOf[lk] || '');
            span.appendChild(tag); td.appendChild(span);
          });
          if (c.gap) { td.title = 'Failed, but no Bug created ' + rep.range.label + ' is linked to this Case (Child or Related)' + (c.older ? ' — ' + c.older + ' older Bug link(s) outside the window' : ''); }
          tr.appendChild(td);
        });
        mbody.appendChild(tr);
      });
    });
    if (!mbody.children.length) { var er = D.el('tr'), ec = D.el('td', 'empty', 'No test items match this filter.'); ec.colSpan = racks.length + 1; er.appendChild(ec); mbody.appendChild(er); }
    filterSel.addEventListener('change', function () { D.S.linkCheckFilter = filterSel.value; D.renderExtraView(); });
    // Bug tables
    function rackSummary(e) {
      var td = D.el('td');
      Object.keys(e.racks).map(Number).sort(function (a, b) { return a - b; }).forEach(function (i) {
        e.racks[i].forEach(function (h) {
          var s = D.el('span', 'xreview-rack'); s.appendChild(document.createTextNode(rl(i) + ' ')); s.appendChild(D.caseAnchor(h.testCase));
          var hk = e.bug.id + '|' + h.key + '|' + i, exp = chk.expectedOf[hk], ok = !exp || (exp === 'child' ? h.link !== 'related' : h.link !== 'child');
          var tg = D.el('span', 'itb-kind fb-' + h.link + (ok ? '' : exp === 'child' ? ' lc-suggest' : ' conv-wrong'), (h.link === 'both' ? 'C+R' : h.link === 'child' ? 'C' : 'R') + (ok && exp === 'child' ? '★' : ''));
          tg.title = h.title + ' — ' + (chk.tipOf[hk] || ''); s.appendChild(tg); td.appendChild(s);
        });
      });
      return td;
    }
    function bugBox(title, entries, cols, note) {
      var box = D.box(title + ' (' + entries.length + ')'); if (note) box.appendChild(D.el('div', 'small', note));
      if (!entries.length) { box.appendChild(D.el('div', 'small', 'None')); return box; }
      var s = D.el('div', 'table-scroll'), t = D.el('table', 'fb-table'), h = D.el('tr'), th = D.el('thead');
      ['Bug', 'State', 'Created', 'In Bug List', 'Child (Parent) Case', 'Linked on (Rack · Case · link)'].concat(cols.map(function (c) { return c[0]; })).forEach(function (x) { h.appendChild(D.el('th', null, x)); });
      th.appendChild(h); t.appendChild(th); var b = D.el('tbody');
      entries.forEach(function (x) {
        var e = x.e || x, tr = D.el('tr'), bc = D.el('td', 'fb-bug'); bc.appendChild(D.bugAnchor(e.bug)); bc.appendChild(document.createTextNode(' ' + (e.bug.title || ''))); tr.appendChild(bc);
        var sc = D.el('td'), st = D.el('span', 'chip', e.bug.state || '?'); st.style.background = D.bugStateColor ? D.bugStateColor(e.bug.state || 'Unknown') : D.colorFor(e.bug.state); sc.appendChild(st); tr.appendChild(sc);
        tr.appendChild(D.el('td', null, String(e.bug.created || '').slice(0, 10)));
        tr.appendChild(D.el('td', rep.bugListReady && !listIds[e.bug.id] ? 'conv-bad' : null, rep.bugListReady ? (listIds[e.bug.id] ? 'Yes' : 'No') : '…'));
        tr.appendChild(D.el('td', 'itb-title' + (x.e && !x.home && !x.elsewhere ? ' conv-issue' : ''), x.e ? homeLabel(x) : '')); tr.appendChild(rackSummary(e));
        cols.forEach(function (c) { tr.appendChild(c[1](x)); });
        b.appendChild(tr);
      });
      t.appendChild(b); s.appendChild(t); box.appendChild(s); return box;
    }
    var expectedCol = ['Expected', function (x) { return D.el('td', null, x.expected); }];
    var checkCol = ['Check', function (x) { return D.el('td', x.status === 'issue' ? 'conv-issue' : 'conv-ok', x.problems.length ? x.problems.join('; ') : 'OK'); }];
    var grid = D.el('div');
    grid.appendChild(bugBox('Link type issues', chk.issues, [expectedCol, ['Problem', function (x) { return D.el('td', 'conv-issue', x.problems.join('; ')); }]], 'Red tags are links that do not match the rule.'));
    wrap.appendChild(grid);
    wrap.appendChild(bugBox('Not in the Bug List', rep.notInList.map(function (x) { return chk.all.filter(function (y) { return y.e.bug.id === x.bug.id; })[0]; }).filter(Boolean), [], rep.bugListReady ? 'Bugs created in the window and linked to Cases but missing from the Bug List query (e.g. moved by the customer).' : 'Bug List is still loading …'));
    wrap.appendChild(bugBox('Common Bugs — on 2+ Cases', chk.common.slice().sort(function (a, b) { return b.e.hits.length - a.e.hits.length || (+a.e.bug.id - +b.e.bug.id); }), [expectedCol, checkCol]));
    wrap.appendChild(bugBox('Single-Case Bugs', chk.single.slice().sort(function (a, b) { return a.anchor - b.anchor || (+a.e.bug.id - +b.e.bug.id); }), [expectedCol, checkCol]));
    return wrap;
  };
  D.CSS += "\n.lc-missing{background:rgba(248,113,113,.16)!important;box-shadow:inset 0 0 0 1px #f87171;cursor:help}.lc-tip{display:inline-block;margin-left:4px;padding:0 6px;border-radius:999px;border:1px solid #f87171;color:#fecaca;font-size:10px;font-weight:700}"
    + "\n.conv-bad{color:#fb923c!important;font-weight:800}.conv-issue{color:#fb923c;font-weight:700}.conv-ok{color:#34d399;font-weight:700}.itb-kind.conv-wrong{outline:2px solid #f87171;outline-offset:1px}"
    + "\n.itb-cell .omatrix-cell{display:inline-block;margin-bottom:3px}.itb-cell .itb-bug{display:flex;width:max-content;margin:0 0 3px 0}.itb-cell .itb-older,.itb-cell .itb-missing{display:block;width:max-content;margin:0 0 3px 0}.itb-cell{min-width:96px}"
    + "\n.itb-kind.lc-suggest{outline:2px dashed #fb923c;outline-offset:1px}.itb-bug.lc-focus{background:rgba(56,189,248,.18);border-radius:4px}.lc-focus-btn{background:#0f1a2e;border:1px solid #38bdf8;color:#7dd3fc;border-radius:6px;padding:1px 8px;font:inherit;font-weight:700;cursor:pointer}.lc-focus-btn.on{margin-left:8px;background:#0c4a6e;color:#e0f2fe}.lc-focus-row td{background:rgba(56,189,248,.08)}"
    + "\n.phase-tab[data-view='links:phase1']{--phase-accent:#38bdf8}.phase-tab[data-view='links:phase2']{--phase-accent:#c084fc}";
  D.buildPanels = function () {
    D.updateIdentity();
    var tabsBar = document.getElementById('tabs'), host = document.getElementById('panels');
    tabsBar.innerHTML = ''; host.innerHTML = ''; D.S.panels = [];
    var phaseRacks = D.phaseRacks();
    var defs = [{ kind: 'ov', label: 'Overview (' + phaseRacks.length + ' Racks)' }]
      .concat(phaseRacks.map(function (r) { return { kind: 'rack', label: r.label, rack: r }; }))
      .concat([{ kind: 'insights', label: 'Insights' }, { kind: 'timeline', label: 'Execution Timeline' }, { kind: 'suite', label: 'Test Features' }]);
    defs.forEach(function (def, idx) {
      var tab = D.el('button', 'tab' + (idx === D.S.active ? ' active' : ''), def.label);
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', idx === D.S.active ? 'true' : 'false');
      tab.addEventListener('click', function () { D.showTab(idx); });
      tabsBar.appendChild(tab);
      var panel = D.el('div', 'panel' + (idx === D.S.active ? ' active' : ''));
      var panelId = 'dashboard-panel-' + idx; panel.id = panelId; panel.setAttribute('role', 'tabpanel'); tab.setAttribute('aria-controls', panelId);
      var refs = { kind: def.kind, rack: def.rack, panel: panel, tab: tab, phase: D.S.phase };
      var cards = D.el('div', 'cards');
      if (def.kind === 'ov') {
        refs.cRacks = D.card('RACKS', phaseRacks.length, '#38bdf8');
        refs.cCase = D.card('TOTAL TEST CASES', '-', '#34d399');
        refs.cFiltered = D.card('UPDATED IN RANGE', 0, '#60a5fa');
        refs.cPass = D.card('PASS RATE', '-', '#2dd4bf');
        refs.cFail = D.card('FAIL RATE', '-', '#fb7185');
        refs.cNotUpdated = D.card('NOT UPDATED CASES', '-', '#94a3b8');
        refs.cUpdatedRate = D.card('UPDATE COMPLETE', '-', '#38bdf8');
        refs.cNotUpdated.title = 'Test Cases whose Execute Test Point outcome is still Active (no Passed / Failed / Blocked / Not Applicable result yet) in the selected time range.';
        refs.cUpdatedRate.title = 'Test Cases with an Execute Test Point outcome (Passed + Failed + Blocked + Not Applicable) ÷ all Test Cases in the selected time range.';
        refs.cProgress = D.card('IN PROGRESS CASES', 0, '#818cf8');
        refs.cBugs = D.card('BUGS / AFFECTED CASES', '-', '#fb923c');
        refs.cPass.title = 'Execute Test Point outcome = Passed ÷ all Test Cases in the selected time range (same basis as the Outcome pie chart).';
        refs.cFail.title = 'Execute Test Point outcome = Failed ÷ all Test Cases in the selected time range (same basis as the Outcome pie chart).';
        refs.cProgress.title = 'Test Cases whose current Azure DevOps State is In Progress.';
        refs.cBugs.title = 'Unique Bugs / affected Test Cases after Child link, reciprocal Parent, and Case History validation.';
        [refs.cRacks, refs.cCase, refs.cFiltered, refs.cPass, refs.cFail, refs.cNotUpdated, refs.cUpdatedRate, refs.cProgress, refs.cBugs].forEach(function (c) { cards.appendChild(c); });
        var stickyTop = D.el('div', 'panel-sticky'); stickyTop.appendChild(cards); panel.appendChild(stickyTop);
        var grid = D.el('div', 'grid');
        var b1 = D.box('Test Case state distribution — all Racks');
        refs.chartHost = D.el('div', 'chartwrap'); b1.appendChild(refs.chartHost);
        refs.legendHost = D.el('div'); b1.appendChild(refs.legendHost);
        refs.stateBreakHost = D.el('div'); b1.appendChild(refs.stateBreakHost);
        var b2 = D.box('Rack comparison (stacked bar)');
        refs.cmpHost = D.el('div', 'chartwrap'); b2.appendChild(refs.cmpHost);
        grid.appendChild(b1); grid.appendChild(b2); panel.appendChild(grid);
        var outcomeGrid = D.el('div', 'grid');
        var ob1 = D.box('Test Result Outcome distribution — all Racks');
        refs.outcomePieHost = D.el('div', 'chartwrap'); ob1.appendChild(refs.outcomePieHost);
        refs.outcomeLegendHost = D.el('div'); ob1.appendChild(refs.outcomeLegendHost);
        refs.outcomeBreakHost = D.el('div'); ob1.appendChild(refs.outcomeBreakHost);
        var ob2 = D.box('Test Point Outcome counts — by Rack');
        refs.outcomeBarHost = D.el('div', 'chartwrap'); ob2.appendChild(refs.outcomeBarHost);
        outcomeGrid.appendChild(ob1); outcomeGrid.appendChild(ob2); panel.appendChild(outcomeGrid);
        var matrixBox = D.box('Test item × Rack outcome matrix — same Case across Racks');
        matrixBox.appendChild(D.el('div', 'small', 'One row per test item (matched by title across Racks); each cell is that Rack\'s Execute Test Point outcome. Uses every Case in the phase (time range not applied). Click a cell to open the Case.'));
        refs.matrixHost = D.el('div'); matrixBox.appendChild(refs.matrixHost); panel.appendChild(matrixBox);
        var b3 = D.box('Rack × State summary table');
        refs.tableBox = D.el('div'); b3.appendChild(refs.tableBox); panel.appendChild(b3);
        var fbBox = D.box('Bugs on Failed / Blocked test items — Child vs Related, by Rack');
        refs.failBugHost = D.el('div'); fbBox.appendChild(refs.failBugHost); panel.appendChild(fbBox);
        var itbBox = D.box('Bugs found in this test — by test item × Rack (Child or Related)');
        refs.inTestHost = D.el('div'); itbBox.appendChild(refs.inTestHost); panel.appendChild(itbBox);
        var b4 = D.box('Bug tracking — verified Test Case Child links');
        refs.bugRackBox = D.el('div'); b4.appendChild(refs.bugRackBox);
        refs.bugStatsBox = D.el('div'); b4.appendChild(refs.bugStatsBox);
        refs.bugBox = D.el('div', 'bug-detail-scroll'); b4.appendChild(refs.bugBox); panel.appendChild(b4);
      } else if (def.kind === 'rack') {
        refs.cCase = D.card('TEST CASES', '-', '#34d399');
        refs.cFiltered = D.card('UPDATED IN RANGE', 0, '#60a5fa');
        refs.cNotUpdated = D.card('NOT UPDATED CASES', '-', '#94a3b8');
        refs.cUpdatedRate = D.card('UPDATE COMPLETE', '-', '#38bdf8');
        refs.cNotUpdated.title = 'Test Cases in this Rack whose Execute Test Point outcome is still Active in the selected time range.';
        refs.cUpdatedRate.title = 'Test Cases in this Rack with an Execute Test Point outcome (Passed + Failed + Blocked + Not Applicable) ÷ all Test Cases in the selected time range.';
        refs.cFailedItems = D.card('FAILED ITEMS', '-', '#f87171');
        refs.cBlockedItems = D.card('BLOCKED ITEMS', '-', '#fb923c');
        refs.cChildBugs = D.card('CHILD BUGS', '-', '#f59e0b');
        refs.cRelatedBugs = D.card('RELATED BUGS', '-', '#38bdf8');
        refs.cBugs = D.card('ALL BUGS', 0, '#c4b5fd');
        refs.cFailedItems.title = 'Test Cases in this Rack whose Execute Test Point outcome is Failed (Blocked is counted separately).';
        refs.cBlockedItems.title = 'Test Cases in this Rack whose Execute Test Point outcome is Blocked.';
        refs.cChildBugs.title = 'Unique Bugs with a verified Child link on this Rack\'s Failed or Blocked Test Cases.';
        refs.cRelatedBugs.title = 'Unique Bugs with a Related link on this Rack\'s Failed or Blocked Test Cases.';
        refs.cBugs.title = 'Unique Bugs linked as Child or Related to any Test Case in this Rack, whatever its outcome.';
        [refs.cCase, refs.cFiltered, refs.cNotUpdated, refs.cUpdatedRate, refs.cFailedItems, refs.cBlockedItems, refs.cChildBugs, refs.cRelatedBugs, refs.cBugs].forEach(function (c) { cards.appendChild(c); });
        var rackSticky = D.el('div', 'panel-sticky'); rackSticky.appendChild(cards); panel.appendChild(rackSticky);
        var g = D.el('div', 'grid');
        var rb1 = D.box(def.rack.label + ' State distribution');
        refs.chartHost = D.el('div', 'chartwrap'); rb1.appendChild(refs.chartHost);
        refs.legendHost = D.el('div'); rb1.appendChild(refs.legendHost);
        refs.stateBreakHost = D.el('div'); rb1.appendChild(refs.stateBreakHost);
        var rb2 = D.box('State summary table');
        refs.tableBox = D.el('div'); rb2.appendChild(refs.tableBox);
        g.appendChild(rb1); g.appendChild(rb2); panel.appendChild(g);
        var outcomeBox = D.box(def.rack.label + ' Test Result Outcome distribution');
        refs.outcomeHost = D.el('div', 'chartwrap'); outcomeBox.appendChild(refs.outcomeHost);
        refs.outcomeLegendHost = D.el('div'); outcomeBox.appendChild(refs.outcomeLegendHost);
        refs.outcomeBreakHost = D.el('div'); outcomeBox.appendChild(refs.outcomeBreakHost);
        var outcomeTableBox = D.box(def.rack.label + ' Outcome summary');
        refs.outcomeTableBox = D.el('div'); outcomeTableBox.appendChild(refs.outcomeTableBox);
        var outcomeGrid = D.el('div', 'grid'); outcomeGrid.appendChild(outcomeBox); outcomeGrid.appendChild(outcomeTableBox); panel.appendChild(outcomeGrid);
        var rbFail = D.box(def.rack.label + ' — Bugs on Failed / Blocked test items');
        refs.failBugHost = D.el('div'); rbFail.appendChild(refs.failBugHost); panel.appendChild(rbFail);
        var rbBugs = D.box(def.rack.label + ' Bug list — verified Test Case Child links');
        refs.bugSummaryBox = D.el('div', 'rack-bug-reconcile'); rbBugs.appendChild(refs.bugSummaryBox);
        refs.bugBox = D.el('div', 'bug-detail-scroll'); rbBugs.appendChild(refs.bugBox); panel.appendChild(rbBugs);
        var tb = D.box('Feature → System Requirement → Test Case (click to expand)');
        var bar = D.el('div', 'tree-toolbar');
        var bExp = D.el('button', null, 'Expand all'), bCol = D.el('button', null, 'Collapse all');
        var search = D.el('input'); search.placeholder = 'Search case title / ID / state / bug …'; search.style.minWidth = '0';
        bExp.addEventListener('click', function () { panel.querySelectorAll('details.node').forEach(function (d) { d.open = true; }); });
        bCol.addEventListener('click', function () { panel.querySelectorAll('details.node').forEach(function (d) { d.open = false; }); });
        search.addEventListener('input', function () { D.applyFilter(panel, search.value); });
        bar.appendChild(bExp); bar.appendChild(bCol); bar.appendChild(search); tb.appendChild(bar);
        var treeHost = D.el('div');
        (def.rack.children || []).forEach(function (c) { treeHost.appendChild(D.tree(c, 1)); });
        tb.appendChild(treeHost); panel.appendChild(tb);
      } else if (def.kind === 'insights') {
        refs.insightsHost = D.insightsPanel();
        panel.appendChild(refs.insightsHost);
      } else if (def.kind === 'timeline') {
        refs.timelineHost = D.executionTimelinePanel();
        panel.appendChild(refs.timelineHost);
      } else {
        refs.suiteHost = D.suitePanel();
        panel.appendChild(refs.suiteHost);
      }
      host.appendChild(panel); D.S.panels.push(refs);
    });
  };
  D.showTab = function (idx) {
    D.S.active = idx;
    D.S.panels.forEach(function (p, i) { var active = i === idx; p.tab.classList.toggle('active', active); p.tab.setAttribute('aria-selected', active ? 'true' : 'false'); p.panel.classList.toggle('active', active); });
    D.refresh();
  };
  D.drawInto = function (host, counts, orderFn, colorFn) {
    host.innerHTML = '';
    host.appendChild(D.S.chartType === 'bar' ? D.bar(counts, orderFn, colorFn) : D.pie(counts, orderFn, colorFn));
  };
  D.latest = function (cases) { var b = null; cases.forEach(function (c) { if (c.changed && (!b || c.changed > b)) b = c.changed; }); return b; };
  D.refresh = function () {
    var phaseRacks = D.phaseRacks(), allCases = [], allFeat = [], allReq = [];
    phaseRacks.forEach(function (r) {
      allCases = allCases.concat(D.collect(r, 'Test Case'));
      allFeat = allFeat.concat(D.collect(r, 'Feature'));
      allReq = allReq.concat(D.collect(r, 'System Requirement'));
    });
    var bugInventory = D.bugInventory(phaseRacks);
    D.S.panels.forEach(function (p) {
      if (p.kind === 'insights' && p.insightsHost) {
        p.insightsHost.innerHTML = '';
        p.insightsHost.appendChild(D.insightsPanel());
      } else if (p.kind === 'ov') {
        var f = allCases.filter(D.inRange);
        var phaseScope = D.scopeStats(D.S.phase);
        var bugCases = allCases.filter(function (c) { return (c.bugs || []).length > 0; });
        var linkedBugs = bugInventory.map(function (entry) { return entry.bug; });
        var outcomes = D.outcomeSummary(f);
        var resultOutcomes = D.resultOutcomeSummary(f), resultReady = D.S.testResults && D.S.testResults.status === 'ok';
        p.cCase._val.textContent = allCases.length;
        p.cFiltered._val.textContent = f.length;
        p.cPass._val.textContent = resultReady ? D.outcomeValue(resultOutcomes.passed, resultOutcomes.passRate) : '…';
        p.cFail._val.textContent = resultReady ? D.outcomeValue(resultOutcomes.failed, resultOutcomes.failRate) : '…';
        var progress = D.updateProgress(f);
        p.cNotUpdated._val.textContent = resultReady ? progress.notUpdated : '…';
        p.cUpdatedRate._val.textContent = resultReady ? progress.rate : '…';
        p.cProgress._val.textContent = outcomes.inProgress;
        p.cBugs._val.textContent = linkedBugs.length + ' / ' + bugCases.length;
        p.tableBox.innerHTML = ''; p.tableBox.appendChild(D.rackTable(phaseRacks));
        p.bugRackBox.innerHTML = ''; p.bugRackBox.appendChild(D.bugRackStats(bugInventory, phaseRacks));
        p.bugStatsBox.innerHTML = ''; p.bugStatsBox.appendChild(D.bugStats(allCases, bugInventory));
        p.bugBox.innerHTML = ''; p.bugBox.appendChild(D.bugTable(phaseRacks, bugInventory));
        p.failBugHost.innerHTML = '';
        p.failBugHost.appendChild(resultReady ? D.failBugOverview(phaseRacks) : D.el('div', 'small', 'Appears after Test Point outcomes load …'));
        p.inTestHost.innerHTML = '';
        p.inTestHost.appendChild(resultReady ? D.inTestBugView(phaseRacks) : D.el('div', 'small', 'Appears after Test Point outcomes load …'));
        var counts = D.countStates(f);
        D.drawInto(p.chartHost, counts);
        p.legendHost.innerHTML = ''; p.legendHost.appendChild(D.legend(counts));
        p.stateBreakHost.innerHTML = '';
        var crossIndex = D.crossRackIndex(phaseRacks), crossChips = function (c) { return D.crossRackOutcomeChips(c, phaseRacks, crossIndex, resultReady); };
        var crossStateChips = function (c) { return D.crossRackOutcomeChips(c, phaseRacks, crossIndex, resultReady, 'state'); };
        p.stateBreakHost.appendChild(D.statusRackBreakdown('state', phaseRacks, function (c) { return c.state; }, D.orderStates, D.colorFor, crossStateChips, { chipMode: 'state' }));
        D.linkChartToBreakdown([p.chartHost, p.legendHost], p.stateBreakHost);
        var stateSet = {};
        var perRack = phaseRacks.map(function (r) { var m = D.countStates(D.collect(r, 'Test Case').filter(D.inRange)); for (var k in m) stateSet[k] = 1; return m; });
        p.cmpHost.innerHTML = '';
        p.cmpHost.appendChild(D.stacked(phaseRacks.map(function (r) { return r.label; }), perRack, D.orderStates(Object.keys(stateSet))));
        var outcomeCounts = resultOutcomes.counts;
        var outcomeChartCounts = resultReady ? outcomeCounts : { Active: f.length };
        p.outcomePieHost.innerHTML = ''; p.outcomePieHost.appendChild(D.pie(outcomeChartCounts, D.orderOutcomes, D.outcomeColor));
        var outcomePerRack = phaseRacks.map(function (rack) { return D.resultOutcomeCounts(D.collect(rack, 'Test Case').filter(D.inRange)); });
        p.outcomeBarHost.innerHTML = ''; p.outcomeBarHost.appendChild(D.stacked(phaseRacks.map(function (rack) { return rack.label; }), outcomePerRack, D.OUTCOME_ORDER, D.outcomeColor));
        p.outcomeLegendHost.innerHTML = ''; p.outcomeLegendHost.appendChild(D.legend(outcomeChartCounts, D.orderOutcomes, D.outcomeColor));
        p.outcomeBreakHost.innerHTML = '';
        if (resultReady) p.outcomeBreakHost.appendChild(D.statusRackBreakdown('outcome', phaseRacks, function (c) { var o = D.caseOutcome(c); return D.resultOutcomeKey(o && o.outcome); }, D.orderOutcomes, D.outcomeColor, crossChips));
        else p.outcomeBreakHost.appendChild(D.el('div', 'small status-break', 'Rack breakdown appears after Test Point outcomes load …'));
        D.linkChartToBreakdown([p.outcomePieHost, p.outcomeLegendHost], p.outcomeBreakHost);
        p.matrixHost.innerHTML = '';
        p.matrixHost.appendChild(resultReady ? D.outcomeMatrix(phaseRacks) : D.el('div', 'small', 'Matrix appears after Test Point outcomes load …'));
      } else if (p.kind === 'rack') {
        var cs = D.collect(p.rack, 'Test Case'), fc = cs.filter(D.inRange);
        p.panel.querySelectorAll('.caserow').forEach(function (row) {
          var previous = row.querySelector('.case-outcome-badge');
          if (!previous || !row._case) return;
          var updated = D.testResultBadge(D.caseOutcome(row._case));
          updated.classList.add('case-outcome-badge');
          previous.replaceWith(updated);
        });
        var rackScope = D.scopeStats(D.S.phase, p.rack);
        var rackBugEntries = D.bugEntriesForRack(bugInventory, p.rack);
        var rackOnlyBugs = rackBugEntries.filter(function (entry) { return entry.racks.length === 1; }).length;
        p.cCase._val.textContent = cs.length;
        p.cFiltered._val.textContent = fc.length;
        var rackProgress = D.updateProgress(fc), rackProgressReady = D.S.testResults && D.S.testResults.status === 'ok';
        p.cNotUpdated._val.textContent = rackProgressReady ? rackProgress.notUpdated : '…';
        p.cUpdatedRate._val.textContent = rackProgressReady ? rackProgress.rate : '…';
        var rackFail = rackProgressReady ? D.failBugRack(p.rack) : null, rackAllBugs = {};
        cs.forEach(function (c) { (c.bugs || []).concat(c.relatedBugs || []).forEach(function (b) { rackAllBugs[b.id] = 1; }); });
        p.cFailedItems._val.textContent = rackFail ? rackFail.row.failed : '…';
        p.cBlockedItems._val.textContent = rackFail ? rackFail.row.blocked : '…';
        p.cChildBugs._val.textContent = rackFail ? rackFail.row.childCount : '…';
        p.cRelatedBugs._val.textContent = rackFail ? rackFail.row.relatedCount : '…';
        p.cBugs._val.textContent = Object.keys(rackAllBugs).length;
        p.failBugHost.innerHTML = ''; p.failBugHost.appendChild(rackFail ? rackFail.el : D.el('div', 'small', 'Appears after Test Point outcomes load …'));
        var c2 = D.countStates(fc);
        var rackResultOutcomes = D.resultOutcomeSummary(fc), rackResultReady = D.S.testResults && D.S.testResults.status === 'ok';
        p.tableBox.innerHTML = ''; p.tableBox.appendChild(D.statsTable(c2));
        p.bugSummaryBox.textContent = 'Reconciled with Overview ' + p.rack.label + ': ' + rackBugEntries.length + ' unique Bugs · ' + rackOnlyBugs + ' Rack-only · ' + (rackBugEntries.length - rackOnlyBugs) + ' shared across Racks.';
        p.bugSummaryBox.setAttribute('data-rack-bug-count', rackBugEntries.length);
        p.bugBox.innerHTML = ''; p.bugBox.appendChild(D.bugTable([p.rack], bugInventory));
        D.drawInto(p.chartHost, c2);
        p.legendHost.innerHTML = ''; p.legendHost.appendChild(D.legend(c2));
        var rackScopeKey = 'rack:' + (p.rack.id || p.rack.label);
        p.stateBreakHost.innerHTML = '';
        var rackPeers = D.phaseRacks(), rackCrossIndex = D.crossRackIndex(rackPeers), rackCrossChips = function (c) { return D.crossRackOutcomeChips(c, rackPeers, rackCrossIndex, rackResultReady); };
        var rackCrossStateChips = function (c) { return D.crossRackOutcomeChips(c, rackPeers, rackCrossIndex, rackResultReady, 'state'); };
        p.stateBreakHost.appendChild(D.statusRackBreakdown(rackScopeKey + ':state', [p.rack], function (c) { return c.state; }, D.orderStates, D.colorFor, rackCrossStateChips, { flat: true, chipMode: 'state' }));
        D.linkChartToBreakdown([p.chartHost, p.legendHost], p.stateBreakHost);
        var rackOutcomeCounts = rackResultReady ? rackResultOutcomes.counts : { Active: fc.length };
        p.outcomeHost.innerHTML = ''; p.outcomeHost.appendChild(D.pie(rackOutcomeCounts, D.orderOutcomes, D.outcomeColor));
        p.outcomeLegendHost.innerHTML = ''; p.outcomeLegendHost.appendChild(D.legend(rackOutcomeCounts, D.orderOutcomes, D.outcomeColor));
        p.outcomeBreakHost.innerHTML = '';
        if (rackResultReady) p.outcomeBreakHost.appendChild(D.statusRackBreakdown(rackScopeKey + ':outcome', [p.rack], function (c) { var o = D.caseOutcome(c); return D.resultOutcomeKey(o && o.outcome); }, D.orderOutcomes, D.outcomeColor, rackCrossChips, { flat: true }));
        else p.outcomeBreakHost.appendChild(D.el('div', 'small status-break', 'Case list appears after Test Point outcomes load …'));
        D.linkChartToBreakdown([p.outcomeHost, p.outcomeLegendHost], p.outcomeBreakHost);
        p.outcomeTableBox.innerHTML = ''; p.outcomeTableBox.appendChild(D.statsTable(rackOutcomeCounts, D.orderOutcomes, D.outcomeColor, 'Outcome'));
      }
    });
    var tf = allCases.filter(D.inRange).length, totalLinkedBugs = bugInventory.length;
    var activeScope = D.scopeStats(D.S.phase), excludedCount = activeScope.excluded.length;
    var consistency = D.rackConsistency();
    var scopeNote = ' Case scope: ' + allCases.length + ' Case(s) included; ' + activeScope.phaseTagErrors.length + ' Case(s) excluded for missing or conflicted Phase tags and ' + activeScope.configuredExclusions.length + ' configured FPGA teardown Case(s) excluded. Rack comes from the enclosing Rack Feature title.';
    var consistencyNote = consistency.allEqual ? ' Phase/Rack counts are consistent at ' + consistency.baseline + ' per Rack.' : ' Phase/Rack count mismatch detected; dashboard retains the actual hierarchy data.';
    var bugNote = (D.S.bugLinkWarning ? ' Bug link validation: ' + D.S.bugLinkWarning + '. The core dashboard data is still current.' : '') + (D.S.relatedLinkWarning ? ' ' + D.S.relatedLinkWarning + '.' : '');
    var metricNote = D.S.metricFieldWarning ? ' Some custom Test Case metric fields were unavailable; the rest of the dashboard is current.' : '';
    var testNote = D.S.testResults && D.S.testResults.status === 'error' ? ' Test Point outcomes are unavailable: ' + D.S.testResults.error + '.' : '';
    if (D.S.testResults && D.S.testResults.status === 'ok') testNote += ' Test Point matches: ' + (D.S.testResults.pointMatches || 0) + '/' + allCases.length + ' via ' + (D.S.testResults.pointSource || 'plan scan') + (D.S.testResults.pointErrors && D.S.testResults.pointErrors.length ? ' (' + D.S.testResults.pointErrors.length + ' plan errors)' : '') + '.';
    var timingNote = D.S.lastLoadTiming ? ' Load timing: core ' + D.S.lastLoadTiming.coreMs + 's, supplemental ' + D.S.lastLoadTiming.supplementalMs + 's.' : '';
    var rl = (D.RANGES.filter(function (x) { return x[0] === D.S.range; })[0] || ['', ''])[1];
    var ml = (D.MODES.filter(function (x) { return x[0] === D.S.mode; })[0] || ['', ''])[1];
    var src = D.S.snapshotMode ? ('Offline snapshot (' + D.fmt(D.S.loadedAt) + ')') : (ml + ' · ' + D.fmt(D.S.loadedAt) + ' query re-run');
    requestAnimationFrame(D.fitCardValues);
    if (!tf && allCases.length) {
      D.setStatus(src + ': loaded ' + allCases.length + ' test cases, but nothing was updated within "' + rl + '" — charts are empty. Latest change: ' + D.fmt(D.latest(allCases)) + '.' + scopeNote + consistencyNote + bugNote + metricNote + testNote + timingNote, 'warn');
    } else if (phaseRacks.length) {
      var phaseCounts = D.phaseCounts();
      D.setStatus(src + ': ' + D.phaseLabel(D.S.phase) + ' has ' + phaseRacks.length + ' racks, ' + allCases.length + ' approved test cases, ' + totalLinkedBugs + ' verified Child Bugs; "' + rl + '" contains ' + tf + ' updated items. Query split: Phase 1 ' + phaseCounts.phase1 + ' / Phase 2 ' + phaseCounts.phase2 + '.' + scopeNote + consistencyNote + bugNote + metricNote + testNote + timingNote, (D.S.bugLinkWarning || D.S.metricFieldWarning || testNote || excludedCount || !consistency.allEqual) ? 'warn' : 'info');
    } else if (D.S.racks.length) {
      D.setStatus(src + ': no Test Cases were found for ' + D.phaseLabel(D.S.phase) + ' after exact Phase Tag validation.' + consistencyNote + bugNote + metricNote + testNote + timingNote, 'warn');
    }
    if (D.S.view === 'bugs' || String(D.S.view || '').indexOf('links:') === 0) D.renderExtraView();
  };
  D.load = async function () {
    var modeLabel = (D.MODES.filter(function (m) { return m[0] === D.S.mode; })[0] || ['', ''])[1];
    var loadStartedAt = (window.performance && performance.now) ? performance.now() : Date.now();
    if (D.S.mode === 'snapshot') {
      var s = D.readSnapshot();
      if (!s || !s.racks || !s.racks.length) {
        D.setStatus('No offline snapshot available. Switch to "Live query" or "Local proxy" and load successfully once (a snapshot is then saved automatically), or open an exported snapshot HTML file.', 'err');
        return;
      }
      D.S.racks = s.racks; D.S.loadedAt = s.savedAt || null; D.S.snapshotMode = true; D.S.bugLinkWarning = ''; D.S.metricFieldWarning = '';
      D.S.testResults = s.testResults || { status: 'unavailable', runs: [], error: 'This snapshot predates Test Point outcome storage.' };
      D.S.bugList = s.bugList || { status: 'error', items: [], error: 'This snapshot predates Bug List storage.' };
      D.S.snapshotComparison = s.snapshotComparison || { status: 'first', previousAt: null, currentAt: D.S.loadedAt, added: [], removed: [], stateChanged: [], updatedThisWeek: [] };
      document.getElementById('updated').textContent = 'Snapshot: ' + D.fmt(D.S.loadedAt);
      if (D.S.active > D.phaseRacks().length + 3) D.S.active = 0;
      D.buildPanels(); D.refresh();
      return;
    }
    D.setStatus('Running the query with "' + modeLabel + '" and fetching work items …', 'info');
    try {
      var previous = D.readSnapshot();
      D.S.lastLoadTiming = null;
      D.S.testResults = { status: 'loading' };
      var res = await D.runQuery({ deferBugHistory: true });
      var coreFinishedAt = (window.performance && performance.now) ? performance.now() : Date.now();
      D.S.racks = res.racks; D.S.loadedAt = new Date().toISOString(); D.S.snapshotMode = false;
      D.S.bugList = { status: 'loading', items: [] };
      document.getElementById('updated').textContent = 'Updated: ' + D.fmt(D.S.loadedAt);
      if (D.S.active > D.phaseRacks().length + 3) D.S.active = 0;
      D.buildPanels(); D.refresh();
      D.setStatus('Core Cases loaded. Validating Bugs and loading Test Results in the background …', 'info');
      D.saveSnapshot(previous);
      var cases = D.allScopedCases();
      var bugTask = D.finishDeferredBugValidation(res.deferredBugContext, D.S.racks).then(function () { D.refresh(); });
      var resultTask = D.loadSupplementalData(D.baseFor(), cases).then(function () { D.refresh(); });
      var bugListTask = D.loadBugList().then(function () { D.refreshPhaseTabs(); D.renderExtraView(); if (!D.S.view || D.S.view === 'dashboard') D.refresh(); });
      await Promise.all([
        bugListTask,
        bugTask,
        resultTask
      ]);
      var supplementalFinishedAt = (window.performance && performance.now) ? performance.now() : Date.now();
      D.S.lastLoadTiming = { coreMs: Math.round((coreFinishedAt - loadStartedAt) / 100) / 10, supplementalMs: Math.round((supplementalFinishedAt - coreFinishedAt) / 100) / 10 };
      D.S.snapshotComparison = D.compareSnapshot(previous);
      D.saveSnapshot(previous);
      D.refresh();
    } catch (e) {
      var m = String((e && e.message) || e);
      var hint = '';
      if (D.S.mode === 'live' && location.origin !== D.CFG.org) hint = '"Live query" requires this page itself to be on the ' + D.CFG.org + ' domain. If you opened a local .html file, choose "Offline snapshot" or "Local proxy" instead.';
      else if (D.S.mode === 'live') hint = 'Azure DevOps rejected or could not complete the REST request. The HTTP detail above identifies the failing API call; the page is already on the correct same-origin domain.';
      else hint = 'Cannot reach the proxy ' + D.getProxy() + '. Make sure the proxy is running, the URL is correct, and that it returns CORS headers.';
      if (m === 'AUTH') hint = 'Authentication failed: sign in to Azure DevOps in this browser (or configure a PAT on the proxy side) and try again.';
      var snap = D.readSnapshot();
      D.setStatus('Load failed (' + m + '). ' + hint + (snap ? '  A snapshot from ' + D.fmt(snap.savedAt) + '  is available — switch to "Offline snapshot" to view it.' : ''), 'err');
    }
  };
  D.MODES = [["live","Live query (same-origin REST API)"],["snapshot","Offline snapshot (no network)"],["proxy","Local proxy (custom URL)"]];
  D.getProxy = function () { return (localStorage.getItem('dvdashProxy') || 'http://localhost:8080').replace(/\/+$/, ''); };
  D.baseFor = function () { return D.S.mode === 'proxy' ? D.getProxy() : D.CFG.org; };
  D.snapshotPayload = function () {
    return {
      savedAt: D.S.loadedAt || new Date().toISOString(), query: Object.assign({}, D.activeQuery()), racks: D.S.racks,
      testResults: D.S.testResults, snapshotComparison: D.S.snapshotComparison, bugList: D.S.bugList
    };
  };
  D.snapshotCaseMap = function (snapshot) {
    var map = {};
    ((snapshot && snapshot.racks) || []).forEach(function (rack) {
      D.collect(rack, 'Test Case').forEach(function (testCase) {
        if (!D.caseIsIncluded(testCase)) return;
        map[String(testCase.id)] = { id: testCase.id, title: testCase.title, rack: rack.label || rack.title || 'Rack', phase: D.casePhase(testCase), state: testCase.state || '?', changed: testCase.changed || null };
      });
    });
    return map;
  };
  D.compareSnapshot = function (previous) {
    var current = { savedAt: D.S.loadedAt, racks: D.S.racks }, before = D.snapshotCaseMap(previous), after = D.snapshotCaseMap(current);
    var comparison = { status: previous && previous.racks ? 'ok' : 'first', previousAt: previous && previous.savedAt || null, currentAt: D.S.loadedAt, added: [], removed: [], stateChanged: [], updatedThisWeek: [] };
    Object.keys(after).forEach(function (id) {
      if (comparison.status !== 'first' && !before[id]) comparison.added.push(after[id]);
      else if (comparison.status !== 'first' && before[id].state !== after[id].state) comparison.stateChanged.push({ id: after[id].id, title: after[id].title, rack: after[id].rack, phase: after[id].phase, beforeState: before[id].state, afterState: after[id].state, changed: after[id].changed });
      if (after[id].changed && Date.now() - new Date(after[id].changed).getTime() <= 7 * 86400000) comparison.updatedThisWeek.push(after[id]);
    });
    if (comparison.status !== 'first') Object.keys(before).forEach(function (id) { if (!after[id]) comparison.removed.push(before[id]); });
    ['added', 'removed', 'stateChanged', 'updatedThisWeek'].forEach(function (key) {
      comparison[key].sort(function (a, b) { return String(b.changed || '').localeCompare(String(a.changed || '')) || (+a.id - +b.id); });
    });
    return comparison;
  };
  D.saveSnapshot = function (previous) {
    try {
      var historyKey = D.snapshotStorageKey('dvdashSnapshotHistory'), snapshotKey = D.snapshotStorageKey('dvdashSnapshot');
      if (previous && previous.racks && previous.savedAt) {
        var history = [];
        try { history = JSON.parse(localStorage.getItem(historyKey) || '[]'); } catch (historyError) { history = []; }
        var day = D.isoDay(previous.savedAt);
        history = history.filter(function (entry) { return entry && D.isoDay(entry.savedAt) !== day; });
        history.push(previous); history.sort(function (a, b) { return String(a.savedAt).localeCompare(String(b.savedAt)); });
        localStorage.setItem(historyKey, JSON.stringify(history.slice(-14)));
      }
      localStorage.setItem(snapshotKey, JSON.stringify(D.snapshotPayload())); return true;
    }
    catch (e) { return false; }
  };
  D.readSnapshot = function () {
    if (D.EMBEDDED && D.EMBEDDED.racks) return D.EMBEDDED;
    try {
      var raw = localStorage.getItem(D.snapshotStorageKey('dvdashSnapshot'));
      if (!raw && D.CFG.queryId === '9254024e-6a97-44ed-953b-1aa07d38fb48') raw = localStorage.getItem('dvdashSnapshot');
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  };
  D.serialize = function () {
    var parts = [];
    Object.keys(D).forEach(function (k) {
      if (k === 'EMBEDDED') return;
      var v = D[k];
      if (typeof v === 'function') parts.push('D.' + k + ' = ' + v.toString() + ';');
      else if (k === 'S') parts.push('D.S = ' + JSON.stringify({ racks: [], loadedAt: null, range: D.S.range || 'all', chartType: D.S.chartType || 'pie', panels: [], active: 0, phase: D.S.phase || 'phase1', mode: 'snapshot', queries: D.S.queries || [], activeQueryKey: D.S.activeQueryKey || '', testResults: { status: 'idle', runs: [] }, snapshotComparison: null, view: 'dashboard', bugList: { status: 'idle', items: [] } }) + ';');
      else if (k === '_timer' || k === '_statusFadeTimer' || k === '_statusHideTimer') return;
      else parts.push('D.' + k + ' = ' + JSON.stringify(v) + ';');
    });
    return parts.join('\n').replace(/<\/script/gi, '<\\/script');
  };
  D.exportHtml = function () {
    if (!D.S.racks || !D.S.racks.length) { D.setStatus('Nothing to export yet — load data successfully first.', 'warn'); return; }
    var snap = JSON.stringify(D.snapshotPayload()).replace(/</g, '\\u003c');
    var html = '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">'
      + '<title>' + D.xmlEsc(D.activeQuery().name) + ' Test Status Dashboard (Offline snapshot)</title></head><body>'
      + '<script id="dvdash-snapshot" type="application/json">' + snap + '<\/script>'
      + '<script>\nvar extensionContext = null;\nvar D = {};\n' + D.serialize()
      + '\nD.EMBEDDED = JSON.parse(document.getElementById("dvdash-snapshot").textContent);'
      + '\nD.S.mode = "snapshot";'
      + '\nD.buildShell(); D.load();\n<\/script></body></html>';
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = D.reportPrefix() + '-Dashboard-snapshot.html';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    D.setStatus('Exported offline snapshot HTML containing ' + D.collect({ children: D.S.racks, type: 'x' }, 'Test Case').length + ' test cases. It can be opened offline on any computer.', 'info');
  };
  D.persistWire = function () {
    var rs = document.getElementById('rangeSel'), ts = document.getElementById('typeSel');
    if (rs) rs.addEventListener('change', function (e) { try { localStorage.setItem('dvdashRange', e.target.value); } catch (x) { } });
    if (ts) ts.addEventListener('change', function (e) { try { localStorage.setItem('dvdashType', e.target.value); } catch (x) { } });
  };
  D.boot = function () {
    try {
      D.S.mode = localStorage.getItem('dvdashMode') || D.S.mode || 'live';
      D.S.range = localStorage.getItem('dvdashRange') || D.S.range || 'all';
      D.S.chartType = localStorage.getItem('dvdashType') || D.S.chartType || 'pie';
      D.S.phase = localStorage.getItem('dvdashPhase') || D.S.phase || 'phase1';
      D.S.view = localStorage.getItem('dvdashView') || 'dashboard';
    } catch (e) { }
    if (['bugs', 'portal', 'links:phase1', 'links:phase2'].indexOf(D.S.view) < 0) D.S.view = 'dashboard';
    if (D.S.phase !== 'phase1' && D.S.phase !== 'phase2') D.S.phase = 'phase1';
    D.loadQueryCatalog();
    D.buildShell(); D.persistWire();
    if ((D.S.view === 'bugs' || D.S.view === 'portal') && !D.queryExtras()) D.S.view = 'dashboard';
    D.refreshPhaseTabs(); D.renderExtraView(); D.load();
  };
  D.boot();
})();
