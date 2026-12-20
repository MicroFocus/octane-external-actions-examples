/* ============================================================
   Release Overview Sidebar Plugin
   ES5-compatible style throughout (no template literals, no
   quote-containing regex literals, no Set literals) — see §48.
   ============================================================ */

/* ---------- §27 utility functions ---------- */

function get(paramName) {
  var params = new URLSearchParams(window.location.search);
  return params.get(paramName) || '';
}

var LAUNCH_SEARCH = window.location.search;
var XSRF_CACHE = null;

function getCookieValue(name) {
  var pairs = document.cookie.split('; ');
  for (var i = 0; i < pairs.length; i++) {
    var eq = pairs[i].indexOf('=');
    if (eq > 0 && pairs[i].slice(0, eq) === name) {
      try { return decodeURIComponent(pairs[i].slice(eq + 1)); } catch (e) { return ''; }
    }
  }
  return '';
}

// The token is read once from the launch URL, kept in memory, and removed from the address bar
// (initializePlugin). After that the cookie is the fallback.
function getXsrfToken() {
  if (XSRF_CACHE === null) {
    XSRF_CACHE = get('xsrf_token') || getCookieValue('OCTANE_XSRF_TOKEN') || '';
  }
  return XSRF_CACHE;
}

function stripTokenFromUrl() {
  try {
    var params = new URLSearchParams(window.location.search);
    if (params.has('xsrf_token')) {
      params.delete('xsrf_token');
      var qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
    }
  } catch (e) { /* keep going: the token only stays visible in the address bar */ }
}

function escapeHtml(str) {
  if (str == null) return '';
  str = String(str);
  str = str.split('&').join('&amp;');
  str = str.split('<').join('&lt;');
  str = str.split('>').join('&gt;');
  str = str.split('"').join('&quot;');
  str = str.split("'").join('&#039;');
  return str;
}

async function fetchWithRetry(url, options, maxRetries) {
  options = options || {};
  maxRetries = maxRetries || 3;
  var lastError;

  for (var attempt = 0; attempt < maxRetries; attempt++) {
    var response;
    try {
      var headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'XSRF-HEADER': getXsrfToken()
      };
      var extraHeaders = options.headers || {};
      Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
      var fetchOpts = { credentials: 'include', method: options.method || 'GET', headers: headers };
      if (options.body) { fetchOpts.body = options.body; }
      response = await fetch(url, fetchOpts);
    } catch (netErr) {
      lastError = netErr;
      if (attempt < maxRetries - 1) {
        await new Promise(function (r) { setTimeout(r, Math.pow(2, attempt) * 100); });
        continue;
      }
      throw netErr;
    }

    if (response.ok) { return response.json(); }

    var errBody = {};
    try { errBody = await response.json(); } catch (e) {}
    var desc = errBody.description || errBody.message || '';
    var errMsg = 'HTTP ' + response.status + (desc ? ': ' + desc : '');

    if (response.status === 429 || response.status >= 500) {
      lastError = new Error(errMsg);
      await new Promise(function (r) { setTimeout(r, Math.pow(2, attempt) * 100); });
      continue;
    }
    throw new Error(errMsg);
  }
  throw lastError || new Error('Failed after ' + maxRetries + ' retries: ' + url);
}

async function fastFetch(url) {
  try {
    var response = await fetch(url, {
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'XSRF-HEADER': getXsrfToken()
      }
    });
    if (!response.ok) { return { data: [] }; }
    return response.json();
  } catch (e) {
    return { data: [] };
  }
}

function showLoading(bool) {
  var loadingEl = document.getElementById('loading-container');
  var mainEl = document.getElementById('main-content');
  if (bool) {
    if (loadingEl) loadingEl.style.display = 'flex';
    if (mainEl) mainEl.style.display = 'none';
  } else {
    if (loadingEl) loadingEl.style.display = 'none';
    if (mainEl) mainEl.style.display = 'block';
  }
}

function updateLoadingStatus(msg) {
  var el = document.getElementById('loading-status');
  if (el) el.textContent = msg;
}

function showError(msg) {
  var el = document.getElementById('error-banner');
  if (el) { el.textContent = msg; el.style.display = 'block'; }
}

function hideError() {
  var el = document.getElementById('error-banner');
  if (el) { el.style.display = 'none'; }
}

/* ---------- §28 entity navigation deep links ---------- */

var NAV_TYPE_MAP = {
  'epic': 'work_item', 'feature': 'work_item', 'story': 'work_item',
  'user_story': 'work_item', 'quality_story': 'work_item', 'defect': 'work_item',
  'automated_test': 'test', 'manual_test': 'test', 'test_manual': 'test',
  'gherkin_test': 'test', 'test_suite': 'test', 'bdd_scenario': 'test',
  'model_based_test': 'test',
  'manual_run': 'run', 'gherkin_auto_run': 'run', 'suite_run': 'run', 'automated_run': 'run',
  'run_manual': 'run', 'run_suite': 'run', 'run_automated': 'run', 'run_gherkin_auto': 'run',
  'requirement_document': 'requirement', 'requirement_folder': 'requirement',
  'requirement_root': 'requirement',
  'release': 'release', 'sprint': 'sprint'
};

function buildEntityNavUrl(subtype, entityId) {
  var navType = NAV_TYPE_MAP[subtype] || subtype;
  return window.OCTANE_URL + '/ui/entity-navigation?p=' + window.SHARED_SPACE + '/' +
    window.WORKSPACE + '&entityType=' + encodeURIComponent(navType) + '&id=' + encodeURIComponent(digitsOnly(entityId));
}

/* ---------- Init ---------- */

var state = {
  releaseId: null,
  release: null,
  workItemIds: { epic: [], feature: [], story: [] },
  cubeData: {},      // key -> { count, na, entityPath, query, fields, columns }
  activeCube: null,
  milestones: [],
  milestoneDateField: null,
  sprints: [],
  activeMilestone: null,        // { id, name } when a milestone filter is applied
  workItemMilestoneField: undefined,  // undefined = not yet discovered, null = confirmed absent
  defectReleaseField: undefined,      // undefined = not yet discovered, null = confirmed absent
  defectsRaw: [],
  defectsTruncated: false,
  testRunsRaw: [],
  testRunsTruncated: false
};

function digitsOnly(v) { return String(v || '').replace(/\D/g, ''); }
function digitList(v) {
  return String(v || '').split(',').map(digitsOnly).filter(Boolean);
}

// The token and every API call may only go to the origin that served this bundle. A launch
// parameter pointing elsewhere is ignored, so a crafted link cannot send the token to another host.
function resolveOrigin(raw) {
  try {
    var u = new URL(raw, window.location.href);
    if (u.origin === window.location.origin) { return u.origin; }
  } catch (e) { /* fall through */ }
  return window.location.origin;
}

function initializePlugin() {
  window.XSRF_TOKEN = getXsrfToken();
  stripTokenFromUrl();
  window.OCTANE_URL = resolveOrigin(get('octane_url'));
  window.SHARED_SPACE = digitsOnly(get('shared_space'));
  window.WORKSPACE = digitsOnly(get('workspace'));
  window.BASE_API = window.OCTANE_URL + '/api/shared_spaces/' + window.SHARED_SPACE +
    '/workspaces/' + window.WORKSPACE;
  SdpSafety.setScope(window.OCTANE_URL, window.SHARED_SPACE, window.WORKSPACE);
}

document.addEventListener('DOMContentLoaded', function () {
  try { initVersion(); } catch (e1) { /* ignore */ }
  try { initNewTab(); } catch (e2) { /* ignore */ }
  try { initHostTitle(); } catch (e3) { /* ignore */ }
  try {
    initializePlugin();
  } catch (e) {
    showLoading(false);
    showError('Missing or invalid shared_space / workspace in the launch URL \u2014 open this panel from Core SDP.');
    return;
  }
  var ids = digitList(get('entity_ids'));
  bindHashChange();
  bindTabs();
  bootstrap(ids);
});

function bindTabs() {
  var buttons = document.querySelectorAll('#tabBar .tab-btn');
  buttons.forEach(function (btn, idx) {
    btn.onclick = function () { activateTab(btn.getAttribute('data-tab')); };
    btn.onkeydown = function (event) {
      var next = -1;
      if (event.key === 'ArrowRight') { next = (idx + 1) % buttons.length; }
      else if (event.key === 'ArrowLeft') { next = (idx + buttons.length - 1) % buttons.length; }
      if (next >= 0) {
        event.preventDefault();
        activateTab(buttons[next].getAttribute('data-tab'));
        buttons[next].focus();
      }
    };
  });
}

