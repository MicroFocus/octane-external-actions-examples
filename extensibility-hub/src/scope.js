/* scope.js - shared "Workspaces (include)" selector + apply step for the Gallery, Public and Manager pages.
 *
 * Registry field: "workspaces" (array of int workspace ids) on an entry of /external-entity-actions.
 * This is exactly what the Manager writes in saveEdit() (apps/manager/plugin.js):
 *   no selection -> the field is DELETED from the entry (= all workspaces);
 *   selection    -> entry.workspaces = [ids].
 * The Manager also forbids an include list together with "exclude_workspaces"; this module keeps that rule
 * (an entry that has an exclude list is left alone and the selector is locked).
 * The field is NOT confirmed against a live instance (see the Manager header); apply() therefore re-reads
 * the registry after the write and fails loudly if the server did not keep the list.
 *
 * Workspace names come from the same GET /workspaces?fields=id,name&limit=1000 the Manager uses; when that fails
 * the picker falls back to a text input of workspace ids (validated).
 *
 * ES5 only. All dynamic text goes through esc(). Nothing is read from or written to storage; no token is touched
 * here: the host page injects fetchJson() / readRegistry().
 */
(function (root) {
  'use strict';

  function esc(s) {
    if (typeof s !== 'string') { s = (s === null || s === undefined) ? '' : String(s); }
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function isId(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n && n > 0; }

  function cleanIds(arr) {
    var out = [], i, n;
    if (!arr || !arr.length) { return out; }
    for (i = 0; i < arr.length; i++) {
      n = Number(arr[i]);
      if (isId(n) && out.indexOf(n) === -1) { out.push(n); }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function sameIds(a, b) {
    var x = cleanIds(a), y = cleanIds(b), i;
    if (x.length !== y.length) { return false; }
    for (i = 0; i < x.length; i++) { if (x[i] !== y[i]) { return false; } }
    return true;
  }

  /* "1002, 1004" -> { ids: [..], bad: ['x'] } */
  function parseIds(raw) {
    var parts = String(raw || '').split(/[\s,;]+/), ids = [], bad = [], i, t, n;
    for (i = 0; i < parts.length; i++) {
      t = parts[i];
      if (!t) { continue; }
      n = /^[0-9]{1,12}$/.test(t) ? Number(t) : NaN;
      if (isId(n)) { if (ids.indexOf(n) === -1) { ids.push(n); } } else { bad.push(t.slice(0, 20)); }
    }
    return { ids: cleanIds(ids), bad: bad };
  }

  var counter = 0;

  function create(opts) {
    var fetchJson = opts.fetchJson;          /* function (url, method, jsonBody) -> Promise<json> */
    var readRegistry = opts.readRegistry;    /* function () -> Promise<array> (partial lists rejected by the host) */
    var apiBase = opts.apiBase;
    var saveUrl = opts.saveUrl;
    var list = [], map = {}, available = false, loadPromise = null;
    var uid = 'scp' + (++counter);
    var box = null, st = null, cfg = null;

    function loadWorkspaces() {
      if (loadPromise) { return loadPromise; }
      loadPromise = fetchJson(apiBase + '/workspaces?fields=id,name&limit=1000', 'GET').then(function (json) {
        var data = (json && json.data) || [], out = [], i, w, m = {};
        for (i = 0; i < data.length; i++) {
          w = data[i];
          if (w && w.id !== undefined && w.id !== null && isId(Number(w.id))) {
            out.push({ id: Number(w.id), name: (typeof w.name === 'string' && w.name) ? w.name.slice(0, 120) : ('Workspace ' + w.id) });
          }
        }
        out.sort(function (a, b) { return a.name.localeCompare(b.name); });
        for (i = 0; i < out.length; i++) { m[out[i].id] = out[i].name; }
        list = out; map = m; available = out.length > 0;
      })['catch'](function () {
        list = []; map = {}; available = false;
        loadPromise = null; /* a later mount may retry */
      });
      return loadPromise;
    }

    function label(id) { return map.hasOwnProperty(id) ? map[id] : String(id); }
    function labels(ids) { var o = [], i; for (i = 0; i < ids.length; i++) { o.push(label(ids[i])); } return o.join(', '); }

    /* Plain-text description (callers escape it). */
    function describe(ids) {
      ids = cleanIds(ids);
      if (!ids.length) { return 'All workspaces'; }
      return ids.length + (ids.length === 1 ? ' workspace' : ' workspaces') + ': ' + labels(ids);
    }

    /* Small status chip for installed rows. */
    function chipHtml(entry) {
      var inc = cleanIds(entry && entry.workspaces), exc = cleanIds(entry && entry.exclude_workspaces), t, full;
      if (inc.length) { t = 'Scope: ' + inc.length + (inc.length === 1 ? ' workspace' : ' workspaces'); full = 'Included: ' + labels(inc); }
      else if (exc.length) { t = 'Scope: all except ' + exc.length; full = 'Excluded: ' + labels(exc); }
      else { t = 'Scope: all workspaces'; full = 'All workspaces'; }
      return '<span class="gal-note scp-chip" title="' + esc(full) + '">' + esc(t) + '</span>';
    }

    /* ---- selector ---- */
    function selection() {
      var ids, p, msg = '', ok = true, k;
      if (!st) { return { ok: true, ids: [], mode: 'all', locked: false, changed: false, msg: '' }; }
      if (st.locked) { return { ok: true, ids: st.current.slice(), mode: st.current.length ? 'selected' : 'all', locked: true, changed: false, msg: '' }; }
      if (st.mode === 'all') { ids = []; }
      else if (available) {
        ids = [];
        for (k in st.sel) { if (st.sel.hasOwnProperty(k) && st.sel[k]) { ids.push(Number(k)); } }
        ids = cleanIds(ids);
        if (!ids.length) { ok = false; msg = 'Select at least one workspace, or choose "All workspaces".'; }
      } else {
        p = parseIds(st.text);
        ids = p.ids;
        if (p.bad.length) { ok = false; msg = 'Not a workspace id: ' + p.bad.slice(0, 3).join(', ') + '. Use positive whole numbers separated by commas.'; }
        else if (!ids.length) { ok = false; msg = 'Enter at least one workspace id, or choose "All workspaces".'; }
        else if (ids.length > 100) { ok = false; msg = 'At most 100 workspaces.'; }
      }
      return { ok: ok, ids: ids, mode: st.mode, locked: false, changed: !sameIds(ids, st.current), msg: msg };
    }

    function notify() {
      var s = selection(), sum = box && box.querySelector('.scp-summary');
      if (sum) {
        sum.className = 'scp-summary' + (s.ok ? '' : ' scp-bad');
        sum.textContent = s.ok ? ('Exposed on: ' + describe(s.ids)) : s.msg;
      }
      if (cfg && cfg.onChange) { cfg.onChange(s); }
    }

    function renderPicker() {
      var host = box.querySelector('.scp-picker'), html = '', i, w, known = {}, extra = [], id, q;
      if (!host || st.locked) { return; }
      host.style.display = st.mode === 'selected' ? 'block' : 'none';
      if (available) {
        html += '<input type="text" class="scp-search" id="' + uid + '-q" placeholder="Search workspaces&hellip;" aria-label="Search workspaces" autocomplete="off"/>';
        html += '<ul class="scp-list" role="group" aria-label="Workspaces">';
        for (i = 0; i < list.length; i++) {
          w = list[i]; known[w.id] = true;
          html += '<li class="scp-item" data-name="' + esc(w.name.toLowerCase()) + '" data-id="' + w.id + '"><label><input type="checkbox" class="scp-cb" value="' + w.id + '"' +
            (st.sel[w.id] ? ' checked' : '') + '/> <span>' + esc(w.name) + '</span><span class="scp-id">' + w.id + '</span></label></li>';
        }
        for (id in st.sel) { if (st.sel.hasOwnProperty(id) && st.sel[id] && !known[id]) { extra.push(Number(id)); } }
        extra.sort(function (a, b) { return a - b; });
        for (i = 0; i < extra.length; i++) {
          html += '<li class="scp-item" data-name="' + extra[i] + '" data-id="' + extra[i] + '"><label><input type="checkbox" class="scp-cb" value="' + extra[i] + '" checked/> <span>' +
            extra[i] + ' (not in the loaded workspace list)</span></label></li>';
        }
        html += '</ul>';
      } else {
        html += '<label class="scp-hint" for="' + uid + '-t">Workspace names could not be loaded. Enter workspace ids, comma-separated (for example 1002, 1004):</label>';
        html += '<input type="text" class="scp-search" id="' + uid + '-t" value="' + esc(st.text) + '" placeholder="e.g. 1002, 1004" aria-label="Workspace ids" autocomplete="off"/>';
      }
      host.innerHTML = html;
      q = host.querySelector('.scp-search');
      if (q && available) {
        q.addEventListener('input', function () {
          var items = host.querySelectorAll('.scp-item'), n, v = q.value.toLowerCase().replace(/^\s+|\s+$/g, '');
          for (n = 0; n < items.length; n++) {
            items[n].style.display = (!v || items[n].getAttribute('data-name').indexOf(v) !== -1 || items[n].getAttribute('data-id').indexOf(v) !== -1) ? '' : 'none';
          }
        });
      } else if (q) {
        q.addEventListener('input', function () { st.text = q.value; notify(); });
      }
      host.onchange = function (e) {
        var t = e.target;
        if (t && t.className === 'scp-cb') { st.sel[t.value] = !!t.checked; notify(); }
      };
    }

    /* mount(container, { current: [ids], locked: bool, lockedNote: string, onChange: fn(selection) }) */
    function mount(container, o) {
      var cur = cleanIds(o && o.current), i, html, radios;
      cfg = o || {};
      box = container;
      st = { mode: cur.length ? 'selected' : 'all', sel: {}, text: cur.join(', '), current: cur, locked: !!cfg.locked };
      for (i = 0; i < cur.length; i++) { st.sel[cur[i]] = true; }
      html = '<fieldset class="scp-fieldset"><legend class="scp-legend">Workspaces (include)</legend>';
      if (st.locked) {
        html += '<p class="scp-hint">' + esc(cfg.lockedNote || 'This action has an exclude list; its scope is kept unchanged. Edit it in the Manager.') + '</p>';
        html += '<p class="scp-summary">Exposed on: ' + esc(describe(cur)) + '</p>';
      } else {
        html += '<label class="scp-radio"><input type="radio" name="' + uid + '-mode" value="all"' + (st.mode === 'all' ? ' checked' : '') + '/> All workspaces</label>';
        html += '<label class="scp-radio"><input type="radio" name="' + uid + '-mode" value="selected"' + (st.mode === 'selected' ? ' checked' : '') + '/> Selected workspaces</label>';
        html += '<div class="scp-picker" style="display:none;"></div>';
        html += '<p class="scp-summary" aria-live="polite"></p>';
        html += '<p class="scp-hint">' + esc(cfg.hint || 'Gradual roll-out: choose the workspaces that should see this action. The scope is applied right after the bundle is written; until then a new action may be visible in all workspaces.') + '</p>';
      }
      html += '<div class="scp-status warning-box" role="alert" style="display:none;"></div></fieldset>';
      box.innerHTML = html;
      box.className = (box.className.replace(/\bscp\b/, '') + ' scp').replace(/^\s+/, '');
      if (!st.locked) {
        radios = box.querySelectorAll('input[type=radio]');
        for (i = 0; i < radios.length; i++) {
          radios[i].addEventListener('change', function (e) { if (e.target.checked) { st.mode = e.target.value; renderPicker(); notify(); } });
        }
        renderPicker();
      }
      notify();
      /* names are best effort and arrive later: redraw the picker, keeping what the user already ticked */
      loadWorkspaces().then(function () {
        if (box === container && st && !st.locked) {
          if (!available) { st.text = st.text || ''; }
          renderPicker();
          notify();
        }
      });
    }

    function setStatus(msg) {
      var s = box && box.querySelector('.scp-status');
      if (!s) { return; }
      s.textContent = msg || '';
      s.style.display = msg ? 'block' : 'none';
    }

    function setDisabled(d) {
      var c = box ? box.querySelectorAll('input') : [], i;
      for (i = 0; i < c.length; i++) { c[i].disabled = !!d; }
    }

    function unmount() { if (box) { box.innerHTML = ''; } box = null; st = null; cfg = null; }

    /* apply([{ guid, ids }]) : re-read the registry, set/delete "workspaces" on the given entries, ONE PUT of the whole
     * list (the same call the Manager uses), then re-read and verify. Rejects with a clear Error; the caller reports
     * "bundle written but scope not applied". */
    function apply(targets) {
      return readRegistry().then(function (fresh) {
        var byGuid = {}, i, t, e, newList;
        for (i = 0; i < targets.length; i++) { byGuid[targets[i].guid] = targets[i]; }
        newList = [];
        for (i = 0; i < fresh.length; i++) {
          e = fresh[i];
          t = e && byGuid[e.guid];
          if (!t) { newList.push(e); continue; }
          if (/^common$/i.test(e.name || '')) { throw new Error('The shared Common bundle cannot be changed.'); }
          if (t.ids.length > 0 && e.exclude_workspaces && e.exclude_workspaces.length > 0) {
            throw new Error('"' + e.name + '" has an exclude list; use the Manager to change its scope.');
          }
          newList.push(copyWith(e, t.ids));
          t.found = true;
        }
        for (i = 0; i < targets.length; i++) {
          if (!targets[i].found) { throw new Error('the new action was not found in the registry'); }
        }
        return fetchJson(saveUrl, 'PUT', { data: newList });
      }).then(function () {
        return readRegistry();
      }).then(function (after) {
        var i, j, e, want;
        for (i = 0; i < targets.length; i++) {
          e = null;
          for (j = 0; j < after.length; j++) { if (after[j] && after[j].guid === targets[i].guid) { e = after[j]; break; } }
          want = targets[i].ids;
          if (!e || !sameIds(e.workspaces, want)) { throw new Error('the server did not keep the workspace list (field "workspaces" ignored?)'); }
        }
        return true;
      });
    }

    function copyWith(e, ids) {
      var u = {}, k;
      for (k in e) { if (e.hasOwnProperty(k)) { u[k] = e[k]; } }
      if (ids.length === 0) { delete u.workspaces; } else { u.workspaces = ids; }
      return u;
    }

    return {
      loadWorkspaces: loadWorkspaces, mount: mount, unmount: unmount, selection: selection, describe: describe,
      chipHtml: chipHtml, setStatus: setStatus, setDisabled: setDisabled, apply: apply, label: label,
      isAvailable: function () { return available; }
    };
  }

  root.HubScope = { create: create, cleanIds: cleanIds, sameIds: sameIds, parseIds: parseIds };
})(window);
