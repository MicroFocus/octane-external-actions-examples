/* Release Scope Timeline — Core SDP External Action (read-only)
   Shows when epics / features / stories / defects were assigned to a release,
   using the Release-field change history (history_logs), and flags items that
   joined late relative to a cutoff milestone.
   Build-script compatible: no template literals, no regex literals. */

var SHARED_SPACE = '';
var WORKSPACE = '';
var BASE_API = '';
var XSRF_TOKEN = '';
var NAV_ORIGIN = '';
var DAY = 86400000;
var STORE_KEY = 'oct-release-scope-timeline-';
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var MAX_ROWS = 500;

var TYPES = [
  { k: 'epic', label: 'Epic', color: '#5b3fa8' },
  { k: 'feature', label: 'Feature', color: '#e0a100' },
  { k: 'story', label: 'Story', color: '#3d8fe0' },
  { k: 'defect', label: 'Defect', color: '#d93025' }
];
var TYPE_BY = {};
TYPES.forEach(function (t) { TYPE_BY[t.k] = t; });
var WORK_ITEM_ENTITY_TYPES = { 'epic': 1, 'feature': 1, 'story': 1, 'defect': 1, 'quality_story': 1, 'work_item': 1 };
var HIGH_PRIORITY = { 'urgent': 1, 'very high': 1, 'high': 1, 'critical': 1 };
var WINDOWS = [7, 14, 21];
var RANGES = [
  { k: 'release', label: 'Release start → end' },
  { k: 'full', label: 'Full timeline' }
];
var MAX_BUCKETS = 30;
var CHART_BUCKETS = [];
var SPRINT_SELS = [];
var TEST_COLOR = '#1e8e3e';
var REMOVED_COLOR = '#636e72';
var TEST_TYPE_LABEL = {
  'test_manual': 'Manual', 'gherkin_test': 'Gherkin', 'test_automated': 'Automated',
  'test_suite': 'Suite', 'scenario_test': 'Scenario', 'codeless_test': 'Codeless', 'model_based_test': 'Model-based'
};

var state = {
  releases: [],
  release: null,
  milestones: [],
  items: [],
  types: { epic: true, feature: true, story: true, defect: true },
  win: 14,
  range: 'release',
  sel: null,
  showSprints: true,
  showTests: false,
  showRemoved: true,
  removed: null,
  removedStatus: '',
  removedError: '',
  removedTruncated: false,
  tests: null,
  testsStatus: '',
  testsError: '',
  testsTruncated: false,
  sprints: [],
  prevTab: 'late',
  cutoffKey: '',
  tab: 'late',
  runId: 0,
  stats: { history: 0, approx: 0, truncated: false }
};

/* ── Utilities ───────────────────────────────────────────────────── */

/* Full launch query, kept in memory: the token is stripped from the address bar after the first read. */
var LAUNCH_SEARCH = window.location.search;
var VERSION = { info: null, tried: false };

function param(name) {
  var v = new URLSearchParams(LAUNCH_SEARCH).get(name);
  if (v == null || v === '') {
    var h = window.location.hash ? window.location.hash.substring(1) : '';
    v = new URLSearchParams(h).get(name);
  }
  return v || '';
}

function isDigits(s) {
  if (!s) { return false; }
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (c < '0' || c > '9') { return false; }
  }
  return true;
}

function numericParam(raw) {
  var s = String(raw == null ? '' : raw).trim();
  return isDigits(s) ? s : '';
}

function escapeHtml(str) {
  if (str == null) { return ''; }
  str = String(str);
  str = str.split('&').join('&amp;');
  str = str.split('<').join('&lt;');
  str = str.split('>').join('&gt;');
  str = str.split('"').join('&quot;');
  str = str.split("'").join('&#039;');
  return str;
}

/* Sanitiser for every innerHTML write (defence in depth on top of escapeHtml): allow-list of tags and attributes,
   no scripts, no event handlers, no javascript: links, no url() in styles. */
var SAFE_TAGS = {
  'a': 1, 'b': 1, 'br': 1, 'button': 1, 'div': 1, 'h2': 1, 'option': 1, 'path': 1, 'polyline': 1, 'span': 1,
  'strong': 1, 'svg': 1, 'table': 1, 'tbody': 1, 'td': 1, 'th': 1, 'thead': 1, 'tr': 1
};
var SAFE_ATTRS = {
  'class': 1, 'style': 1, 'title': 1, 'role': 1, 'href': 1, 'target': 1, 'rel': 1, 'type': 1, 'value': 1, 'id': 1,
  'viewbox': 1, 'preserveaspectratio': 1, 'points': 1, 'fill': 1, 'stroke': 1, 'stroke-width': 1,
  'stroke-linejoin': 1, 'vector-effect': 1
};

function isSafeAttr(name, value) {
  var n = String(name).toLowerCase();
  var v = String(value).toLowerCase();
  if (n.indexOf('data-') === 0 || n.indexOf('aria-') === 0) { return true; }
  if (!SAFE_ATTRS[n]) { return false; }
  if (n === 'href') { return v.indexOf('https://') === 0 || v.indexOf('http://') === 0 || v.charAt(0) === '/'; }
  if (n === 'style') { return v.indexOf('url(') < 0 && v.indexOf('expression') < 0 && v.indexOf('@import') < 0 && v.indexOf('javascript') < 0; }
  return true;
}

function sanitizeNode(node) {
  var kids = Array.prototype.slice.call(node.childNodes);
  kids.forEach(function (c) {
    if (c.nodeType === 3) { return; }
    if (c.nodeType !== 1 || !SAFE_TAGS[c.nodeName.toLowerCase()]) { node.removeChild(c); return; }
    Array.prototype.slice.call(c.attributes).forEach(function (a) {
      if (!isSafeAttr(a.name, a.value)) { c.removeAttribute(a.name); }
    });
    sanitizeNode(c);
  });
}

function sanitizeHtml(html) {
  var doc = new DOMParser().parseFromString('<body>' + String(html) + '</body>', 'text/html');
  sanitizeNode(doc.body);
  return doc.body.innerHTML;
}

var esc = { text: escapeHtml, html: sanitizeHtml };

/* The token comes from the launch URL; it is kept in memory only and removed from the address bar. */
function cacheXsrfAndStrip() {
  XSRF_TOKEN = param('xsrf_token');
  if (!XSRF_TOKEN) { return; }
  try {
    var qs = new URLSearchParams(window.location.search);
    qs.delete('xsrf_token');
    var rest = qs.toString();
    window.history.replaceState(null, '', window.location.pathname + (rest ? '?' + rest : '') + window.location.hash);
  } catch (e) { /* history API unavailable: token stays in the URL */ }
}

function cookieValue(name) {
  var parts = (document.cookie || '').split(';');
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].trim();
    if (p.indexOf(name + '=') === 0) {
      try { return decodeURIComponent(p.substring(name.length + 1)); } catch (e) { return p.substring(name.length + 1); }
    }
  }
  return '';
}

function getXsrfToken() {
  return XSRF_TOKEN || cookieValue('XSRF_COOKIE') || cookieValue('OCTANE_XSRF_TOKEN') || cookieValue('XSRF-TOKEN') || '';
}

function resolveNavOrigin(raw) {
  try {
    var u = new URL(raw);
    if (u.origin === window.location.origin) { return u.origin; }
  } catch (e) { /* fall through */ }
  return window.location.origin;
}

/* §27 — inner try = network only; 4xx thrown immediately, 429/5xx retried */
async function fetchWithRetry(url, maxRetries) {
  maxRetries = maxRetries || 3;
  var lastError;
  for (var attempt = 0; attempt < maxRetries; attempt++) {
    var response;
    try {
      response = await fetch(url, {
        credentials: 'include',
        method: 'GET',
        headers: { 'Accept': 'application/json', 'XSRF-HEADER': getXsrfToken() }
      });
    } catch (netErr) {
      lastError = netErr;
      if (attempt < maxRetries - 1) {
        await new Promise(function (r) { setTimeout(r, Math.pow(2, attempt) * 200); });
        continue;
      }
      throw netErr;
    }
    if (response.ok) { return response.json(); }
    var errBody = {};
    try { errBody = await response.json(); } catch (e) { /* no body */ }
    var desc = errBody.description || errBody.message || '';
    var err = new Error('HTTP ' + response.status + (desc ? ': ' + desc : ''));
    err.status = response.status;
    if (response.status === 429 || response.status >= 500) {
      lastError = err;
      await new Promise(function (r) { setTimeout(r, Math.pow(2, attempt) * 200); });
      continue;
    }
    throw err;
  }
  throw lastError || new Error('Request failed: ' + url);
}

/* §78 — paginate until exhausted, hard-capped */
async function fetchAll(path, pageSize, maxPages) {
  var out = [];
  var offset = 0;
  for (var p = 0; p < maxPages; p++) {
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    var res = await fetchWithRetry(BASE_API + path + sep + 'limit=' + pageSize + '&offset=' + offset);
    var data = (res && res.data) || [];
    out = out.concat(data);
    offset += pageSize;
    if (data.length < pageSize) { return { data: out, truncated: false }; }
    if (typeof res.total_count === 'number' && offset >= res.total_count) { return { data: out, truncated: false }; }
  }
  return { data: out, truncated: true };
}

async function runPool(tasks, limit) {
  var idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      var t = tasks[idx];
      idx++;
      await t();
    }
  }
  var workers = [];
  for (var i = 0; i < Math.min(limit, tasks.length); i++) { workers.push(worker()); }
  await Promise.all(workers);
}

var DQ = String.fromCharCode(34);
var SQ = String.fromCharCode(39);
var BS = String.fromCharCode(92);
function q(s) { return SQ + String(s).split(SQ).join(BS + SQ) + SQ; }

function fmtDate(ts) {
  if (!ts && ts !== 0) { return ''; }
  var d = new Date(ts);
  var day = d.getDate();
  return (day < 10 ? '0' : '') + day + ' ' + MONTHS[d.getMonth()];
}
function fmtDateY(ts) { return fmtDate(ts) + ' ' + new Date(ts).getFullYear(); }

function addDays(ts, n) {
  var d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

function mondayOf(ts) {
  var d = new Date(ts);
  var shift = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - shift).getTime();
}

function store(key, val) {
  try { sessionStorage.setItem(STORE_KEY + key, val); } catch (e) { /* storage unavailable */ }
}
function recall(key) {
  try { return sessionStorage.getItem(STORE_KEY + key) || ''; } catch (e) { return ''; }
}

function navUrlTest(id) {
  return NAV_ORIGIN + '/ui/entity-navigation?p=' + SHARED_SPACE + '/' + WORKSPACE +
    '&entityType=test&id=' + encodeURIComponent(id);
}

function testTypeLabel(st) { return TEST_TYPE_LABEL[st] || String(st || 'Test'); }

function navUrl(id) {
  return NAV_ORIGIN + '/ui/entity-navigation?p=' + SHARED_SPACE + '/' + WORKSPACE +
    '&entityType=work_item&id=' + encodeURIComponent(id);
}

/* ── UI helpers ──────────────────────────────────────────────────── */

function el(id) { return document.getElementById(id); }