function activateTab(tab) {
  var buttons = document.querySelectorAll('#tabBar .tab-btn');
  buttons.forEach(function (btn) {
    var on = btn.getAttribute('data-tab') === tab;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  });
  document.getElementById('overviewTab').style.display = tab === 'overview' ? 'block' : 'none';
  document.getElementById('dashboardTab').style.display = tab === 'dashboard' ? 'block' : 'none';
  if (tab === 'dashboard') { renderDashboard(); }
}

function bindHashChange() {
  window.onhashchange = function () {
    var newIds = new URLSearchParams(window.location.hash.slice(1)).get('entity_ids');
    var ids = digitList(newIds);
    bootstrap(ids);
  };
}

async function bootstrap(ids) {
  hideError();
  if (ids.length === 1) {
    document.getElementById('pickerBar').style.display = 'none';
    await loadRelease(ids[0]);
  } else {
    // No single release resolved (list view, nothing checked, or multiple checked) — show picker
    showLoading(true);
    await populateReleasePicker();
    showLoading(false);
    document.getElementById('pickerBar').style.display = 'block';
    document.getElementById('releaseView').style.display = 'none';
  }
}

async function populateReleasePicker() {
  try {
    var url = window.BASE_API + '/releases?fields=id,name,start_date,end_date&limit=200';
    var data = await fetchWithRetry(url);
    var releases = data.data || [];
    var sel = document.getElementById('releasePicker');
    sel.innerHTML = '';
    releases.forEach(function (r) {
      var opt = document.createElement('option');
      opt.value = digitsOnly(r.id);
      opt.textContent = r.name;
      sel.appendChild(opt);
    });
    document.getElementById('pickerLoadBtn').onclick = function () {
      var id = sel.value;
      if (id) { loadRelease(id); }
    };
  } catch (e) {
    showError('Failed to load release list: ' + e.message);
  }
}

/* ---------- Main release load ---------- */

async function loadRelease(releaseId) {
  hideError();
  showLoading(true);
  updateLoadingStatus('Loading release details...');
  state.releaseId = releaseId;
  state.workItemIds = { epic: [], feature: [], story: [] };
  state.cubeData = {};
  state.activeCube = null;
  state.milestones = [];
  state.milestoneDateField = null;
  state.sprints = [];
  state.activeMilestone = null;
  document.getElementById('drilldown').style.display = 'none';
  document.getElementById('milestoneFilterChip').style.display = 'none';
  activateTab('dashboard');

  try {
    var relUrl = window.BASE_API + '/releases/' + releaseId + '?fields=id,name,start_date,end_date';
    var relData = await fetchWithRetry(relUrl);
    state.release = relData;
    renderHeader(relData);

    updateLoadingStatus('Loading milestones and sprints...');
    var sprints = await loadSprintsForRelease(releaseId);
    state.sprints = sprints;
    await loadMilestones(releaseId, relData);
    renderTimeline(relData, state.milestones, state.milestoneDateField, sprints);

    updateLoadingStatus('Counting linked items...');
    await computeAllCubes(releaseId, state.activeMilestone ? state.activeMilestone.id : null);
    renderCubes();
    renderDashboard();

    document.getElementById('pickerBar').style.display = 'none';
    document.getElementById('releaseView').style.display = 'block';
    showLoading(false);
  } catch (e) {
    showLoading(false);
    showError('Failed to load release: ' + e.message);
  }
}

function renderHeader(release) {
  document.getElementById('releaseName').textContent = release.name || 'Release';
  var start = formatDate(release.start_date);
  var end = formatDate(release.end_date);
  document.getElementById('releaseDates').textContent = start + '  \u2192  ' + end;

  var durEl = document.getElementById('releaseDuration');
  if (release.end_date) {
    var now = new Date();
    var endD = new Date(release.end_date);
    var diffDays = Math.round((endD - now) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) {
      durEl.textContent = 'Ended ' + Math.abs(diffDays) + ' day(s) ago';
      durEl.className = 'release-duration past';
    } else if (diffDays <= 14) {
      durEl.textContent = diffDays + ' day(s) remaining';
      durEl.className = 'release-duration warn';
    } else {
      durEl.textContent = diffDays + ' day(s) remaining';
      durEl.className = 'release-duration';
    }
  } else {
    durEl.textContent = '';
  }
}

