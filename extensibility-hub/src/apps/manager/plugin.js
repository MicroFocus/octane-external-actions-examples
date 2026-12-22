/* External Actions Manager — plugin.js
 * New-Tab plugin (no iframe, no postMessage — see patterns.md §53).
 * All REST calls below are matched to endpoints confirmed via live HAR
 * capture, not invented:
 *   GET  /external-entity-actions/                              -> list
 *   PUT  /external-entity-actions            { data: [...] }    -> whole-array save (edits AND deletes)
 *   POST /external-entity-actions/bundle     (octet-stream zip) -> add new action
 *   PUT  /external-entity-actions/{name}/bundle?guid={guid}     -> replace an existing action's bundle
 * Style: ES5-flavored per patterns.md #48 (no template literals, no bracketed
 * regex literals, no Set built from an array literal, no native blocking
 * dialogs for confirmation). All innerHTML writes go through escapeHtml().
 *
 * NOTE on workspace scoping (workspaces / exclude_workspaces):
 * These two optional array-of-int fields are NOT confirmed against a live
 * HAR capture on this instance — they're added speculatively per request,
 * following the same shape as an "include list" / "exclude list" pattern.
 * If the save endpoint validates entries against a strict schema, PUTting
 * an item with either field may be rejected outright. Test on one
 * low-risk entry before relying on this for anything important; if the
 * save fails, the fields simply aren't supported here and should be
 * removed.
 *
 * NOTE on workspace names: to show names instead of raw IDs, this file
 * calls GET {API_BASE}/workspaces, which is part of Core SDP's documented
 * public REST API but — like the two fields above — has not been
 * confirmed against this specific instance's schema or permissions. If
 * that call fails (404, 403, or unexpected shape), the UI falls back to
 * plain comma-separated numeric-ID text inputs, same as before.
 */