function showProgress(text, frac) {
  el('rst-progress').hidden = false;
  el('rst-progress-text').textContent = text;
  el('rst-progress-bar').style.width = Math.round((frac || 0) * 100) + '%';
}
function hideProgress() { el('rst-progress').hidden = true; }

function showBanner(kind, html) {
  var b = el('rst-banner');
  b.className = 'rst-banner rst-banner-' + kind;
  b.innerHTML = esc.html(html);
  b.hidden = false;
}
function hideBanner() { el('rst-banner').hidden = true; }

function errorText(err) {
  if (err && err.status === 401) { return 'Your session has expired. Close this dialog, refresh Core SDP and try again.'; }
  if (err && err.status === 403) { return 'You do not have permission to read this data (HTTP 403).'; }
  return (err && err.message) ? err.message : 'Unexpected error';
}

/* ── Data loading ────────────────────────────────────────────────── */

async function loadReleases(preferredId) {
  var res = await fetchAll('/releases?fields=id,name,start_date,end_date', 200, 5);
  var list = res.data.slice().sort(function (a, b) {
    return (Date.parse(b.start_date) || 0) - (Date.parse(a.start_date) || 0);
  });
  state.releases = list;
  var sel = el('rst-release');
  var html = '';
  if (!preferredId) { html += '<option value="">Select a release…</option>'; }
  list.forEach(function (r) {
    html += '<option value="' + escapeHtml(r.id) + '">' + escapeHtml(r.name) + ' · ' +
      escapeHtml(fmtDateY(Date.parse(r.start_date))) + ' – ' + escapeHtml(fmtDateY(Date.parse(r.end_date))) + '</option>';
  });
  sel.innerHTML = esc.html(html);
  if (preferredId) { sel.value = preferredId; }
}

function extractJoin(item, logs, releaseId) {
  logs.sort(function (a, b) { return Date.parse(a.timestamp) - Date.parse(b.timestamp); });
  var join = null;
  logs.forEach(function (log) {
    (log.change_set || []).forEach(function (c) {
      if (c.field_name !== 'release') { return; }
      var nv = (c.value_id != null) ? c.value_id : c.value;
      if (String(nv) !== String(releaseId)) { return; }
      var from = '';
      if (log.action === 'create') { from = 'Created in release'; }
      else if (c.old_value_text) { from = c.old_value_text; }
      else if (c.old_value) { from = 'Release #' + c.old_value; }
      else { from = 'No release'; }
      join = { ts: Date.parse(log.timestamp), by: log.user_name || '', from: from, source: 'history' };
    });
  });
  if (join) { return join; }
  return {
    ts: Date.parse(item.creation_time),
    by: (item.author && (item.author.full_name || item.author.name)) || '',
    from: '',
    source: 'created'
  };
}

async function loadHistory(items, releaseId, runId, label) {
  var logsById = {};
  items.forEach(function (it) { logsById[it.id] = []; });
  var batches = [];
  for (var i = 0; i < items.length; i += 25) { batches.push(items.slice(i, i + 25)); }
  var done = 0;
  var batchingWorks = true;

  function addLogs(data) {
    data.forEach(function (log) {
      if (!WORK_ITEM_ENTITY_TYPES[log.entity_type]) { return; }
      var key = String(log.entity_id);
      if (logsById[key]) { logsById[key].push(log); }
    });
  }

  var tasks = batches.map(function (batch) {
    return async function () {
      if (runId !== state.runId) { return; }
      var ok = false;
      if (batchingWorks) {
        try {
          var inList = batch.map(function (it) { return q(it.id); }).join(',');
          var res = await fetchAll('/history_logs?query=' + encodeURIComponent(DQ + 'entity_id IN ' + inList + DQ), 500, 40);
          addLogs(res.data);
          if (res.truncated) { state.stats.truncated = true; }
          ok = true;
        } catch (e) {
          if (e && e.status && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 403) {
            batchingWorks = false; /* this query form is not supported here — fall back to per-item */
          } else { throw e; }
        }
      }
      if (!ok) {
        for (var j = 0; j < batch.length; j++) {
          if (runId !== state.runId) { return; }
          var r = await fetchAll('/history_logs?query=' + encodeURIComponent(DQ + 'entity_id=' + q(batch[j].id) + DQ), 500, 20);
          addLogs(r.data);
          if (r.truncated) { state.stats.truncated = true; }
        }
      }
      done += batch.length;
      if (runId === state.runId) {
        showProgress((label || 'Reading assignment history') + '… ' + done + ' of ' + items.length + ' items',
          label ? done / Math.max(1, items.length) : 0.2 + 0.8 * done / items.length);
      }
    };
  });

  await runPool(tasks, 4);
  return logsById;
}

/* Removed items: work items NOT in the release now, modified since the planning period began,
   whose Release-field history shows a change away from this release. */
function extractRemoval(w, logs, releaseId) {
  logs.sort(function (a, b) { return Date.parse(a.timestamp) - Date.parse(b.timestamp); });
  var joined = null, removed = null, by = '', movedTo = '';
  logs.forEach(function (log) {
    (log.change_set || []).forEach(function (c) {
      if (c.field_name !== 'release') { return; }
      var nv = (c.value_id != null) ? c.value_id : c.value;
      var ov = (c.old_value_id != null) ? c.old_value_id : c.old_value;
      var ts = Date.parse(log.timestamp);
      if (nv != null && String(nv) === String(releaseId)) {
        joined = ts;
        removed = null;
      } else if (ov != null && String(ov) === String(releaseId)) {
        removed = ts;
        by = log.user_name || '';
        movedTo = (nv == null || nv === '') ? 'No release' : (c.value_text || c.valueName || ('Release #' + nv));
      }
    });
  });
  if (removed == null || isNaN(removed)) { return null; }
  return {
    id: String(w.id), type: w.subtype, name: w.name || '', ts: removed, by: by, to: movedTo,
    joinedTs: joined, now: (w.release && w.release.name) || 'No release',
    phase: (w.phase && w.phase.name) || '', priority: (w.priority && w.priority.name) || ''
  };
}

async function loadRemoved(runId) {
  if (!state.release || state.removedStatus === 'loading') { return; }
  state.removedStatus = 'loading';
  state.removedError = '';
  state.removedTruncated = false;
  render();
  var rid = state.release.id;
  var earliest = state.release.start;
  state.items.forEach(function (it) { if (it.ts < earliest) { earliest = it.ts; } });
  var since = new Date(addDays(earliest, -30)).toISOString().split('.')[0] + 'Z';
  var subs = ['epic', 'feature', 'story', 'defect'].map(q).join(',');
  var fields = '&fields=id,name,subtype,phase{name},priority{name},release{name},creation_time';
  try {
    showProgress('Looking for items moved out of the release…', 0.03);
    var cands;
    try {
      cands = await fetchAll('/work_items?query=' + encodeURIComponent(DQ + '(subtype IN ' + subs + ');!release={id=' + rid + '};(last_modified>' + q(since) + ')' + DQ) + fields, 200, 15);
    } catch (e) {
      if (!(e && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 403)) { throw e; }
      /* Negated reference filter not accepted here: filter out current release items in the browser instead */
      cands = await fetchAll('/work_items?query=' + encodeURIComponent(DQ + '(subtype IN ' + subs + ');(last_modified>' + q(since) + ')' + DQ) + fields, 200, 25);
      var inRel = {};
      state.items.forEach(function (it) { inRel[it.id] = 1; });
      cands.data = cands.data.filter(function (w) { return !inRel[String(w.id)] && !(w.release && String(w.release.id) === String(rid)); });
    }
    if (runId !== state.runId) { return; }
    if (cands.truncated) { state.removedTruncated = true; }
    var valid = cands.data.filter(function (w) { return TYPE_BY[w.subtype]; });
    var logsById = valid.length ? await loadHistory(valid, rid, runId, 'Checking history for removed items') : {};
    if (runId !== state.runId) { return; }
    var removed = [];
    valid.forEach(function (w) {
      var r = extractRemoval(w, logsById[String(w.id)] || [], rid);
      if (r) { removed.push(r); }
    });
    state.removed = removed;
    state.removedStatus = 'ok';
  } catch (err) {
    if (runId !== state.runId) { return; }
    state.removedStatus = 'error';
    state.removedError = errorText(err);
  }
  hideProgress();
  render();
}

function removedReady() { return state.showRemoved && state.removedStatus === 'ok'; }
function visibleRemoved() { return (state.removed || []).filter(function (r) { return state.types[r.type]; }); }

function scopeAt(items, removed, t) {
  var n = 0;
  items.forEach(function (it) { if (it.ts < t) { n++; } });
  removed.forEach(function (r) { if (r.joinedTs != null && r.joinedTs < t && r.ts >= t) { n++; } });
  return n;
}

/* Tests covering release content: tests.covered_content → work items in the release.
   §88: batched OR-disjunction of reference equalities (25 ids per request), per-item fallback. */
async function loadTests(runId) {
  if (!state.release || state.testsStatus === 'loading') { return; }
  state.testsStatus = 'loading';
  state.testsError = '';
  state.testsTruncated = false;
  render();
  var idSet = {};
  state.items.forEach(function (it) { idSet[it.id] = 1; });
  var ids = Object.keys(idSet);
  var byTest = {};
  var fields = '&fields=id,name,subtype,creation_time,author{full_name},covered_content';
  var disjunctionWorks = true;
  var done = 0;

  function add(rows, knownItemId) {
    rows.forEach(function (t) {
      var tid = String(t.id);
      var rec = byTest[tid];
      if (!rec) {
        rec = byTest[tid] = {
          id: tid, name: t.name || '', subtype: t.subtype || '', ts: Date.parse(t.creation_time),
          by: (t.author && (t.author.full_name || t.author.name)) || '', covers: {}
        };
      }
      var cc = (t.covered_content && t.covered_content.data) || [];
      cc.forEach(function (c) { if (idSet[String(c.id)]) { rec.covers[String(c.id)] = 1; } });
      if (knownItemId) { rec.covers[knownItemId] = 1; }
    });
  }

  var batches = [];
  for (var i = 0; i < ids.length; i += 25) { batches.push(ids.slice(i, i + 25)); }
  var tasks = batches.map(function (batch) {
    return async function () {
      if (runId !== state.runId) { return; }
      var ok = false;
      if (disjunctionWorks) {
        try {
          var clause = '(' + batch.map(function (id) { return 'covered_content={id=' + id + '}'; }).join('||') + ')';
          var res = await fetchAll('/tests?query=' + encodeURIComponent(DQ + clause + DQ) + fields, 200, 20);
          if (res.truncated) { state.testsTruncated = true; }
          add(res.data, '');
          ok = true;
        } catch (e) {
          if (e && e.status && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 403) {
            disjunctionWorks = false;
          } else { throw e; }
        }
      }
      if (!ok) {
        for (var j = 0; j < batch.length; j++) {
          if (runId !== state.runId) { return; }
          var one = await fetchAll('/tests?query=' + encodeURIComponent(DQ + 'covered_content={id=' + batch[j] + '}' + DQ) + fields, 200, 10);
          if (one.truncated) { state.testsTruncated = true; }
          add(one.data, batch[j]);
        }
      }
      done += batch.length;
      if (runId === state.runId) { showProgress('Reading covering tests… ' + done + ' of ' + ids.length + ' items', done / Math.max(1, ids.length)); }
    };
  });

  try {
    showProgress('Reading covering tests… 0 of ' + ids.length + ' items', 0);
    await runPool(tasks, 4);
    if (runId !== state.runId) { return; }
    var tests = Object.keys(byTest).map(function (k) { return byTest[k]; }).filter(function (t) { return !isNaN(t.ts); });
    var counts = {};
    tests.forEach(function (t) { Object.keys(t.covers).forEach(function (iid) { counts[iid] = (counts[iid] || 0) + 1; }); });
    state.items.forEach(function (it) { it.tests = counts[it.id] || 0; });
    state.tests = tests;
    state.testsStatus = 'ok';
  } catch (err) {
    if (runId !== state.runId) { return; }
    state.testsStatus = 'error';
    state.testsError = errorText(err);
  }
  hideProgress();
  render();
}