function formatDate(iso) {
  if (!iso) return 'n/a';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return months[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
}

/* ---------- Milestones & Timeline ---------- */

var MILESTONE_DATE_BLACKLIST = {
  'creation_time': 1, 'last_modified': 1, 'client_lock_stamp': 1
};

// Discover which date field a milestone actually uses on this instance —
// never assumed, since it isn't in the confirmed schema.
async function discoverDateField(entityName) {
  try {
    var url = window.BASE_API + '/metadata/fields?query="entity_name=\'' + entityName + '\'"&limit=500';
    var data = await fastFetch(url);
    var fields = data.data || [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if ((f.field_type === 'date' || f.field_type === 'date_time') && !(f.name in MILESTONE_DATE_BLACKLIST)) {
        return f.name;
      }
    }
  } catch (e) { /* ignore */ }
  return null;
}

async function loadMilestones(releaseId, release) {
  // Tier 1: does milestone have a direct reference field to release?
  var direct = await discoverReferenceField(['milestone'], 'release');
  var dateField = await discoverDateField('milestone');
  state.milestoneDateField = dateField;

  var fields = dateField ? ('id,name,' + dateField) : 'id,name';
  var milestones = [];

  try {
    if (direct) {
      var url = window.BASE_API + '/milestones?query="' + direct.fieldName +
        '={id=' + releaseId + '}"&fields=' + fields + '&limit=200';
      var data = await fastFetch(url);
      milestones = data.data || [];
    } else {
      // Fallback: this instance has few milestones total — fetch all and
      // filter client-side to the release's date window (if we know dates).
      var allUrl = window.BASE_API + '/milestones?fields=' + fields + '&limit=200';
      var allData = await fastFetch(allUrl);
      var all = allData.data || [];
      if (dateField && release.start_date && release.end_date) {
        var startT = new Date(release.start_date).getTime();
        var endT = new Date(release.end_date).getTime();
        milestones = all.filter(function (m) {
          if (!m[dateField]) return false;
          var t = new Date(m[dateField]).getTime();
          return t >= startT && t <= endT;
        });
      } else {
        milestones = all;
      }
    }
  } catch (e) { /* leave milestones empty on failure */ }

  state.milestones = milestones;
}

async function loadSprintsForRelease(releaseId) {
  try {
    var url = window.BASE_API + '/sprints?query="release={id=' + releaseId +
      '}"&fields=id,name,start_date,end_date&limit=200';
    var data = await fetchWithRetry(url);
    var sprints = data.data || [];
    sprints.sort(function (a, b) {
      return new Date(a.start_date) - new Date(b.start_date);
    });
    return sprints;
  } catch (e) {
    return [];
  }
}

var MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function renderTimeline(release, milestones, dateField, sprints) {
  var monthsEl = document.getElementById('ganttMonths');
  var milestonesEl = document.getElementById('ganttMilestones');
  var barEl = document.getElementById('ganttSprintBar');
  var startLabel = document.getElementById('timelineStartLabel');
  var endLabel = document.getElementById('timelineEndLabel');

  monthsEl.innerHTML = '';
  milestonesEl.innerHTML = '';
  milestonesEl.style.height = '0px';
  barEl.innerHTML = '';

  if (!release.start_date || !release.end_date) {
    startLabel.textContent = release.start_date ? formatDate(release.start_date) : 'No start date';
    endLabel.textContent = release.end_date ? formatDate(release.end_date) : 'No end date';
    milestonesEl.innerHTML = '<div class="timeline-empty">Set both start and end dates on this release to visualize the timeline.</div>';
    return;
  }

  var startT = new Date(release.start_date).getTime();
  var endT = new Date(release.end_date).getTime();
  var span = endT - startT;
  startLabel.textContent = 'Start: ' + formatDate(release.start_date);
  endLabel.textContent = 'End: ' + formatDate(release.end_date);

  function pctFor(t) {
    if (span <= 0) return 0;
    var p = ((t - startT) / span) * 100;
    if (p < 0) p = 0;
    if (p > 100) p = 100;
    return p;
  }

  /* ---- Month ruler ---- */
  var cursor = new Date(startT);
  cursor.setDate(1);
  cursor.setHours(0, 0, 0, 0);
  if (cursor.getTime() < startT) { cursor.setMonth(cursor.getMonth() + 1); }
  while (cursor.getTime() <= endT) {
    var mPct = pctFor(cursor.getTime());
    var tick = document.createElement('div');
    tick.className = 'gantt-month-tick';
    tick.style.left = mPct + '%';
    monthsEl.appendChild(tick);
    var label = document.createElement('div');
    label.className = 'gantt-month-label';
    label.style.left = mPct + '%';
    label.textContent = MONTH_ABBR[cursor.getMonth()];
    monthsEl.appendChild(label);
    cursor.setMonth(cursor.getMonth() + 1);
  }

  /* ---- Sprint bar (informational only — no click/drilldown) ---- */
  if (sprints && sprints.length > 0) {
    sprints.forEach(function (s) {
      var sStart = s.start_date ? new Date(s.start_date).getTime() : startT;
      var sEnd = s.end_date ? new Date(s.end_date).getTime() : endT;
      var widthPct = span > 0 ? ((sEnd - sStart) / span) * 100 : (100 / sprints.length);
      if (widthPct < 0) widthPct = 0;
      var seg = document.createElement('div');
      seg.className = 'gantt-sprint-segment';
      seg.style.width = widthPct + '%';
      seg.title = s.name + ' (' + formatDate(s.start_date) + ' \u2192 ' + formatDate(s.end_date) + ')';
      seg.textContent = s.name;
      barEl.appendChild(seg);
    });
  } else {
    var placeholder = document.createElement('div');
    placeholder.className = 'gantt-sprint-segment';
    placeholder.style.width = '100%';
    placeholder.style.background = 'var(--color-bg-tertiary)';
    placeholder.style.color = 'var(--color-text-tertiary)';
    placeholder.textContent = 'No sprints in this release';
    barEl.appendChild(placeholder);
  }

  /* ---- Milestones: first-fit lane packing so overlapping labels stack ---- */
  var withDate = [];
  var noDate = [];
  (milestones || []).forEach(function (m) {
    var mDate = dateField ? m[dateField] : null;
    if (mDate) { withDate.push({ m: m, t: new Date(mDate).getTime(), date: mDate }); }
    else { noDate.push(m); }
  });
  withDate.sort(function (a, b) { return a.t - b.t; });

  var ROW_HEIGHT = 18;
  var containerWidth = milestonesEl.clientWidth || 300;
  var CHAR_PX = 5.5; // rough average glyph width at 11px font — layout heuristic only
  var laneRightEdge = []; // px

  var placements = [];
  withDate.forEach(function (entry) {
    var leftPx = (pctFor(entry.t) / 100) * containerWidth;
    var labelText = entry.m.name + ' [' + formatDate(entry.date) + ']';
    var labelWidthPx = 14 + labelText.length * CHAR_PX;
    var lane = 0;
    while (laneRightEdge[lane] !== undefined && leftPx < laneRightEdge[lane]) { lane++; }
    laneRightEdge[lane] = leftPx + labelWidthPx + 10;
    placements.push({ m: entry.m, date: entry.date, leftPx: leftPx, lane: lane });
  });

  var maxLane = placements.reduce(function (acc, p) { return Math.max(acc, p.lane); }, 0);
  var lanesUsed = maxLane + 1;
  var areaHeight = lanesUsed * ROW_HEIGHT + 6;
  milestonesEl.style.height = areaHeight + 'px';

  placements.forEach(function (p) {
    var laneY = (lanesUsed - 1 - p.lane) * ROW_HEIGHT + ROW_HEIGHT / 2;
    var isActive = !!(state.activeMilestone && String(state.activeMilestone.id) === String(p.m.id));

    var line = document.createElement('div');
    line.className = 'gantt-milestone-line';
    line.style.left = p.leftPx + 'px';
    line.style.top = laneY + 'px';
    milestonesEl.appendChild(line);

    var marker = document.createElement('div');
    marker.className = 'gantt-milestone-marker' + (isActive ? ' active' : '');
    marker.style.left = p.leftPx + 'px';
    marker.style.top = laneY + 'px';
    marker.title = 'Click to filter by ' + p.m.name;
    makeKeyboardButton(marker, function () { onMilestoneClick(p.m); });
    marker.setAttribute('aria-label', marker.title);
    milestonesEl.appendChild(marker);

    var label = document.createElement('div');
    label.className = 'gantt-milestone-label' + (isActive ? ' active' : '');
    label.style.left = p.leftPx + 'px';
    label.style.top = laneY + 'px';
    label.innerHTML = escapeHtml(p.m.name) + ' <span class="milestone-date">[' +
      escapeHtml(formatDate(p.date)) + ']</span>';
    makeKeyboardButton(label, function () { onMilestoneClick(p.m); });
    milestonesEl.appendChild(label);
  });

  if (noDate.length > 0) {
    var note = document.createElement('div');
    note.className = 'timeline-empty';
    note.style.marginTop = (areaHeight + 4) + 'px';
    var names = noDate.map(function (m) { return m.name; }).join(', ');
    if (!dateField) {
      note.textContent = 'Milestones (date field not found on this instance): ' + names;
    } else {
      note.textContent = 'Milestones without a date: ' + names;
    }
    milestonesEl.appendChild(note);
  }

  if (placements.length === 0 && noDate.length === 0) {
    milestonesEl.innerHTML = '<div class="timeline-empty">No milestones in this release window.</div>';
  }
}

/* ---------- Milestone filter ---------- */

async function onMilestoneClick(milestone) {
  if (state.activeMilestone && String(state.activeMilestone.id) === String(milestone.id)) {
    await clearMilestoneFilter();
    return;
  }
  await setMilestoneFilter(milestone);
}

async function setMilestoneFilter(milestone) {
  hideError();
  var field = await ensureMilestoneFieldDiscovered();
  if (!field) {
    showError('No milestone field was found on Epics/Features/Stories on this instance \u2014 milestone filtering isn\u2019t available.');
    return;
  }

  var grid = document.getElementById('cubeGrid');
  grid.style.opacity = '0.5';
  grid.style.pointerEvents = 'none';
  document.getElementById('drilldown').style.display = 'none';
  state.activeCube = null;

  state.activeMilestone = { id: milestone.id, name: milestone.name };

  try {
    await computeAllCubes(state.releaseId, milestone.id);
    renderCubes();
  } catch (e) {
    showError('Failed to apply milestone filter: ' + e.message);
  } finally {
    grid.style.opacity = '1';
    grid.style.pointerEvents = 'auto';
  }

  renderMilestoneChip();
  renderTimeline(state.release, state.milestones, state.milestoneDateField, state.sprints);
}

async function clearMilestoneFilter() {
  hideError();
  state.activeMilestone = null;
  document.getElementById('drilldown').style.display = 'none';
  state.activeCube = null;

  var grid = document.getElementById('cubeGrid');
  grid.style.opacity = '0.5';
  grid.style.pointerEvents = 'none';
  try {
    await computeAllCubes(state.releaseId, null);
    renderCubes();
  } catch (e) {
    showError('Failed to clear milestone filter: ' + e.message);
  } finally {
    grid.style.opacity = '1';
    grid.style.pointerEvents = 'auto';
  }

  renderMilestoneChip();
  renderTimeline(state.release, state.milestones, state.milestoneDateField, state.sprints);
}

function renderMilestoneChip() {
  var chip = document.getElementById('milestoneFilterChip');
  if (!state.activeMilestone) {
    chip.style.display = 'none';
    chip.innerHTML = '';
    return;
  }
  chip.style.display = 'inline-flex';
  chip.innerHTML = '<span>Filtered by milestone: ' + escapeHtml(state.activeMilestone.name) +
    ' (Epics, Features, Stories, Quality Stories' +
    (state.cubeData.requirements && !state.cubeData.requirements.milestoneNotApplied ? ', Requirements' : '') +
    ' \u2014 Test Runs/Tests unaffected)</span>';
  var btn = document.createElement('button');
  btn.title = 'Clear milestone filter';
  btn.textContent = '\u2715';
  btn.onclick = function () { clearMilestoneFilter(); };
  chip.appendChild(btn);
}

/* ---------- Count computation ---------- */

async function getTotalCount(url) {
  var data = await fastFetch(url);
  if (typeof data.total_count === 'number') return data.total_count;
  return (data.data || []).length;
}

async function computeAllCubes(releaseId, milestoneId) {
  // Sprints are shown in the timeline bar now, not as a clickable cube.

  var milestoneField = null;
  if (milestoneId) {
    milestoneField = await ensureMilestoneFieldDiscovered();
  }

  // --- Epics / Features / Stories: confirmed direct 'release' field on work_items ---
  var epicIds = await countAndCollectWorkItems(releaseId, 'epic', milestoneId, milestoneField);
  var featureIds = await countAndCollectWorkItems(releaseId, 'feature', milestoneId, milestoneField);
  var storyIds = await countAndCollectWorkItems(releaseId, 'story', milestoneId, milestoneField);
  var qsIds = await countAndCollectWorkItems(releaseId, 'quality_story', milestoneId, milestoneField);

  state.workItemIds.epic = epicIds.ids;
  state.workItemIds.feature = featureIds.ids;
  state.workItemIds.story = storyIds.ids.concat(qsIds.ids);

  var msClause = (milestoneId && milestoneField) ? (';' + milestoneField + '={id=' + milestoneId + '}') : '';

  state.cubeData.epics = {
    label: 'Epics', cssClass: 'epic', count: epicIds.count,
    entityPath: 'work_items', query: "subtype='epic';release={id=" + releaseId + '}' + msClause,
    columns: ['id', 'name', 'phase', 'owner'], fields: 'id,name,subtype,phase,owner'
  };
  state.cubeData.features = {
    label: 'Features', cssClass: 'feature', count: featureIds.count,
    entityPath: 'work_items', query: "subtype='feature';release={id=" + releaseId + '}' + msClause,
    columns: ['id', 'name', 'phase', 'owner'], fields: 'id,name,subtype,phase,owner'
  };
  state.cubeData.stories = {
    label: 'Stories', cssClass: 'story', count: storyIds.count,
    entityPath: 'work_items',
    query: "subtype='story';release={id=" + releaseId + '}' + msClause,
    columns: ['id', 'name', 'phase', 'owner', 'sprint'], fields: 'id,name,subtype,phase,owner,sprint'
  };
  state.cubeData.qualityStories = {
    label: 'Quality Stories', cssClass: 'quality-story', count: qsIds.count,
    entityPath: 'work_items',
    query: "subtype='quality_story';release={id=" + releaseId + '}' + msClause,
    columns: ['id', 'name', 'phase', 'owner', 'sprint'], fields: 'id,name,subtype,phase,owner,sprint'
  };
  [['epics', epicIds], ['features', featureIds], ['stories', storyIds], ['qualityStories', qsIds]].forEach(function (pair) {
    if (pair[1].failed) {
      state.cubeData[pair[0]].na = true;
      state.cubeData[pair[0]].naMessage = 'Could not load this count. Reload to retry.';
      SdpSafety.warn('Some counts could not be loaded (' + state.cubeData[pair[0]].label + '). Do not treat the overview as complete.');
    }
  });

  // --- Defects: the user reported issues with 'target_release' — this instance may key
  //     defects to a release via a "Detected in Release" field instead. Discover it live
  //     rather than guessing a field name that might not exist. ---
  await computeDefectsCube(releaseId, milestoneId, milestoneField);

  // --- Requirements: runtime-discovered linkage (not confirmed in schema).
  //     Naturally respects the milestone filter because allWorkItemIds above
  //     is already the milestone-filtered set (tier-2 indirect path only —
  //     see naMessage note if this instance uses the tier-1 direct path instead).
  var allWorkItemIds = epicIds.ids.concat(featureIds.ids, storyIds.ids, qsIds.ids);
  state.cubeData.requirements = await computeIndirectCube(
    releaseId, allWorkItemIds,
    ['requirement_document', 'requirement'], 'requirements',
    'Requirements', 'requirement',
    ['id', 'name', 'phase'], 'id,name,subtype,phase'
  );
  if (milestoneId && state.cubeData.requirements.query && !state.cubeData.requirements.indirect) {
    state.cubeData.requirements.milestoneNotApplied = true;
  }

  // --- Test Runs & Tests: tests have no direct release field, so we traverse
  //     Release -> Test Runs (run.release, if this instance has it) -> Test (run.test).
  //     Not filtered by milestone — no confirmed milestone linkage on Run/Test.
  await computeTestRunsAndTests(releaseId);
  if (milestoneId) {
    ['testruns', 'manualTests', 'automatedTests', 'gherkinTests', 'testSuites'].forEach(function (k) {
      if (state.cubeData[k]) { state.cubeData[k].milestoneNotApplied = true; }
    });
  }
}

// Look for the field Core SDP actually uses to tie a defect to a release on THIS instance.
// Some instances use 'target_release' (fix target); others key defects to a release via
// a "Detected in Release" field instead. We check every reference-to-release field on
// defect and prefer one whose label mentions "detect", since that's the field the user
// confirmed is the correct one here — never hardcode a single guess.
async function discoverDefectReleaseField() {
  if (state.defectReleaseField !== undefined) return state.defectReleaseField;
  var candidates = [];
  try {
    var url = window.BASE_API + '/metadata/fields?query="entity_name=\'defect\'"&limit=500';
    var data = await fastFetch(url);
    var fields = data.data || [];
    fields.forEach(function (f) {
      if (f.field_type !== 'reference') return;
      var targets = (f.field_type_data && f.field_type_data.targets) ? f.field_type_data.targets : [];
      for (var t = 0; t < targets.length; t++) {
        if (targets[t].type === 'release') { candidates.push(f); break; }
      }
    });
  } catch (e) { /* fall through */ }

  var detectField = candidates.filter(function (f) {
    return f.label && f.label.toLowerCase().indexOf('detect') !== -1;
  })[0];

  var chosen = detectField || candidates[0] || null;
  state.defectReleaseField = chosen ? { fieldName: chosen.name, label: chosen.label } : null;
  return state.defectReleaseField;
}

async function computeDefectsCube(releaseId, milestoneId, milestoneField) {
  var cube = { label: 'Defects', cssClass: 'defect' };
  var releaseField = await discoverDefectReleaseField();

  if (!releaseField) {
    cube.na = true;
    cube.naMessage = 'No reference-to-release field found on Defects on this instance';
    state.defectsRaw = [];
    state.defectsTruncated = false;
    state.cubeData.defects = cube;
    return;
  }

  var msClause = (milestoneId && milestoneField) ? (';' + milestoneField + '={id=' + milestoneId + '}') : '';
  var query = "subtype='defect';" + releaseField.fieldName + '={id=' + releaseId + '}' + msClause;
  var fields = 'id,name,subtype,phase,owner,priority,severity';

  try {
    var url = window.BASE_API + '/work_items?query="' + query + '"&fields=' + fields + '&limit=200';
    var data = await fetchWithRetry(url);
    var items = data.data || [];
    var totalCount = typeof data.total_count === 'number' ? data.total_count : items.length;

    cube.count = totalCount;
    cube.truncated = totalCount > items.length;
    cube.items = items; // precomputed — also feeds the Dashboard tab, no extra fetch needed
    cube.columns = ['id', 'name', 'phase', 'owner', 'priority', 'severity'];
    cube.usedField = releaseField.label || releaseField.fieldName;

    state.defectsRaw = items;
    state.defectsTruncated = cube.truncated;
  } catch (e) {
    cube.na = true;
    cube.naMessage = 'Failed to load defects using field \u201c' + (releaseField.label || releaseField.fieldName) + '\u201d';
    state.defectsRaw = [];
    state.defectsTruncated = false;
  }

  state.cubeData.defects = cube;
}

async function ensureMilestoneFieldDiscovered() {
  if (state.workItemMilestoneField !== undefined) return state.workItemMilestoneField;
  var found = await discoverReferenceField(['epic', 'feature', 'story', 'quality_story', 'work_item'], 'milestone');
  state.workItemMilestoneField = found ? found.fieldName : null;
  return state.workItemMilestoneField;
}

var TEST_SUBTYPE_CUBES = {
  'test_manual':    { key: 'manualTests',    label: 'Manual Tests',    cssClass: 'test-manual' },
  'test_automated': { key: 'automatedTests', label: 'Automated Tests', cssClass: 'test-automated' },
  'gherkin_test':   { key: 'gherkinTests',   label: 'Gherkin Tests',   cssClass: 'test-gherkin' },
  'test_suite':     { key: 'testSuites',     label: 'Test Suites',     cssClass: 'test-suite' }
};

function emptyTestSubtypeCubes(na, naMessage) {
  var out = {};
  Object.keys(TEST_SUBTYPE_CUBES).forEach(function (subtype) {
    var meta = TEST_SUBTYPE_CUBES[subtype];
    var cube = { label: meta.label, cssClass: meta.cssClass };
    if (na) { cube.na = true; cube.naMessage = naMessage; }
    else { cube.count = 0; cube.items = []; cube.columns = ['id', 'name', 'phase', 'test_type']; cube.indirectViaRuns = true; }
    out[meta.key] = cube;
  });
  return out;
}

async function computeTestRunsAndTests(releaseId) {
  var runCube = { label: 'Test Runs', cssClass: 'run' };

  var runField = await discoverReferenceField(['run_manual', 'run_suite', 'run'], 'release');

  if (!runField) {
    runCube.na = true;
    runCube.naMessage = 'No release field found on Run entities';
    state.cubeData.testruns = runCube;
    state.testRunsRaw = [];
    var naMsg = 'Tests have no direct release link, and no Run\u2192Release field was found to traverse';
    var naCubes = emptyTestSubtypeCubes(true, naMsg);
    Object.keys(naCubes).forEach(function (k) { state.cubeData[k] = naCubes[k]; });
    return;
  }

  try {
    var url = window.BASE_API + '/runs?query="' + runField.fieldName + '={id=' + releaseId +
      '}"&fields=id,name,subtype,status,test&limit=200';
    var data = await fetchWithRetry(url);
    var runs = data.data || [];
    var totalRuns = typeof data.total_count === 'number' ? data.total_count : runs.length;

    runCube.count = totalRuns;
    runCube.entityPath = 'runs';
    runCube.query = runField.fieldName + '={id=' + releaseId + '}';
    runCube.columns = ['id', 'name', 'status'];
    runCube.fields = 'id,name,subtype,status';
    runCube.truncated = totalRuns > runs.length;
    state.cubeData.testruns = runCube;
    state.testRunsRaw = runs;
    state.testRunsTruncated = runCube.truncated;

    // Dedupe tests referenced by these runs (plain object map — no Set, see §48 Mistake list)
    var testIdMap = {};
    runs.forEach(function (r) {
      if (r.test && r.test.id) { testIdMap[r.test.id] = true; }
    });
    var testIds = Object.keys(testIdMap);

    var testCubes = emptyTestSubtypeCubes(false);
    Object.keys(testCubes).forEach(function (k) { testCubes[k].truncated = runCube.truncated; });

    if (testIds.length > 0) {
      // Fetch full records once so we can bucket by actual subtype value on this instance
      var testItems = await fetchByIds('tests', testIds, 'id,name,subtype,phase,test_type');
      testItems.forEach(function (item) {
        var meta = TEST_SUBTYPE_CUBES[item.subtype];
        if (!meta) return; // unrecognized subtype on this instance — skip rather than guess a bucket
        var cube = testCubes[meta.key];
        cube.items.push(item);
        cube.count = cube.items.length;
      });
    }

    Object.keys(testCubes).forEach(function (k) { state.cubeData[k] = testCubes[k]; });
  } catch (e) {
    runCube.na = true;
    state.cubeData.testruns = runCube;
    state.testRunsRaw = [];
    var errCubes = emptyTestSubtypeCubes(true, 'Failed to load test runs for this release');
    Object.keys(errCubes).forEach(function (k) { state.cubeData[k] = errCubes[k]; });
  }
}

async function fetchByIds(entityPath, ids, fields) {
  var CHUNK = 50;
  var all = [];
  for (var i = 0; i < ids.length; i += CHUNK) {
    var chunk = ids.slice(i, i + CHUNK);
    var idList = chunk.map(function (id) { return "'" + id + "'"; }).join(',');
    var url = window.BASE_API + '/' + entityPath + '?query="id IN ' + idList +
      '"&fields=' + fields + '&limit=' + CHUNK;
    var res = await fastFetch(url);
    all = all.concat(res.data || []);
  }
  return all;
}

async function getTotalCountStrict(url) {
  // like getTotalCount but throws on HTTP error (used where "N/A" should show on failure)
  var data = await fetchWithRetry(url, {}, 1);
  if (typeof data.total_count === 'number') return data.total_count;
  return (data.data || []).length;
}

async function countAndCollectWorkItems(releaseId, subtype, milestoneId, milestoneField) {
  var query = "subtype='" + subtype + "';release={id=" + releaseId + '}';
  if (milestoneId && milestoneField) {
    query += ';' + milestoneField + '={id=' + milestoneId + '}';
  }
  var url = window.BASE_API + '/work_items?query="' + query + '"&fields=id&limit=200';
  var data;
  try {
    data = await fetchWithRetry(url);
  } catch (e) {
    // A failed read must not show as a real zero.
    return { count: 0, ids: [], failed: true };
  }
  var items = data.data || [];
  return {
    count: typeof data.total_count === 'number' ? data.total_count : items.length,
    ids: items.map(function (i) { return i.id; })
  };
}

/* Runtime field discovery — never invents a field name; verifies via metadata first,
   falls back to indirect coverage via already-known work items, else marks N/A. */
async function discoverReferenceField(entityNameCandidates, targetType) {
  for (var i = 0; i < entityNameCandidates.length; i++) {
    var entityName = entityNameCandidates[i];
    try {
      var url = window.BASE_API + '/metadata/fields?query="entity_name=\'' + entityName + '\'"&limit=500';
      var data = await fastFetch(url);
      var fields = data.data || [];
      for (var j = 0; j < fields.length; j++) {
        var f = fields[j];
        if (f.field_type !== 'reference') continue;
        var targets = (f.field_type_data && f.field_type_data.targets) ? f.field_type_data.targets : [];
        for (var t = 0; t < targets.length; t++) {
          if (targets[t].type === targetType && f.filterable !== false) {
            return { entityName: entityName, fieldName: f.name };
          }
        }
      }
    } catch (e) { /* try next candidate */ }
  }
  return null;
}

async function computeIndirectCube(releaseId, allWorkItemIds, entityNameCandidates, entityPath,
  label, cssClass, columns, fields) {
  var cube = { label: label, cssClass: cssClass };

  // Tier 1: direct reference field to 'release'
  var direct = await discoverReferenceField(entityNameCandidates, 'release');
  if (direct) {
    try {
      var url = window.BASE_API + '/' + entityPath + '?query="' + direct.fieldName +
        '={id=' + releaseId + '}"&limit=1';
      cube.count = await getTotalCountStrict(url);
      cube.entityPath = entityPath;
      cube.query = direct.fieldName + '={id=' + releaseId + '}';
      cube.columns = columns;
      cube.fields = fields;
      return cube;
    } catch (e) { /* fall through to indirect */ }
  }

  // Tier 2: indirect via coverage of this release's backlog items (work_item)
  if (allWorkItemIds.length > 0) {
    var indirect = await discoverReferenceField(entityNameCandidates, 'work_item');
    if (indirect) {
      try {
        if (allWorkItemIds.length > 100) {
          cube.na = true;
          cube.naMessage = 'Indirect count unavailable: more than 100 backlog items. A partial count is not shown.';
          SdpSafety.warn(cube.naMessage);
          return cube;
        }
        var idList = allWorkItemIds.map(function (id) { return "'" + id + "'"; }).join(',');
        var iurl = window.BASE_API + '/' + entityPath + '?query="' + indirect.fieldName +
          ' IN ' + idList + '"&limit=1';
        cube.count = await getTotalCountStrict(iurl);
        cube.entityPath = entityPath;
        cube.query = indirect.fieldName + ' IN ' + idList;
        cube.columns = columns;
        cube.fields = fields;
        cube.indirect = true;
        return cube;
      } catch (e) { /* fall through to N/A */ }
    }
  }

  cube.na = true;
  return cube;
}

/* ---------- Rendering ---------- */

function makeKeyboardButton(element, action) {
  element.setAttribute('role', 'button');
  element.tabIndex = 0;
  element.onclick = action;
  element.onkeydown = function (event) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      action(event);
    }
  };
}

