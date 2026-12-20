/* Core SDP request safety: finite pagination, visible incomplete data, and no blind write replay. */
(function (root) {
  'use strict';
  var rawFetch = root.fetch.bind(root);
  var writes = new Map();
  var bodyIds = new WeakMap();
  var nextBodyId = 1;
  var scope = null;

  function warn(message) {
    if (!root.document) return;
    var doc = root.document;
    function display() {
      var el = doc.getElementById('sdp-safety-warning');
      if (!el) {
        el = doc.createElement('div');
        el.id = 'sdp-safety-warning';
        el.setAttribute('role', 'alert');
        el.style.cssText = 'position:sticky;top:0;z-index:2147483647;padding:12px;background:#fff1d6;color:#682e00;border:2px solid #b66b00;white-space:pre-wrap';
        doc.body.insertBefore(el, doc.body.firstChild);
      }
      if (el.textContent.indexOf(message) < 0) el.textContent += (el.textContent ? '\n' : '') + message;
    }
    if (doc.body) display();
    else doc.addEventListener('DOMContentLoaded', display, { once: true });
  }

  function fail(message) {
    warn(message);
    return new Error(message);
  }

  function setScope(origin, space, workspace) {
    if (!/^\d+$/.test(String(space)) || !/^\d+$/.test(String(workspace))) {
      throw fail('Invalid workspace scope; no API calls are permitted.');
    }
    scope = { origin: new URL(origin).origin, prefix: '/api/shared_spaces/' + space + '/workspaces/' + workspace + '/' };
  }

  function checkScope(url) {
    if (!scope || url.pathname.indexOf('/api/') !== 0) return;
    if (url.origin !== scope.origin || url.pathname.indexOf(scope.prefix) !== 0) {
      throw fail('Blocked API request outside the selected workspace: ' + url.pathname);
    }
  }

  function bodyKey(body) {
    if (!body || typeof body === 'string') return String(body || '');
    if (!bodyIds.has(body)) bodyIds.set(body, nextBodyId++);
    return 'body:' + bodyIds.get(body);
  }

  function checkNested(value) {
    if (!value || typeof value !== 'object') return;
    Object.keys(value).forEach(function (key) {
      var v = value[key];
      if (v && !Array.isArray(v) && Array.isArray(v.data) && Number(v.total_count) > v.data.length) {
        warn('Incomplete related data returned by Core SDP (' + key + '). Do not treat this view or export as complete.');
      }
    });
  }

  async function checkedFetch(input, options) {
    options = options || {};
    var url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, root.location.href);
    checkScope(url);
    if (scope) options = Object.assign({}, options, { redirect: 'error' });
    var method = String(options.method || (input && input.method) || 'GET').toUpperCase();
    var mutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    var key = method + ':' + url.href + ':' + bodyKey(options.body);
    if (mutation && writes.has(key)) {
      throw fail('Write not repeated: the previous request is pending or its outcome is unknown. Verify the saved data before retrying.');
    }
    if (mutation) writes.set(key, 'pending');
    var response;
    try {
      response = await rawFetch(input, options);
    } catch (error) {
      if (mutation) warn('Write outcome unknown after a connection failure. Automatic replay was blocked; verify the saved data.');
      throw error;
    }
    if (mutation) {
      if (response.status >= 500) {
        writes.set(key, 'unknown');
        warn('Write outcome unknown after a server error. Automatic replay was blocked; verify the saved data.');
      } else {
        writes.delete(key);
      }
      return response;
    }
    if (!response.ok && method === 'GET' && (response.status === 401 || response.status === 403 || response.status >= 500)) {
      warn('A data request failed (HTTP ' + response.status + '). Some views may be incomplete; reload before relying on totals.');
    }
    if (!response.ok || method !== 'GET' || !/\/api\/shared_spaces\//.test(url.pathname)) return response;
    var payload;
    try { payload = await response.clone().json(); } catch (e) { return response; }
    if (!payload || typeof payload !== 'object') return response;
    if (!Array.isArray(payload.data)) {
      checkNested(payload);
      return response;
    }
    payload.data.forEach(checkNested);
    var limit = Number(url.searchParams.get('limit'));
    // Existing offset loops own their pagination. Count-only probes do not need full records.
    if (url.searchParams.has('offset') || (limit === 1 && url.searchParams.get('fields') === 'id')) return response;
    var total = Number(payload.total_count);
    if (!Number.isFinite(total) || total <= payload.data.length) return response;
    var items = payload.data.slice();
    var seen = {};
    items.forEach(function (x) { if (x.id != null) seen[String(x.id)] = true; });
    var pageSize = Math.min(500, Math.max(1, limit || items.length || 200));
    for (var page = 0; items.length < total; page++) {
      if (page >= 1000) throw fail('Incomplete data: pagination safety limit reached. Narrow the query.');
      var next = new URL(url.href);
      next.searchParams.set('offset', String(items.length));
      next.searchParams.set('limit', String(pageSize));
      var more;
      try { more = await rawFetch(next.href, options); }
      catch (e) { throw fail('Incomplete data: connection failure while fetching a later page.'); }
      if (!more.ok) throw fail('Incomplete data: a later page failed (HTTP ' + more.status + '). Reload before using totals or exports.');
      var part = await more.json();
      if (!Array.isArray(part.data) || !part.data.length) throw fail('Incomplete data: the server stopped pagination before total_count.');
      if (Number(part.total_count) !== total) throw fail('Data changed during pagination. Reload before using totals or exports.');
      part.data.forEach(function (item) {
        if (item.id != null && seen[String(item.id)]) throw fail('Data changed or pagination was ignored. Reload before using totals or exports.');
        if (item.id != null) seen[String(item.id)] = true;
        checkNested(item);
        items.push(item);
      });
    }
    payload.data = items;
    var headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    headers.set('content-type', 'application/json');
    return new Response(JSON.stringify(payload), { status: response.status, statusText: response.statusText, headers: headers });
  }

  function lockBody(entity, body) {
    if (!entity || entity.client_lock_stamp == null) {
      throw fail('Save blocked: the server did not return client_lock_stamp. Reload or confirm optimistic-lock support before editing.');
    }
    body.client_lock_stamp = entity.client_lock_stamp;
    return body;
  }

  function sanitizeHtml(html) {
    var doc = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html');
    var blocked = doc.body.querySelectorAll('script,iframe,object,embed,link,meta,style,form,base,applet,frame,frameset,svg,math');
    Array.prototype.forEach.call(blocked, function (el) { el.remove(); });
    Array.prototype.forEach.call(doc.body.querySelectorAll('*'), function (el) {
      Array.prototype.slice.call(el.attributes).forEach(function (attr) {
        var name = attr.name.toLowerCase();
        var value = attr.value.replace(/[\u0000-\u0020\u007f-\u009f]/g, '').toLowerCase();
        var isUrl = /^(href|src|xlink:href|action|formaction|poster|background)$/.test(name);
        var unsafeUrl = isUrl && !/^(https?:|mailto:|tel:|#|\/|\.\/|\.\.\/)/.test(value) &&
          !(name === 'src' && /^data:image\/(png|jpeg|gif|webp);base64,/.test(value)) &&
          /^[a-z][a-z0-9+.-]*:/.test(value);
        if (/^on/.test(name) || /^(srcdoc|srcset|style)$/.test(name) || unsafeUrl) el.removeAttribute(attr.name);
      });
    });
    return doc.body.innerHTML;
  }

  function draft(key, value) {
    var storageKey = 'sdp-editor-draft:' + key;
    try {
      if (arguments.length === 1) return JSON.parse(root.sessionStorage.getItem(storageKey) || 'null');
      if (value === null) root.sessionStorage.removeItem(storageKey);
      else root.sessionStorage.setItem(storageKey, JSON.stringify(value));
    } catch (e) { throw fail('Draft storage unavailable. Copy your unsaved content before navigating away.'); }
  }

  root.SdpSafety = { warn: warn, setScope: setScope, fetch: checkedFetch, lockBody: lockBody, sanitizeHtml: sanitizeHtml, draft: draft };
  root.fetch = checkedFetch;
})(window);