function visibleTests() {
  var byId = {};
  state.items.forEach(function (it) { byId[it.id] = it; });
  return (state.tests || []).filter(function (t) {
    var keys = Object.keys(t.covers);
    if (!keys.length) { return true; }
    for (var i = 0; i < keys.length; i++) {
      var it = byId[keys[i]];
      if (it && state.types[it.type]) { return true; }
    }
    return false;
  });
}

function testsReady() { return state.showTests && state.testsStatus === 'ok'; }

function setReloadBusy(busy) {
  var b = el('rst-reload');
  b.disabled = busy;
  b.setAttribute('aria-busy', busy ? 'true' : 'false');
  b.classList.toggle('rst-reload-busy', busy);
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }

function updateLoadedAt() {
  var t = state.loadedAt;
  el('rst-loaded').textContent = t ? 'Loaded ' + pad2(new Date(t).getHours()) + ':' + pad2(new Date(t).getMinutes()) : '';
}

async function reloadAll() {
  var id = state.release ? state.release.id : el('rst-release').value;
  setReloadBusy(true);
  try {
    showProgress('Reloading releases…', 0.02);
    await loadReleases(id);
  } catch (err) {
    hideProgress();
    setReloadBusy(false);
    showBanner('error', '<span><strong>Could not reload.</strong> ' + escapeHtml(errorText(err)) + '</span>');
    return;
  }
  if (id) {
    await loadRelease(id);
  } else {
    hideProgress();
    setReloadBusy(false);
  }
}

async function loadRelease(releaseId) {
  state.runId++;
  var runId = state.runId;
  setReloadBusy(true);
  state.sel = null;
  if (state.tab === 'sel') { state.tab = state.prevTab || 'late'; }
  hideBanner();
  el('rst-content').hidden = true;
  state.stats = { history: 0, approx: 0, truncated: false };
  store('release', releaseId);

  try {
    var rel = null;
    state.releases.forEach(function (r) { if (String(r.id) === String(releaseId)) { rel = r; } });
    if (!rel) {
      var one = await fetchWithRetry(BASE_API + '/releases/' + releaseId + '?fields=id,name,start_date,end_date');
      rel = one;
    }
    showProgress('Loading milestones and items…', 0.05);

    var spRes = await fetchAll('/sprints?query=' + encodeURIComponent(DQ + 'release={id=' + releaseId + '}' + DQ) + '&fields=id,name,start_date,end_date', 200, 3);
    if (runId !== state.runId) { return; }
    var msRes = await fetchAll('/milestones?query=' + encodeURIComponent(DQ + 'release={id=' + releaseId + '}' + DQ) + '&fields=id,name,date', 100, 3);
    if (runId !== state.runId) { return; }

    var itemQuery = DQ + 'release={id=' + releaseId + '};subtype IN ' + ['epic', 'feature', 'story', 'defect'].map(q).join(',') + DQ;
    var itRes = await fetchAll('/work_items?query=' + encodeURIComponent(itemQuery) +
      '&fields=id,name,subtype,phase{name},priority{name},sprint{name},creation_time,author{full_name}', 200, 50);
    if (runId !== state.runId) { return; }
    if (itRes.truncated) { state.stats.truncated = true; }

    showProgress('Reading assignment history… 0 of ' + itRes.data.length + ' items', 0.2);
    var logsById = await loadHistory(itRes.data, releaseId, runId);
    if (runId !== state.runId) { return; }

    var items = itRes.data.map(function (w) {
      var j = extractJoin(w, logsById[String(w.id)] || [], releaseId);
      if (j.source === 'history') { state.stats.history++; } else { state.stats.approx++; }
      return {
        id: String(w.id),
        type: w.subtype,
        name: w.name || '',
        phase: (w.phase && w.phase.name) || '',
        sprint: (w.sprint && w.sprint.name) || '',
        priority: (w.priority && w.priority.name) || '',
        ts: j.ts,
        by: j.by,
        from: j.from,
        source: j.source
      };
    }).filter(function (it) { return TYPE_BY[it.type] && !isNaN(it.ts); });

    state.release = {
      id: String(rel.id),
      name: rel.name,
      start: Date.parse(rel.start_date),
      end: Date.parse(rel.end_date)
    };
    state.sprints = spRes.data.map(function (sp) {
      var st = Date.parse(sp.start_date), en = Date.parse(sp.end_date);
      return { id: String(sp.id), name: sp.name || ('Sprint ' + sp.id), start: st, end: en };
    }).filter(function (sp) { return !isNaN(sp.start) && !isNaN(sp.end); }).sort(function (a, b) { return a.start - b.start; });
    state.milestones = msRes.data.map(function (m) {
      return { id: String(m.id), name: m.name, ts: Date.parse(m.date) };
    }).filter(function (m) { return !isNaN(m.ts); }).sort(function (a, b) { return a.ts - b.ts; });
    state.items = items;
    state.tests = null;
    state.testsStatus = '';
    state.removed = null;
    state.removedStatus = '';

    buildCutoffOptions();
    hideProgress();
    el('rst-content').hidden = false;
    state.loadedAt = Date.now();
    updateLoadedAt();
    setReloadBusy(false);
    render();
    (async function () {
      if (state.showRemoved) { await loadRemoved(runId); }
      if (state.showTests && runId === state.runId) { await loadTests(runId); }
    })();
  } catch (err) {
    if (runId !== state.runId) { return; }
    setReloadBusy(false);
    hideProgress();
    showBanner('error', '<span><strong>Could not load the release.</strong> ' + escapeHtml(errorText(err)) + '</span>');
  }
}

/* ── Cutoff options ──────────────────────────────────────────────── */

function cutoffOptions() {
  var opts = state.milestones.map(function (m) {
    return { key: 'm' + m.id, label: m.name, ts: m.ts };
  });
  opts.push({ key: 'end', label: 'Release end', ts: state.release.end });
  return opts;
}

function buildCutoffOptions() {
  var opts = cutoffOptions();
  var saved = recall('cutoff-' + state.release.id);
  var key = '';
  opts.forEach(function (o) { if (o.key === saved) { key = saved; } });
  if (!key) {
    opts.forEach(function (o) {
      if (!key && o.key !== 'end' && String(o.label).toLowerCase().indexOf('test') >= 0) { key = o.key; }
    });
  }
  if (!key) { key = opts.length > 1 ? opts[0].key : 'end'; }
  state.cutoffKey = key;
  var html = '';
  opts.forEach(function (o) {
    html += '<option value="' + escapeHtml(o.key) + '">' + escapeHtml(o.label) + ' · ' + escapeHtml(fmtDate(o.ts)) + '</option>';
  });
  el('rst-cutoff').innerHTML = esc.html(html);
  el('rst-cutoff').value = key;
}

function currentCutoff() {
  var found = null;
  cutoffOptions().forEach(function (o) { if (o.key === state.cutoffKey) { found = o; } });
  return found || { key: 'end', label: 'Release end', ts: state.release.end };
}

/* ── Rendering ───────────────────────────────────────────────────── */

function renderControls() {
  var w = '';
  WINDOWS.forEach(function (n) {
    w += '<button type="button" data-win="' + n + '" aria-pressed="' + (state.win === n ? 'true' : 'false') + '">' + n + ' days</button>';
  });
  el('rst-win').innerHTML = esc.html(w);
  var r = '';
  RANGES.forEach(function (rg) {
    r += '<button type="button" data-range="' + rg.k + '" aria-pressed="' + (state.range === rg.k ? 'true' : 'false') + '">' + escapeHtml(rg.label) + '</button>';
  });
  el('rst-range').innerHTML = esc.html(r);
  var t = '';
  TYPES.forEach(function (ty) {
    t += '<button type="button" class="rst-type" data-type="' + ty.k + '" aria-pressed="' + (state.types[ty.k] ? 'true' : 'false') + '">' +
      '<span class="rst-dot" style="background:' + ty.color + '"></span>' + escapeHtml(ty.label) + '</button>';
  });
  el('rst-types').innerHTML = esc.html(t);
}

function isHighPriority(p) { return !!HIGH_PRIORITY[String(p || '').toLowerCase()]; }