var CUBE_ORDER = ['epics', 'features', 'stories', 'qualityStories', 'defects', 'requirements',
  'testruns', 'manualTests', 'automatedTests', 'gherkinTests', 'testSuites'];

function renderCubes() {
  var grid = document.getElementById('cubeGrid');
  grid.innerHTML = '';
  CUBE_ORDER.forEach(function (key) {
    var cube = state.cubeData[key];
    if (!cube) return;
    var div = document.createElement('div');
    div.className = 'cube ' + cube.cssClass;
    div.setAttribute('data-key', key);
    if (cube.na) {
      div.innerHTML = '<div class="cube-count">&mdash;</div>' +
        '<div class="cube-label">' + escapeHtml(cube.label) + '</div>' +
        '<div class="cube-na">' + escapeHtml(cube.naMessage || 'No release linkage found') + '</div>';
    } else {
      div.innerHTML = '<div class="cube-count">' + cube.count + (cube.truncated ? '+' : '') + '</div>' +
        '<div class="cube-label">' + escapeHtml(cube.label) +
        ((cube.indirect || cube.indirectViaRuns) ? ' *' : '') + '</div>' +
        (cube.milestoneNotApplied ? '<div class="cube-na">not filtered by milestone</div>' : '') +
        (cube.usedField ? '<div class="cube-na">via \u201c' + escapeHtml(cube.usedField) + '\u201d</div>' : '');
      makeKeyboardButton(div, function () { toggleDrilldown(key); });
    }
    grid.appendChild(div);
  });
}

