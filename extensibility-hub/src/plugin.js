/* Extensibility Hub - plugin.js (shell)
 * Two tabs, each hosted in its own same-origin iframe from the bundle:
 *   manager    -> apps/manager/index.html    (Actions Manager, unmodified)
 *   github     -> apps/github/index.html     (Public: reads the public examples repo at runtime, anonymous)
 * The launch query string (octane_url, shared_space, workspace, xsrf_token,
 * user_login) is forwarded unchanged to every tab. A tab is loaded the first
 * time it is opened (no requests for tabs the user never opens).
 * Messages between shell and tabs: same origin only, fixed type names.
 * ES5 style, no template literals, no native dialogs, no innerHTML writes.
 */
(function () {
  'use strict';

  var SEARCH = window.location.search || '';
  /* S1: the launch query (incl. xsrf_token) is kept in memory for the frames; the shell's own address no longer shows the token. */
  try {
    var q0 = new URLSearchParams(SEARCH);
    if (q0.has('xsrf_token') && window.history && window.history.replaceState) {
      q0['delete']('xsrf_token');
      var qs0 = q0.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs0 ? '?' + qs0 : '') + window.location.hash);
    }
  } catch (e0) { /* best effort */ }
  /* Launch query: 'tab' (used only by the shell, whitelisted) is removed from what the frames receive; everything else is forwarded unchanged. */
  var REQ_TAB = '';
  var FRAME_SEARCH = SEARCH;
  try {
    var q1 = new URLSearchParams(SEARCH);
    REQ_TAB = q1.get('tab') || '';
    if (q1.has('tab')) {
      q1['delete']('tab');
      FRAME_SEARCH = q1.toString() ? '?' + q1.toString() : '';
    }
  } catch (e1) { /* best effort */ }
  var SRC = {
    'manager': 'apps/manager/index.html',
    'github': 'apps/github/index.html'
  };
  var ORDER = ['manager', 'github'];
  var loaded = {};
  var managerStale = false;
  var current = '';

  function byId(id) { return document.getElementById(id); }

  function showError(msg) {
    var b = byId('hub-error');
    b.textContent = msg;
    b.hidden = false;
  }

  /* ---------- Version button (footer, bottom-right) ----------
   * Reads ./version.json from the bundle (same origin, no external resources).
   * All values are written with textContent (output-encoded). Any failure shows
   * "Version unavailable" and never throws. */
  var versionInfo = null;      /* { name, version, buildDate } or null */
  var versionState = 'idle';   /* idle | loading | ok | failed */

  var versionWaiters = [];     /* callbacks waiting for a request already in flight */

  function cleanVal(v, max) {
    var s = (v === null || v === undefined) ? '' : String(v);
    return s.length > max ? s.slice(0, max) : s;
  }

  function finishVersion() {
    var w = versionWaiters;
    versionWaiters = [];
    for (var i = 0; i < w.length; i++) { try { w[i](); } catch (e) { /* ignore */ } }
  }

  /* A failed load is not cached: the next open of the popover retries (state 'failed' is only the last result). */
  function loadVersion(done) {
    var xhr;
    if (versionState === 'ok') { done(); return; }
    versionWaiters.push(done);
    if (versionState === 'loading') { return; }
    versionState = 'loading';
    try {
      xhr = new XMLHttpRequest();
      xhr.open('GET', 'version.json', true);
      xhr.onreadystatechange = function () {
        var d;
        if (xhr.readyState !== 4) { return; }
        try {
          d = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300 && d && typeof d === 'object' && d.version && d.buildDate) {
            versionInfo = {
              name: cleanVal(d.name || 'Extensibility Hub', 120),
              version: cleanVal(d.version, 60),
              buildDate: cleanVal(d.buildDate, 60)
            };
            versionState = 'ok';
          } else { versionState = 'failed'; }
        } catch (e) { versionState = 'failed'; }
        finishVersion();
      };
      xhr.send(null);
    } catch (e2) { versionState = 'failed'; finishVersion(); }
  }

  function renderVersion() {
    var ok = (versionState === 'ok' && versionInfo);
    byId('hub-version-unavailable').hidden = !!ok;
    byId('hub-version-list').hidden = !ok;
    byId('hub-version-copy').hidden = !ok;
    byId('hub-version-msg').textContent = '';
    if (ok) {
      byId('hub-version-name').textContent = versionInfo.name;
      byId('hub-version-value').textContent = versionInfo.version;
      byId('hub-version-date').textContent = versionInfo.buildDate;
    }
  }

  function copyText(text, cb) {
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
    var btn = byId('hub-version-btn'), pop = byId('hub-version-pop'), copy = byId('hub-version-copy');
    var isOpen = false;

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
      byId('hub-version-unavailable').textContent = 'Loading\u2026';
      byId('hub-version-unavailable').hidden = false;
      byId('hub-version-list').hidden = true;
      copy.hidden = true;
      loadVersion(function () {
        byId('hub-version-unavailable').textContent = 'Version unavailable';
        renderVersion();
        if (isOpen) { (copy.hidden ? pop : copy).focus(); }
      });
      pop.focus();
    }

    btn.addEventListener('click', function () { if (isOpen) { close(true); } else { open(); } });
    copy.addEventListener('click', function () {
      if (!versionInfo) { return; }
      copyText(versionInfo.name + ' ' + versionInfo.version + ' (' + versionInfo.buildDate + ')', function (okc) {
        byId('hub-version-msg').textContent = okc ? 'Copied' : 'Copy failed';
      });
    });
    window.addEventListener('blur', function () { close(false); });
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

  function loadFrame(tab) {
    var f = byId('hub-frame-' + tab);
    f.src = SRC[tab] + FRAME_SEARCH;
    loaded[tab] = true;
  }

  function notifyFrame(tab, type) {
    var f = byId('hub-frame-' + tab);
    if (f && f.contentWindow && loaded[tab]) {
      f.contentWindow.postMessage({ type: type }, window.location.origin);
    }
  }

  function activate(tab, focusTab) {
    var i, t, selected, btn;
    if (!SRC.hasOwnProperty(tab)) { return; }
    for (i = 0; i < ORDER.length; i++) {
      t = ORDER[i];
      selected = (t === tab);
      btn = byId('hub-tab-' + t);
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      btn.setAttribute('tabindex', selected ? '0' : '-1');
      if (selected) { btn.classList.add('is-active'); } else { btn.classList.remove('is-active'); }
      byId('hub-panel-' + t).hidden = !selected;
    }
    if (focusTab) { byId('hub-tab-' + tab).focus(); }
    if (!loaded[tab]) {
      loadFrame(tab);
    } else if (tab === 'manager' && managerStale) {
      loadFrame('manager'); /* a Public install changed the registry: reload the Manager */
    } else if (tab === 'github') {
      notifyFrame(tab, 'hub-activate'); /* refresh installed state (the github tab does not re-read GitHub) */
    }
    if (tab === 'manager') { managerStale = false; }
    current = tab;
  }

  function onTabKey(e) {
    var idx = ORDER.indexOf(current);
    var next = -1;
    if (e.key === 'ArrowRight') { next = (idx + 1) % ORDER.length; }
    else if (e.key === 'ArrowLeft') { next = (idx + ORDER.length - 1) % ORDER.length; }
    else if (e.key === 'Home') { next = 0; }
    else if (e.key === 'End') { next = ORDER.length - 1; }
    if (next >= 0) {
      e.preventDefault();
      activate(ORDER[next], true);
    }
  }

  /* ---------- Open in new tab ----------
   * Only shown when the hub runs inside an iframe (Core SDP dialog). Opens this same page with the
   * same launch query plus tab=<active key>. KNOWN LIMITATION (sec review M2): that query still contains
   * xsrf_token, so the token is part of the new tab's first request URL (server / proxy access logs, history until
   * the new tab strips it with replaceState). The token is never logged or displayed by this plugin. noopener,noreferrer
   * prevents Referer leakage.
   * The key is always one of ORDER (whitelist); values are put in the URL via URLSearchParams only. */
  function isEmbedded() {
    try { return window.top !== window; } catch (e) { return true; }
  }

  function openInNewTab() {
    var q, key = (ORDER.indexOf(current) !== -1) ? current : ORDER[0];
    try {
      q = new URLSearchParams(FRAME_SEARCH);
      q.set('tab', key);
      window.open(window.location.origin + window.location.pathname + '?' + q.toString(), '_blank', 'noopener,noreferrer');
    } catch (e) { showError('Could not open a new tab.'); }
  }

  function initNewTab() {
    var b = byId('hub-newtab-btn');
    if (!b || !isEmbedded()) { return; }
    b.hidden = false;
    b.addEventListener('click', openInNewTab);
  }

  /* Version / new-tab proxies in the host title bar, left of the close X; they click the in-frame buttons. */
  function addHostButtons(bar, titleEl) {
    var hd, ids = ['hub-newtab-btn', 'hub-version-btn'], i, src, p, svg, st, cs;
    if (!bar || bar.querySelector('.hub-host-btns')) { return; }
    hd = bar.ownerDocument;
    cs = hd.createElement('div');
    cs.className = 'hub-host-btns';
    cs.style.cssText = 'position:absolute;top:0;right:56px;height:100%;display:flex;align-items:center;gap:4px;z-index:2';
    for (i = 0; i < ids.length; i++) {
      src = byId(ids[i]);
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

  /* The host dialog leaves its title bar empty: show the hub name there (same-origin, best effort) and drop our own title row. */
  function initHostTitle() {
    var fe, dlg, t;
    if (!isEmbedded()) { return; }
    try {
      fe = window.frameElement;
      dlg = fe && fe.closest ? fe.closest('external-action-dialog') : null;
      t = dlg ? dlg.querySelector('.title-bar__title') : null;
      if (!t) { return; }
      if (!t.textContent.trim()) { t.textContent = 'Extensibility Hub'; }
      document.body.className += ' hub-host-title';
      addHostButtons(dlg.querySelector('.title-bar'), t);
    } catch (e) { /* cross-origin or unknown host markup: keep our own title row */ }
  }

  function init() {
    var i, btns = document.querySelectorAll('.hub-tab');
    var q = new URLSearchParams(SEARCH);
    if (!q.get('octane_url') || !q.get('shared_space')) {
      showError('Missing octane_url / shared_space in the launch URL \u2014 this plugin must be opened from Core SDP.');
    }
    for (i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function (e) { activate(e.currentTarget.getAttribute('data-tab'), false); });
      btns[i].addEventListener('keydown', onTabKey);
    }
    window.addEventListener('message', function (e) {
      var k, fr, fromHub = false;
      if (e.origin !== window.location.origin) { return; }
      /* only the hub's own iframes may signal (sec review L4) */
      for (k = 0; k < ORDER.length; k++) {
        fr = byId('hub-frame-' + ORDER[k]);
        if (fr && fr.contentWindow && fr.contentWindow === e.source) { fromHub = true; break; }
      }
      if (!fromHub) { return; }
      if (e.data && e.data.type === 'hub-registry-changed') { managerStale = true; }
    });
    activate(ORDER.indexOf(REQ_TAB) !== -1 ? REQ_TAB : 'manager', false);
    initNewTab();
    initHostTitle();
    initVersion();
  }

  init();
})();