function render() {
  renderControls();
  if (!state.release) { return; }
  var cutoff = currentCutoff();
  var cutTs = cutoff.ts;
  var cutName = cutoff.label;
  var zoneStart = cutTs - state.win * DAY;
  var items = state.items.filter(function (it) { return state.types[it.type]; });
  var now = Date.now();

  /* Source note */
  var src = 'Assignment dates from Release-field history: ' + state.stats.history + ' of ' + (state.stats.history + state.stats.approx) + ' items.';
  if (state.stats.approx) { src += ' ' + state.stats.approx + ' without history use the creation date (≈).'; }
  if (state.stats.truncated) { src += ' Some data was truncated (very large release).'; }
  el('rst-source').textContent = src;

  /* Derived sets */
  var afterCut = items.filter(function (it) { return it.ts >= cutTs; });
  var inWin = items.filter(function (it) { return it.ts >= zoneStart && it.ts < cutTs; });
  var lateAll = items.filter(function (it) { return it.ts >= zoneStart; });
  var highLate = lateAll.filter(function (it) { return isHighPriority(it.priority); }).length;
  var remVis = removedReady() ? visibleRemoved() : [];
  var base = scopeAt(items, remVis, state.release.start);
  var total = items.length;
  var growth = base ? Math.round((total - base) / base * 100) : null;
  var remAfter = remVis.filter(function (r) { return r.ts >= cutTs; }).length;
  var remSince = remVis.filter(function (r) { return r.ts >= state.release.start; }).length;
  var addSince = items.filter(function (it) { return it.ts >= state.release.start; }).length;
  var remNote = remAfter ? ' ' + remAfter + ' item' + (remAfter > 1 ? 's were' : ' was') + ' removed after the cutoff.' : '';
  var count = function (arr, k) { return arr.filter(function (x) { return x.type === k; }).length; };

  /* Banner */
  if (afterCut.length) {
    var parts = [];
    var nd = count(afterCut, 'defect'), nf = count(afterCut, 'feature') + count(afterCut, 'epic'), ns = count(afterCut, 'story');
    if (nd) { parts.push(nd + ' defect' + (nd > 1 ? 's' : '')); }
    if (nf) { parts.push(nf + ' feature' + (nf > 1 ? 's' : '') + '/epic' + (nf > 1 ? 's' : '')); }
    if (ns) { parts.push(ns + ' stor' + (ns > 1 ? 'ies' : 'y')); }
    var highAfter = afterCut.filter(function (it) { return isHighPriority(it.priority); }).length;
    showBanner('risk', '<span><strong>' + afterCut.length + ' item' + (afterCut.length > 1 ? 's' : '') + ' joined after ' +
      escapeHtml(cutName) + ' (' + escapeHtml(fmtDate(cutTs)) + '):</strong> ' + escapeHtml(parts.join(', ')) +
      (highAfter ? '; ' + highAfter + ' with high or urgent priority' : '') +
      (testsReady() ? '; ' + afterCut.filter(function (it) { return it.type !== 'epic' && !it.tests; }).length + ' without a covering test' : '') +
      '. Check whether they belong in this release.' + escapeHtml(remNote) + '</span>');
  } else if (cutTs <= now) {
    showBanner('ok', '<span><strong>No items joined after ' + escapeHtml(cutName) + ' (' + escapeHtml(fmtDate(cutTs)) + ').</strong> Nothing was added since the cutoff.' + escapeHtml(remNote) + '</span>');
  } else {
    showBanner('ok', '<span><strong>' + escapeHtml(cutName) + ' is on ' + escapeHtml(fmtDate(cutTs)) + '.</strong> ' +
      inWin.length + ' item' + (inWin.length === 1 ? '' : 's') + ' joined in the ' + state.win + ' days before it so far.</span>');
  }

  /* KPIs */
  var kpis = [
    { cls: '', label: 'In scope now', value: String(total), sub: 'was ' + base + ' at release start' },
    { cls: 'rst-kpi-risk', label: 'Added after cutoff', value: String(afterCut.length), sub: 'since ' + cutName + ' · ' + fmtDate(cutTs) },
    { cls: 'rst-kpi-warn', label: 'Added in late window', value: String(inWin.length), sub: state.win + ' days before cutoff' },
    { cls: '', label: 'High / urgent late', value: String(highLate), sub: 'of ' + lateAll.length + ' late additions' },
    { cls: '', label: 'Scope growth', value: growth == null ? '–' : ((growth >= 0 ? '+' : '') + growth + '%'), sub: removedReady() ? '+' + addSince + ' added · −' + remSince + ' removed since start' : 'since release start' }
  ];
  var kh = '';
  kpis.forEach(function (k) {
    kh += '<div class="rst-kpi ' + k.cls + '"><div class="rst-label">' + escapeHtml(k.label) + '</div>' +
      '<div class="rst-kpi-value">' + escapeHtml(k.value) + '</div><div class="rst-kpi-sub">' + escapeHtml(k.sub) + '</div></div>';
  });
  el('rst-kpis').innerHTML = esc.html(kh);
  renderQuality(items, lateAll, cutTs, zoneStart, cutName);

  renderChart(items, base, cutoff, zoneStart, now);
  renderTable(items, lateAll, cutTs, zoneStart);
}

function renderQuality(items, lateAll, cutTs, zoneStart, cutName) {
  var box = el('rst-quality');
  if (!state.showTests) { box.hidden = true; return; }
  box.hidden = false;
  if (state.testsStatus === 'loading' || state.testsStatus === '') {
    box.innerHTML = '<div class="rst-quality-msg">Loading tests that cover this release’s items…</div>';
    return;
  }
  if (state.testsStatus === 'error') {
    box.innerHTML = esc.html('<div class="rst-quality-msg rst-quality-err">Could not load covering tests: ' + escapeHtml(state.testsError) + '</div>');
    return;
  }
  var tests = visibleTests();
  var byType = {};
  tests.forEach(function (t) { var l = testTypeLabel(t.subtype); byType[l] = (byType[l] || 0) + 1; });
  var mix = Object.keys(byType).sort(function (a, b) { return byType[b] - byType[a]; }).slice(0, 3)
    .map(function (k) { return byType[k] + ' ' + k.toLowerCase(); }).join(' · ');
  var testsAfter = tests.filter(function (t) { return t.ts >= cutTs; }).length;
  var testsWin = tests.filter(function (t) { return t.ts >= zoneStart && t.ts < cutTs; }).length;
  var coverable = items.filter(function (it) { return it.type !== 'epic'; });
  var uncovered = coverable.filter(function (it) { return !it.tests; }).length;
  var lateCoverable = lateAll.filter(function (it) { return it.type !== 'epic'; });
  var lateUncovered = lateCoverable.filter(function (it) { return !it.tests; }).length;
  var pctCov = coverable.length ? Math.round((coverable.length - uncovered) / coverable.length * 100) : 0;
  var tiles = [
    { cls: 'rst-kpi-test', label: 'Tests covering scope', value: String(tests.length), sub: mix || 'no tests yet' },
    { cls: '', label: 'Tests created after cutoff', value: String(testsAfter), sub: testsWin + ' in the ' + state.win + '-day late window' },
    { cls: uncovered ? 'rst-kpi-warn' : '', label: 'Items without tests', value: String(uncovered), sub: pctCov + '% of ' + coverable.length + ' features/stories/defects covered' },
    { cls: lateUncovered ? 'rst-kpi-risk' : '', label: 'Late additions without tests', value: String(lateUncovered), sub: 'of ' + lateCoverable.length + ' late features/stories/defects' }
  ];
  var h = '<div class="rst-quality-head"><span class="rst-dot" style="background:' + TEST_COLOR + '"></span>Quality · tests linked to release items (Backlog coverage), dated by test creation' +
    (state.testsTruncated ? ' · some results truncated' : '') + '</div><div class="rst-kpis rst-kpis-4">';
  tiles.forEach(function (k) {
    h += '<div class="rst-kpi ' + k.cls + '"><div class="rst-label">' + escapeHtml(k.label) + '</div>' +
      '<div class="rst-kpi-value">' + escapeHtml(k.value) + '</div><div class="rst-kpi-sub">' + escapeHtml(k.sub) + '</div></div>';
  });
  h += '</div>';
  box.innerHTML = esc.html(h);
}