async function toggleDrilldown(key) {
  var panel = document.getElementById('drilldown');
  var cube = state.cubeData[key];
  if (!cube || cube.na) return;

  if (state.activeCube === key && panel.style.display === 'block') {
    panel.style.display = 'none';
    state.activeCube = null;
    clearActiveCubeStyle();
    return;
  }

  state.activeCube = key;
  clearActiveCubeStyle();
  var cubeEl = document.querySelector('.cube[data-key="' + key + '"]');
  if (cubeEl) cubeEl.classList.add('active');

  document.getElementById('drilldownTitle').textContent = cube.label + ' in this release';
  document.getElementById('drilldownBody').innerHTML = '<div class="empty-note">Loading...</div>';
  panel.style.display = 'block';
  document.getElementById('drilldownClose').onclick = function () {
    panel.style.display = 'none';
    state.activeCube = null;
    clearActiveCubeStyle();
  };

  try {
    var items = await fetchDrilldownItems(cube);
    renderDrilldownTable(cube, items);
  } catch (e) {
    document.getElementById('drilldownBody').innerHTML =
      '<div class="empty-note">Failed to load: ' + escapeHtml(e.message) + '</div>';
  }
}

function clearActiveCubeStyle() {
  var els = document.querySelectorAll('.cube.active');
  els.forEach(function (el) { el.classList.remove('active'); });
}

