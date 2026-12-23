/* Public tab - github.js
 * Same view and install flow as the Gallery tab, but the list is read at runtime from the
 * public repository MicroFocus/octane-external-actions-examples (branch main), anonymously:
 *   GET https://api.github.com/repos/<repo>/git/trees/main?recursive=1   -> one call, cached 10 min (sessionStorage)
 *   GET https://raw.githubusercontent.com/<repo>/main/<folder>/...       -> dist/*.json manifest, README.md, images/, dist/*.zip
 * Every top-level folder that has dist/*.zip is listed. Core SDP calls are the same as the Manager / Gallery:
 *   GET  /external-entity-actions/                          -> registry (installed state)
 *   POST /external-entity-actions/bundle   (octet-stream)   -> install a new action
 *   PUT  /external-entity-actions/{name}/bundle?guid={guid} -> replace an installed action's bundle
 * Security rules of this file:
 *   - GitHub requests: credentials omit, referrerPolicy no-referrer, no Core SDP headers, host and repo are constants.
 *   - README / image / zip URLs are built ONLY from the constants plus tree paths that passed the whitelist
 *     (isSafeName / image regex); a URL found inside fetched content (README, manifest) is never requested or linked.
 *   - README links are rendered as plain text, never as <a href>. All dynamic HTML goes through escapeHtml().
 *   - Nothing is written on load. Install ALWAYS needs the explicit confirmation modal. The downloaded zip is
 *     unreviewed third-party content: only size + zip signature are checked, it is never executed here.
 *   - The XSRF token is only sent to the Core SDP origin; it is never logged, displayed or sent to GitHub.
 * ES5 style (no let/const/arrow/template literals/optional chaining).
 */