function renderChart(items, base, cutoff, zoneStart, now) {
  var rel = state.release;
  var full = state.range === 'full';
  var first = rel.start;
  var last = rel.end;
  if (full) {
    items.forEach(function (it) {
      if (it.ts < first) { first = it.ts; }
      if (it.ts > last) { last = it.ts; }
    });
  }
  var rangeStart = mondayOf(first);
  var totalWeeks = Math.max(1, Math.ceil((last - rangeStart + 1) / (7 * DAY)));
  var weeksPerBucket = Math.max(1, Math.ceil(totalWeeks / MAX_BUCKETS));
  var bucketLen = weeksPerBucket * 7 * DAY;
  var nWeeks = Math.max(1, Math.ceil((last - rangeStart + 1) / bucketLen));
  var span = nWeeks * bucketLen;
  var pct = function (ts) {
    var v = (ts - rangeStart) / span * 100;
    if (v < 0) { v = 0; }
    if (v > 100) { v = 100; }
    return v.toFixed(2) + '%';
  };

  var weeks = [];
  for (var i = 0; i < nWeeks; i++) {
    weeks.push({ start: addDays(rangeStart, i * 7 * weeksPerBucket), counts: {}, adds: 0 });
  }
  var bucketEnd = function (idx) { return addDays(rangeStart, (idx + 1) * 7 * weeksPerBucket); };
  var afterEnd = 0;
  items.forEach(function (it) {
    if (it.ts < rangeStart) { return; }
    var wi = 0;
    while (wi < nWeeks - 1 && it.ts >= bucketEnd(wi)) { wi++; }
    if (it.ts >= bucketEnd(nWeeks - 1)) { afterEnd++; }
    weeks[wi].counts[it.type] = (weeks[wi].counts[it.type] || 0) + 1;
    weeks[wi].adds++;
  });
  var preStart = items.filter(function (it) { return it.ts < rangeStart; }).length;

  var maxAdds = 1;
  weeks.forEach(function (w) { if (w.adds > maxAdds) { maxAdds = w.adds; } });
  var scaleMax = Math.max(5, Math.ceil(maxAdds / 5) * 5);
  var pxPer = 190 / scaleMax;

  /* Cumulative line */
  var remForLine = removedReady() ? visibleRemoved() : [];
  var startV = scopeAt(items, remForLine, rangeStart);
  var pts = [];
  var cums = [];
  weeks.forEach(function (w, idx) {
    if (w.start > now) { return; }
    var tEnd = Math.min(bucketEnd(idx), now);
    cums.push({ x: idx + (tEnd - w.start) / (bucketEnd(idx) - w.start), v: scopeAt(items, remForLine, tEnd) });
  });
  var hiV = startV, loV = startV;
  cums.forEach(function (c) { if (c.v > hiV) { hiV = c.v; } if (c.v < loV) { loV = c.v; } });
  loV = Math.floor(loV * 0.9);
  hiV = Math.max(loV + 1, Math.ceil(hiV * 1.05));
  var yOf = function (v) { return (100 - (v - loV) / (hiV - loV) * 100).toFixed(2); };
  pts.push('0,' + yOf(startV));
  cums.forEach(function (c) { pts.push(c.x.toFixed(3) + ',' + yOf(c.v)); });

  var labelEvery = Math.max(1, Math.ceil(nWeeks / 16));
  var cols = 'grid-template-columns: repeat(' + nWeeks + ', minmax(0, 1fr))';

  var h = '';
  h += '<div class="rst-axis rst-axis-left"><span style="top:-6px">' + scaleMax + '</span><span style="top:' + (200 / 2 - 6) + 'px">' + (scaleMax / 2) + '</span><span style="bottom:-6px">0</span></div>';
  h += '<div class="rst-plot-col"><div class="rst-plot">';
  var sprints = state.showSprints ? state.sprints.filter(function (sp) { return addDays(sp.end, 1) > rangeStart && sp.start < rangeStart + span; }) : [];
  var sprintWidth = function (sp) {
    var l = parseFloat(pct(sp.start)), r = parseFloat(pct(addDays(sp.end, 1)));
    return { left: l.toFixed(2) + '%', width: Math.max(0.3, r - l).toFixed(2) + '%' };
  };
  sprints.forEach(function (sp, idx) {
    var g = sprintWidth(sp);
    h += '<div class="rst-sprint-band' + (idx % 2 ? ' rst-sprint-band-alt' : '') + '" style="left:' + g.left + ';width:' + g.width + '"></div>';
  });
  h += '<div class="rst-zone" style="left:' + pct(zoneStart) + '" title="Late zone: from ' + escapeHtml(fmtDate(zoneStart)) + '"></div>';
  h += '<div class="rst-bars" style="' + cols + '">';
  CHART_BUCKETS = [];
  weeks.forEach(function (w, idx) {
    var late = bucketEnd(idx) > zoneStart && w.adds > 0;
    var future = w.start > now;
    var periodLabel = weeksPerBucket > 1 ? fmtDate(w.start) + ' – ' + fmtDate(addDays(bucketEnd(idx), -1)) : 'Week of ' + fmtDate(w.start);
    CHART_BUCKETS.push({
      start: w.start,
      end: (idx === nWeeks - 1) ? Infinity : bucketEnd(idx),
      label: periodLabel
    });
    var selected = !!(state.sel && !state.sel.sprintId && !state.sel.kind && state.sel.start === w.start);
    var tip = [];
    var segs = '';
    TYPES.forEach(function (t) {
      var c = w.counts[t.k] || 0;
      if (!c) { return; }
      var dim = selected && state.sel.type && state.sel.type !== t.k;
      segs += '<span class="rst-seg-block' + (dim ? ' rst-seg-dim' : '') + '" data-t="' + t.k + '" style="height:' + (c * pxPer).toFixed(1) + 'px;background:' + t.color + '"></span>';
      tip.push(c + ' ' + t.label.toLowerCase() + (c > 1 ? 's' : ''));
    });
    var cls = 'rst-bar' + (late ? ' rst-bar-late' : '') + (future ? ' rst-bar-future' : '') + (selected ? ' rst-bar-selected' : '');
    if (w.adds > 0) {
      var tipText = periodLabel + ': ' + tip.join(', ') + ' assigned. Click to list them; click a colour to list only that type.';
      h += '<div class="rst-bar-cell"><button type="button" class="' + cls + ' rst-bar-btn" data-b="' + idx + '" aria-pressed="' + (selected ? 'true' : 'false') +
        '" title="' + escapeHtml(tipText) + '" aria-label="' + escapeHtml(tipText) + '">' + segs + '</button></div>';
    } else {
      h += '<div class="rst-bar-cell"><div class="' + cls + '" title="' + escapeHtml(periodLabel + ': nothing assigned') + '"></div></div>';
    }
  });
  h += '</div>';
  h += '<svg class="rst-line" viewBox="0 0 ' + nWeeks + ' 100" preserveAspectRatio="none" role="img" aria-label="Total items in scope over time">' +
    '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#2d3436" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"></polyline></svg>';

  /* Markers: release start, milestones, release end, today */
  var marks = [{ label: 'Release start', ts: rel.start, key: 'start' }];
  state.milestones.forEach(function (m) { marks.push({ label: m.name, ts: m.ts, key: 'm' + m.id }); });
  marks.push({ label: 'Release end', ts: rel.end, key: 'end' });
  if (now >= rangeStart && now <= rangeStart + span) { marks.push({ label: 'Today', ts: now, key: 'today' }); }
  marks.sort(function (a, b) { return a.ts - b.ts; });
  marks.forEach(function (m, idx) {
    var isCut = m.key === cutoff.key;
    var isToday = m.key === 'today';
    var p = parseFloat(pct(m.ts));
    var anchor = p > 85 ? 'transform:translateX(-100%);' : (p < 10 ? '' : 'transform:translateX(-50%);');
    var top = (idx % 2 === 0) ? -22 : -40;
    h += '<div class="rst-marker' + (isCut ? ' rst-marker-cut' : '') + (isToday ? ' rst-marker-today' : '') + '" style="left:' + pct(m.ts) + '"></div>';
    h += '<div class="rst-marker-label' + (isCut ? ' rst-marker-label-cut' : '') + (isToday ? ' rst-marker-label-today' : '') +
      '" style="left:' + pct(m.ts) + ';top:' + top + 'px;' + anchor + '">' + escapeHtml(m.label + ' · ' + fmtDate(m.ts)) + '</div>';
  });
  h += '</div>';

  if (removedReady()) {
    var rem = visibleRemoved();
    var rCounts = [];
    var rPre = 0;
    for (var ri = 0; ri < nWeeks; ri++) { rCounts.push({}); }
    var rMax = 1;
    rem.forEach(function (r) {
      if (r.ts < rangeStart) { rPre++; return; }
      var wi = 0;
      while (wi < nWeeks - 1 && r.ts >= bucketEnd(wi)) { wi++; }
      rCounts[wi][r.type] = (rCounts[wi][r.type] || 0) + 1;
      rCounts[wi].total = (rCounts[wi].total || 0) + 1;
      if (rCounts[wi].total > rMax) { rMax = rCounts[wi].total; }
    });
    var rScale = Math.max(5, Math.ceil(rMax / 5) * 5);
    h += '<div class="rst-tplot-head"><span class="rst-dot" style="background:' + REMOVED_COLOR + '"></span>Removed from the release' +
      (rem.length ? ' · scale 0–' + rScale : ' · none in this view') +
      (rPre ? ' · ' + rPre + ' removed before ' + escapeHtml(fmtDate(rangeStart)) : '') +
      (state.removedTruncated ? ' · search truncated' : '') + '</div>';
    if (rem.length) {
      h += '<div class="rst-tplot rst-rplot">';
      h += '<div class="rst-zone" style="left:' + pct(zoneStart) + '"></div>';
      marks.forEach(function (m) {
        h += '<div class="rst-marker' + (m.key === cutoff.key ? ' rst-marker-cut' : '') + (m.key === 'today' ? ' rst-marker-today' : '') + '" style="top:0;left:' + pct(m.ts) + '"></div>';
      });
      h += '<div class="rst-bars" style="' + cols + '">';
      weeks.forEach(function (w, idx) {
        var rc = rCounts[idx];
        if (!rc.total) { h += '<div class="rst-bar-cell"></div>'; return; }
        var selected = !!(state.sel && state.sel.kind === 'removed' && state.sel.start === w.start);
        var segs = '';
        var tip = [];
        TYPES.forEach(function (t) {
          var c = rc[t.k] || 0;
          if (!c) { return; }
          segs += '<span class="rst-seg-block rst-seg-removed" style="height:' + (c * 46 / rScale).toFixed(1) + 'px;background:' + t.color + '"></span>';
          tip.push(c + ' ' + t.label.toLowerCase() + (c > 1 ? 's' : ''));
        });
        var tipText = CHART_BUCKETS[idx].label + ': ' + tip.join(', ') + ' removed. Click to list them.';
        h += '<div class="rst-bar-cell"><button type="button" class="rst-bar rst-bar-btn rst-rbar' + (selected ? ' rst-bar-selected' : '') +
          '" data-rb="' + idx + '" aria-pressed="' + (selected ? 'true' : 'false') + '" title="' + escapeHtml(tipText) + '" aria-label="' + escapeHtml(tipText) + '">' + segs + '</button></div>';
      });
      h += '</div></div>';
    }
  } else if (state.showRemoved && state.removedStatus === 'loading') {
    h += '<div class="rst-tplot-head"><span class="rst-dot" style="background:' + REMOVED_COLOR + '"></span>Removed from the release · loading…</div>';
  } else if (state.showRemoved && state.removedStatus === 'error') {
    h += '<div class="rst-tplot-head rst-quality-err">Removed items could not be loaded: ' + escapeHtml(state.removedError) + '</div>';
  }

  if (testsReady()) {
    var tests = visibleTests();
    var tCounts = [];
    var tPre = 0;
    for (var ti = 0; ti < nWeeks; ti++) { tCounts.push(0); }
    tests.forEach(function (t) {
      if (t.ts < rangeStart) { tPre++; return; }
      var wi = 0;
      while (wi < nWeeks - 1 && t.ts >= bucketEnd(wi)) { wi++; }
      tCounts[wi]++;
    });
    var tMax = 1;
    tCounts.forEach(function (c) { if (c > tMax) { tMax = c; } });
    var tScale = Math.max(5, Math.ceil(tMax / 5) * 5);
    h += '<div class="rst-tplot-head"><span class="rst-dot" style="background:' + TEST_COLOR + '"></span>Tests created (covering release items) · scale 0–' + tScale +
      (tPre ? ' · ' + tPre + ' created before ' + escapeHtml(fmtDate(rangeStart)) : '') + '</div>';
    h += '<div class="rst-tplot">';
    sprints.forEach(function (sp, idx) {
      var g = sprintWidth(sp);
      h += '<div class="rst-sprint-band' + (idx % 2 ? ' rst-sprint-band-alt' : '') + '" style="left:' + g.left + ';width:' + g.width + '"></div>';
    });
    h += '<div class="rst-zone" style="left:' + pct(zoneStart) + '"></div>';
    marks.forEach(function (m) {
      h += '<div class="rst-marker' + (m.key === cutoff.key ? ' rst-marker-cut' : '') + (m.key === 'today' ? ' rst-marker-today' : '') + '" style="top:0;left:' + pct(m.ts) + '"></div>';
    });
    h += '<div class="rst-bars" style="' + cols + '">';
    weeks.forEach(function (w, idx) {
      var c = tCounts[idx];
      var selected = !!(state.sel && state.sel.kind === 'tests' && state.sel.start === w.start);
      var future = w.start > now;
      if (c > 0) {
        var tip = CHART_BUCKETS[idx].label + ': ' + c + ' test' + (c > 1 ? 's' : '') + ' created. Click to list them.';
        h += '<div class="rst-bar-cell"><button type="button" class="rst-bar rst-bar-btn rst-tbar' + (selected ? ' rst-bar-selected' : '') + (future ? ' rst-bar-future' : '') +
          '" data-tb="' + idx + '" aria-pressed="' + (selected ? 'true' : 'false') + '" title="' + escapeHtml(tip) + '" aria-label="' + escapeHtml(tip) + '">' +
          '<span class="rst-seg-block" style="height:' + (c * 64 / tScale).toFixed(1) + 'px;background:' + TEST_COLOR + '"></span></button></div>';
      } else {
        h += '<div class="rst-bar-cell"></div>';
      }
    });
    h += '</div></div>';
  }

  SPRINT_SELS = [];
  if (state.showSprints) {
    h += '<div class="rst-sprint-lane" aria-label="Sprints">';
    if (!sprints.length) {
      h += '<span class="rst-sprint-none">No sprints are defined for this release.</span>';
    }
    sprints.forEach(function (sp, idx) {
      var g = sprintWidth(sp);
      var endEx = addDays(sp.end, 1);
      var n = items.filter(function (it) { return it.ts >= sp.start && it.ts < endEx; }).length;
      var label = sp.name + ' (' + fmtDate(sp.start) + ' – ' + fmtDate(sp.end) + ')';
      SPRINT_SELS.push({ start: sp.start, end: endEx, label: label, sprintId: sp.id });
      var selected = !!(state.sel && state.sel.sprintId === sp.id);
      var tipText = label + ': ' + n + ' item' + (n === 1 ? '' : 's') + ' assigned during this sprint. Click to list them.';
      h += '<button type="button" class="rst-sprint' + (idx % 2 ? ' rst-sprint-alt' : '') + (selected ? ' rst-sprint-selected' : '') +
        '" data-s="' + idx + '" aria-pressed="' + (selected ? 'true' : 'false') + '" style="left:' + g.left + ';width:' + g.width +
        '" title="' + escapeHtml(tipText) + '" aria-label="' + escapeHtml(tipText) + '"><span>' + escapeHtml(sp.name) + '</span>' +
        (n ? '<span class="rst-sprint-count">' + n + '</span>' : '') + '</button>';
    });
    h += '</div>';
  }
  h += '<div class="rst-xlabels" style="' + cols + '">';
  weeks.forEach(function (w, idx) {
    h += '<span>' + (idx % labelEvery === 0 ? escapeHtml(fmtDate(w.start)) : '') + '</span>';
  });
  h += '</div>';
  var notes = [];
  if (weeksPerBucket > 1) { notes.push('Each bar covers ' + weeksPerBucket + ' weeks.'); }
  if (preStart) {
    notes.push(preStart + ' item' + (preStart === 1 ? ' was' : 's were') + ' assigned before ' + fmtDate(rangeStart) +
      ' (included in the total line; switch to Full timeline to see when).');
  } else if (full) {
    notes.push('Showing every assignment from the first one (' + fmtDateY(rangeStart) + ') to ' + fmtDateY(last) + '.');
  }
  if (afterEnd && !full) {
    notes.push(afterEnd + ' item' + (afterEnd === 1 ? ' was' : 's were') + ' assigned after the release end (counted in the last bar).');
  }
  h += '<div class="rst-baseline-note">' + escapeHtml(notes.join(' ')) + '</div>';
  h += '</div>';
  h += '<div class="rst-axis rst-axis-right"><span style="top:-6px">' + hiV + '</span><span style="bottom:-6px">' + loV + '</span></div>';
  el('rst-chart').innerHTML = esc.html(h);
}