async function fetchDrilldownItems(cube) {
  // Test subtype cubes are already fully fetched and bucketed at count-time.
  if (cube.items) {
    return cube.items;
  }
  // Legacy path: Tests cube populated from run.test references, fetched by ID.
  if (cube.testIds) {
    return fetchByIds('tests', cube.testIds, 'id,name,subtype,phase,test_type');
  }
  var all = [];
  var queries = cube.query2 ? [cube.query, cube.query2] : [cube.query];
  for (var q = 0; q < queries.length; q++) {
    var url = window.BASE_API + '/' + cube.entityPath + '?query="' + queries[q] +
      '"&fields=' + cube.fields + '&limit=200';
    var data = await fastFetch(url);
    all = all.concat(data.data || []);
  }
  return all;
}

function renderDrilldownTable(cube, items) {
  var body = document.getElementById('drilldownBody');
  if (items.length === 0) {
    body.innerHTML = '<div class="empty-note">No items found.</div>';
    return;
  }
  var html = '<table class="octane-table"><thead><tr>';
  cube.columns.forEach(function (col) {
    html += '<th>' + escapeHtml(columnLabel(col)) + '</th>';
  });
  html += '</tr></thead><tbody>';
  items.forEach(function (item) {
    html += '<tr>';
    cube.columns.forEach(function (col) {
      html += '<td>' + renderCell(item, col) + '</td>';
    });
    html += '</tr>';
  });
  html += '</tbody></table>';
  if (cube.indirect) {
    html += '<div class="empty-note">* Linked indirectly via covered backlog items ' +
      '(no direct release field found on this entity type).</div>';
  }
  if (cube.indirectViaRuns) {
    html += '<div class="empty-note">* Tests have no direct release field \u2014 this list is the ' +
      'distinct set of tests executed by this release\u2019s test runs.</div>';
  }
  if (cube.truncated) {
    html += '<div class="empty-note">Showing the first 200 test runs; the release has more.</div>';
  }
  body.innerHTML = html;
}

/* ---------- Dashboard tab ---------- */

function groupByRefField(items, fieldName) {
  var counts = {};
  var order = [];
  (items || []).forEach(function (item) {
    var ref = item[fieldName];
    var key = (ref && ref.name) ? ref.name : 'Not set';
    if (!(key in counts)) { counts[key] = 0; order.push(key); }
    counts[key]++;
  });
  return { counts: counts, order: order };
}

function renderBarChart(containerId, grouped, emptyMessage, drillOpts) {
  var el = document.getElementById(containerId);
  var keys = grouped.order.slice().sort(function (a, b) { return grouped.counts[b] - grouped.counts[a]; });
  if (keys.length === 0) {
    el.innerHTML = '<div class="dash-note">' + escapeHtml(emptyMessage) + '</div>';
    return;
  }
  var max = keys.reduce(function (acc, k) { return Math.max(acc, grouped.counts[k]); }, 0);
  var html = '';
  keys.forEach(function (k, i) {
    var count = grouped.counts[k];
    var pct = max > 0 ? (count / max) * 100 : 0;
    html += '<div class="dash-bar-row' + (drillOpts ? ' dash-clickable' : '') + '" data-idx="' + i + '">' +
      '<div class="dash-bar-label" title="' + escapeHtml(k) + '">' + escapeHtml(k) + '</div>' +
      '<div class="dash-bar-track"><div class="dash-bar-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="dash-bar-count">' + count + '</div></div>';
  });
  el.innerHTML = html;

  if (drillOpts) {
    var rows = el.querySelectorAll('.dash-bar-row');
    rows.forEach(function (row, i) {
      var label = keys[i] + ': ' + grouped.counts[keys[i]];
      makeKeyboardButton(row, function () { showDashboardDrilldown(drillOpts, keys[i], containerId, i); });
      row.setAttribute('aria-label', label);
    });
  }
}

function groupByTwoRefFields(items, groupFieldName, stackFieldName) {
  var data = {};       // groupKey -> { stackKey: count }
  var groupOrder = [];
  var stackKeysSeen = {};
  var stackOrder = [];

  (items || []).forEach(function (item) {
    var groupRef = item[groupFieldName];
    var groupKey = (groupRef && groupRef.name) ? groupRef.name : 'Not set';
    var stackRef = item[stackFieldName];
    var stackKey = (stackRef && stackRef.name) ? stackRef.name : 'Not set';

    if (!(groupKey in data)) { data[groupKey] = {}; groupOrder.push(groupKey); }
    if (!(stackKey in data[groupKey])) { data[groupKey][stackKey] = 0; }
    data[groupKey][stackKey]++;

    if (!(stackKey in stackKeysSeen)) { stackKeysSeen[stackKey] = true; stackOrder.push(stackKey); }
  });

  return { data: data, groupOrder: groupOrder, stackOrder: stackOrder };
}

var STACK_PALETTE = ['#1a73e8', '#d93025', '#f9ab00', '#34a853', '#8e44ad', '#78909c', '#e37400', '#00897b'];

function buildPalette(keys) {
  var sorted = keys.slice().sort();
  var palette = {};
  sorted.forEach(function (k, i) { palette[k] = STACK_PALETTE[i % STACK_PALETTE.length]; });
  return palette;
}

function renderStackedBarChart(containerId, grouped, emptyMessage) {
  var el = document.getElementById(containerId);
  if (grouped.groupOrder.length === 0) {
    el.innerHTML = '<div class="dash-note">' + escapeHtml(emptyMessage) + '</div>';
    return;
  }

  var palette = buildPalette(grouped.stackOrder);
  var totals = {};
  grouped.groupOrder.forEach(function (g) {
    var sum = 0;
    Object.keys(grouped.data[g]).forEach(function (s) { sum += grouped.data[g][s]; });
    totals[g] = sum;
  });
  var groups = grouped.groupOrder.slice().sort(function (a, b) { return totals[b] - totals[a]; });
  var maxTotal = groups.reduce(function (acc, g) { return Math.max(acc, totals[g]); }, 0);

  var html = '';
  groups.forEach(function (g) {
    var barPct = maxTotal > 0 ? (totals[g] / maxTotal) * 100 : 0;
    var segmentsHtml = '';
    var stackKeysForGroup = grouped.stackOrder.filter(function (s) { return grouped.data[g][s]; })
      .sort(function (a, b) { return grouped.data[g][b] - grouped.data[g][a]; });
    stackKeysForGroup.forEach(function (s) {
      var segPct = totals[g] > 0 ? (grouped.data[g][s] / totals[g]) * 100 : 0;
      segmentsHtml += '<div class="dash-stack-seg" style="width:' + segPct + '%;background:' +
        palette[s] + '" title="' + escapeHtml(s) + ': ' + grouped.data[g][s] + '"></div>';
    });
    html += '<div class="dash-bar-row">' +
      '<div class="dash-bar-label" title="' + escapeHtml(g) + '">' + escapeHtml(g) + '</div>' +
      '<div class="dash-bar-track" style="width:' + barPct + '%">' + segmentsHtml + '</div>' +
      '<div class="dash-bar-count">' + totals[g] + '</div></div>';
  });

  html += '<div class="dash-legend">';
  grouped.stackOrder.slice().sort().forEach(function (s) {
    html += '<span class="dash-legend-item">' +
      '<span class="dash-legend-swatch" style="background:' + palette[s] + '"></span>' +
      escapeHtml(s) + '</span>';
  });
  html += '</div>';

  el.innerHTML = html;
}