(function () {
  'use strict';

  /* ---- Bootstrap: URL params injected by the manifest ---- */
  var params = new URLSearchParams(window.location.search);
  var config = {
    octaneUrl: (params.get('octane_url') || '').replace(/\/$/, ''),
    sharedSpace: (params.get('shared_space') || '').replace(/[^0-9]/g, ''),
    xsrfToken: params.get('xsrf_token') || '',
    userLogin: params.get('user_login') || ''
  };

  /* Security (F3/S2): the REST target must be the origin this page is served from; never send the token to another host. */
  var ORIGIN_OK = false;
  try { ORIGIN_OK = !!config.octaneUrl && new URL(config.octaneUrl).origin === window.location.origin; } catch (e) { ORIGIN_OK = false; }
  /* Hardening (S1): do not keep the XSRF token in this frame's URL once it was read (it is already in config). */
  try {
    if (params.has('xsrf_token') && window.history && window.history.replaceState) {
      params['delete']('xsrf_token');
      var qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
    }
  } catch (e0) { /* best effort */ }

  var API_BASE = (ORIGIN_OK ? config.octaneUrl : '') + '/api/shared_spaces/' + config.sharedSpace;
  var LIST_URL = API_BASE + '/external-entity-actions/';
  var SAVE_URL = API_BASE + '/external-entity-actions';
  var NEW_BUNDLE_URL = API_BASE + '/external-entity-actions/bundle';
  /* Public Core SDP REST API resource, NOT HAR-confirmed on this specific
   * instance the way the endpoints above are — see the workspace-scoping
   * note near the top of this file. Falls back gracefully if unavailable. */
  var WORKSPACES_URL = API_BASE + '/workspaces?fields=id,name&limit=1000';

  function updateBundleUrl(name, guid) {
    return API_BASE + '/external-entity-actions/' + encodeURIComponent(name) +
      '/bundle?guid=' + encodeURIComponent(guid);
  }

  /* ---- Reference data (generated from instance-schema.md / icons.md — not hand-typed) ---- */
  var VALID_ENTITY_TYPES = [
    'api_access', 'bdd_spec', 'defect', 'epic', 'feature', 'gherkin_test', 'list_node',
    'milestone', 'pipeline', 'pipeline_run', 'product_area', 'quality_story', 'release',
    'requirement', 'requirement_document', 'requirement_folder',
    'run', 'run_automated', 'run_manual', 'run_suite', 'scenario_test', 'sharedspace_user', 'site_user',
    'story', 'task', 'team', 'test', 'test_manual', 'test_suite', 'work_item',
    'workspace_user'
  ];

  var VALID_ICONS = [
    'action', 'action-mini', 'add-after', 'add-before', 'add-call-to-test', 'add-defect',
    'add-defect2', 'add-field', 'add-folder', 'add-main', 'add-normal', 'add-requirement',
    'add-scenario', 'add-section', 'add-step-artemis', 'add-step-call-to-test', 'add-step-nlt', 'add-step-simple',
    'add-step-validate', 'add-sub-category', 'add-test', 'add-validate-step', 'alert-standalone', 'all-fields',
    'arrow', 'ascending', 'assign-to', 'assign-to-me', 'assign-to-role', 'attach',
    'attach-add', 'attach-undo', 'automated', 'automated-task', 'automated-w-warning', 'back',
    'backlog-item', 'budget', 'bug', 'bulk-update', 'busy', 'calendar',
    'charts-gallery', 'check', 'children', 'clear-12', 'clear-column', 'clear-table',
    'close', 'close-micro', 'close-small', 'cloud', 'cloud-software', 'collapse',
    'collapse-all', 'collapse-tree', 'collate', 'column-duplicate', 'column-insert-left', 'column-insert-right',
    'columns', 'comments', 'community', 'configuration', 'copy', 'copy-link',
    'copy-steps', 'cut', 'cycle', 'data-base', 'date-time', 'decrease-indent',
    'defect', 'defect-link', 'defect-new', 'defect2', 'define-value', 'define-view',
    'delete', 'delete-all', 'delete-bold', 'delete-circle', 'delete-light', 'delete-micro',
    'descending', 'details', 'direct-link', 'document', 'document-configuration', 'document-database',
    'document-excel', 'document-html', 'document-image', 'document-job', 'document-office', 'document-outlook',
    'document-pdf', 'document-powerpoint', 'document-unknown', 'document-user', 'document-xml', 'down',
    'down-side-line', 'down10', 'download', 'droid', 'drop-thin-10', 'duplicate',
    'duplicate-cross-ws', 'edit', 'edit-sm', 'environment', 'excel', 'expand',
    'expand-all', 'expand-tree', 'expand-tree-down', 'expert-star', 'expert-star-unchecked', 'export',
    'export-excel', 'export-html', 'export-pdf', 'export-task', 'export-word', 'external-report',
    'failure-analysis', 'favorite', 'favorite-unchecked', 'favorite-undo', 'feature', 'feature-not-in-filter',
    'file', 'filter', 'filter-add', 'filter-arrow-down', 'filter-arrow-up', 'filter-off',
    'folder', 'from', 'full-pane', 'gauge', 'generic-values', 'gherkin-scenario',
    'gherkin-test', 'go-to', 'go-to-document', 'go-to-link-default', 'go-to-link-hover', 'go-to-run-suite',
    'go-to-test', 'go-to-test-suite', 'group', 'group-by', 'group-undo', 'hashtag',
    'help', 'hierarchy-grid-checked', 'hierarchy-grid-partial-checked', 'hierarchy-grid-unchecked', 'home', 'host',
    'icon-default-entity-class', 'import', 'incident', 'include-users', 'include-users-internal', 'increase-indent',
    'indirect-link', 'info', 'info-invert', 'insert-row-below', 'insert-to-test', 'invalid-fields',
    'jenkins', 'key-regenerate', 'key-revoke', 'lab', 'layout', 'left',
    'left10', 'link', 'link-parameter', 'link-sys-m', 'linked', 'linked-to-req',
    'load', 'lock', 'mail', 'manage', 'marker-top-wide', 'menu',
    'merge', 'message', 'minus', 'minus-12', 'monitor', 'move-down',
    'move-left', 'move-monitor', 'move-right', 'move-up', 'multiple', 'my-favorites',
    'my-vulnerabilities', 'my-work-items', 'new', 'new-entity', 'new-test-set', 'not-automated',
    'open-folder', 'open-in-sprinter', 'open-tab', 'os-linux', 'os-mac', 'os-windows',
    'pagination-back', 'pagination-forward', 'pane-close', 'pane-open', 'panel-to-down', 'panel-to-left',
    'panel-to-left-10', 'panel-to-right', 'panel-to-right-10', 'parameter', 'paste', 'path',
    'pause', 'performance', 'pic', 'pin', 'pinned', 'planning',
    'plus', 'plus-10', 'plus-12', 'plus-6', 'plus-8', 'plus-small',
    'preview', 'print', 'properties', 'quality-story', 'recent', 'refresh',
    'release', 'release-activate', 'release-current', 'release-current-clear', 'release-de-activate', 'reminder',
    'remove', 'remove-from-test', 'rename', 'rename2', 'report', 'requirement',
    'reset', 'reset-test-set', 'restore', 'right', 'right10', 'row-clear',
    'row-duplicate', 'row-insert-above', 'rows', 'rss', 'rules', 'run',
    'save', 'save-as-new', 'save-as-template', 'script', 'script-download', 'search',
    'search-hide', 'seen', 'seen-off', 'select-all', 'select-fields', 'select-grid',
    'select-none', 'select-partial', 'set', 'set-micro', 'settings', 'settings-back',
    'share', 'share-unchecked', 'shared-isolated-space-add', 'shared-space', 'shared-space-add', 'shared-space-isolated',
    'shift', 'show-unassigned-only', 'snapshot', 'sorting', 'spinner-arrow-down', 'spinner-arrow-right',
    'spinner-arrow-up', 'split', 'split-button', 'split-pane', 'split-pane-2', 'split-workitem',
    'status-not-completed', 'step', 'stop', 'storage', 'storage-off', 'synchronizer',
    'system', 'table', 'table-select', 'tag', 'tags', 'task',
    'task2', 'tasks', 'team', 'team-city', 'test', 'test-automated',
    'test-defect', 'test-lab', 'test-manual', 'test-run', 'test-sets', 'theme',
    'theme-not-in-filter', 'toggle-filters-off', 'topology', 'transaction', 'tree-hierarchy', 'tree-hierarchy-flat',
    'tree-hierarchy-with-descendants', 'triangle', 'type-compound-test', 'type-defect', 'type-feature', 'type-feature-not-in-filter',
    'type-generic', 'type-gherkin-automated-run', 'type-gherkin-test', 'type-incident', 'type-pipeline', 'type-quality-story',
    'type-release', 'type-run-automated', 'type-run-manual', 'type-run-manual-suite', 'type-story', 'type-team',
    'type-test-automated', 'type-test-manual', 'type-test-manual-suite', 'type-test-suite', 'type-theme', 'type-theme-not-in-filter',
    'un-assign-to-role', 'unlink-sys-m', 'up10', 'update', 'upgrade', 'upload',
    'user', 'user-active', 'user-female', 'user-group', 'user-inactive', 'user-male',
    'user-story', 'validate-all', 'version', 'view-size-full', 'view-size-restore', 'visual-coverage',
    'vulnerabilities', 'web', 'widget-height-double', 'widget-height-single', 'win-service', 'xml',
    'zoom', 'zoom-actual', 'zoom-in', 'zoom-out'
  ];

  /* ---- State ---- */
  var registry = [];
  var registrySnapshot = '';
  var workspaceList = [];   /* [{ id, name }], sorted by name; empty if unavailable */
  var workspaceMap = {};    /* id -> name, only populated when workspaceList is */
  var workspacesAvailable = false;
  var pendingReplaceName = null;
  var pendingReplaceGuid = null;
  var pendingDeleteGuid = null;
  var pendingUpload = null;      /* { mode: 'add' | 'replace', file, name, guid } waiting for the confirm modal */
  var uploadBusy = false;
  /* Workspace scope for Add new / Replace bundle: registry field "workspaces" ("Workspaces (include)"), the same field saveEdit() writes; see ../../scope.js */
  var scope = window.HubScope ? window.HubScope.create({
    fetchJson: function (u, m, b) { return fetchJson(u, m, b); }, readRegistry: function () { return readRegistry(); },
    apiBase: API_BASE, saveUrl: SAVE_URL
  }) : null;
  var editBaseline = '';         /* canonical JSON of the entry as it was when the edit / delete modal opened */

  /* ---- DOM refs ---- */
  var el = {
    errorBanner: document.getElementById('error-banner'),
    loadingContainer: document.getElementById('loading-container'),
    loadingStatus: document.getElementById('loading-status'),
    mainContent: document.getElementById('main-content'),
    tbody: document.getElementById('registry-tbody'),
    emptyState: document.getElementById('empty-state'),
    registryCount: document.getElementById('registry-count'),
    btnRefresh: document.getElementById('btn-refresh'),
    btnAddNew: document.getElementById('btn-add-new'),
    fileAddNew: document.getElementById('file-add-new'),
    fileReplaceBundle: document.getElementById('file-replace-bundle'),
    editModal: document.getElementById('edit-modal'),
    editModalTitle: document.getElementById('edit-modal-title'),
    editModalBody: document.getElementById('edit-modal-body'),
    editSave: document.getElementById('edit-save'),
    editCancel: document.getElementById('edit-cancel'),
    editModalClose: document.getElementById('edit-modal-close'),
    deleteModal: document.getElementById('delete-modal'),
    deleteModalText: document.getElementById('delete-modal-text'),
    deleteConfirm: document.getElementById('delete-confirm'),
    deleteCancel: document.getElementById('delete-cancel'),
    deleteModalClose: document.getElementById('delete-modal-close'),
    filterName: document.getElementById('filter-name'),
    filterTitle: document.getElementById('filter-title'),
    filterType: document.getElementById('filter-type'),
    filterEntityType: document.getElementById('filter-entity-type'),
    filterViews: document.getElementById('filter-views'),
    filterScope: document.getElementById('filter-scope'),
    btnClearFilters: document.getElementById('btn-clear-filters'),
    emptyStateTitle: document.getElementById('empty-state-title'),
    emptyStateDesc: document.getElementById('empty-state-desc'),
    uploadModal: document.getElementById('upload-modal'),
    uploadModalTitle: document.getElementById('upload-modal-title'),
    uploadModalText: document.getElementById('upload-modal-text'),
    uploadModalWarn: document.getElementById('upload-modal-warning'),
    uploadConfirm: document.getElementById('upload-confirm'),
    uploadCancel: document.getElementById('upload-cancel'),
    uploadModalClose: document.getElementById('upload-modal-close')
  };

  /* ---- Small utilities ---- */
  function escapeHtml(str) {
    if (typeof str !== 'string') { return ''; }
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function showToast(msg, type, duration) {
    type = type || 'default';
    duration = duration || 3500;
    var t = document.getElementById('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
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
    el.errorBanner.textContent = msg;
    el.errorBanner.style.display = 'block';
  }

  function clearError() {
    el.errorBanner.style.display = 'none';
    el.errorBanner.textContent = '';
  }

  function updateLoadingStatus(msg) {
    if (el.loadingStatus) { el.loadingStatus.textContent = msg || ''; }
  }

  function describeHttpError(status, body) {
    var desc = '';
    if (body && typeof body === 'object') {
      desc = body.description || body.message || (body.error && body.error.description) || '';
    }
    return 'HTTP ' + status + (desc ? ': ' + desc : '');
  }

  /* ---- Fetch helpers ----
   * Two distinct helpers because the registry API genuinely uses two
   * content types: JSON for the list/save endpoints, raw octet-stream
   * for the bundle upload endpoints. Mirrors upload.py exactly. */
  /* The session cookie holds the current CSRF token; prefer it over the (possibly stale) launch-time token. */
  function currentXsrf() {
    var m = /(?:^|;\s*)XSRF_COOKIE=([^;]+)/.exec(document.cookie || '');
    return m ? m[1] : config.xsrfToken;
  }

  function fetchJson(url, method, jsonBody) {
    /* HPECLIENTTYPE + XSRF-HEADER on every call (GET included) — confirmed
     * required on this exact site-admin endpoint via live HAR capture; the
     * general per-plugin client-type convention (patterns.md §34) does not
     * apply here, §7's fixed 'HPE_MQM_UI' does. */
    var headers = {
      'Accept': 'application/json',
      'HPECLIENTTYPE': 'HPE_MQM_UI',
      'XSRF-HEADER': currentXsrf()
    };
    var opts = { method: method || 'GET', credentials: 'include', headers: headers };
    if (jsonBody !== undefined) {
      headers['Content-Type'] = 'application/json;charset=UTF-8';
      opts.body = JSON.stringify(jsonBody);
    }
    return fetch(url, opts).then(function (response) {
      if (response.ok) {
        if (response.status === 204) { return null; }
        return response.json()['catch'](function () { return null; });
      }
      return response.json()['catch'](function () { return null; }).then(function (body) {
        throw new Error(describeHttpError(response.status, body));
      });
    });
  }

  function uploadBundle(url, method, file) {
    var headers = {
      'Accept': '*/*',
      'Content-Type': 'application/octet-stream',
      'HPECLIENTTYPE': 'HPE_MQM_UI',
      'XSRF-HEADER': currentXsrf()
    };
    return fetch(url, { method: method, credentials: 'include', headers: headers, body: file })
      .then(function (response) {
        if (response.ok) { return true; }
        return response.text()['catch'](function () { return ''; }).then(function (text) {
          var body = null;
          try { body = JSON.parse(text); } catch (e) { /* not JSON, keep raw text */ }
          var msg = describeHttpError(response.status, body);
          if (!body && text) { msg = msg + ': ' + text; }
          throw new Error(msg);
        });
      });
  }

  /* ---- Registry helpers ---- */
  function snapshotOf(list) {
    var ids = list.map(function (it) { return (it.guid || '') + ':' + (it.name || ''); });
    ids.sort();
    return ids.join('|');
  }

  /* Canonical JSON (key order ignored) so a changed field of an entry is detected, not only a changed guid/name. */
  function canon(o) {
    if (Array.isArray(o)) { return '[' + o.map(canon).join(',') + ']'; }
    if (o && typeof o === 'object') {
      return '{' + Object.keys(o).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(o[k]); }).join(',') + '}';
    }
    return JSON.stringify(o);
  }

  function entrySig(list, guid) {
    var it = findByGuid(list, guid);
    return it ? canon(it) : '';
  }

  /* Reads the registry. A partial list (total_count > data.length) is rejected: it must never be written back as a whole array. */
  function readRegistry() {
    return fetchJson(LIST_URL, 'GET').then(function (json) {
      var d = (json && json.data) || [];
      if (json && typeof json.total_count === 'number' && json.total_count > d.length) {
        throw new Error('The server returned only ' + d.length + ' of ' + json.total_count + ' actions. Nothing was changed; try again later.');
      }
      return d;
    });
  }

  function typeOf(item) {
    if (item.dialog) { return { cls: 'type-action', label: 'Action (' + item.dialog + ')' }; }
    if (item.mode && item.mode.name === 'widget') { return { cls: 'type-widget', label: 'Widget' }; }
    if (item.mode && item.mode.name === 'side_panel') { return { cls: 'type-side-panel', label: 'Side Panel' }; }
    if (item.mode && item.mode.name === 'aviator_chat') { return { cls: 'type-power', label: 'Power action' }; }
    return { cls: 'type-new-tab', label: 'New Tab / Admin' };
  }

  /* Resolves an id to "Name (#id)" when we have the name, else "#id". */
  function workspaceLabel(id) {
    var name = workspaceMap[id];
    return name ? (name + ' (#' + id + ')') : ('#' + id);
  }

  function workspaceIdsToNames(ids) {
    return ids.map(workspaceLabel).join(', ');
  }

  /* Builds the table cell HTML for the "Workspace scope" column, with
   * Included and Excluded shown as separate lines. */
  function formatWorkspaceScopeCell(item) {
    var inc = item.workspaces || [];
    var exc = item.exclude_workspaces || [];
    if (inc.length === 0 && exc.length === 0) {
      return '<span class="cell-muted">All workspaces</span>';
    }
    var lines = [];
    if (inc.length > 0) {
      lines.push('<div class="scope-line"><span class="scope-label">Included:</span> ' + escapeHtml(workspaceIdsToNames(inc)) + '</div>');
    }
    if (exc.length > 0) {
      lines.push('<div class="scope-line"><span class="scope-label">Excluded:</span> ' + escapeHtml(workspaceIdsToNames(exc)) + '</div>');
    }
    return lines.join('');
  }

  /* ---- Reusable multi-select checklist dropdown (entity type + workspaces) ---- */
  function workspaceAnchorLabel(selectedIds) {
    if (selectedIds.length === 0) { return 'None selected'; }
    if (selectedIds.length === 1) { return workspaceLabel(selectedIds[0]); }
    return selectedIds.length + ' selected';
  }

  function buildWorkspaceDropdownHtml(ddId, anchorId, selectedIds, checkClass) {
    var itemsHtml = '';
    for (var i = 0; i < workspaceList.length; i++) {
      var w = workspaceList[i];
      var checked = selectedIds.indexOf(w.id) !== -1 ? ' checked' : '';
      itemsHtml += '<li><label><input type="checkbox" class="' + checkClass + '" value="' + w.id + '"' + checked + '/> ' +
        escapeHtml(w.name) + ' (#' + w.id + ')</label></li>';
    }
    /* F1: ids that are selected on the saved entry but missing from the loaded workspace list stay visible and checked, so a save never drops them. */
    for (var x = 0; x < selectedIds.length; x++) {
      if (!workspaceMap.hasOwnProperty(selectedIds[x])) {
        itemsHtml += '<li><label><input type="checkbox" class="' + checkClass + '" value="' + Number(selectedIds[x]) + '" checked/> #' +
          Number(selectedIds[x]) + ' (not in the loaded workspace list)</label></li>';
      }
    }
    var html = '<div id="' + ddId + '" class="dropdown-check-list">';
    html += '<span class="anchor" id="' + anchorId + '">' + escapeHtml(workspaceAnchorLabel(selectedIds)) + '</span>';
    html += '<ul class="items">' + itemsHtml + '</ul>';
    html += '</div>';
    return html;
  }

  function wireWorkspaceDropdown(ddId, anchorId, checkClass) {
    var dd = document.getElementById(ddId);
    if (!dd) { return; }
    var anchor = document.getElementById(anchorId);
    anchor.addEventListener('click', function (e) {
      e.stopPropagation();
      dd.classList.toggle('visible');
    });
    var checks = dd.querySelectorAll('.' + checkClass);
    for (var i = 0; i < checks.length; i++) {
      checks[i].addEventListener('change', function () {
        var selected = [];
        var cs = dd.querySelectorAll('.' + checkClass);
        for (var k = 0; k < cs.length; k++) { if (cs[k].checked) { selected.push(Number(cs[k].value)); } }
        anchor.textContent = workspaceAnchorLabel(selected);
      });
    }
  }

  function collectWorkspaceSelection(ddId, checkClass, fallbackInputId) {
    var dd = document.getElementById(ddId);
    if (dd) {
      var checks = dd.querySelectorAll('.' + checkClass);
      var out = [];
      for (var i = 0; i < checks.length; i++) { if (checks[i].checked) { out.push(Number(checks[i].value)); } }
      return out;
    }
    var input = document.getElementById(fallbackInputId);
    return input ? parseWorkspaceIds(input.value) : [];
  }

  /* Row key: the guid, or the name for entries that have no guid (e.g. Power actions created in the product UI). */
  function keyOf(it) { return (it && it.guid) ? it.guid : (it && it.name ? 'name:' + it.name : ''); }

  function findByGuid(list, guid) {
    if (!guid) { return null; }
    for (var i = 0; i < list.length; i++) {
      if (keyOf(list[i]) === guid) { return list[i]; }
    }
    return null;
  }

  /* ---- Load & render ---- */
  function loadRegistry() {
    clearError();
    return readRegistry().then(function (data) {
      registry = data;
      registrySnapshot = snapshotOf(registry);
      render();
    })['catch'](function (err) {
      showError('Failed to load the registry: ' + err.message);
    });
  }

  /* Best-effort: never blocks init, never surfaces an error banner. If this
   * fails, buildEditFormHtml() and formatWorkspaceScopeCell() fall back to
   * raw numeric IDs (workspacesAvailable stays false). */
  function loadWorkspaces() {
    return fetchJson(WORKSPACES_URL, 'GET').then(function (json) {
      var data = (json && json.data) || [];
      var list = [];
      for (var i = 0; i < data.length; i++) {
        var w = data[i];
        if (w && w.id !== undefined && w.id !== null) {
          list.push({ id: Number(w.id), name: w.name || ('Workspace ' + w.id) });
        }
      }
      list.sort(function (a, b) { return a.name.localeCompare(b.name); });
      workspaceList = list;
      workspaceMap = {};
      for (var j = 0; j < list.length; j++) { workspaceMap[list[j].id] = list[j].name; }
      workspacesAvailable = list.length > 0;
    })['catch'](function () {
      workspaceList = [];
      workspaceMap = {};
      workspacesAvailable = false;
    });
  }

  /* ---- Column filters ---- */
  function getFilterValues() {
    return {
      name: el.filterName.value.toLowerCase().replace(/^\s+|\s+$/g, ''),
      title: el.filterTitle.value.toLowerCase().replace(/^\s+|\s+$/g, ''),
      type: el.filterType.value,
      entityType: el.filterEntityType.value.toLowerCase().replace(/^\s+|\s+$/g, ''),
      views: el.filterViews.value.toLowerCase().replace(/^\s+|\s+$/g, ''),
      scope: el.filterScope.value.toLowerCase().replace(/^\s+|\s+$/g, '')
    };
  }

  function anyFilterActive(f) {
    return !!(f.name || f.title || f.type || f.entityType || f.views || f.scope);
  }

  function scopeSearchText(item) {
    var inc = item.workspaces || [];
    var exc = item.exclude_workspaces || [];
    if (inc.length === 0 && exc.length === 0) { return 'all workspaces'; }
    var parts = [];
    if (inc.length > 0) { parts.push('included: ' + workspaceIdsToNames(inc)); }
    if (exc.length > 0) { parts.push('excluded: ' + workspaceIdsToNames(exc)); }
    return parts.join(' ').toLowerCase();
  }

  function itemMatchesFilters(item, f) {
    if (f.name && (item.name || '').toLowerCase().indexOf(f.name) === -1) { return false; }
    if (f.title && (item.title || '').toLowerCase().indexOf(f.title) === -1) { return false; }
    if (f.type && typeOf(item).label !== f.type) { return false; }
    if (f.entityType && (item.entity_type || []).join(', ').toLowerCase().indexOf(f.entityType) === -1) { return false; }
    if (f.views && (item.views || []).join(', ').toLowerCase().indexOf(f.views) === -1) { return false; }
    if (f.scope && scopeSearchText(item).indexOf(f.scope) === -1) { return false; }
    return true;
  }

  /* Rebuilds the Type filter's <option> list from what's actually in the
   * registry, preserving the current selection if it's still valid. */
  function populateTypeFilterOptions() {
    var labels = [];
    for (var i = 0; i < registry.length; i++) {
      var label = typeOf(registry[i]).label;
      if (labels.indexOf(label) === -1) { labels.push(label); }
    }
    labels.sort();
    var current = el.filterType.value;
    var html = '<option value="">All</option>';
    for (var j = 0; j < labels.length; j++) {
      html += '<option value="' + escapeHtml(labels[j]) + '">' + escapeHtml(labels[j]) + '</option>';
    }
    el.filterType.innerHTML = html;
    if (current && labels.indexOf(current) !== -1) { el.filterType.value = current; }
  }

  function clearFilters() {
    el.filterName.value = '';
    el.filterTitle.value = '';
    el.filterType.value = '';
    el.filterEntityType.value = '';
    el.filterViews.value = '';
    el.filterScope.value = '';
    render();
  }

  function render() {
    populateTypeFilterOptions();
    var filters = getFilterValues();
    var filtered = registry.filter(function (it) { return itemMatchesFilters(it, filters); });

    if (anyFilterActive(filters) && registry.length > 0) {
      el.registryCount.textContent = filtered.length + ' of ' + registry.length +
        (registry.length === 1 ? ' entry' : ' entries');
    } else {
      el.registryCount.textContent = registry.length + (registry.length === 1 ? ' entry' : ' entries');
    }

    el.tbody.innerHTML = '';

    if (registry.length === 0) {
      el.emptyStateTitle.textContent = 'No entries in the registry';
      el.emptyStateDesc.textContent = 'Use \u201cAdd new action\u201d to upload a bundle.';
      el.emptyState.style.display = 'block';
      return;
    }
    if (filtered.length === 0) {
      el.emptyStateTitle.textContent = 'No entries match the current filters';
      el.emptyStateDesc.textContent = 'Clear a filter above to see more results.';
      el.emptyState.style.display = 'block';
      return;
    }
    el.emptyState.style.display = 'none';

    var rows = filtered.slice().sort(function (a, b) {
      var c = sortValue(a).localeCompare(sortValue(b), undefined, { numeric: true, sensitivity: 'base' });
      if (c === 0) { c = (a.name || '').localeCompare(b.name || ''); }
      return sortDir * c;
    });

    for (var i = 0; i < rows.length; i++) {
      el.tbody.appendChild(renderRow(rows[i]));
    }
  }

  var sortKey = 'title', sortDir = 1;
  function sortValue(it) {
    switch (sortKey) {
      case 'name': return it.name || '';
      case 'type': return typeOf(it).label || '';
      case 'entity': return (it.entity_type || []).join(', ');
      case 'views': return (it.views || []).join(', ');
      case 'scope': return scopeSearchText(it);
      default: return it.title || '';
    }
  }
  function applySort(th) {
    var key = th.getAttribute('data-sort'), ths = document.querySelectorAll('th.sortable'), k;
    if (key === sortKey) { sortDir = -sortDir; } else { sortKey = key; sortDir = 1; }
    for (k = 0; k < ths.length; k++) { ths[k].removeAttribute('aria-sort'); }
    th.setAttribute('aria-sort', sortDir === 1 ? 'ascending' : 'descending');
    render();
  }
  (function () {
    var ths = document.querySelectorAll('th.sortable'), k;
    for (k = 0; k < ths.length; k++) {
      (function (th) {
        th.addEventListener('click', function () { applySort(th); });
        th.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); applySort(th); }
        });
      })(ths[k]);
    }
  })();

  /* Downloads the action's current bundle as <name>.zip (GET .../bundle returns the zip). Read-only; the file is saved only on this click. */
  function downloadBundle(item, btn) {
    if (btn.disabled) { return; }
    btn.disabled = true;
    fetch(API_BASE + '/external-entity-actions/' + encodeURIComponent(item.name) + '/bundle?guid=' + encodeURIComponent(item.guid),
      { method: 'GET', credentials: 'include', headers: { 'Accept': '*/*', 'HPECLIENTTYPE': 'HPE_MQM_UI', 'XSRF-HEADER': currentXsrf() } })
      .then(function (response) {
        if (!response.ok) { throw new Error('HTTP ' + response.status); }
        return response.arrayBuffer();
      }).then(function (buf) {
        var b = new Uint8Array(buf);
        if (b.length < 4 || b[0] !== 0x50 || b[1] !== 0x4B) { throw new Error('the server did not return a zip file'); }
        var blob = new Blob([buf], { type: 'application/zip' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = item.name + '.zip';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
        showToast('Downloaded ' + item.name + '.zip (' + buf.byteLength + ' bytes).', 'success');
      })['catch'](function (err) {
        showToast('Download failed: ' + err.message, 'error', 6000);
      }).then(function () { btn.disabled = false; });
  }

  function renderRow(item) {
    var tr = document.createElement('tr');
    var t = typeOf(item);
    var entityTypes = (item.entity_type || []).join(', ');
    var views = (item.views || []).join(', ');

    tr.innerHTML =
      '<td class="col-name">' + escapeHtml(item.title || item.name || '') + '</td>' +
      '<td>' + escapeHtml(item.name || '') + '</td>' +
      '<td><span class="status-badge ' + t.cls + '">' + escapeHtml(t.label) + '</span></td>' +
      '<td>' + (entityTypes ? escapeHtml(entityTypes) : '<span class="cell-muted">&mdash;</span>') + '</td>' +
      '<td>' + (views ? escapeHtml(views) : '<span class="cell-muted">&mdash;</span>') + '</td>' +
      '<td>' + formatWorkspaceScopeCell(item) + '</td>' +
      '<td class="col-narrow"></td>';

    var actionsCell = tr.lastElementChild;

    var editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn-icon';
    editBtn.title = 'Edit fields';
    editBtn.setAttribute('aria-label', 'Edit ' + (item.title || item.name || ''));
    editBtn.textContent = '\u270E';
    editBtn.addEventListener('click', function () { openEditModal(keyOf(item)); });

    var replaceBtn = document.createElement('button');
    replaceBtn.type = 'button';
    replaceBtn.className = 'btn-icon';
    replaceBtn.title = 'Replace bundle (.zip)';
    replaceBtn.setAttribute('aria-label', 'Replace bundle of ' + (item.title || item.name || ''));
    replaceBtn.textContent = '\u2B06';
    replaceBtn.addEventListener('click', function () { startReplaceBundle(item.name, item.guid); });

    var downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'btn-icon';
    downloadBtn.title = 'Download bundle (.zip)';
    downloadBtn.setAttribute('aria-label', 'Download bundle of ' + (item.title || item.name || ''));
    downloadBtn.textContent = '\u2B07';
    downloadBtn.addEventListener('click', function () { downloadBundle(item, downloadBtn); });

    var deleteBtn = document.createElement('button');    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-icon danger';
    deleteBtn.title = 'Remove from registry';
    deleteBtn.setAttribute('aria-label', 'Remove ' + (item.title || item.name || '') + ' from registry');
    deleteBtn.textContent = '\u2716';
    deleteBtn.addEventListener('click', function () { openDeleteModal(keyOf(item)); });

    actionsCell.appendChild(editBtn);
    if (item.guid) { actionsCell.appendChild(downloadBtn); actionsCell.appendChild(replaceBtn); }
    actionsCell.appendChild(deleteBtn);

    return tr;
  }

  /* ---- Edit modal (structured form — name/guid/mode are read-only) ---- */
  /* G6: the shared Common action must never be edited or removed from this tool. */
  var COMMON_MSG = 'The shared "Common" action cannot be edited or removed here: other actions depend on it.';
  function isCommon(it) { return !!it && /^common$/i.test(String(it.name || '')); }

  /* F7: tell the shell the registry changed so other tabs reload. A2-A4: focus returns to the opener; Tab stays inside the open dialog. */
  function notifyShell() { try { window.parent.postMessage({ type: 'hub-registry-changed' }, window.location.origin); } catch (eN) { /* standalone */ } }
  var modalOpener = null;
  function rememberOpener() { modalOpener = document.activeElement; }
  function restoreOpener() { if (modalOpener && modalOpener.focus && document.body.contains(modalOpener)) { try { modalOpener.focus(); } catch (eF) { /* ignore */ } } modalOpener = null; }
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') { return; }
    var ov = [el.editModal, el.deleteModal, el.uploadModal], i, open = null, f, first, last;
    for (i = 0; i < ov.length; i++) { if (ov[i] && ov[i].style.display === 'flex') { open = ov[i]; } }
    if (!open) { return; }
    f = open.querySelectorAll('button:not([disabled]), input:not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]), a[href]');
    if (!f.length) { return; }
    first = f[0]; last = f[f.length - 1];
    if (!open.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  function openEditModal(guid) {
    var item = findByGuid(registry, guid);
    if (isCommon(item)) { showToast(COMMON_MSG, 'error', 6000); return; }
    if (!item) {
      showToast('This entry no longer exists in the registry \u2014 refreshing.', 'warning');
      loadRegistry();
      return;
    }
    editBaseline = canon(item);
    rememberOpener();
    el.editModalTitle.textContent = 'Edit: ' + item.name;
    el.editModalBody.innerHTML = '' + buildEditFormHtml(item);
    el.editModal.style.display = 'flex';
    el.editModal.setAttribute('data-guid', guid);
    wireEntityTypeDropdown();
    if (workspacesAvailable) {
      wireWorkspaceDropdown('dd-workspaces-include', 'workspaces-include-anchor', 'edit-ws-include-check');
      wireWorkspaceDropdown('dd-workspaces-exclude', 'workspaces-exclude-anchor', 'edit-ws-exclude-check');
    }
  }

  function wireEntityTypeDropdown() {
    var dd = document.getElementById('dd-entity-type');
    if (!dd) { return; }
    var anchor = document.getElementById('entity-type-anchor');
    var checks = dd.querySelectorAll('.edit-entity-type-check');

    anchor.addEventListener('click', function (e) {
      e.stopPropagation();
      dd.classList.toggle('visible');
    });

    for (var i = 0; i < checks.length; i++) {
      checks[i].addEventListener('change', function () {
        updateEntityTypeAnchor();
      });
    }
  }

  function updateEntityTypeAnchor() {
    var dd = document.getElementById('dd-entity-type');
    if (!dd) { return; }
    var anchor = document.getElementById('entity-type-anchor');
    var checks = dd.querySelectorAll('.edit-entity-type-check');
    var selected = [];
    for (var i = 0; i < checks.length; i++) {
      if (checks[i].checked) { selected.push(checks[i].value); }
    }
    if (selected.length === 0) { anchor.textContent = 'None selected'; }
    else if (selected.length === 1) { anchor.textContent = selected[0]; }
    else { anchor.textContent = selected.length + ' selected'; }
  }

  function closeEditModal() {
    el.editModal.style.display = 'none';
    el.editModal.setAttribute('data-guid', '');
    restoreOpener();
  }

  function buildEditFormHtml(item) {
    var viewOptions = ['list', 'details', 'dashboard'];
    var currentViews = item.views || [];
    /* F1: views already on the entry but not offered in the fixed list stay visible and checked. */
    for (var vx = 0; vx < currentViews.length; vx++) {
      if (typeof currentViews[vx] === 'string' && viewOptions.indexOf(currentViews[vx]) === -1) { viewOptions.push(currentViews[vx]); }
    }
    var viewChecks = '';
    for (var i = 0; i < viewOptions.length; i++) {
      var v = viewOptions[i];
      var checked = currentViews.indexOf(v) !== -1 ? ' checked' : '';
      viewChecks += '<label class="form-checkline"><input type="checkbox" class="edit-view" value="' +
        escapeHtml(v) + '"' + checked + '/> ' + escapeHtml(v) + '</label>';
    }

    var dialogVal = item.dialog || '';
    var singleEntityVal = (item.single_entity === true) ? 'true' :
      (item.single_entity === false) ? 'false' : '';

    var html = '';
    html += '<div class="form-row">';
    html += '<div class="form-group"><span class="form-label">Name</span>';
    html += '<input class="form-input" type="text" value="' + escapeHtml(item.name || '') + '" readonly/>';
    html += '<span class="form-hint">Read-only \u2014 the bundle endpoints key off this value.</span></div>';
    html += '<div class="form-group"><span class="form-label">GUID</span>';
    html += '<input class="form-input" type="text" value="' + escapeHtml(item.guid || '') + '" readonly/></div>';
    html += '</div>';

    html += '<div class="form-group" style="margin-bottom:12px;"><span class="form-label">Title</span>';
    html += '<input class="form-input" id="edit-title" type="text" value="' + escapeHtml(item.title || '') + '"/></div>';

    var entityTypeChecks = '';
    var currentEntityTypes = item.entity_type || [];
    var etOptions = VALID_ENTITY_TYPES.slice();
    /* F1: entity types on the entry that are not in the fixed list stay visible and checked. */
    for (var ex = 0; ex < currentEntityTypes.length; ex++) {
      if (typeof currentEntityTypes[ex] === 'string' && etOptions.indexOf(currentEntityTypes[ex]) === -1) { etOptions.push(currentEntityTypes[ex]); }
    }
    for (var e = 0; e < etOptions.length; e++) {
      var etVal = etOptions[e];
      var etChecked = currentEntityTypes.indexOf(etVal) !== -1 ? ' checked' : '';
      entityTypeChecks += '<li><label><input type="checkbox" class="edit-entity-type-check" value="' +
        escapeHtml(etVal) + '"' + etChecked + '/> ' + escapeHtml(etVal) + '</label></li>';
    }
    var entityAnchorLabel = currentEntityTypes.length === 0 ? 'None selected' :
      (currentEntityTypes.length === 1 ? currentEntityTypes[0] : currentEntityTypes.length + ' selected');

    var iconDatalist = '<datalist id="icons-datalist">';
    for (var ic = 0; ic < VALID_ICONS.length; ic++) {
      iconDatalist += '<option value="' + VALID_ICONS[ic] + '"></option>';
    }
    iconDatalist += '</datalist>';

    html += '<div class="form-row">';
    html += '<div class="form-group"><span class="form-label">Icon</span>';
    html += '<input class="form-input" id="edit-icon" type="text" list="icons-datalist" autocomplete="off" value="' + escapeHtml(item.icon || '') + '"/>';
    html += iconDatalist;
    html += '<span class="form-hint">Start typing to search icons.md (' + VALID_ICONS.length + ' available).</span></div>';
    html += '<div class="form-group"><span class="form-label">Entity type(s)</span>';
    html += '<div id="dd-entity-type" class="dropdown-check-list">';
    html += '<span class="anchor" id="entity-type-anchor">' + escapeHtml(entityAnchorLabel) + '</span>';
    html += '<ul class="items">' + entityTypeChecks + '</ul>';
    html += '</div>';
    html += '<span class="form-hint">Pick one or more \u2014 common entity types.</span></div>';
    html += '</div>';

    html += '<div class="form-row">';
    html += '<div class="form-group"><span class="form-label">Dialog</span>';
    html += '<select class="form-select" id="edit-dialog">';
    html += '<option value=""' + (dialogVal === '' ? ' selected' : '') + '>\u2014 (New Tab)</option>';
    html += '<option value="small"' + (dialogVal === 'small' ? ' selected' : '') + '>small</option>';
    html += '<option value="medium"' + (dialogVal === 'medium' ? ' selected' : '') + '>medium</option>';
    html += '<option value="large"' + (dialogVal === 'large' ? ' selected' : '') + '>large</option>';
    html += '</select></div>';
    html += '<div class="form-group"><span class="form-label">Single entity</span>';
    html += '<select class="form-select" id="edit-single-entity">';
    html += '<option value=""' + (singleEntityVal === '' ? ' selected' : '') + '>\u2014 (omitted)</option>';
    html += '<option value="true"' + (singleEntityVal === 'true' ? ' selected' : '') + '>true</option>';
    html += '<option value="false"' + (singleEntityVal === 'false' ? ' selected' : '') + '>false</option>';
    html += '</select></div>';
    html += '</div>';

    html += '<div class="form-group" style="margin-bottom:12px;"><span class="form-label">Views</span>';
    html += '<div>' + viewChecks + '</div></div>';

    var currentWorkspaces = item.workspaces || [];
    var currentExcludeWorkspaces = item.exclude_workspaces || [];
    html += '<div class="form-row">';
    html += '<div class="form-group"><span class="form-label">Workspaces (include)</span>';
    if (workspacesAvailable) {
      html += buildWorkspaceDropdownHtml('dd-workspaces-include', 'workspaces-include-anchor', currentWorkspaces, 'edit-ws-include-check');
      html += '<span class="form-hint">Leave none checked to allow all workspaces.</span>';
    } else {
      html += '<input class="form-input" id="edit-workspaces" type="text" placeholder="e.g. 1002, 1004" value="' + escapeHtml(currentWorkspaces.join(', ')) + '"/>';
      html += '<span class="form-hint">Workspace names couldn\u2019t be loaded on this instance \u2014 comma-separated IDs. Leave blank for all workspaces.</span>';
    }
    html += '</div>';
    html += '<div class="form-group"><span class="form-label">Exclude workspaces</span>';
    if (workspacesAvailable) {
      html += buildWorkspaceDropdownHtml('dd-workspaces-exclude', 'workspaces-exclude-anchor', currentExcludeWorkspaces, 'edit-ws-exclude-check');
    } else {
      html += '<input class="form-input" id="edit-exclude-workspaces" type="text" placeholder="e.g. 1001, 1005" value="' + escapeHtml(currentExcludeWorkspaces.join(', ')) + '"/>';
      html += '<span class="form-hint">Comma-separated workspace IDs to hide the action from.</span>';
    }
    html += '</div>';
    html += '</div>';

    html += '<label class="form-checkline" style="margin-bottom:12px;">';
    html += '<input type="checkbox" id="edit-events"' + (item.events ? ' checked' : '') + '/> events</label>';

    html += '<div class="form-group" style="margin-bottom:12px;"><span class="form-label">URL</span>';
    html += '<textarea class="form-textarea" id="edit-url">' + escapeHtml(item.url || '') + '</textarea></div>';

    if (item.mode) {
      html += '<div class="form-group"><span class="form-label">Mode (read-only)</span>';
      html += '<div class="mode-readonly-box">' + escapeHtml(JSON.stringify(item.mode, null, 2)) + '</div>';
      html += '<span class="form-hint">Widget / side-panel mode fields aren\u2019t editable here, to avoid corrupting a working configuration.</span></div>';
    }

    return html;
  }

  function collectEditForm() {
    wsBad = [];
    var views = [];
    var checks = el.editModalBody.querySelectorAll('.edit-view');
    for (var i = 0; i < checks.length; i++) {
      if (checks[i].checked) { views.push(checks[i].value); }
    }
    var entityType = [];
    var etChecks = el.editModalBody.querySelectorAll('.edit-entity-type-check');
    for (var j = 0; j < etChecks.length; j++) {
      if (etChecks[j].checked) { entityType.push(etChecks[j].value); }
    }
    var dialogVal = document.getElementById('edit-dialog').value;
    var singleEntityVal = document.getElementById('edit-single-entity').value;
    var workspaces = collectWorkspaceSelection('dd-workspaces-include', 'edit-ws-include-check', 'edit-workspaces');
    var excludeWorkspaces = collectWorkspaceSelection('dd-workspaces-exclude', 'edit-ws-exclude-check', 'edit-exclude-workspaces');

    return {
      title: document.getElementById('edit-title').value,
      icon: document.getElementById('edit-icon').value,
      entity_type: entityType,
      views: views,
      events: document.getElementById('edit-events').checked,
      url: document.getElementById('edit-url').value,
      dialog: dialogVal,
      dialogOmit: !dialogVal,
      singleEntity: singleEntityVal,
      singleEntityOmit: !singleEntityVal,
      workspaces: workspaces,
      excludeWorkspaces: excludeWorkspaces
    };
  }

  var wsBad = [];
  function parseWorkspaceIds(raw) {
    if (!raw) { return []; }
    var parts = raw.split(',');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var trimmed = parts[i].replace(/^\s+|\s+$/g, '');
      if (trimmed === '') { continue; }
      var n = Number(trimmed);
      if (isFinite(n) && Math.floor(n) === n && n > 0) { out.push(n); } else { wsBad.push(trimmed); }
    }
    return out;
  }


  function saveEdit() {
    var guid = el.editModal.getAttribute('data-guid');
    var form = collectEditForm();

    if (!form.title || !form.title.replace(/^\s+|\s+$/g, '')) {
      showToast('Title is required.', 'warning', 5000);
      return;
    }
    if (form.entity_type.length === 0) {
      showToast('Select at least one entity type.', 'warning', 5000);
      return;
    }

    if (form.icon && VALID_ICONS.indexOf(form.icon) === -1) {
      showToast('"' + form.icon + '" isn\u2019t in icons.md \u2014 saving anyway, but it may not render.', 'warning', 5000);
    }

    if (wsBad.length > 0) {
      showToast('Invalid workspace id(s): ' + wsBad.join(', ') + '. Use positive whole numbers only. Nothing was saved.', 'error', 7000);
      return;
    }
    var urlIssue = window.HubZip ? window.HubZip.urlTokenIssue(form.url) : null;
    if (urlIssue) {
      showToast('Blocked: the URL contains {xsrf_token} but does not point into {bundle_url}/ (host: ' + urlIssue.host + '). That would send your session token to another site.', 'error', 9000);
      return;
    }
    if (form.workspaces.length > 0 && form.excludeWorkspaces.length > 0) {
      showToast('Use either an include list or an exclude list, not both.', 'warning', 5000);
      return;
    }

    el.editSave.disabled = true;

    readRegistry().then(function (freshList) {
      if (isCommon(findByGuid(freshList, guid))) { throw new Error(COMMON_MSG); }
      if (snapshotOf(freshList) !== registrySnapshot || entrySig(freshList, guid) !== editBaseline) {
        throw new Error('STALE');
      }
      var newList = freshList.map(function (it) {
        if (keyOf(it) !== guid) { return it; }
        var updated = {};
        for (var k in it) { if (it.hasOwnProperty(k)) { updated[k] = it[k]; } }
        updated.title = form.title;
        updated.icon = form.icon;
        updated.entity_type = form.entity_type;
        updated.views = form.views;
        if (form.events || it.hasOwnProperty('events')) { updated.events = form.events; }
        updated.url = form.url;
        if (form.dialogOmit) { delete updated.dialog; } else { updated.dialog = form.dialog; }
        if (form.singleEntityOmit) { delete updated.single_entity; } else { updated.single_entity = (form.singleEntity === 'true'); }
        if (form.workspaces.length === 0) { delete updated.workspaces; } else { updated.workspaces = form.workspaces; }
        if (form.excludeWorkspaces.length === 0) { delete updated.exclude_workspaces; } else { updated.exclude_workspaces = form.excludeWorkspaces; }
        return updated;
      });
      return fetchJson(SAVE_URL, 'PUT', { data: newList });
    }).then(function () {
      notifyShell();
      showToast('Changes saved.', 'success');
      closeEditModal();
      return loadRegistry();
    })['catch'](function (err) {
      if (err.message === 'STALE') {
        showToast('The registry changed since you loaded it \u2014 reload and try again.', 'warning', 5000);
      } else {
        showToast('Save failed: ' + err.message, 'error', 5000);
      }
    }).then(function () {
      el.editSave.disabled = false;
    });
  }

  /* ---- Delete modal (with explicit orphaned-bundle warning) ---- */
  function openDeleteModal(guid) {
    var item = findByGuid(registry, guid);
    if (!item) { return; }
    if (isCommon(item)) { showToast(COMMON_MSG, 'error', 6000); return; }
    pendingDeleteGuid = guid;
    rememberOpener();
    editBaseline = canon(item);
    el.deleteModalText.textContent = 'Remove "' + item.name + '"' + (item.title ? ' (' + item.title + ')' : '') + ' from the registry?' + (item.name === 'extensibility-hub' ? ' WARNING: this is the Extensibility Hub itself; removing it closes this page.' : '');
    el.deleteModal.style.display = 'flex';
  }

  function closeDeleteModal() {
    el.deleteModal.style.display = 'none';
    pendingDeleteGuid = null;
    restoreOpener();
  }

  function confirmDelete() {
    var guid = pendingDeleteGuid;
    if (!guid) { return; }
    el.deleteConfirm.disabled = true;

    readRegistry().then(function (freshList) {
      if (isCommon(findByGuid(freshList, guid))) { throw new Error(COMMON_MSG); }
      if (snapshotOf(freshList) !== registrySnapshot || entrySig(freshList, guid) !== editBaseline) {
        throw new Error('STALE');
      }
      var newList = freshList.filter(function (it) { return keyOf(it) !== guid; });
      return fetchJson(SAVE_URL, 'PUT', { data: newList });
    }).then(function () {
      notifyShell();
      showToast('Entry removed.', 'success');
      closeDeleteModal();
      return loadRegistry();
    })['catch'](function (err) {
      if (err.message === 'STALE') {
        showToast('The registry changed since you loaded it \u2014 reload and try again.', 'warning', 5000);
      } else {
        showToast('Removal failed: ' + err.message, 'error', 5000);
      }
    }).then(function () {
      el.deleteConfirm.disabled = false;
    });
  }

  /* ---- Add new / replace bundle ---- */
  function startAddNew() {
    el.fileAddNew.value = '';
    el.fileAddNew.click();
  }

  function startReplaceBundle(name, guid) {
    pendingReplaceName = name;
    pendingReplaceGuid = guid;
    el.fileReplaceBundle.value = '';
    el.fileReplaceBundle.click();
  }

  /* F4/G3: neither Add nor Replace uploads straight after the file pick: a confirm modal names the target first. */
  function formatSize(n) {
    if (n >= 1048576) { return (n / 1048576).toFixed(1) + ' MB'; }
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  function openUploadModal(mode, file, name, guid, insp) {
    rememberOpener();
    pendingUpload = { mode: mode, file: file, name: name || '', guid: guid || '' };
    var existing = null;
    var i;
    if (mode === 'add') {
      var stem = file.name.replace(/\.zip$/i, '');
      for (i = 0; i < registry.length; i++) {
        if (registry[i] && typeof registry[i].name === 'string' && registry[i].name.toLowerCase() === stem.toLowerCase()) { existing = registry[i]; break; }
      }
      el.uploadModalTitle.textContent = 'Add this bundle as a new action?';
      el.uploadModalText.textContent = 'File "' + file.name + '" (' + formatSize(file.size) + ') will be uploaded and registered as a new external action in shared space ' + config.sharedSpace + '.';
      if (existing) {
        el.uploadModalWarn.textContent = 'An action named "' + existing.name + '" already exists. The upload may be rejected or may overwrite it. To update it, cancel and use "Replace bundle" on that row.';
        el.uploadModalWarn.style.display = 'block';
      } else {
        el.uploadModalWarn.textContent = '';
        el.uploadModalWarn.style.display = 'none';
      }
      el.uploadConfirm.textContent = 'Upload and add';
    } else {
      el.uploadModalTitle.textContent = 'Replace the bundle of "' + name + '"?';
      el.uploadModalText.textContent = 'The bundle of "' + name + '" will be replaced with "' + file.name + '" (' + formatSize(file.size) + '). The change is immediate and the hub cannot restore the old bundle files.';
      el.uploadModalWarn.textContent = 'The old bundle files are overwritten and no backup is made: keep your own copy of the old bundle if you need it.';
      el.uploadModalWarn.style.display = 'block';
      el.uploadConfirm.textContent = 'Replace bundle';
    }
    el.uploadConfirm.disabled = false;
    el.uploadCancel.textContent = 'Cancel';
    if (insp) {
      var msgs = [], bl = false, pi;
      for (pi = 0; pi < insp.problems.length; pi++) { msgs.push((insp.problems[pi].level === 'error' ? 'Blocked: ' : insp.problems[pi].level === 'info' ? 'Note: ' : 'Warning: ') + insp.problems[pi].msg); }
      if (insp.manifest) { msgs.unshift('Manifest inside the zip: "' + insp.manifest.name + '". This code will run with the session of every user who opens the action.'); pendingUpload.manifestName = insp.manifest.name; }
      /* the reviewed (possibly repacked) zip is the one uploaded; see HubZip.inspect layout rules */
      if (insp.buf && insp.layout && insp.layout.repacked) {
        pendingUpload.body = new Blob([insp.buf], { type: 'application/octet-stream' });
        msgs.push('Size after tidying: ' + formatSize(insp.buf.byteLength) + '.');
      }
      if (insp.blocking) { bl = true; pendingUpload.blocked = true; el.uploadConfirm.disabled = true; }
      if (msgs.length) { el.uploadModalWarn.textContent = (el.uploadModalWarn.textContent ? el.uploadModalWarn.textContent + ' ' : '') + msgs.join(' '); el.uploadModalWarn.style.display = 'block'; }
    }
    if (scope) {
      var curEntry = mode === 'replace' ? findByGuid(registry, guid) : null;
      scope.mount(document.getElementById('scope-box'), {
        current: curEntry ? curEntry.workspaces : [],
        locked: !!(curEntry && curEntry.exclude_workspaces && curEntry.exclude_workspaces.length > 0),
        onChange: function (s) { if (!uploadBusy && pendingUpload && !pendingUpload.scopeCtx) { el.uploadConfirm.disabled = !s.ok || !!pendingUpload.blocked; } }
      });
    }
    el.uploadModal.style.display = 'flex';
    (el.uploadConfirm.disabled ? el.uploadCancel : el.uploadConfirm).focus();
  }

  function closeUploadModal() {
    if (uploadBusy) { return; }
    el.uploadModal.style.display = 'none';
    pendingUpload = null;
    restoreOpener();
    pendingReplaceName = null;
    pendingReplaceGuid = null;
    if (scope) { scope.unmount(); }
    el.uploadCancel.textContent = 'Cancel';
  }

  /* Scope step (after the bundle write, repeatable for "Retry"): new entries get the chosen include list; on a replace the existing
   * entry only when the user changed it. One PUT of the whole list (same call as saveEdit), then re-read + verify (scope.js). */
  function uploadScopeStage(ctx) {
    return readRegistry().then(function (after) {
      var targets = [], i, e;
      for (i = 0; i < after.length; i++) {
        e = after[i];
        if (e && e.guid && !ctx.beforeGuids[e.guid] && ctx.sel.ids.length > 0 && (!ctx.p.manifestName || e.name === ctx.p.manifestName)) { targets.push({ guid: e.guid, ids: ctx.sel.ids }); }
      }
      if (ctx.p.mode === 'replace' && ctx.sel.changed && !ctx.sel.locked) { targets.push({ guid: ctx.p.guid, ids: ctx.sel.ids }); }
      return targets.length ? scope.apply(targets) : true;
    });
  }

  function uploadScopeFailed(err, p) {
    uploadBusy = false;
    p.scopeCtx = p.scopeCtx || null;
    el.uploadConfirm.disabled = false;
    el.uploadConfirm.textContent = 'Retry applying scope';
    el.uploadCancel.textContent = 'Close';
    scope.setStatus('The bundle was uploaded, but the workspace scope was NOT applied: ' + err.message +
      '. The action may currently be visible in ALL workspaces. Choose "Retry applying scope", or set Workspaces (include) with Edit.');
    showToast('Bundle uploaded, but the workspace scope was not applied.', 'error', 8000);
    el.btnAddNew.disabled = false;
    return loadRegistry();
  }

  /* Terms must be accepted before the bundle is written; the scope retry needs no second approval. */
  function confirmUpload() {
    var q = pendingUpload;
    if (!q || uploadBusy) { return; }
    if (q.blocked) { showToast('This bundle failed the safety check and cannot be uploaded.', 'error'); return; }
    if (q.scopeCtx) { confirmUploadNow(); return; }
    window.HubTerms.require(function () { if (pendingUpload && !uploadBusy) { confirmUploadNow(); } });
  }

  function confirmUploadNow() {
    var p = pendingUpload;
    if (!p || uploadBusy) { return; }
    if (p.blocked) { showToast('This bundle failed the safety check and cannot be uploaded.', 'error'); return; }
    var sel, ctx, uploaded = false;
    if (p.scopeCtx) {
      /* retry of the scope step only: the bundle is already written */
      uploadBusy = true;
      el.uploadConfirm.disabled = true;
      scope.setStatus('');
      uploadScopeStage(p.scopeCtx).then(function () {
        showToast('Workspace scope applied.', 'success');
        uploadBusy = false;
        closeUploadModal();
        return loadRegistry();
      }, function (err) { return uploadScopeFailed(err, p); });
      return;
    }
    sel = scope ? scope.selection() : { ok: true, ids: [], changed: false, locked: false };
    if (!sel.ok) { showToast(sel.msg, 'warning', 5000); return; }
    ctx = { p: p, sel: sel, beforeGuids: {} };
    uploadBusy = true;
    el.uploadConfirm.disabled = true;
    el.btnAddNew.disabled = true;
    if (scope) { scope.setDisabled(true); }
    var okMsg = '';
    readRegistry().then(function (fresh) {
      var gi;
      for (gi = 0; gi < fresh.length; gi++) { if (fresh[gi] && fresh[gi].guid) { ctx.beforeGuids[fresh[gi].guid] = true; } }
      if (p.mode === 'replace') {
        var cur = findByGuid(fresh, p.guid);
        if (!cur || cur.name !== p.name) {
          throw new Error('"' + p.name + '" changed or was removed since this page was loaded. Nothing was uploaded; refresh and try again.');
        }
        if (/^common$/i.test(cur.name)) { throw new Error('Replacing the shared Common bundle is blocked.'); }
        okMsg = 'Bundle replaced for "' + cur.name + '".';
        return uploadBundle(updateBundleUrl(cur.name, cur.guid), 'PUT', p.body || p.file);
      }
      okMsg = 'Action uploaded.';
      return uploadBundle(NEW_BUNDLE_URL, 'POST', p.body || p.file);
    }).then(function () {
      uploaded = true;
      notifyShell();
      return scope ? uploadScopeStage(ctx) : true;
    }).then(function () {
      showToast(okMsg, 'success');
      uploadBusy = false;
      closeUploadModal();
      return loadRegistry();
    })['catch'](function (err) {
      if (uploaded && scope) { p.scopeCtx = ctx; return uploadScopeFailed(err, p); }
      showToast((p.mode === 'replace' ? 'Replace failed: ' : 'Upload failed: ') + err.message, 'error', 6000);
      if (scope) { scope.setDisabled(false); }
      uploadBusy = false;
      el.uploadConfirm.disabled = false;
      el.btnAddNew.disabled = false;
    });
  }

  /* S2: the manifest INSIDE the zip is read and checked before the confirm dialog; a failed check blocks the upload. */
  function inspectThenOpen(mode, file, name, guid) {
    var fr = new FileReader();
    fr.onload = function () {
      if (!window.HubZip) { openUploadModal(mode, file, name, guid, { problems: [{ level: 'error', msg: 'Safety module missing; upload blocked.' }], blocking: true }); return; }
      window.HubZip.inspect(fr.result, { mode: mode, registry: registry, targetName: name }).then(function (r) {
        openUploadModal(mode, file, name, guid, r);
      }, function (err) {
        openUploadModal(mode, file, name, guid, { problems: [{ level: 'error', msg: 'Could not read the zip: ' + (err && err.message) }], blocking: true });
      });
    };
    fr.onerror = function () { showToast('Could not read the file.', 'error'); };
    fr.readAsArrayBuffer(file);
  }

  el.fileAddNew.addEventListener('change', function () {
    var file = el.fileAddNew.files[0];
    if (!file) { return; }
    if (!/\.zip$/i.test(file.name)) {
      showToast('Please select a .zip bundle.', 'error');
      return;
    }
    if (/^common$/i.test(file.name.replace(/\.zip$/i, ''))) {
      showToast('Uploading a bundle named Common is blocked: the shared Common bundle must not be changed.', 'error', 6000);
      return;
    }
    inspectThenOpen('add', file, '', '');
  });

  el.fileReplaceBundle.addEventListener('change', function () {
    var file = el.fileReplaceBundle.files[0];
    if (!file || !pendingReplaceName || !pendingReplaceGuid) { return; }
    if (!/\.zip$/i.test(file.name)) {
      showToast('Please select a .zip bundle.', 'error');
      pendingReplaceName = null;
      pendingReplaceGuid = null;
      return;
    }
    if (/^common$/i.test(pendingReplaceName)) {
      showToast('Replacing the shared Common bundle is blocked.', 'error');
      pendingReplaceName = null;
      pendingReplaceGuid = null;
      return;
    }
    inspectThenOpen('replace', file, pendingReplaceName, pendingReplaceGuid);
  });

  /* ---- Wire up static listeners ---- */
  el.btnRefresh.addEventListener('click', function () {
    Promise.all([loadRegistry(), loadWorkspaces()]).then(function () { render(); });
  });
  el.btnAddNew.addEventListener('click', startAddNew);
  var textFilters = [el.filterName, el.filterTitle, el.filterEntityType, el.filterViews, el.filterScope];
  for (var tf = 0; tf < textFilters.length; tf++) {
    textFilters[tf].addEventListener('input', render);
  }
  el.filterType.addEventListener('change', render);
  el.btnClearFilters.addEventListener('click', clearFilters);
  el.editCancel.addEventListener('click', closeEditModal);
  el.editModalClose.addEventListener('click', closeEditModal);
  el.editSave.addEventListener('click', saveEdit);
  el.deleteCancel.addEventListener('click', closeDeleteModal);
  el.deleteModalClose.addEventListener('click', closeDeleteModal);
  el.deleteConfirm.addEventListener('click', confirmDelete);
  el.uploadCancel.addEventListener('click', closeUploadModal);
  el.uploadModalClose.addEventListener('click', closeUploadModal);
  el.uploadConfirm.addEventListener('click', confirmUpload);
  el.uploadModal.addEventListener('click', function (e) { if (e.target === el.uploadModal) { closeUploadModal(); } });
  el.editModal.addEventListener('click', function (e) { if (e.target === el.editModal) { closeEditModal(); } });
  el.deleteModal.addEventListener('click', function (e) { if (e.target === el.deleteModal) { closeDeleteModal(); } });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeEditModal(); closeDeleteModal(); closeUploadModal(); }
  });
  document.addEventListener('click', function (e) {
    var openDropdowns = document.querySelectorAll('.dropdown-check-list.visible');
    for (var i = 0; i < openDropdowns.length; i++) {
      if (!openDropdowns[i].contains(e.target)) { openDropdowns[i].classList.remove('visible'); }
    }
  });

  /* ---- Init ---- */
  function init() {
    if (!config.octaneUrl || !config.sharedSpace || !ORIGIN_OK) {
      showError(!config.octaneUrl || !config.sharedSpace
        ? 'Missing octane_url / shared_space in the launch URL \u2014 this plugin must be opened from Core SDP.'
        : 'octane_url does not match the origin this page is served from; refusing to send requests there.');
      el.loadingContainer.style.display = 'none';
      return;
    }
    updateLoadingStatus('Fetching the external actions registry\u2026');
    Promise.all([loadRegistry(), loadWorkspaces()]).then(function () {
      render(); /* re-render once workspace names are in, in case loadWorkspaces resolved after loadRegistry's own render() */
      el.loadingContainer.style.display = 'none';
      el.mainContent.style.display = 'flex';
      var ab = el.mainContent.querySelector('.app-body');
      if (ab) { ab.parentNode.insertBefore(el.errorBanner, ab); }
    });
  }

  init();
})();