function relText(ts, cutTs) {
  var d = Math.round((ts - cutTs) / DAY);
  if (d === 0) { return 'same day'; }
  return d > 0 ? '+' + d + ' d after' : Math.abs(d) + ' d before';
}

function riskOf(it, cutTs, zoneStart) {
  if (it.ts >= cutTs) { return { cls: 'rst-pill-after', label: 'After cutoff' }; }
  if (it.ts >= zoneStart) { return { cls: 'rst-pill-late', label: 'Late window' }; }
  return { cls: 'rst-pill-ontime', label: 'Planned' };
}

function prioClass(p) {
  var s = String(p || '').toLowerCase();
  if (HIGH_PRIORITY[s]) { return 'rst-prio-high'; }
  if (s === 'medium') { return 'rst-prio-med'; }
  return 'rst-prio-low';
}

function testRows() {
  var tests = visibleTests();
  if (state.tab === 'sel' && state.sel && state.sel.kind === 'tests') {
    tests = tests.filter(function (t) { return t.ts >= state.sel.start && t.ts < state.sel.end; });
  }
  return tests.slice().sort(function (a, b) { return b.ts - a.ts; });
}

function removedRows() {
  var rows = visibleRemoved();
  if (state.tab === 'sel' && state.sel && state.sel.kind === 'removed') {
    rows = rows.filter(function (r) { return r.ts >= state.sel.start && r.ts < state.sel.end; });
  }
  return rows.slice().sort(function (a, b) { return b.ts - a.ts; });
}

function showingRemoved() {
  return removedReady() && (state.tab === 'removed' || (state.tab === 'sel' && state.sel && state.sel.kind === 'removed'));
}

function renderRemovedTable(cutTs, zoneStart) {
  var rows = removedRows();
  var strip = '';
  if (state.tab === 'sel') {
    strip = '<div class="rst-filter-strip"><span>Removed ' + escapeHtml(state.sel.label.split('Week of ').join('in the week of ')) +
      ' · ' + rows.length + ' item' + (rows.length === 1 ? '' : 's') + '</span>' +
      '<button type="button" class="rst-btn" id="rst-clear-sel">Clear selection</button></div>';
  }
  if (!rows.length) {
    el('rst-table').innerHTML = esc.html(strip + '<div class="rst-empty">No items of the selected types were removed from this release' + (state.tab === 'sel' ? ' in this period.' : '.') + '</div>');
    return;
  }
  var h = strip + '<table class="rst-table"><thead><tr><th>ID</th><th>Type</th><th>Name</th><th>Removed on</th><th>Vs. cutoff</th><th>Removed by</th><th>Moved to</th><th>In release since</th><th>Phase</th><th>Priority</th><th>When</th></tr></thead><tbody>';
  rows.slice(0, MAX_ROWS).forEach(function (r) {
    var t = TYPE_BY[r.type];
    var when = r.ts >= cutTs ? { cls: 'rst-pill-after', label: 'After cutoff' } : (r.ts >= zoneStart ? { cls: 'rst-pill-late', label: 'Late window' } : { cls: 'rst-pill-ontime', label: 'Before window' });
    h += '<tr>' +
      '<td class="rst-nowrap"><a href="' + escapeHtml(navUrl(r.id)) + '" target="_blank" rel="noopener">#' + escapeHtml(r.id) + '</a></td>' +
      '<td class="rst-nowrap"><span class="rst-dot" style="background:' + t.color + ';margin-right:6px;vertical-align:-1px"></span>' + escapeHtml(t.label) + '</td>' +
      '<td>' + escapeHtml(r.name) + '</td>' +
      '<td class="rst-nowrap">' + escapeHtml(fmtDateY(r.ts)) + '</td>' +
      '<td class="rst-nowrap rst-muted">' + escapeHtml(relText(r.ts, cutTs)) + '</td>' +
      '<td class="rst-nowrap">' + escapeHtml(r.by) + '</td>' +
      '<td class="rst-nowrap">' + escapeHtml(r.to) + (r.now !== r.to ? '<div class="rst-muted rst-cover-more">now: ' + escapeHtml(r.now) + '</div>' : '') + '</td>' +
      '<td class="rst-nowrap rst-muted">' + (r.joinedTs != null ? escapeHtml(fmtDateY(r.joinedTs)) : '–') + '</td>' +
      '<td class="rst-nowrap">' + escapeHtml(r.phase) + '</td>' +
      '<td>' + (r.priority ? '<span class="rst-pill ' + prioClass(r.priority) + '">' + escapeHtml(r.priority) + '</span>' : '') + '</td>' +
      '<td><span class="rst-pill ' + when.cls + '">' + escapeHtml(when.label) + '</span></td>' +
      '</tr>';
  });
  h += '</tbody></table>';
  if (rows.length > MAX_ROWS) {
    h += '<div class="rst-empty">Showing the ' + MAX_ROWS + ' most recent of ' + rows.length + ' removed items. Export CSV for the full list.</div>';
  }
  el('rst-table').innerHTML = esc.html(h);
}

function showingTests() {
  return testsReady() && (state.tab === 'tests' || (state.tab === 'sel' && state.sel && state.sel.kind === 'tests'));
}

function renderTestTable(cutTs, zoneStart) {
  var rows = testRows();
  var strip = '';
  if (state.tab === 'sel') {
    strip = '<div class="rst-filter-strip"><span>Tests created ' + escapeHtml(state.sel.label.split('Week of ').join('in the week of ')) +
      ' · ' + rows.length + ' test' + (rows.length === 1 ? '' : 's') + '</span>' +
      '<button type="button" class="rst-btn" id="rst-clear-sel">Clear selection</button></div>';
  }
  if (!rows.length) {
    el('rst-table').innerHTML = esc.html(strip + '<div class="rst-empty">No tests cover the selected release items' + (state.tab === 'sel' ? ' in this period.' : '.') + '</div>');
    return;
  }
  var nameById = {};
  state.items.forEach(function (it) { nameById[it.id] = it; });
  var h = strip + '<table class="rst-table"><thead><tr><th>ID</th><th>Type</th><th>Name</th><th>Created on</th><th>Vs. cutoff</th><th>Created by</th><th>Covers (release items)</th><th>When</th></tr></thead><tbody>';
  rows.slice(0, MAX_ROWS).forEach(function (t) {
    var covers = Object.keys(t.covers);
    covers.sort(function (x, y) {
      var a = nameById[x], b = nameById[y];
      return TYPES.indexOf(a ? TYPE_BY[a.type] : null) - TYPES.indexOf(b ? TYPE_BY[b.type] : null);
    });
    var links = covers.slice(0, 3).map(function (iid) {
      var it = nameById[iid];
      var ty = it ? TYPE_BY[it.type] : null;
      return '<div class="rst-cover">' +
        '<span class="rst-cover-type"><span class="rst-dot" style="background:' + (ty ? ty.color : '#b2bec3') + '"></span>' + escapeHtml(ty ? ty.label : 'Item') + '</span>' +
        '<a href="' + escapeHtml(navUrl(iid)) + '" target="_blank" rel="noopener">#' + escapeHtml(iid) + '</a>' +
        '<span class="rst-cover-name" title="' + escapeHtml(it ? it.name : '') + '">' + escapeHtml(it ? it.name : '') + '</span></div>';
    }).join('') + (covers.length > 3 ? '<div class="rst-muted rst-cover-more">+' + (covers.length - 3) + ' more</div>' : '');
    var when = t.ts >= cutTs ? { cls: 'rst-pill-after', label: 'After cutoff' } : (t.ts >= zoneStart ? { cls: 'rst-pill-late', label: 'Late window' } : { cls: 'rst-pill-ontime', label: 'Before window' });
    h += '<tr>' +
      '<td class="rst-nowrap"><a href="' + escapeHtml(navUrlTest(t.id)) + '" target="_blank" rel="noopener">#' + escapeHtml(t.id) + '</a></td>' +
      '<td class="rst-nowrap"><span class="rst-dot" style="background:' + TEST_COLOR + ';margin-right:6px;vertical-align:-1px"></span>' + escapeHtml(testTypeLabel(t.subtype)) + '</td>' +
      '<td>' + escapeHtml(t.name) + '</td>' +
      '<td class="rst-nowrap">' + escapeHtml(fmtDateY(t.ts)) + '</td>' +
      '<td class="rst-nowrap rst-muted">' + escapeHtml(relText(t.ts, cutTs)) + '</td>' +
      '<td class="rst-nowrap">' + escapeHtml(t.by) + '</td>' +
      '<td class="rst-covers">' + (covers.length ? links : '<span class="rst-muted">–</span>') + '</td>' +
      '<td><span class="rst-pill ' + when.cls + '">' + escapeHtml(when.label) + '</span></td>' +
      '</tr>';
  });
  h += '</tbody></table>';
  if (rows.length > MAX_ROWS) {
    h += '<div class="rst-empty">Showing the ' + MAX_ROWS + ' most recent of ' + rows.length + ' tests. Export CSV for the full list.</div>';
  }
  el('rst-table').innerHTML = esc.html(h);
}

function selectionRows(items) {
  var sel = state.sel;
  return items.filter(function (it) {
    return it.ts >= sel.start && it.ts < sel.end && (!sel.type || it.type === sel.type);
  });
}

function tableRows(items, lateAll) {
  if (state.tab === 'sel' && state.sel) { return selectionRows(items).sort(function (a, b) { return b.ts - a.ts; }); }
  var src = state.tab === 'late' ? lateAll : items;
  return src.slice().sort(function (a, b) { return b.ts - a.ts; });
}