function renderDonutChart(containerId, grouped, emptyMessage, drillOpts) {
  var el = document.getElementById(containerId);
  var keys = grouped.order.slice().sort(function (a, b) { return grouped.counts[b] - grouped.counts[a]; });
  if (keys.length === 0) {
    el.innerHTML = '<div class="dash-note">' + escapeHtml(emptyMessage) + '</div>';
    return;
  }

  var palette = buildPalette(keys);
  var total = keys.reduce(function (acc, k) { return acc + grouped.counts[k]; }, 0);

  var size = 120;
  var strokeWidth = 18;
  var radius = (size / 2) - (strokeWidth / 2);
  var circumference = 2 * Math.PI * radius;
  var cx = size / 2;
  var cy = size / 2;

  var segmentsSvg = '';
  var offset = 0;
  keys.forEach(function (k, i) {
    var count = grouped.counts[k];
    var fraction = total > 0 ? count / total : 0;
    var dash = fraction * circumference;
    var gap = circumference - dash;
    segmentsSvg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + radius + '" ' +
      'fill="none" stroke="' + palette[k] + '" stroke-width="' + strokeWidth + '" ' +
      'stroke-dasharray="' + dash + ' ' + gap + '" stroke-dashoffset="' + (-offset) + '" ' +
      'data-idx="' + i + '" class="dash-donut-seg' + (drillOpts ? ' dash-clickable' : '') + '">' +
      '<title>' + escapeHtml(k) + ': ' + count + '</title></circle>';
    offset += dash;
  });

  var svg = '<svg viewBox="0 0 ' + size + ' ' + size + '" class="dash-donut-svg" ' +
    'width="' + size + '" height="' + size + '" role="img" aria-label="' +
    escapeHtml('Donut chart, ' + total + ' total') + '">' +
    '<g transform="rotate(-90 ' + cx + ' ' + cy + ')">' + segmentsSvg + '</g>' +
    '<text x="' + cx + '" y="' + cy + '" class="dash-donut-total" text-anchor="middle" ' +
    'dominant-baseline="central">' + total + '</text></svg>';

  var legendHtml = '<div class="dash-legend">';
  keys.forEach(function (k, i) {
    var count = grouped.counts[k];
    var pct = total > 0 ? Math.round((count / total) * 100) : 0;
    legendHtml += '<span class="dash-legend-item' + (drillOpts ? ' dash-clickable' : '') + '" data-idx="' + i + '">' +
      '<span class="dash-legend-swatch" style="background:' + palette[k] + '"></span>' +
      escapeHtml(k) + ' (' + count + ', ' + pct + '%)</span>';
  });
  legendHtml += '</div>';

  el.innerHTML = '<div class="dash-donut-wrap">' + svg + legendHtml + '</div>';

  if (drillOpts) {
    var clickable = el.querySelectorAll('.dash-clickable');
    clickable.forEach(function (node) {
      var i = parseInt(node.getAttribute('data-idx'), 10);
      makeKeyboardButton(node, function () { showDashboardDrilldown(drillOpts, keys[i], containerId, i); });
      node.setAttribute('aria-label', keys[i] + ': ' + grouped.counts[keys[i]]);
    });
  }
}

var DEFECT_DRILL_COLUMNS = ['id', 'name', 'phase', 'owner', 'priority', 'severity'];
var RUN_DRILL_COLUMNS = ['id', 'name', 'status'];

function renderDashboard() {
  var body = document.getElementById('dashboardBody');
  if (!state.release) { return; }

  if (!body.querySelector) { return; }

  // Any re-render (e.g. milestone filter changed) invalidates the currently open drilldown,
  // since the underlying chart DOM nodes are about to be rebuilt.
  var dPanel = document.getElementById('dashDrilldown');
  if (dPanel) { dPanel.style.display = 'none'; }
  dashDrillActive = null;

  body.innerHTML =
    '<div class="dash-section">' +
      '<div class="dash-title">Defects by Priority</div>' +
      '<div id="dashDefectsByPriority"></div>' +
    '</div>' +
    '<div class="dash-section">' +
      '<div class="dash-title">Defects by Severity</div>' +
      '<div id="dashDefectsBySeverity"></div>' +
    '</div>' +
    '<div class="dash-section">' +
      '<div class="dash-title">Test Runs by Result</div>' +
      '<div id="dashRunsByStatus"></div>' +
    '</div>' +
    (state.activeMilestone ?
      '<div class="dash-note">Filtered by milestone \u201c' + escapeHtml(state.activeMilestone.name) +
      '\u201d for the Defects charts (same as the Overview cubes). Test Runs by Result is not ' +
      'milestone-filtered \u2014 no confirmed milestone linkage on Runs.</div>' : '');

  renderBarChart('dashDefectsByPriority', groupByRefField(state.defectsRaw, 'priority'),
    'No defects found for this release.',
    { items: state.defectsRaw, field: 'priority', entityLabel: 'Defect', groupLabel: 'Priority',
      columns: DEFECT_DRILL_COLUMNS, truncated: state.defectsTruncated,
      truncatedMessage: 'Based on the first 200 defects; this release has more.' });
  renderDonutChart('dashDefectsBySeverity', groupByRefField(state.defectsRaw, 'severity'),
    'No defects found for this release.',
    { items: state.defectsRaw, field: 'severity', entityLabel: 'Defect', groupLabel: 'Severity',
      columns: DEFECT_DRILL_COLUMNS, truncated: state.defectsTruncated,
      truncatedMessage: 'Based on the first 200 defects; this release has more.' });
  renderBarChart('dashRunsByStatus', groupByRefField(state.testRunsRaw, 'status'),
    'No test runs found for this release.',
    { items: state.testRunsRaw, field: 'status', entityLabel: 'Test Run', groupLabel: 'Status',
      columns: RUN_DRILL_COLUMNS, truncated: state.testRunsTruncated,
      truncatedMessage: 'Based on the first 200 test runs; this release has more.' });

  if (state.defectsTruncated) {
    var d = document.getElementById('dashDefectsByPriority');
    d.insertAdjacentHTML('beforeend', '<div class="dash-note">Based on the first 200 defects; this release has more.</div>');
  }
  if (state.testRunsTruncated) {
    var r = document.getElementById('dashRunsByStatus');
    r.insertAdjacentHTML('beforeend', '<div class="dash-note">Based on the first 200 test runs; this release has more.</div>');
  }
}

var dashDrillActive = null;

function filterByRefField(items, fieldName, key) {
  return (items || []).filter(function (item) {
    var ref = item[fieldName];
    var itemKey = (ref && ref.name) ? ref.name : 'Not set';
    return itemKey === key;
  });
}

function clearDashActiveStyle() {
  document.querySelectorAll('.dash-clickable.active').forEach(function (el) { el.classList.remove('active'); });
}

function markDashActiveStyle(containerId, idx) {
  document.querySelectorAll('#' + containerId + ' .dash-clickable[data-idx="' + idx + '"]')
    .forEach(function (el) { el.classList.add('active'); });
}