(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var config = {
    octaneUrl: (params.get('octane_url') || '').replace(/\/$/, ''),
    sharedSpace: (params.get('shared_space') || '').replace(/[^0-9]/g, ''),
    xsrfToken: params.get('xsrf_token') || ''
  };
  /* Security (F3/S2): the REST target must be the origin this page is served from; never send the token to another host. */
  var ORIGIN_OK = false;
  try { ORIGIN_OK = !!config.octaneUrl && new URL(config.octaneUrl).origin === window.location.origin; } catch (e) { ORIGIN_OK = false; }
  /* Hardening (S1): do not keep the XSRF token in this frame's URL once it was read. */
  try {
    if (params.has('xsrf_token') && window.history && window.history.replaceState) {
      params['delete']('xsrf_token');
      var qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
    }
  } catch (e0) { /* best effort */ }
  var API_BASE = (ORIGIN_OK ? config.octaneUrl : '') + '/api/shared_spaces/' + config.sharedSpace;
  var LIST_URL = API_BASE + '/external-entity-actions/';
  var NEW_BUNDLE_URL = API_BASE + '/external-entity-actions/bundle';

  /* Fixed GitHub constants: the only place hosts / repo / branch are defined. */
  var REPO = 'MicroFocus/octane-external-actions-examples';
  var BRANCH = 'main';
  var COMMIT_URL = 'https://api.github.com/repos/' + REPO + '/commits/' + BRANCH;
  /* Provenance: the branch is resolved to a commit SHA once; the tree, manifests, READMEs and zips are all read at that SHA. */
  var pinSha = '';
  var SHA_RE = /^[0-9a-f]{40}$/;
  function treeUrl() { return 'https://api.github.com/repos/' + REPO + '/git/trees/' + pinSha + '?recursive=1'; }
  function rawBase() { return 'https://raw.githubusercontent.com/' + REPO + '/' + pinSha + '/'; }
  function webBase() { return 'https://github.com/' + REPO + '/tree/' + pinSha + '/'; }
  var CACHE_KEY = 'hub-live-github-v2';
  var CACHE_TTL_MS = 10 * 60 * 1000;
  var MAX_ZIP_BYTES = 50 * 1024 * 1024;
  var MAX_TREE_BYTES = 2 * 1024 * 1024;
  var MAX_MANIFEST_BYTES = 100 * 1024;
  var MAX_README_BYTES = 200 * 1024;
  var MAX_IMAGES = 8;
  var MAX_TEXT = 300; /* manifest strings are cut to this length */
  var SAFE_NAME = /^[A-Za-z0-9._-]+$/;
  var IMAGE_FILE = /^[A-Za-z0-9._ -]+\.(png|jpe?g|gif|webp)$/i;

  var catalog = [];
  var registry = [];
  var registryKnown = false;
  var pending = null;
  var detailItem = null;
  var busy = false;
  var openerInstall = null; /* element to focus when the install modal closes */
  var openerDetail = null;  /* element to focus when the details modal closes */
  /* Workspace scope ("Workspaces (include)" = registry field "workspaces", same as the Manager); see ../../scope.js */
  var scope = window.HubScope ? window.HubScope.create({
    fetchJson: function (u, m, b) { return fetchJson(u, m, b); }, readRegistry: function () { return readRegistry(); },
    apiBase: API_BASE, saveUrl: API_BASE + '/external-entity-actions'
  }) : null;

  function $(id) { return document.getElementById(id); }
  var el = {
    errorBanner: $('error-banner'), loadingContainer: $('loading-container'), loadingStatus: $('loading-status'),
    mainContent: $('main-content'), tbody: $('registry-tbody'), emptyState: $('empty-state'),
    emptyStateTitle: $('empty-state-title'), emptyStateDesc: $('empty-state-desc'), count: $('registry-count'),
    source: $('gh-source'), btnRefresh: $('btn-refresh'), btnClear: $('btn-clear-filters'),
    fName: $('filter-name'), fTitle: $('filter-title'), fType: $('filter-type'),
    fEntity: $('filter-entity-type'), fViews: $('filter-views'), fStatus: $('filter-status'),
    modal: $('install-modal'), modalTitle: $('install-modal-title'), modalText: $('install-modal-text'),
    modalFacts: $('install-modal-facts'), scopeBox: $('scope-box'),
    modalConfirm: $('install-confirm'), modalCancel: $('install-cancel'), modalClose: $('install-modal-close'),
    dModal: $('detail-modal'), dTitle: $('detail-modal-title'), dReadme: $('detail-readme'),
    dImages: $('detail-images'), dClose: $('detail-modal-close'), dClose2: $('detail-close2'),
    dInstall: $('detail-install')
  };

  function escapeHtml(str) {
    if (typeof str !== 'string') { return ''; }
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function showToast(msg, type, duration) {
    type = type || 'default';
    duration = duration || 3500;
    var t = $('toast');
    if (!t) {
      t = document.createElement('div'); t.id = 'toast';
      t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite');
      document.body.appendChild(t);
    }
    t.className = 'toast ' + type;
    t.textContent = msg;
    window.requestAnimationFrame(function () {
      t.classList.add('visible');
      window.setTimeout(function () { t.classList.remove('visible'); }, duration);
    });
  }

  function showError(msg) {
    /* before the shell is visible the banner must live outside it, or it stays hidden */
    if (el.mainContent.style.display === 'none') { el.mainContent.parentNode.insertBefore(el.errorBanner, el.mainContent); }
    el.errorBanner.textContent = msg; el.errorBanner.style.display = 'block';
  }
  function clearError() { el.errorBanner.style.display = 'none'; el.errorBanner.textContent = ''; }

  function describeHttpError(status, body) {
    var desc = '';
    if (body && typeof body === 'object') {
      desc = body.description || body.message || (body.error && body.error.description) || '';
    }
    return 'HTTP ' + status + (desc ? ': ' + desc : '');
  }

  /* ---- Core SDP (same helpers as the Gallery) ---- */
  /* The session cookie holds the current CSRF token; prefer it over the (possibly stale) launch-time token. */
  function currentXsrf() {
    var m = /(?:^|;\s*)XSRF_COOKIE=([^;]+)/.exec(document.cookie || '');
    return m ? m[1] : config.xsrfToken;
  }
  function fetchJson(url, method, jsonBody) {
    var headers = { 'Accept': 'application/json', 'HPECLIENTTYPE': 'HPE_MQM_UI', 'XSRF-HEADER': currentXsrf() };
    var init = { method: method || 'GET', credentials: 'include', headers: headers };
    if (jsonBody !== undefined) { headers['Content-Type'] = 'application/json;charset=UTF-8'; init.body = JSON.stringify(jsonBody); }
    return fetch(url, init).then(function (response) {
      if (response.ok && response.status === 204) { return null; }
      if (response.ok) { return response.json()['catch'](function () { return null; }); }
      return response.json()['catch'](function () { return null; }).then(function (body) {
        throw new Error(describeHttpError(response.status, body));
      });
    });
  }

  function uploadBundle(url, method, blob) {
    var headers = {
      'Accept': '*/*', 'Content-Type': 'application/octet-stream',
      'HPECLIENTTYPE': 'HPE_MQM_UI', 'XSRF-HEADER': currentXsrf()
    };
    return fetch(url, { method: method, credentials: 'include', headers: headers, body: blob }).then(function (response) {
      if (response.ok) { return true; }
      return response.text()['catch'](function () { return ''; }).then(function (text) {
        var body = null;
        try { body = JSON.parse(text); } catch (e) { /* raw text */ }
        var msg = describeHttpError(response.status, body);
        if (!body && text) { msg = msg + ': ' + text; }
        throw new Error(msg);
      });
    });
  }

  /* Anonymous GitHub / raw requests: no cookies, no referrer, no Core SDP headers (nothing of Core SDP leaves the page). */
  function ghFetch(url) {
    return fetch(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' });
  }

  /* Reads a response body with a hard byte limit (sec review M3): Content-Length is checked first, then the
   * stream is read chunk by chunk and aborted as soon as the limit is exceeded (no unbounded buffering). */
  function readLimited(r, max) {
    var len = parseInt((r.headers && r.headers.get('content-length')) || '0', 10), reader, chunks = [], total = 0;
    if (len > max) { return Promise.reject(new Error('the response is larger than the allowed ' + max + ' bytes')); }
    if (!r.body || typeof r.body.getReader !== 'function') {
      return r.arrayBuffer().then(function (b) {
        if (b.byteLength > max) { throw new Error('the response is larger than the allowed ' + max + ' bytes'); }
        return b;
      });
    }
    reader = r.body.getReader();
    function pump() {
      return reader.read().then(function (res) {
        var out, off, k;
        if (res.done) {
          out = new Uint8Array(total); off = 0;
          for (k = 0; k < chunks.length; k++) { out.set(chunks[k], off); off += chunks[k].length; }
          return out.buffer;
        }
        total += res.value.length;
        if (total > max) {
          try { reader.cancel(); } catch (e) { /* ignore */ }
          throw new Error('the response is larger than the allowed ' + max + ' bytes');
        }
        chunks.push(res.value);
        return pump();
      });
    }
    return pump();
  }

  function bufToText(buf) {
    if (typeof TextDecoder !== 'undefined') { return new TextDecoder('utf-8').decode(buf); }
    var a = new Uint8Array(buf), s = '', i;
    for (i = 0; i < a.length; i++) { s += String.fromCharCode(a[i]); }
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }

  function isSafeName(s) { return typeof s === 'string' && SAFE_NAME.test(s) && !/^\.+$/.test(s); }

  /* Builds a raw URL from the fixed base and a whitelisted tree path (each segment encoded). */
  function rawUrl(path) {
    var parts = path.split('/'), i;
    for (i = 0; i < parts.length; i++) { parts[i] = encodeURIComponent(parts[i]); }
    if (!SHA_RE.test(pinSha)) { throw new Error('the GitHub commit was not resolved'); }
    return rawBase() + parts.join('/');
  }

  function clip(s) { return typeof s === 'string' ? s.slice(0, MAX_TEXT) : ''; }

  /* ---- Registry (same rules as the Gallery) ---- */
  function findByNameIn(list, name) {
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].name === name) { return list[i]; }
    }
    return null;
  }

  /* An example counts as installed when any of its action names (from its dist json, else the
   * folder / zip name) is in the registry. */
  function findInstalledIn(list, item) {
    var names = (item.action_names || []).concat([item.folder, item.name]), i, r;
    for (i = 0; i < names.length; i++) {
      r = findByNameIn(list, names[i]);
      if (r) { return r; }
    }
    return null;
  }

  function findInstalled(item) { return findInstalledIn(registry, item); }
  function statusOf(item) { return findInstalled(item) ? 'Installed' : 'Not installed'; }

  /* The shared Common bundle is never installed over or replaced (matched registry name or any name of the example). */
  function touchesCommon(item, installed) {
    var names = (item.action_names || []).concat([item.folder, item.name]), i;
    if (installed && /^common$/i.test(installed.name || '')) { return true; }
    for (i = 0; i < names.length; i++) { if (/^common$/i.test(names[i] || '')) { return true; } }
    return false;
  }

  /* Reads the registry; a partial list (total_count > data.length) is rejected so install state is never guessed. */
  function readRegistry() {
    return fetchJson(LIST_URL).then(function (json) {
      var d = (json && json.data) || [];
      if (json && typeof json.total_count === 'number' && json.total_count > d.length) {
        throw new Error('the server returned only ' + d.length + ' of ' + json.total_count + ' actions');
      }
      return d;
    });
  }

  function downloadText(filename, text) {
    var blob = new Blob([text], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  var registryError = '';
  function loadRegistry() {
    registryError = '';
    return readRegistry().then(function (data) {
      registry = data;
      registryKnown = true;
    })['catch'](function (err) {
      registry = [];
      registryKnown = false;
      registryError = 'Could not read the registry (installed state unknown, install is disabled): ' + err.message;
    });
  }

  /* ---- GitHub catalog ---- */
  function typeLabelOf(modes) {
    var labels = [], i, m, l;
    for (i = 0; i < modes.length; i++) {
      m = modes[i];
      l = m === 'widget' ? 'Widget' : (m === 'side_panel' ? 'Side Panel' : 'New Tab / Admin');
      if (labels.indexOf(l) === -1) { labels.push(l); }
    }
    return labels.length ? labels.join(', ') : 'Unknown';
  }

  function uniq(list, v) { if (v && list.indexOf(v) === -1) { list.push(v); } }

  function applyManifest(item, json) {
    var arr = Object.prototype.toString.call(json) === '[object Array]' ? json : (json ? [json] : []);
    var modes = [], i, j, a;
    item.action_names = []; item.entity_type = []; item.views = []; item.titles = [];
    for (i = 0; i < arr.length && i < 50; i++) {
      a = arr[i];
      if (!a || typeof a !== 'object') { continue; }
      if (typeof a.name === 'string') { uniq(item.action_names, clip(a.name)); }
      if (typeof a.title === 'string') { uniq(item.titles, clip(a.title)); }
      if (a.entity_type && a.entity_type.length) { for (j = 0; j < a.entity_type.length && j < 50; j++) { uniq(item.entity_type, clip(String(a.entity_type[j]))); } }
      if (a.views && a.views.length) { for (j = 0; j < a.views.length && j < 50; j++) { uniq(item.views, clip(String(a.views[j]))); } }
      uniq(modes, a.mode && a.mode.name ? String(a.mode.name) : 'new_tab');
      if (!item.description && a.mode && typeof a.mode.description === 'string') { item.description = clip(a.mode.description); }
    }
    item.title = clip(item.titles.join(', '));
    item.type_label = typeLabelOf(modes);
  }

  /* Builds the example list from the git tree. Only blobs whose folder and file names pass SAFE_NAME are used. */
  function buildItems(tree) {
    var byFolder = {}, items = [], i, p, m, f, e;
    function grp(name) { return byFolder[name] || (byFolder[name] = { zips: [], jsons: {}, shas: {}, readme: '', images: [] }); }
    for (i = 0; i < tree.length; i++) {
      e = tree[i];
      if (!e || e.type !== 'blob' || typeof e.path !== 'string') { continue; }
      p = e.path;
      m = /^([^\/]+)\/dist\/([^\/]+)$/.exec(p);
      if (m) {
        if (!isSafeName(m[1]) || /^[.]/.test(m[1]) || /^zz/i.test(m[1]) || !isSafeName(m[2])) { continue; }
        f = grp(m[1]);
        if (/\.zip$/i.test(m[2])) { f.zips.push({ file: m[2], size: typeof e.size === 'number' ? e.size : 0 }); }
        else if (/\.json$/i.test(m[2])) { f.jsons[m[2].replace(/\.json$/i, '')] = p; }
        else if (/\.sha256$/i.test(m[2])) { f.shas[m[2]] = p; }
        continue;
      }
      m = /^([^\/]+)\/(README\.md|images\/([^\/]+))$/i.exec(p);
      if (m && isSafeName(m[1]) && !/^[.]/.test(m[1]) && !/^zz/i.test(m[1])) {
        if (/^README\.md$/i.test(m[2])) { grp(m[1]).readme = p; }
        else if (m[3] && IMAGE_FILE.test(m[3])) { grp(m[1]).images.push(p); }
      }
    }
    Object.keys(byFolder).forEach(function (folder) {
      var g = byFolder[folder];
      g.zips.forEach(function (z) {
        var base = z.file.replace(/\.zip$/i, '');
        var jk = Object.keys(g.jsons);
        var manifest = g.jsons[base] || (g.zips.length === 1 && jk.length === 1 ? g.jsons[jk[0]] : '');
        if (!isSafeName(base)) { return; }
        items.push({
          folder: folder, name: base, file: z.file, zip_path: folder + '/dist/' + z.file, size_bytes: z.size,
          manifest_path: manifest, sha_path: g.shas[z.file + '.sha256'] || '', readme_path: g.readme, image_paths: g.images.sort().slice(0, MAX_IMAGES),
          title: '', titles: [], type_label: 'Unknown', entity_type: [], views: [], action_names: [], description: ''
        });
      });
    });
    return items;
  }

  /* Cached items come from sessionStorage: re-validate every path before use. */
  function validItem(it) {
    var i;
    if (!it || typeof it !== 'object') { return false; }
    if (!isSafeName(it.folder) || !isSafeName(it.name) || !isSafeName(it.file)) { return false; }
    if (it.zip_path !== it.folder + '/dist/' + it.file || !/\.zip$/i.test(it.file)) { return false; }
    if (it.manifest_path && !(typeof it.manifest_path === 'string' && it.manifest_path.indexOf(it.folder + '/dist/') === 0 && isSafeName(it.manifest_path.slice(it.folder.length + 6)))) { return false; }
    if (it.sha_path && it.sha_path !== it.folder + '/dist/' + it.file + '.sha256') { return false; }
    if (it.readme_path && !(typeof it.readme_path === 'string' && it.readme_path.toLowerCase() === (it.folder + '/readme.md').toLowerCase())) { return false; }
    if (Object.prototype.toString.call(it.image_paths) !== '[object Array]' || it.image_paths.length > MAX_IMAGES) { return false; }
    for (i = 0; i < it.image_paths.length; i++) {
      if (typeof it.image_paths[i] !== 'string' || it.image_paths[i].indexOf(it.folder + '/images/') !== 0 ||
          !IMAGE_FILE.test(it.image_paths[i].slice(it.folder.length + 8))) { return false; }
    }
    if (Object.prototype.toString.call(it.entity_type) !== '[object Array]' || Object.prototype.toString.call(it.views) !== '[object Array]' ||
        Object.prototype.toString.call(it.action_names) !== '[object Array]') { return false; }
    it.title = clip(it.title); it.description = clip(it.description);
    it.entity_type = clipList(it.entity_type); it.views = clipList(it.views);
    it.action_names = clipList(it.action_names); it.titles = clipList(it.titles);
    it.type_label = cleanTypeLabel(it.type_label);
    it.size_bytes = (typeof it.size_bytes === 'number' && isFinite(it.size_bytes) && it.size_bytes >= 0) ? it.size_bytes : 0;
    return true;
  }

  /* L1: every cached array element is coerced to a clipped string; type_label must be built from the known labels only. */
  function clipList(list) {
    var out = [], i;
    if (Object.prototype.toString.call(list) !== '[object Array]') { return out; }
    for (i = 0; i < list.length && i < 50; i++) {
      if (typeof list[i] === 'string' || typeof list[i] === 'number') { out.push(clip(String(list[i]))); }
    }
    return out;
  }

  function cleanTypeLabel(v) {
    var parts, i, ok = ['Widget', 'Side Panel', 'New Tab / Admin'];
    if (typeof v !== 'string') { return 'Unknown'; }
    if (v === 'Unknown') { return v; }
    parts = v.split(', ');
    for (i = 0; i < parts.length; i++) { if (ok.indexOf(parts[i]) === -1) { return 'Unknown'; } }
    return v;
  }

  function validList(list) {
    var out = [], i;
    if (Object.prototype.toString.call(list) !== '[object Array]') { return out; }
    for (i = 0; i < list.length; i++) { if (validItem(list[i])) { out.push(list[i]); } }
    return out;
  }

  function loadManifests(items) {
    return Promise.all(items.map(function (it) {
      if (!it.manifest_path) { return null; }
      return ghFetch(rawUrl(it.manifest_path)).then(function (r) {
        if (!r.ok) { throw new Error('HTTP ' + r.status); }
        return readLimited(r, MAX_MANIFEST_BYTES);
      }).then(function (buf) { applyManifest(it, JSON.parse(bufToText(buf))); })['catch'](function () { /* keep defaults */ });
    }));
  }

  function readCache(allowStale) {
    try {
      var c = JSON.parse(window.sessionStorage.getItem(CACHE_KEY) || 'null');
      if (c && c.items && SHA_RE.test(c.sha || '') && (allowStale || (Date.now() - c.t) < CACHE_TTL_MS)) { pinSha = c.sha; return validList(c.items); }
    } catch (e) { /* no cache */ }
    return null;
  }

  function writeCache(items) {
    try { window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), sha: pinSha, items: items })); } catch (e) { /* ignore */ }
  }

  var catalogError = '';
  /* Clear messages for the GitHub failure states: rate limit (with reset time), missing repository, other HTTP errors. */
  function ghFail(r) {
    var reset, when = '', d;
    if (r.status === 403 || r.status === 429) {
      reset = parseInt(r.headers.get('x-ratelimit-reset') || '', 10);
      if (reset > 0) { d = new Date(reset * 1000); when = ' at ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
      throw new Error('GitHub rate limit reached (anonymous API calls are limited to 60 per hour per IP address, and the limit is shared by everyone behind the same corporate network). Try again' + (when || ' in a while') + ', then use Refresh.');
    }
    if (r.status === 404) { throw new Error('the repository or branch was not found (' + REPO + ', ' + BRANCH + ')'); }
    throw new Error('GitHub answered HTTP ' + r.status);
  }
  function loadCatalog(force) {
    var cached = force ? null : readCache(false);
    catalogError = '';
    if (cached && cached.length) { catalog = cached; return Promise.resolve(); }
    return ghFetch(COMMIT_URL).then(function (rc) {
      if (!rc.ok) { return ghFail(rc); }
      return readLimited(rc, MAX_TREE_BYTES).then(function (b) {
        var j = JSON.parse(bufToText(b));
        if (!j || !SHA_RE.test(j.sha || '')) { throw new Error('GitHub did not return a valid commit for ' + BRANCH); }
        pinSha = j.sha;
        return ghFetch(treeUrl());
      });
    }).then(function (r) {
      if (r.ok) { return readLimited(r, MAX_TREE_BYTES).then(function (buf) { return JSON.parse(bufToText(buf)); }); }
      return ghFail(r);
    }).then(function (json) {
      var items = buildItems((json && json.tree) || []);
      return loadManifests(items).then(function () {
        catalog = items;
        writeCache(items);
        if (json && json.truncated) { catalogError = 'The GitHub listing was truncated: some examples may be missing.'; }
      });
    })['catch'](function (err) {
      var stale = catalog.length ? catalog : readCache(true);
      catalog = stale || [];
      catalogError = 'Could not read the examples from GitHub' + (stale && stale.length ? ' (showing the last list)' : '') + ': ' +
        (err && err.message === 'Failed to fetch' ? 'network request blocked or offline (Failed to fetch). If you are online, your Content Security Policy or proxy must allow api.github.com and raw.githubusercontent.com' : (err && err.message) || 'unknown error');
    });
  }

  function refreshBanner() {
    var msgs = [];
    if (catalogError) { msgs.push(catalogError); }
    if (registryError) { msgs.push(registryError); }
    if (msgs.length) { showError(msgs.join(' ')); } else { clearError(); }
  }

  /* ---- Filters / render ---- */
  function lc(s) { return (s || '').toLowerCase().replace(/^\s+|\s+$/g, ''); }

  function matches(item) {
    if (lc(el.fName.value) && (item.name || '').toLowerCase().indexOf(lc(el.fName.value)) === -1) { return false; }
    if (lc(el.fTitle.value) && (item.title || '').toLowerCase().indexOf(lc(el.fTitle.value)) === -1) { return false; }
    if (el.fType.value && item.type_label !== el.fType.value) { return false; }
    if (lc(el.fEntity.value) && (item.entity_type || []).join(', ').toLowerCase().indexOf(lc(el.fEntity.value)) === -1) { return false; }
    if (lc(el.fViews.value) && (item.views || []).join(', ').toLowerCase().indexOf(lc(el.fViews.value)) === -1) { return false; }
    if (el.fStatus.value && statusOf(item) !== el.fStatus.value) { return false; }
    return true;
  }

  function anyFilter() {
    return !!(lc(el.fName.value) || lc(el.fTitle.value) || el.fType.value || lc(el.fEntity.value) ||
      lc(el.fViews.value) || el.fStatus.value);
  }

  function populateTypeFilter() {
    var labels = [], i, html = '<option value="">All</option>', cur = el.fType.value;
    for (i = 0; i < catalog.length; i++) {
      if (labels.indexOf(catalog[i].type_label) === -1) { labels.push(catalog[i].type_label); }
    }
    labels.sort();
    for (i = 0; i < labels.length; i++) {
      html += '<option value="' + escapeHtml(labels[i]) + '">' + escapeHtml(labels[i]) + '</option>';
    }
    el.fType.innerHTML = html;
    if (cur && labels.indexOf(cur) !== -1) { el.fType.value = cur; }
  }

  function typeClass(label) {
    if (typeof label !== 'string') { return 'type-new-tab'; }
    if (label === 'Widget') { return 'type-widget'; }
    if (label === 'Side Panel') { return 'type-side-panel'; }
    if (label.indexOf('Action') === 0) { return 'type-action'; }
    return 'type-new-tab';
  }

  function render() {
    populateTypeFilter();
    var rows = catalog.filter(matches), i;
    if (anyFilter() && catalog.length > 0) {
      el.count.textContent = rows.length + ' of ' + catalog.length + (catalog.length === 1 ? ' example' : ' examples');
    } else {
      el.count.textContent = catalog.length + (catalog.length === 1 ? ' example' : ' examples');
    }
    el.tbody.innerHTML = '';
    refreshBanner();
    if (catalog.length === 0) {
      el.emptyStateTitle.textContent = catalogError ? 'The examples could not be read from GitHub' : 'No examples found';
      el.emptyStateDesc.textContent = catalogError ? 'See the message above. Use Refresh to retry.' : 'No example with a dist/*.zip was found in the repository.';
      el.emptyState.style.display = 'flex';
      return;
    }
    if (rows.length === 0) {
      el.emptyStateTitle.textContent = 'No examples match the current filters';
      el.emptyStateDesc.textContent = 'Clear a filter above to see more results.';
      el.emptyState.style.display = 'flex';
      return;
    }
    el.emptyState.style.display = 'none';
    rows.sort(function (a, b) { return (a.name || '').localeCompare(b.name || ''); });
    for (i = 0; i < rows.length; i++) { el.tbody.appendChild(renderRow(rows[i])); }
  }

  function dash(s) { return s ? escapeHtml(s) : '<span class="cell-muted">&mdash;</span>'; }

  /* Remove: in-page confirmation (F2, ../../confirm.js), then whole-array PUT after a fresh re-read, then a read-back
   * check (F3, same pattern as guardedWrite in apps/agent-hub/plugin.js): the guid must be gone and the count must be before - 1. */
  function removeInstalled(installed, btn) {
    if (!installed || /^common$/i.test(installed.name || '')) { showToast('The shared "Common" action cannot be removed here.', 'error', 6000); return; }
    var isHub = installed.name === 'extensibility-hub';
    window.HubConfirm.open({
      title: 'Remove this action?',
      text: 'Remove "' + installed.name + '" from the registry?\nThe action stops being available. You can install it again later.',
      warning: isHub ? 'WARNING: this is the Extensibility Hub itself; removing it closes this page.' : '',
      confirmLabel: 'Remove',
      danger: true
    }, function () { removeInstalledNow(installed, btn); });
  }
  function removeInstalledNow(installed, btn) {
    var before = -1;
    btn.disabled = true;
    readRegistry().then(function (fresh) {
      var still = null, i;
      for (i = 0; i < fresh.length; i++) { if (fresh[i] && fresh[i].guid === installed.guid) { still = fresh[i]; break; } }
      if (!still) { throw new Error('it is no longer in the registry'); }
      before = fresh.length;
      return fetchJson(API_BASE + '/external-entity-actions', 'PUT', { data: fresh.filter(function (it) { return it.guid !== installed.guid; }) });
    }).then(function () {
      try { window.parent.postMessage({ type: 'hub-registry-changed' }, window.location.origin); } catch (e) { /* standalone */ }
      return readRegistry().then(function (after) {
        var i, problem = '';
        for (i = 0; i < after.length; i++) { if (after[i] && after[i].guid === installed.guid) { problem = '"' + installed.name + '" is still in the registry'; break; } }
        if (!problem && after.length !== before - 1) { problem = 'the registry has ' + after.length + ' actions, expected ' + (before - 1); }
        registry = after;
        if (problem) {
          showToast('Saved, but the read-back check failed: ' + problem + '. Refresh and check the registry.', 'error', 8000);
        } else {
          showToast('Action "' + installed.name + '" removed.', 'success');
        }
        render();
      }, function (err2) {
        showToast('Removed, but the registry could not be read back: ' + err2.message + '. Refresh to check.', 'error', 8000);
      });
    })['catch'](function (err) {
      showToast('Removal failed: ' + err.message, 'error', 6000);
      btn.disabled = false;
    });
  }
  function downloadZip(item, btn) {
    btn.disabled = true;
    ghFetch(rawUrl(item.zip_path)).then(function (r) {
      if (!r.ok) { throw new Error('HTTP ' + r.status); }
      return readLimited(r, MAX_ZIP_BYTES);
    }).then(function (buf) {
      var b = new Uint8Array(buf);
      if (b.length < 22 || b[0] !== 0x50 || b[1] !== 0x4B) { throw new Error('the file is not a zip'); }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/zip' }));
      a.download = item.file;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      showToast('Downloaded ' + item.file + '.', 'success');
    })['catch'](function (err) {
      showToast('Download failed: ' + err.message, 'error', 6000);
    }).then(function () { btn.disabled = false; });
  }

  function renderRow(item) {    var tr = document.createElement('tr');
    var st = statusOf(item);
    var entityTypes = (item.entity_type || []).join(', ');
    var views = (item.views || []).join(', ');
    var descText = item.folder + (item.description ? ' \u00b7 ' + item.description : '');
    var desc = '<span class="gal-note" title="' + escapeHtml(descText) + '">' + escapeHtml(descText) + '</span>';

    /* UI-L2: one-line clamp; the full value is in the title tooltip (see github.css). */
    tr.innerHTML =
      '<td class="col-name" title="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + desc + '</td>' +
      '<td title="' + escapeHtml(item.title) + '">' + dash(item.title) + '</td>' +
      '<td><span class="status-badge ' + typeClass(item.type_label) + '" title="' + escapeHtml(item.type_label) + '">' + escapeHtml(item.type_label) + '</span></td>' +
      '<td title="' + escapeHtml(entityTypes) + '">' + dash(entityTypes) + '</td>' +
      '<td title="' + escapeHtml(views) + '">' + dash(views) + '</td>' +
      '<td><span class="status-badge ' + (st === 'Installed' ? 'gal-installed' : 'gal-new') + '">' + escapeHtml(st) + '</span>' + (scope && st === 'Installed' ? scope.chipHtml(findInstalled(item)) : '') + '</td>' +
      '<td class="col-narrow"></td>';

    var cell = tr.lastElementChild;
    var dl = document.createElement('button');
    dl.type = 'button';
    dl.className = 'btn-icon';
    dl.textContent = '\u2B07';
    dl.title = 'Download \u2013 save the bundle (.zip) from GitHub';
    dl.setAttribute('aria-label', 'Download bundle of ' + item.name);
    dl.addEventListener('click', function () { downloadZip(item, dl); });
    cell.appendChild(dl);

    var det = document.createElement('button');
    det.type = 'button';
    det.className = 'btn-icon';
    det.textContent = '\u24D8';
    det.title = 'Details \u2013 show the README and screenshots';
    det.setAttribute('aria-label', 'Details of ' + item.name);
    det.addEventListener('click', function () { openDetail(item, det); });
    cell.appendChild(det);

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-icon';
    var lbl = st === 'Installed' ? 'Reinstall' : 'Install';
    btn.textContent = '\u2B06';
    btn.title = st === 'Installed' ? 'Reinstall \u2013 replace the installed bundle with the GitHub version' : 'Install \u2013 download from GitHub and install';
    btn.setAttribute('aria-label', lbl + ' ' + item.name);
    btn.disabled = !registryKnown || busy;
    btn.addEventListener('click', function () { openInstall(item, btn); });
    cell.appendChild(btn);
    if (st === 'Installed' && !touchesCommon(item, findInstalled(item))) {
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'btn-icon danger';
      rm.textContent = '\u2716';
      rm.title = 'Remove \u2013 delete the installed action from the registry';
      rm.setAttribute('aria-label', 'Remove ' + item.name);
      rm.disabled = !registryKnown || busy;
      rm.addEventListener('click', function () { removeInstalled(findInstalled(item), rm); });
      cell.appendChild(rm);
    } else {
      var ph = document.createElement('span');
      ph.className = 'gal-ph';
      cell.appendChild(ph);
    }    return tr;
  }

  /* ---- Busy state: disables every control that could start or disturb a write ---- */
  function scopeOk() { return !scope || !pending || !!pending.scopeCtx || scope.selection().ok; }
  function setBusy(b) {
    var btns = el.tbody.querySelectorAll('button'), i;
    busy = b;
    for (i = 0; i < btns.length; i++) {
      if (btns[i].className.indexOf('gh-install-btn') !== -1) { btns[i].disabled = b || !registryKnown; } else { btns[i].disabled = b; }
    }
    el.btnRefresh.disabled = b;
    el.btnClear.disabled = b;
    el.modalConfirm.disabled = b || !scopeOk();
    el.modalCancel.disabled = b;
    el.modalClose.disabled = b;
    el.dInstall.disabled = b || !registryKnown;
    if (b) { el.modal.setAttribute('aria-busy', 'true'); } else { el.modal.removeAttribute('aria-busy'); }
  }

  /* ---- Focus handling for the two dialogs ---- */
  function restoreFocus(node) {
    try {
      if (node && document.body.contains(node) && !node.disabled) { node.focus(); } else { el.btnRefresh.focus(); }
    } catch (e) { /* ignore */ }
  }

  function trapTab(modal, e) {
    var all = modal.querySelectorAll('button:not([disabled]),input:not([disabled])'), f = [], first, last, n;
    for (n = 0; n < all.length; n++) { if (all[n].offsetParent !== null) { f.push(all[n]); } }
    if (!f.length) { e.preventDefault(); return; }
    first = f[0]; last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  /* ---- Details (README + images) ---- */
  function inline(s) {
    return escapeHtml(s).replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  }

  /* Minimal, safe markdown: headings, bullets, tables, code fences, paragraphs. Links and images become plain text;
   * no raw HTML is passed through and no URL from the README is ever used. */
  function renderMarkdown(md) {
    var lines = md.replace(/\r/g, '').split('\n'), out = [], i, l, h, lvl, inCode = false, inList = false, inTable = false, cells;
    function closeBlocks() {
      if (inList) { out.push('</ul>'); inList = false; }
      if (inTable) { out.push('</table>'); inTable = false; }
    }
    for (i = 0; i < lines.length; i++) {
      l = lines[i];
      if (/^\x60\x60\x60/.test(l)) {
        closeBlocks();
        out.push(inCode ? '</pre>' : '<pre>');
        inCode = !inCode;
        continue;
      }
      if (inCode) { out.push(escapeHtml(l) + '\n'); continue; }
      if (/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l) && inTable) { continue; }
      if (/^\s*\|.*\|\s*$/.test(l)) {
        if (inList) { out.push('</ul>'); inList = false; }
        cells = l.replace(/^\s*\||\|\s*$/g, '').split('|');
        if (!inTable) { out.push('<table>'); inTable = true; }
        out.push('<tr>' + cells.map(function (c) { return '<td>' + inline(c.replace(/^\s+|\s+$/g, '')) + '</td>'; }).join('') + '</tr>');
        continue;
      }
      if (/^\s*[-*]\s+/.test(l)) {
        if (inTable) { out.push('</table>'); inTable = false; }
        if (!inList) { out.push('<ul>'); inList = true; }
        out.push('<li>' + inline(l.replace(/^\s*[-*]\s+/, '')) + '</li>');
        continue;
      }
      closeBlocks();
      h = /^(#{1,3})\s+(.*)$/.exec(l);
      if (h) { lvl = h[1].length + 2; out.push('<h' + lvl + '>' + inline(h[2]) + '</h' + lvl + '>'); } /* # -> h3 (the dialog title is the h2) */
      else if (/^\s*$/.test(l)) { /* blank */ }
      else if (/^\s*!\[.*\]\(.*\)\s*$/.test(l)) { /* image line: whitelisted images are shown below */ }
      else { out.push('<p>' + inline(l) + '</p>'); }
    }
    closeBlocks();
    if (inCode) { out.push('</pre>'); }
    return out.join('');
  }

  function openDetail(item, opener) {
    var i, img, src = webBase() + encodeURIComponent(item.folder);
    detailItem = item;
    openerDetail = opener || null;
    el.dTitle.textContent = item.name;
    el.dReadme.innerHTML = '<p class="gh-source">Source (not a link): ' + escapeHtml(src) + '</p>';
    el.dImages.innerHTML = '';
    el.dInstall.textContent = findInstalled(item) ? 'Reinstall' : 'Install';
    el.dInstall.disabled = !registryKnown || busy;
    el.dModal.style.display = 'flex';
    el.dClose2.focus();
    if (item.readme_path) {
      ghFetch(rawUrl(item.readme_path)).then(function (r) {
        if (!r.ok) { throw new Error('HTTP ' + r.status); }
        return readLimited(r, MAX_README_BYTES * 5).then(bufToText);
      }).then(function (txt) {
        if (detailItem !== item) { return; }
        el.dReadme.innerHTML = '<p class="gh-source">Source (not a link): ' + escapeHtml(src) + '</p>' + renderMarkdown(txt.slice(0, MAX_README_BYTES));
      })['catch'](function (err) {
        if (detailItem === item) { el.dReadme.innerHTML += '<p role="alert">README could not be loaded: ' + escapeHtml(err.message) + '</p>'; }
      });
    } else {
      el.dReadme.innerHTML += '<p>No README in this example.</p>';
    }
    for (i = 0; i < item.image_paths.length; i++) {
      img = document.createElement('img');
      img.alt = item.image_paths[i].replace(/^.*\//, '');
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.src = rawUrl(item.image_paths[i]); /* whitelisted tree path + fixed base only */
      el.dImages.appendChild(img);
    }
  }

  function closeDetail(returnFocus) {
    var op = openerDetail;
    el.dModal.style.display = 'none';
    detailItem = null;
    openerDetail = null;
    el.dImages.innerHTML = '';
    if (returnFocus) { restoreFocus(op); }
  }

  /* ---- Install flow ---- */
  function fact(dt, dd) { return '<dt>' + escapeHtml(dt) + '</dt><dd>' + escapeHtml(dd) + '</dd>'; }

  function openInstall(item, opener) {
    var installed = findInstalled(item);
    pending = { item: item, installed: installed };
    openerInstall = opener || null;
    el.modalTitle.textContent = installed ? 'Replace the installed bundle?' : 'Install this example?';
    el.modalText.textContent = installed
      ? '"' + item.name + '" is already in the registry. Its bundle will be replaced with the version currently on GitHub; registry fields (title, etc.) are kept by Core SDP. The workspace scope is kept unless you change it below.'
      : '"' + item.name + '" will be downloaded from GitHub and added to the external actions registry of this shared space.';
    el.modalFacts.innerHTML =
      fact('Title', item.title || item.name) + fact('Entity type(s)', (item.entity_type || []).join(', ')) +
      fact('Views', (item.views || []).join(', ')) + fact('Source', REPO + ' / ' + item.zip_path + ' (' + BRANCH + ' @ ' + pinSha.slice(0, 7) + ')') +
      fact('Size on GitHub', item.size_bytes + ' bytes') + (installed && scope ? fact('Current scope', scope.describe(installed.workspaces || [])) : '');
    el.modalConfirm.textContent = installed ? 'Replace bundle' : 'Install';
    el.modalCancel.textContent = 'Cancel';
    el.modalConfirm.disabled = false;
    if (scope && el.scopeBox) {
      scope.mount(el.scopeBox, {
        current: installed ? installed.workspaces : [],
        locked: !!(installed && installed.exclude_workspaces && installed.exclude_workspaces.length > 0),
        onChange: function (s) { if (!busy && pending && !pending.scopeCtx) { el.modalConfirm.disabled = !s.ok || !pending.prep || pending.prep.blocking; } }
      });
    }
    el.modalConfirm.disabled = true;
    el.modal.style.display = 'flex';
    el.modalCancel.focus(); /* destructive/untrusted action: the safe button has the initial focus */
    previewZip(item, installed);
  }

  /* Shows what will really be installed: the commit, the ROOT manifest of the zip and every problem found. */
  function previewZip(item, installed) {
    var mine = pending;
    el.modalFacts.insertAdjacentHTML('beforeend', fact('Checking', 'Downloading and checking the bundle\u2026'));
    prepareZip(item, registry, installed).then(function (prep) {
      var m = prep.manifest, h = '', k;
      if (pending !== mine) { return; }
      mine.prep = prep;
      if (m) {
        h += fact('Manifest name', clip(String(m.name || ''))) + fact('Manifest title', clip(String(m.title || ''))) + fact('Manifest url', clip(String(m.url || ''))) +
          fact('Manifest entity type', clipList(m.entity_type).join(', ')) + fact('Manifest views', clipList(m.views).join(', ')) +
          fact('Manifest mode', clip(String(m.mode && m.mode.name ? m.mode.name : '')));
      }
      h += fact('Commit', pinSha) + fact('Integrity check', prep.publisher === 'ok' ? 'SHA-256 matches the checksum published in the repository' :
        'No publisher checksum. SHA-256 computed by this page: ' + (prep.sha256 || 'unavailable'));
      for (k = 0; k < prep.problems.length; k++) { h += fact(prep.problems[k].level === 'error' ? 'Blocked' : prep.problems[k].level === 'info' ? 'Note' : 'Warning', prep.problems[k].msg); }
      h += fact('Security', 'This code will run with the session of every user who opens it in this shared space.');
      el.modalFacts.innerHTML = el.modalFacts.innerHTML.replace(/<dt>Checking<\/dt><dd>[^<]*<\/dd>/, '') + h;
      var sel = scope ? scope.selection() : { ok: true };
      el.modalConfirm.disabled = prep.blocking || !sel.ok;
    }, function (err) {
      if (pending !== mine) { return; }
      el.modalFacts.innerHTML = el.modalFacts.innerHTML.replace(/<dt>Checking<\/dt><dd>[^<]*<\/dd>/, '') +
        fact('Blocked', err && err.message ? err.message : 'The bundle could not be checked.');
    });
  }

  function closeInstall(returnFocus) {
    var op = openerInstall;
    if (busy) { return; }
    el.modal.style.display = 'none';
    pending = null;
    openerInstall = null;
    if (scope) { scope.unmount(); }
    if (returnFocus) { restoreFocus(op); }
  }

  /* Scope step (runs AFTER the bundle write; repeatable for "Retry"): entries that are new since before the write get the chosen
   * include list; on a replace the existing entry gets it only when the user changed it. One PUT of the whole list (as the Manager). */
  function scopeStage(ctx) {
    return readRegistry().then(function (after) {
      var targets = [], i, e;
      for (i = 0; i < after.length; i++) {
        e = after[i];
        if (e && e.guid && !ctx.beforeGuids[e.guid] && e.name === ctx.manifestName && ctx.sel.ids.length > 0) { targets.push({ guid: e.guid, ids: ctx.sel.ids }); }
      }
      if (ctx.installed && ctx.sel.changed && !ctx.sel.locked) { targets.push({ guid: ctx.installed.guid, ids: ctx.sel.ids }); }
      return targets.length ? scope.apply(targets) : true;
    });
  }

  function installDone(item, installed) {
    var op = openerDetail || openerInstall;
    showToast(installed ? 'Bundle replaced for "' + item.name + '".' : 'Example "' + item.name + '" installed.', 'success');
    setBusy(false);
    el.modal.style.display = 'none';
    pending = null;
    openerInstall = null;
    if (scope) { scope.unmount(); }
    closeDetail(false);
    return loadRegistry().then(function () { render(); restoreFocus(op); });
  }

  /* Bundle is in, scope is not: say so clearly, keep the dialog open and offer a retry. */
  function scopeFailed(err, ctx) {
    pending = pending || {};
    pending.scopeCtx = ctx;
    setBusy(false);
    el.modalConfirm.disabled = false;
    el.modalConfirm.textContent = 'Retry applying scope';
    el.modalCancel.textContent = 'Close';
    scope.setStatus('The bundle was installed, but the workspace scope was NOT applied: ' + err.message +
      '. The action may currently be visible in ALL workspaces. Choose "Retry applying scope", or set Workspaces (include) in the Manage tab.');
    showToast('Bundle installed, but the workspace scope was not applied.', 'error', 8000);
    try { window.parent.postMessage({ type: 'hub-registry-changed' }, window.location.origin); } catch (e) { /* standalone */ }
    el.modalConfirm.focus();
    return loadRegistry().then(function () { render(); });
  }

  function retryScope() {
    var ctx = pending && pending.scopeCtx;
    if (!ctx || busy) { return; }
    setBusy(true);
    scope.setStatus('');
    scopeStage(ctx).then(function () {
      return installDone(ctx.item, ctx.installed);
    }, function (err) { return scopeFailed(err, ctx); });
  }

  /* ---- Missing action-configuration.json: build it (at the zip ROOT) from the example's dist/<name>.json manifest ---- */
  function ensureActionConfig(item, buf) {
    var info = HubZip.zipInfo(buf), hasRoot = false, loc;
    if (info.error) { throw new Error(info.error); }
    /* a top-level manifest always counts; a nested one only when it sits in a single wrapping folder (one folder level),
     * otherwise the publisher's manifest is preferred, as before */
    loc = HubZip.locateManifest(info.entries);
    if (loc.entry && (loc.entry.name.split('/').length <= 2 || !item.manifest_path)) { hasRoot = true; }
    if (hasRoot) { return Promise.resolve(buf); }
    if (!item.manifest_path) {
      throw new Error('this example has no action-configuration.json in its zip and publishes no manifest to build one from; it cannot be installed');
    }
    return ghFetch(rawUrl(item.manifest_path)).then(function (r) {
      if (!r.ok) { throw new Error('manifest download failed (HTTP ' + r.status + ')'); }
      return readLimited(r, MAX_MANIFEST_BYTES);
    }).then(function (mb) {
      var j = JSON.parse(bufToText(mb)), a = Object.prototype.toString.call(j) === '[object Array]' ? j : [j], out;
      if (a.length !== 1 || !a[0] || typeof a[0] !== 'object' || typeof a[0].name !== 'string' || typeof a[0].url !== 'string') {
        throw new Error('the example manifest does not describe exactly one valid action; it cannot be installed');
      }
      out = HubZip.addRootFile(buf, HubZip.MANIFEST, JSON.stringify(a[0], null, 2));
      if (!out) { throw new Error('downloaded zip structure is not supported'); }
      return out;
    });
  }

  function sha256Hex(buf) {
    if (!window.crypto || !window.crypto.subtle) { return Promise.resolve(''); }
    return window.crypto.subtle.digest('SHA-256', buf).then(function (d) {
      var u = new Uint8Array(d), s = '', k;
      for (k = 0; k < u.length; k++) { s += ('0' + u[k].toString(16)).slice(-2); }
      return s;
    });
  }

  /* Downloads the zip at the pinned commit, checks it (integrity, optional publisher checksum, ROOT manifest) and returns what would be installed. */
  function prepareZip(item, regList, installed) {
    var out = { buf: null, manifest: null, problems: [], blocking: false, sha256: '', publisher: 'none' };
    return ghFetch(rawUrl(item.zip_path)).then(function (r) {
      if (!r.ok) { throw new Error('download failed (HTTP ' + r.status + ')'); }
      return readLimited(r, MAX_ZIP_BYTES); /* aborts while streaming once 50 MB is exceeded */
    }).then(function (buf) {
      var sig = new Uint8Array(buf.slice(0, 4));
      if (buf.byteLength < 22 || buf.byteLength > MAX_ZIP_BYTES) { throw new Error('downloaded file has an invalid size (' + buf.byteLength + ' bytes)'); }
      if (sig[0] !== 0x50 || sig[1] !== 0x4b || sig[2] !== 0x03 || sig[3] !== 0x04) { throw new Error('downloaded file is not a zip'); }
      out.raw = buf;
      return sha256Hex(buf);
    }).then(function (h) {
      out.sha256 = h;
      if (!item.sha_path) { return null; }
      return ghFetch(rawUrl(item.sha_path)).then(function (r) {
        if (!r.ok) { throw new Error('publisher checksum download failed (HTTP ' + r.status + ')'); }
        return readLimited(r, 4096);
      }).then(function (tb) {
        var m = /[0-9a-f]{64}/i.exec(bufToText(tb));
        if (!m) { throw new Error('the publisher checksum file is not valid'); }
        out.publisher = (h && m[0].toLowerCase() === h) ? 'ok' : 'mismatch';
      });
    }).then(function () {
      if (out.publisher === 'mismatch') { throw new Error('integrity check failed: the zip does not match the checksum published in the repository'); }
      return ensureActionConfig(item, out.raw);
    }).then(function (buf2) {
      out.buf = buf2;
      return HubZip.inspect(buf2, { mode: installed ? 'replace' : 'add', registry: regList, targetName: installed ? installed.name : '' });
    }).then(function (res) {
      out.manifest = res.manifest; out.problems = res.problems; out.blocking = res.blocking;
      if (res.buf) { out.buf = res.buf; } /* normalised layout (wrapping folder / archive clutter); re-inspecting it is a no-op */
      return out;
    });
  }

  function firstError(problems) {
    for (var k = 0; k < problems.length; k++) { if (problems[k].level === 'error') { return problems[k].msg; } }
    return '';
  }

  /* Provenance of installs: kept in this browser only (no server-side store is confirmed); contains no credentials. */
  function recordInstall(item, prep) {
    try {
      var key = 'hub-installs-' + config.sharedSpace, all = JSON.parse(window.localStorage.getItem(key) || '{}');
      all[prep.manifest.name] = { repo: REPO, sha: pinSha, path: item.zip_path, sha256: prep.sha256, installedAt: new Date().toISOString() };
      window.localStorage.setItem(key, JSON.stringify(all));
    } catch (e) { /* storage unavailable */ }
  }

  /* Terms must be accepted before the bundle is written; the scope retry needs no second approval. */
  function confirmInstall() {
    if (!pending || busy) { return; }
    if (pending.scopeCtx) { confirmInstallNow(); return; }
    window.HubTerms.require(function () { if (pending && !busy) { confirmInstallNow(); } });
  }

  function confirmInstallNow() {
    if (!pending || busy) { return; }
    if (pending.scopeCtx) { retryScope(); return; }
    var item = pending.item, installed = pending.installed, freshInstalled = null;
    var sel = scope ? scope.selection() : { ok: true, ids: [], changed: false, locked: false };
    var ctx = { item: item, installed: installed, sel: sel, beforeGuids: {}, manifestName: '' };
    var freshList = [], prepared = pending.prep || null;
    var uploaded = false;
    if (!sel.ok) { showToast(sel.msg, 'warning', 5000); return; }
    if (touchesCommon(item, installed)) { showToast('The shared Common bundle cannot be changed.', 'error'); return; }
    if (!prepared || prepared.blocking) { showToast('This example cannot be installed: ' + (prepared ? firstError(prepared.problems) : 'it was not checked yet'), 'error', 6000); return; }
    setBusy(true);
    if (scope) { scope.setDisabled(true); }
    /* Re-read the registry right before writing (stale / collision / Common guard). */
    readRegistry().then(function (fresh) {
      var gi;
      freshList = fresh;
      for (gi = 0; gi < fresh.length; gi++) { if (fresh[gi] && fresh[gi].guid) { ctx.beforeGuids[fresh[gi].guid] = true; } }
      freshInstalled = findInstalledIn(fresh, item);
      if (touchesCommon(item, freshInstalled)) { throw new Error('The shared Common bundle cannot be changed.'); }
      if (installed && (!freshInstalled || freshInstalled.guid !== installed.guid)) {
        throw new Error('"' + item.name + '" changed in the registry since this page was loaded. Nothing was written; refresh and try again.');
      }
      if (!installed && freshInstalled) {
        throw new Error('"' + item.name + '" was added to the registry by someone else since this page was loaded. Nothing was written; refresh and try again.');
      }
      /* the zip the admin reviewed in the dialog (same commit) is the one that is installed; re-check against the fresh registry */
      return HubZip.inspect(prepared.buf, { mode: installed ? 'replace' : 'add', registry: fresh, targetName: installed ? installed.name : '' });
    }).then(function (res) {
      if (res.blocking) { throw new Error(firstError(res.problems)); }
      ctx.manifestName = res.manifest.name;
      var blob = new Blob([prepared.buf], { type: 'application/octet-stream' });
      if (installed) {
        return uploadBundle(API_BASE + '/external-entity-actions/' + encodeURIComponent(installed.name) +
          '/bundle?guid=' + encodeURIComponent(installed.guid), 'PUT', blob);
      }
      return uploadBundle(NEW_BUNDLE_URL, 'POST', blob);
    }).then(function () {
      uploaded = true;
      recordInstall(item, prepared);
      try { window.parent.postMessage({ type: 'hub-registry-changed' }, window.location.origin); } catch (e) { /* standalone */ }
      return scope ? scopeStage(ctx) : true;
    }).then(function () {
      return installDone(item, installed);
    }, function (err) {
      if (uploaded && scope) { return scopeFailed(err, ctx); }
      setBusy(false);
      if (scope) { scope.setDisabled(false); }
      showToast('Install failed: ' + err.message, 'error', 6000);
      render();
      if (el.modal.style.display !== 'none') { el.modalConfirm.focus(); }
    });
  }

  /* ---- Wiring ---- */
  function refreshAll(force) {
    if (busy) { return Promise.resolve(); }
    setBusy(true);
    el.count.textContent = 'Refreshing\u2026';
    return Promise.all([loadCatalog(force), loadRegistry()]).then(function () {
      setBusy(false);
      render();
    });
  }

  el.btnRefresh.addEventListener('click', function () { refreshAll(true); });
  var tf = [el.fName, el.fTitle, el.fEntity, el.fViews], i;
  for (i = 0; i < tf.length; i++) { tf[i].addEventListener('input', render); }
  el.fType.addEventListener('change', render);
  el.fStatus.addEventListener('change', render);
  el.btnClear.addEventListener('click', function () {
    el.fName.value = ''; el.fTitle.value = ''; el.fType.value = ''; el.fEntity.value = '';
    el.fViews.value = ''; el.fStatus.value = ''; render();
  });
  el.modalCancel.addEventListener('click', function () { closeInstall(true); });
  el.modalClose.addEventListener('click', function () { closeInstall(true); });
  el.modalConfirm.addEventListener('click', confirmInstall);
  el.modal.addEventListener('click', function (e) { if (e.target === el.modal) { closeInstall(true); } });
  el.dClose.addEventListener('click', function () { closeDetail(true); });
  el.dClose2.addEventListener('click', function () { closeDetail(true); });
  el.dInstall.addEventListener('click', function () {
    var it, op;
    if (!detailItem || busy) { return; }
    it = detailItem; op = openerDetail;
    closeDetail(false);
    openInstall(it, op);
  });
  el.dModal.addEventListener('click', function (e) { if (e.target === el.dModal) { closeDetail(true); } });
  document.addEventListener('keydown', function (e) {
    var installOpen = el.modal.style.display !== 'none', detailOpen = el.dModal.style.display !== 'none';
    if (e.key === 'Escape' || e.key === 'Esc') {
      if (installOpen) { closeInstall(true); } else if (detailOpen) { closeDetail(true); }
    } else if (e.key === 'Tab') {
      if (installOpen) { trapTab(el.modal, e); } else if (detailOpen) { trapTab(el.dModal, e); }
    }
  });
  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin || e.source !== window.parent) { return; }
    /* shell activates the tab: refresh only the installed state, never GitHub */
    if (e.data && e.data.type === 'hub-activate' && !busy) { loadRegistry().then(function () { if (!busy) { render(); } }); }
  });

  function init() {
    el.source.textContent = REPO + ' (' + BRANCH + ')';
    el.source.href = 'https://github.com/' + REPO + '/tree/' + BRANCH;
    el.source.title = 'Examples are read anonymously from this public GitHub repository';
    if (!config.octaneUrl || !config.sharedSpace || !ORIGIN_OK) {
      showError(ORIGIN_OK || !config.octaneUrl ? 'Missing octane_url / shared_space in the launch URL \u2014 this plugin must be opened from Core SDP.' :
        'octane_url does not match the origin this page is served from; refusing to send requests there.');
      el.loadingContainer.style.display = 'none';
      return;
    }
    el.loadingStatus.textContent = 'Reading the examples from GitHub and the registry\u2026';
    Promise.all([loadCatalog(false), loadRegistry(), scope ? scope.loadWorkspaces() : null]).then(function () {
      render();
      el.loadingContainer.style.display = 'none';
      el.mainContent.style.display = 'flex';
      var ab = el.mainContent.querySelector('.app-body');
      if (ab) { ab.parentNode.insertBefore(el.errorBanner, ab); }
    });
  }

  init();
})();