function renderTable(items, lateAll, cutTs, zoneStart) {
  var tabs = [
    { k: 'late', label: 'Late additions (' + lateAll.length + ')' },
    { k: 'all', label: 'All items (' + items.length + ')' }
  ];
  if (removedReady()) {
    tabs.push({ k: 'removed', label: 'Removed (' + visibleRemoved().length + ')' });
  }
  if (testsReady()) {
    tabs.push({ k: 'tests', label: 'Tests (' + visibleTests().length + ')' });
  }
  if (state.sel) {
    var selCount = state.sel.kind === 'tests' ? (testsReady() ? testRows().length : 0) :
      (state.sel.kind === 'removed' ? visibleRemoved().filter(function (r) { return r.ts >= state.sel.start && r.ts < state.sel.end; }).length : selectionRows(items).length);
    if (state.sel.kind === 'tests' && state.tab !== 'sel') {
      selCount = visibleTests().filter(function (t) { return t.ts >= state.sel.start && t.ts < state.sel.end; }).length;
    }
    tabs.push({ k: 'sel', label: 'Selected period (' + selCount + ')' });
  }
  var th = '';
  tabs.forEach(function (t) {
    th += '<button type="button" role="tab" class="rst-tab" data-tab="' + t.k + '" tabindex="' + (state.tab === t.k ? '0' : '-1') + '" aria-selected="' + (state.tab === t.k ? 'true' : 'false') + '">' + escapeHtml(t.label) + '</button>';
  });
  el('rst-tabs').innerHTML = esc.html(th);

  if (showingRemoved()) { renderRemovedTable(cutTs, zoneStart); return; }
  if (state.tab === 'removed' || (state.tab === 'sel' && state.sel && state.sel.kind === 'removed')) {
    el('rst-table').innerHTML = '<div class="rst-empty">Removed items are loading…</div>';
    return;
  }
  if (showingTests()) { renderTestTable(cutTs, zoneStart); return; }
  if (state.tab === 'tests' || (state.tab === 'sel' && state.sel && state.sel.kind === 'tests')) {
    el('rst-table').innerHTML = '<div class="rst-empty">Covering tests are loading…</div>';
    return;
  }
  var rows = tableRows(items, lateAll);
  var strip = '';
  if (state.tab === 'sel' && state.sel) {
    var typeTxt = state.sel.type ? ' · ' + TYPE_BY[state.sel.type].label + ' only' : '';
    strip = '<div class="rst-filter-strip"><span>Assigned ' + escapeHtml((state.sel.sprintId ? 'during ' + state.sel.label : state.sel.label.split('Week of ').join('in the week of ')) + typeTxt) +
      ' · ' + rows.length + ' item' + (rows.length === 1 ? '' : 's') + '</span>' +
      '<button type="button" class="rst-btn" id="rst-clear-sel">Clear selection</button></div>';
  }
  if (!rows.length) {
    var emptyMsg = state.tab === 'late' ? 'No items joined in the late window.' : (state.tab === 'sel' ? 'No items of the selected types in this period.' : 'No items of the selected types in this release.');
    el('rst-table').innerHTML = esc.html(strip + '<div class="rst-empty">' + emptyMsg + '</div>');
    return;
  }
  var h = strip + '<table class="rst-table"><thead><tr>' +
    '<th>ID</th><th>Type</th><th>Name</th><th>Assigned on</th><th>Vs. cutoff</th><th>Assigned by</th><th>Moved from</th>' + (state.showSprints ? '<th>Sprint</th>' : '') + (testsReady() ? '<th>Tests</th>' : '') + '<th>Phase</th><th>Priority</th><th>Risk</th>' +
    '</tr></thead><tbody>';
  rows.slice(0, MAX_ROWS).forEach(function (it) {
    var t = TYPE_BY[it.type];
    var risk = riskOf(it, cutTs, zoneStart);
    var approx = it.source !== 'history';
    h += '<tr>' +
      '<td class="rst-nowrap"><a href="' + escapeHtml(navUrl(it.id)) + '" target="_blank" rel="noopener">#' + escapeHtml(it.id) + '</a></td>' +
      '<td class="rst-nowrap"><span class="rst-dot" style="background:' + t.color + ';margin-right:6px;vertical-align:-1px"></span>' + escapeHtml(t.label) + '</td>' +
      '<td>' + escapeHtml(it.name) + '</td>' +
      '<td class="rst-nowrap">' + (approx ? '<span class="rst-approx" title="No Release change in history; creation date used">≈ </span>' : '') + escapeHtml(fmtDateY(it.ts)) + '</td>' +
      '<td class="rst-nowrap rst-muted">' + escapeHtml(relText(it.ts, cutTs)) + '</td>' +
      '<td class="rst-nowrap">' + escapeHtml(it.by) + '</td>' +
      '<td class="rst-muted">' + escapeHtml(it.from || (approx ? '–' : '')) + '</td>' +
      (state.showSprints ? '<td class="rst-nowrap">' + escapeHtml(it.sprint || '–') + '</td>' : '') +
      (testsReady() ? '<td class="rst-nowrap">' + (it.tests ? '<span class="rst-pill rst-pill-tests">' + it.tests + '</span>' :
        (it.type === 'epic' ? '<span class="rst-muted">–</span>' : '<span class="rst-pill rst-pill-notests" title="No test covers this item">0</span>')) + '</td>' : '') +
      '<td class="rst-nowrap">' + escapeHtml(it.phase) + '</td>' +
      '<td>' + (it.priority ? '<span class="rst-pill ' + prioClass(it.priority) + '">' + escapeHtml(it.priority) + '</span>' : '') + '</td>' +
      '<td><span class="rst-pill ' + risk.cls + '">' + escapeHtml(risk.label) + '</span></td>' +
      '</tr>';
  });
  h += '</tbody></table>';
  if (rows.length > MAX_ROWS) {
    h += '<div class="rst-empty">Showing the ' + MAX_ROWS + ' most recent of ' + rows.length + ' items. Export CSV for the full list.</div>';
  }
  el('rst-table').innerHTML = esc.html(h);
}

/* ── CSV export (formula-injection safe) ─────────────────────────── */

function csvCell(v) {
  var s = String(v == null ? '' : v);
  var first = s.charAt(0);
  if (first === '=' || first === '+' || first === '-' || first === '@' || first === '\t' || first === '\r') { s = SQ + s; }
  return DQ + s.split(DQ).join(DQ + DQ) + DQ;
}

function exportCsv() {
  if (!state.release) { return; }
  var cutoff = currentCutoff();
  var zoneStart = cutoff.ts - state.win * DAY;
  var items = state.items.filter(function (it) { return state.types[it.type]; });
  var lateAll = items.filter(function (it) { return it.ts >= zoneStart; });
  if (showingRemoved()) {
    var rl = [['ID', 'Type', 'Name', 'Removed on', 'Days vs cutoff', 'Removed by', 'Moved to', 'Now in', 'In release since', 'Phase', 'Priority'].map(csvCell).join(',')];
    var isoOf = function (ts) {
      if (ts == null) { return ''; }
      var d = new Date(ts);
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    };
    removedRows().forEach(function (r) {
      rl.push([r.id, TYPE_BY[r.type].label, r.name, isoOf(r.ts), Math.round((r.ts - cutoff.ts) / DAY), r.by, r.to, r.now, isoOf(r.joinedTs), r.phase, r.priority].map(csvCell).join(','));
    });
    downloadCsv(rl, 'removed');
    return;
  }
  if (showingTests()) {
    var tl = [['ID', 'Test type', 'Name', 'Created on', 'Days vs cutoff', 'Created by', 'Covers (release items)'].map(csvCell).join(',')];
    testRows().forEach(function (t) {
      var td = new Date(t.ts);
      var tiso = td.getFullYear() + '-' + ('0' + (td.getMonth() + 1)).slice(-2) + '-' + ('0' + td.getDate()).slice(-2);
      tl.push([t.id, testTypeLabel(t.subtype), t.name, tiso, Math.round((t.ts - cutoff.ts) / DAY), t.by, Object.keys(t.covers).map(function (iid) {
        var ci = null;
        state.items.forEach(function (x) { if (x.id === iid) { ci = x; } });
        return ci ? TYPE_BY[ci.type].label + ' #' + iid + ' ' + ci.name : '#' + iid;
      }).join('; ')].map(csvCell).join(','));
    });
    downloadCsv(tl, 'tests');
    return;
  }
  var rows = tableRows(items, lateAll);
  var lines = [['ID', 'Type', 'Name', 'Assigned on', 'Date source', 'Days vs cutoff', 'Assigned by', 'Moved from', 'Sprint', 'Covering tests', 'Phase', 'Priority', 'Risk'].map(csvCell).join(',')];
  rows.forEach(function (it) {
    var d = new Date(it.ts);
    var iso = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    lines.push([
      it.id, TYPE_BY[it.type].label, it.name, iso, it.source === 'history' ? 'history' : 'creation date',
      Math.round((it.ts - cutoff.ts) / DAY), it.by, it.from, it.sprint, (state.testsStatus === 'ok' ? it.tests : ''), it.phase, it.priority, riskOf(it, cutoff.ts, zoneStart).label
    ].map(csvCell).join(','));
  });
  downloadCsv(lines, state.tab);
}

function downloadCsv(lines, suffix) {
  var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  var safeName = String(state.release.name || 'release').split(' ').join('_').split('/').join('_');
  a.href = URL.createObjectURL(blob);
  a.download = 'scope-timeline_' + safeName + '_' + suffix + '.csv';
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.parentNode.removeChild(a); }, 0);
}

/* ── Title bar: name, Version, Open in new tab ───────────────────── */

var PLUGIN_TITLE = 'Scope Timeline';

function isEmbedded() {
  try { return window.top !== window; } catch (e) { return true; }
}

function loadVersion(done) {
  if (VERSION.tried) { done(); return; }
  VERSION.tried = true;
  fetch('version.json', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { VERSION.info = (j && j.version) ? j : null; done(); })
    .catch(function () { VERSION.info = null; done(); });
}

function renderVersion() {
  var info = VERSION.info;
  el('sdp-version-name').textContent = info ? (info.name || PLUGIN_TITLE) : '';
  el('sdp-version-value').textContent = info ? String(info.version) + (info.buildNumber ? ' (build ' + info.buildNumber + ')' : '') : '';
  el('sdp-version-date').textContent = info ? String(info.buildDate || '') : '';
  el('sdp-version-list').hidden = !info;
  el('sdp-version-unavailable').hidden = !!info;
}

function initVersion() {
  var btn = el('sdp-version-btn');
  var pop = el('sdp-version-pop');
  if (!btn || !pop) { return; }
  function close(returnFocus) {
    if (pop.hidden) { return; }
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) { btn.focus(); }
  }
  function open() {
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    loadVersion(renderVersion);
    renderVersion();
    pop.focus();
  }
  btn.addEventListener('click', function () { if (pop.hidden) { open(); } else { close(true); } });
  document.addEventListener('keydown', function (e) {
    if (!pop.hidden && (e.key === 'Escape' || e.key === 'Esc')) { e.preventDefault(); close(true); }
  });
  document.addEventListener('mousedown', function (e) {
    if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) { close(false); }
  });
}

/* Opens this page with the launch query, without the session token (the new tab uses the browser session). */
function openInNewTab() {
  try {
    var qs = new URLSearchParams(LAUNCH_SEARCH);
    qs.delete('xsrf_token');
    var rest = qs.toString();
    window.open(window.location.origin + window.location.pathname + (rest ? '?' + rest : ''), '_blank', 'noopener,noreferrer');
  } catch (e) {
    showBanner('error', '<span>Could not open a new tab.</span>');
  }
}

function initNewTab() {
  var b = el('sdp-newtab-btn');
  if (!b || !isEmbedded()) { return; }
  b.hidden = false;
  b.addEventListener('click', openInNewTab);
}