function showDashboardDrilldown(drillOpts, key, containerId, idx) {
  var panel = document.getElementById('dashDrilldown');
  var uid = containerId + '::' + idx;

  if (dashDrillActive === uid && panel.style.display === 'block') {
    panel.style.display = 'none';
    dashDrillActive = null;
    clearDashActiveStyle();
    return;
  }

  dashDrillActive = uid;
  clearDashActiveStyle();
  markDashActiveStyle(containerId, idx);

  var filtered = filterByRefField(drillOpts.items, drillOpts.field, key);
  document.getElementById('dashDrilldownTitle').textContent =
    drillOpts.entityLabel + ' \u2014 ' + drillOpts.groupLabel + ': ' + key;
  document.getElementById('dashDrilldownClose').onclick = function () {
    panel.style.display = 'none';
    dashDrillActive = null;
    clearDashActiveStyle();
  };
  renderDashDrilldownTable(drillOpts.columns, filtered, drillOpts.truncated, drillOpts.truncatedMessage);
  panel.style.display = 'block';
  if (panel.scrollIntoView) { panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
}

function renderDashDrilldownTable(columns, items, truncated, truncatedMessage) {
  var body = document.getElementById('dashDrilldownBody');
  if (!items || items.length === 0) {
    body.innerHTML = '<div class="empty-note">No items found.</div>';
    return;
  }
  var html = '<table class="octane-table"><thead><tr>';
  columns.forEach(function (col) { html += '<th>' + escapeHtml(columnLabel(col)) + '</th>'; });
  html += '</tr></thead><tbody>';
  items.forEach(function (item) {
    html += '<tr>';
    columns.forEach(function (col) { html += '<td>' + renderCell(item, col) + '</td>'; });
    html += '</tr>';
  });
  html += '</tbody></table>';
  if (truncated) {
    html += '<div class="empty-note">' + escapeHtml(truncatedMessage) +
      ' The drilldown list only reflects the items already loaded.</div>';
  }
  body.innerHTML = html;
}

function columnLabel(col) {
  var map = {
    id: 'ID', name: 'Name', phase: 'Phase', owner: 'Owner', sprint: 'Sprint',
    start_date: 'Start', end_date: 'End', test_type: 'Test Type', status: 'Status',
    priority: 'Priority', severity: 'Severity'
  };
  return map[col] || col;
}

function renderCell(item, col) {
  if (col === 'id') {
    return escapeHtml(String(item.id));
  }
  if (col === 'name') {
    var navUrl = buildEntityNavUrl(item.subtype || '', item.id);
    return '<a href="' + escapeHtml(navUrl) + '" target="_blank" rel="noopener noreferrer" title="Open in Core SDP">' +
      escapeHtml(item.name) + '</a>';
  }
  if (col === 'phase') {
    if (!item.phase || !item.phase.name) return '';
    var cls = item.phase.name.toLowerCase().split(' ').join('-');
    return '<span class="status-badge ' + escapeHtml(cls) + '">' + escapeHtml(item.phase.name) + '</span>';
  }
  if (col === 'status') {
    if (!item.status || !item.status.name) return '';
    var scls = item.status.name.toLowerCase().split(' ').join('-');
    return '<span class="status-badge ' + escapeHtml(scls) + '">' + escapeHtml(item.status.name) + '</span>';
  }
  if (col === 'owner') {
    return item.owner && item.owner.name ? escapeHtml(item.owner.name) : '\u2014';
  }
  if (col === 'sprint') {
    return item.sprint && item.sprint.name ? escapeHtml(item.sprint.name) : '\u2014';
  }
  if (col === 'test_type') {
    return item.test_type && item.test_type.name ? escapeHtml(item.test_type.name) : '\u2014';
  }
  if (col === 'priority') {
    return item.priority && item.priority.name ?
      '<span class="tag">' + escapeHtml(item.priority.name) + '</span>' : '\u2014';
  }
  if (col === 'severity') {
    return item.severity && item.severity.name ?
      '<span class="tag">' + escapeHtml(item.severity.name) + '</span>' : '\u2014';
  }
  if (col === 'start_date' || col === 'end_date') {
    return formatDate(item[col]);
  }
  return item[col] != null ? escapeHtml(String(item[col])) : '';
}

/* ---------- Host title bar, Version popover, Open in new tab ----------
   Same pattern as the External Actions Hub shell. Fixed strings only; every dynamic value is
   written with textContent; every step runs in try/catch so unknown host markup just leaves the
   in-frame header in place. */
var RO_TITLE = 'Release Overview';
var roVersion = null;
var roVersionState = 'idle';
var roVersionWaiters = [];

function roById(id) { return document.getElementById(id); }
function roClean(v, max) {
  var s = (v === null || v === undefined) ? '' : String(v);
  return s.length > max ? s.slice(0, max) : s;
}
function roIsEmbedded() {
  try { return window.top !== window; } catch (e) { return true; }
}

function roFinishVersion() {
  var w = roVersionWaiters;
  roVersionWaiters = [];
  for (var i = 0; i < w.length; i++) { try { w[i](); } catch (e) { /* ignore */ } }
}

function roLoadVersion(done) {
  var xhr;
  if (roVersionState === 'ok') { done(); return; }
  roVersionWaiters.push(done);
  if (roVersionState === 'loading') { return; }
  roVersionState = 'loading';
  try {
    xhr = new XMLHttpRequest();
    xhr.open('GET', 'version.json', true);
    xhr.onreadystatechange = function () {
      var d;
      if (xhr.readyState !== 4) { return; }
      try {
        d = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && d && typeof d === 'object' && d.version && d.buildDate) {
          roVersion = {
            name: roClean(d.name || RO_TITLE, 120),
            version: roClean(d.version, 60),
            buildDate: roClean(d.buildDate, 60)
          };
          roVersionState = 'ok';
        } else { roVersionState = 'failed'; }
      } catch (e) { roVersionState = 'failed'; }
      roFinishVersion();
    };
    xhr.send(null);
  } catch (e2) { roVersionState = 'failed'; roFinishVersion(); }
}

function roRenderVersion() {
  var ok = (roVersionState === 'ok' && roVersion);
  roById('ro-version-unavailable').hidden = !!ok;
  roById('ro-version-list').hidden = !ok;
  roById('ro-version-copy').hidden = !ok;
  roById('ro-version-msg').textContent = '';
  if (ok) {
    roById('ro-version-name').textContent = roVersion.name;
    roById('ro-version-value').textContent = roVersion.version;
    roById('ro-version-date').textContent = roVersion.buildDate;
  }
}

function roCopyText(text, cb) {
  var ta, okc = false;
  function fallback() {
    try {
      ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      okc = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) { okc = false; }
    cb(okc);
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { cb(true); }, fallback);
      return;
    }
  } catch (e3) { /* fall through */ }
  fallback();
}

function initVersion() {
  var btn = roById('ro-version-btn'), pop = roById('ro-version-pop'), copy = roById('ro-version-copy');
  var isOpen = false;
  if (!btn || !pop || !copy) { return; }

  function close(returnFocus) {
    if (!isOpen) { return; }
    isOpen = false;
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) { btn.focus(); }
  }
  function open() {
    isOpen = true;
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    roById('ro-version-unavailable').textContent = 'Loading\u2026';
    roById('ro-version-unavailable').hidden = false;
    roById('ro-version-list').hidden = true;
    copy.hidden = true;
    roLoadVersion(function () {
      roById('ro-version-unavailable').textContent = 'Version unavailable';
      roRenderVersion();
      if (isOpen) { (copy.hidden ? pop : copy).focus(); }
    });
    pop.focus();
  }

  btn.addEventListener('click', function () { if (isOpen) { close(true); } else { open(); } });
  copy.addEventListener('click', function () {
    if (!roVersion) { return; }
    roCopyText(roVersion.name + ' ' + roVersion.version + ' (' + roVersion.buildDate + ')', function (okc) {
      roById('ro-version-msg').textContent = okc ? 'Copied' : 'Copy failed';
    });
  });
  document.addEventListener('keydown', function (e) {
    if (isOpen && (e.key === 'Escape' || e.key === 'Esc')) { e.preventDefault(); close(true); }
  });
  document.addEventListener('mousedown', function (e) {
    if (isOpen && !pop.contains(e.target) && !btn.contains(e.target)) { close(false); }
  });
  pop.addEventListener('focusout', function (e) {
    var to = e.relatedTarget;
    if (isOpen && to && !pop.contains(to) && to !== btn) { close(false); }
  });
}

/* KNOWN LIMITATION: the new tab's first request carries the original launch query (including
   xsrf_token) because the new tab has no other way to get it; the new tab removes it from its
   address bar after reading it. noopener,noreferrer prevents Referer leakage. entity_ids is
   replaced with the release currently shown. */
function openInNewTab() {
  try {
    var q = new URLSearchParams(LAUNCH_SEARCH || '');
    if (state.releaseId) { q.set('entity_ids', digitsOnly(state.releaseId)); }
    window.open(window.location.origin + window.location.pathname + '?' + q.toString(), '_blank', 'noopener,noreferrer');
  } catch (e) { showError('Could not open a new tab.'); }
}

function initNewTab() {
  var b = roById('ro-newtab-btn');
  if (!b || !roIsEmbedded()) { return; }
  b.hidden = false;
  b.addEventListener('click', openInNewTab);
}

/* Proxy icons in the host dialog's title bar, left of the close X. */
function roAddHostButtons(bar) {
  var hd, ids = ['ro-newtab-btn', 'ro-version-btn'], i, src, p, svg, st, cs;
  if (!bar || bar.querySelector('.ro-host-btns')) { return; }
  hd = bar.ownerDocument;
  cs = hd.createElement('div');
  cs.className = 'ro-host-btns';
  cs.style.cssText = 'position:absolute;top:0;right:56px;height:100%;display:flex;align-items:center;gap:4px;z-index:2';
  for (i = 0; i < ids.length; i++) {
    src = roById(ids[i]);
    if (!src || src.hidden) { continue; }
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

function initHostTitle() {
  var fe, dlg, t;
  if (!roIsEmbedded()) { return; }
  try {
    fe = window.frameElement;
    dlg = fe && fe.closest ? fe.closest('external-action-dialog') : null;
    t = dlg ? dlg.querySelector('.title-bar__title') : null;
    if (!t) { return; }
    if (!t.textContent.trim()) { t.textContent = RO_TITLE; }
    document.body.className += ' ro-host-title';
    roAddHostButtons(dlg.querySelector('.title-bar'));
  } catch (e) { /* cross-origin or unknown host markup: keep the in-frame title bar */ }
}