/* Version / new-tab proxies in the host title bar, left of the close X; they click the in-frame buttons. */
function addHostButtons(bar, titleEl) {
  var hd, ids = ['sdp-newtab-btn', 'sdp-version-btn'], i, src, p, svg, st, cs;
  if (!bar || bar.querySelector('.sdp-host-btns')) { return; }
  hd = bar.ownerDocument;
  cs = hd.createElement('div');
  cs.className = 'sdp-host-btns';
  cs.style.cssText = 'position:absolute;top:0;right:56px;height:100%;display:flex;align-items:center;gap:4px;z-index:2';
  for (i = 0; i < ids.length; i++) {
    src = el(ids[i]);
    if (!src) { continue; }
    p = hd.createElement('button');
    p.type = 'button';
    p.title = src.getAttribute('title') || '';
    p.setAttribute('aria-label', p.title);
    p.style.cssText = 'width:28px;height:28px;padding:0;border:0;background:transparent;color:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;border-radius:4px';
    svg = src.querySelector('svg');
    if (svg) {
      st = hd.importNode(svg, true);
      st.setAttribute('width', '18');
      st.setAttribute('height', '18');
      st.style.cssText = 'fill:none;stroke:currentColor;stroke-width:1.25;stroke-linecap:round;stroke-linejoin:round';
      p.appendChild(st);
    }
    p.addEventListener('click', (function (s) { return function () { s.click(); }; })(src));
    cs.appendChild(p);
  }
  bar.style.position = 'relative';
  bar.appendChild(cs);
}

/* Sidebar / new tab / unknown host: our own bar carries the name and shows the two source buttons inline. */
function showFallbackBar(pluginTitle) {
  var bar = el('sdp-titlebar');
  if (!bar) { return; }
  el('sdp-titlebar-name').textContent = pluginTitle;
  bar.hidden = false;
  bar.appendChild(el('sdp-newtab-btn'));
  bar.appendChild(el('sdp-version-btn'));
  el('sdp-newtab-btn').hidden = !isEmbedded();
}

/* The host dialog leaves its title bar empty: show the plugin name there (same-origin, best effort). */
function initHostTitle(pluginTitle) {
  var fe, dlg, t;
  if (!isEmbedded()) { showFallbackBar(pluginTitle); return; }
  try {
    fe = window.frameElement;
    dlg = fe && fe.closest ? fe.closest('external-action-dialog') : null;
    t = dlg ? dlg.querySelector('.title-bar__title') : null;
    if (!t) { showFallbackBar(pluginTitle); return; }
    if (!t.textContent.trim()) { t.textContent = pluginTitle; }
    document.body.className += ' sdp-host-title';
    addHostButtons(dlg.querySelector('.title-bar'), t);
  } catch (e) { showFallbackBar(pluginTitle); }
}

/* ── Events & bootstrap ──────────────────────────────────────────── */

function clearSelection() {
  state.sel = null;
  if (state.tab === 'sel') { state.tab = state.prevTab || 'late'; }
  render();
}

function bindEvents() {
  el('rst-reload').addEventListener('click', function () { reloadAll(); });
  el('rst-release').addEventListener('change', function (e) {
    if (e.target.value) { loadRelease(e.target.value); }
  });
  el('rst-cutoff').addEventListener('change', function (e) {
    state.cutoffKey = e.target.value;
    if (state.release) { store('cutoff-' + state.release.id, state.cutoffKey); }
    render();
  });
  el('rst-win').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-win]');
    if (!b) { return; }
    state.win = parseInt(b.getAttribute('data-win'), 10);
    store('win', String(state.win));
    render();
  });
  el('rst-removed').addEventListener('change', function (e) {
    state.showRemoved = !!e.target.checked;
    store('removed', state.showRemoved ? '1' : '0');
    if (!state.showRemoved) {
      if (state.sel && state.sel.kind === 'removed') { state.sel = null; }
      if (state.tab === 'removed' || (state.tab === 'sel' && !state.sel)) { state.tab = state.prevTab || 'late'; }
      render();
      return;
    }
    render();
    if (state.release && state.removedStatus !== 'ok' && state.removedStatus !== 'loading') { loadRemoved(state.runId); }
  });
  el('rst-tests').addEventListener('change', function (e) {
    state.showTests = !!e.target.checked;
    store('tests', state.showTests ? '1' : '0');
    if (!state.showTests) {
      if (state.sel && state.sel.kind === 'tests') { state.sel = null; }
      if (state.tab === 'tests' || state.tab === 'sel') { state.tab = (state.tab === 'sel' && state.sel) ? 'sel' : (state.prevTab || 'late'); }
      render();
      return;
    }
    render();
    if (state.release && state.testsStatus !== 'ok' && state.testsStatus !== 'loading') { loadTests(state.runId); }
  });
  el('rst-sprints').addEventListener('change', function (e) {
    state.showSprints = !!e.target.checked;
    store('sprints', state.showSprints ? '1' : '0');
    if (!state.showSprints && state.sel && state.sel.sprintId) { clearSelection(); return; }
    render();
  });
  el('rst-range').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-range]');
    if (!b) { return; }
    state.range = b.getAttribute('data-range');
    state.sel = null;
    if (state.tab === 'sel') { state.tab = state.prevTab || 'late'; }
    store('range', state.range);
    render();
  });
  el('rst-chart').addEventListener('click', function (e) {
    var rBtn = e.target.closest('button[data-rb]');
    if (rBtn) {
      var rb = CHART_BUCKETS[parseInt(rBtn.getAttribute('data-rb'), 10)];
      if (!rb) { return; }
      if (state.sel && state.sel.kind === 'removed' && state.sel.start === rb.start) { clearSelection(); return; }
      if (state.tab !== 'sel') { state.prevTab = state.tab; }
      state.sel = { kind: 'removed', start: rb.start, end: rb.end, type: '', label: rb.label };
      state.tab = 'sel';
      render();
      var rCard = document.querySelector('.rst-table-card');
      if (rCard && rCard.scrollIntoView) { rCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      return;
    }
    var tBtn = e.target.closest('button[data-tb]');
    if (tBtn) {
      var tb = CHART_BUCKETS[parseInt(tBtn.getAttribute('data-tb'), 10)];
      if (!tb) { return; }
      if (state.sel && state.sel.kind === 'tests' && state.sel.start === tb.start) { clearSelection(); return; }
      if (state.tab !== 'sel') { state.prevTab = state.tab; }
      state.sel = { kind: 'tests', start: tb.start, end: tb.end, type: '', label: tb.label };
      state.tab = 'sel';
      render();
      var tCard = document.querySelector('.rst-table-card');
      if (tCard && tCard.scrollIntoView) { tCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      return;
    }
    var spBtn = e.target.closest('button[data-s]');
    if (spBtn) {
      var spSel = SPRINT_SELS[parseInt(spBtn.getAttribute('data-s'), 10)];
      if (!spSel) { return; }
      if (state.sel && state.sel.sprintId === spSel.sprintId) { clearSelection(); return; }
      if (state.tab !== 'sel') { state.prevTab = state.tab; }
      state.sel = { start: spSel.start, end: spSel.end, type: '', label: spSel.label, sprintId: spSel.sprintId };
      state.tab = 'sel';
      render();
      var spCard = document.querySelector('.rst-table-card');
      if (spCard && spCard.scrollIntoView) { spCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
      return;
    }
    var b = e.target.closest('button[data-b]');
    if (!b) { return; }
    var bucket = CHART_BUCKETS[parseInt(b.getAttribute('data-b'), 10)];
    if (!bucket) { return; }
    var seg = e.target.closest('[data-t]');
    var type = seg ? seg.getAttribute('data-t') : '';
    if (state.sel && !state.sel.sprintId && !state.sel.kind && state.sel.start === bucket.start && state.sel.type === type) {
      clearSelection();
      return;
    }
    if (state.tab !== 'sel') { state.prevTab = state.tab; }
    state.sel = { start: bucket.start, end: bucket.end, type: type, label: bucket.label };
    state.tab = 'sel';
    render();
    var card = document.querySelector('.rst-table-card');
    if (card && card.scrollIntoView) { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  });
  el('rst-table').addEventListener('click', function (e) {
    if (e.target.closest('#rst-clear-sel')) { clearSelection(); }
  });
  el('rst-types').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-type]');
    if (!b) { return; }
    var k = b.getAttribute('data-type');
    state.types[k] = !state.types[k];
    render();
  });
  el('rst-tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tab]');
    if (!b) { return; }
    state.tab = b.getAttribute('data-tab');
    if (state.tab !== 'sel') { state.prevTab = state.tab; }
    render();
  });
  el('rst-tabs').addEventListener('keydown', function (e) {
    var all = Array.prototype.slice.call(el('rst-tabs').querySelectorAll('button[data-tab]'));
    var cur = all.indexOf(document.activeElement);
    var next = -1;
    if (cur < 0) { return; }
    if (e.key === 'ArrowRight') { next = (cur + 1) % all.length; }
    else if (e.key === 'ArrowLeft') { next = (cur + all.length - 1) % all.length; }
    else if (e.key === 'Home') { next = 0; }
    else if (e.key === 'End') { next = all.length - 1; }
    if (next < 0) { return; }
    e.preventDefault();
    state.tab = all[next].getAttribute('data-tab');
    if (state.tab !== 'sel') { state.prevTab = state.tab; }
    render();
    var focusBtn = el('rst-tabs').querySelector('button[data-tab="' + state.tab + '"]');
    if (focusBtn) { focusBtn.focus(); }
  });
  el('rst-export').addEventListener('click', exportCsv);
}

async function init() {
  SHARED_SPACE = numericParam(param('shared_space'));
  WORKSPACE = numericParam(param('workspace'));
  cacheXsrfAndStrip();
  NAV_ORIGIN = resolveNavOrigin(param('octane_url'));
  initNewTab();
  initHostTitle(PLUGIN_TITLE);
  initVersion();
  var ids = (param('entity_ids') || '').split(',').map(numericParam).filter(Boolean);
  var releaseId = ids[0] || numericParam(param('context_release')) || numericParam(recall('release'));
  var savedWin = parseInt(recall('win'), 10);
  if (WINDOWS.indexOf(savedWin) >= 0) { state.win = savedWin; }
  if (recall('sprints') === '0') { state.showSprints = false; }
  if (recall('tests') === '1') { state.showTests = true; }
  if (recall('removed') === '0') { state.showRemoved = false; }
  el('rst-removed').checked = state.showRemoved;
  el('rst-tests').checked = state.showTests;
  el('rst-sprints').checked = state.showSprints;
  var savedRange = recall('range');
  if (savedRange === 'release' || savedRange === 'full') { state.range = savedRange; }

  bindEvents();
  renderControls();

  if (!SHARED_SPACE || !WORKSPACE) {
    showBanner('error', '<span><strong>Missing workspace context.</strong> Open this action from a release in Core SDP.</span>');
    return;
  }
  BASE_API = '/api/shared_spaces/' + SHARED_SPACE + '/workspaces/' + WORKSPACE;

  try {
    showProgress('Loading releases…', 0.02);
    await loadReleases(releaseId);
  } catch (err) {
    hideProgress();
    showBanner('error', '<span><strong>Could not load releases.</strong> ' + escapeHtml(errorText(err)) + '</span>');
    return;
  }
  if (releaseId) {
    loadRelease(releaseId);
  } else {
    hideProgress();
    showBanner('ok', '<span>Select a release to see when its items were assigned.</span>');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
