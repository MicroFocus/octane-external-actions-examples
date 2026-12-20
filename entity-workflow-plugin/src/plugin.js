(function () {
  'use strict';

  // ── URL param helpers ────────────────────────────────────────────────
  function getQueryParam(name) {
    var search = window.location.search.substring(1);
    var pairs = search.split('&');
    for (var i = 0; i < pairs.length; i++) {
      var kv = pairs[i].split('=');
      if (decodeURIComponent(kv[0]) === name) {
        return kv.length > 1 ? decodeURIComponent(kv[1].replace(/\+/g, ' ')) : '';
      }
    }
    return '';
  }

  function getHashParam(name) {
    var hash = window.location.hash.replace(/^#/, '');
    var pairs = hash.split('&');
    for (var i = 0; i < pairs.length; i++) {
      var kv = pairs[i].split('=');
      if (decodeURIComponent(kv[0]) === name) {
        return kv.length > 1 ? decodeURIComponent(kv[1]) : '';
      }
    }
    return '';
  }

  // ── Bootstrap ────────────────────────────────────────────────────────
  // Same-origin hosts only; ids must be numeric. The token is dropped from the
  // address bar below (the title bar captured the launch URL before this ran).
  var OCTANE_URL   = (function () {
    var u = getQueryParam('octane_url').replace(/\/$/, '');
    return u === window.location.origin ? u : window.location.origin;
  }());
  // The title bar (initHostTitle / addHostButtons: name, Version, Open in new tab)
  // is implemented in titlebar.js, which is loaded before this file.
  var SHARED_SPACE = getQueryParam('shared_space').replace(new RegExp('[^0-9]', 'g'), '');
  var WORKSPACE    = getQueryParam('workspace').replace(new RegExp('[^0-9]', 'g'), '');
  var XSRF_TOKEN   = getQueryParam('xsrf_token');
  var BASE = OCTANE_URL + '/api/shared_spaces/' + SHARED_SPACE + '/workspaces/' + WORKSPACE;
  try {
    if (window.history && window.history.replaceState && XSRF_TOKEN) {
      window.history.replaceState(null, '', window.location.pathname +
        window.location.search.replace(new RegExp('([?&])xsrf_token=[^&]*&?'), '$1').replace(new RegExp('[?&]$'), '') +
        window.location.hash);
    }
  } catch (e) { /* ignore */ }

  // State-changing requests (POST/PUT/DELETE) are protected by a
  // double-submit CSRF token: the value of the XSRF_COOKIE cookie must be
  // echoed in the XSRF-HEADER request header. GETs aren't validated.
  // The query-param xsrf_token equals the cookie value.
  function getCookie(name) {
    var parts = ('; ' + document.cookie).split('; ' + name + '=');
    if (parts.length >= 2) { return decodeURIComponent(parts.pop().split(';').shift()); }
    return '';
  }
  function csrfToken() {
    return getCookie('XSRF_COOKIE') || XSRF_TOKEN;
  }

  // Phase names and transition topology are workspace-customizable.
  // Keep fallback maps intentionally empty and rely on live API data.
  var PHASE_MAP = {};
  var PHASE_ORDER = {};

  // ── Dynamic workflow layout ──────────────────────────────────────────
  // Node positions are generated from workflow metadata (stable phase
  // ── Architecture: 3-layer separation ────────────────────────────────
  //
  // Layer 1 — Layout generation (buildWorkflowLayoutMap / getWorkflowLayout)
  //   • Deterministic, currentPhase-INDEPENDENT.
  //   • Inputs: phase IDs, phaseMeta (metaId/metaOrder/defOrder), the full
  //     transition closure (for flow ordering + row anchoring), the
  //     meta-phase ladder.  No currentPhase, no routing, no node state.
  //   • Outputs: {col, row, kind, metaId} per phase ID.  Cached by
  //     workflow signature (changes only when the workflow definition
  //     changes, never on phase change).
  //   • Primary/recommended path → col 0, rows in primaryPath order.
  //   • Same-meta-phase alternatives → col 1+ siblings on an anchor row.
  //   • Anchor row = row of the in-band phase that feeds the sibling
  //     (priority: in-band spine predecessor → in-band sibling predecessor
  //     → first spine row in band → nearest primary by meta order).
  //   • Flow order of siblings = topological sort over one-way in-band
  //     transitions, tie-broken by definition order / id.
  //
  // Layer 2 — Node state (getNodeState, applied inside renderWorkflowSVG)
  //   • Inputs: phase ID, currentPhaseId, outgoingTargets set.
  //   • Outputs: 'current' | 'reachable' | 'inactive'.
  //   • Node x/y/col/row NEVER affected by this layer.
  //
  // Layer 3 — Edge routing (renderWorkflowSVG, edge section)
  //   • Only direct outgoing transitions from currentPhase are drawn.
  //   • Inputs: fixed positions, allTransitions filtered to source==current.
  //   • Target categories:
  //       straight-vertical  same col, col-clear → direct line (m-pri forward)
  //       straight-adjacent  col±1, same row     → direct horizontal line
  //       same-row-hop       same row, col>1 gap → bus arching above the row
  //       routed             everything else      → orthogonal lane router
  //   • No skeleton edges, no proximity edges, no incoming arrows.
  //   • Routing never repositions nodes.
  // user-customizable, so nothing is keyed by display label. See
  // buildWorkflowLayoutMap(). The generated map is cached per workflow
  // signature so it stays identical as the entity moves between phases.

  // ── XSS guard ────────────────────────────────────────────────────────
  function escapeHtml(s) {
    if (s === null || s === undefined) { return ''; }
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ── UI helpers ────────────────────────────────────────────────────────
  function showLoading() {
    document.getElementById('loading-container').style.display = '';
    document.getElementById('main-content').style.display = 'none';
    document.getElementById('error-banner').style.display = 'none';
  }
  function showError(msg) {
    var b = document.getElementById('error-banner');
    b.textContent = msg;
    b.style.display = 'block';
    document.getElementById('loading-container').style.display = 'none';
    document.getElementById('main-content').style.display = 'block';
  }
  // Parse markup in an inert document (nothing runs while parsing), then move
  // the nodes into the target. Used instead of assigning innerHTML directly.
  function setMarkup(target, markup, svgNs) {
    var doc, nodes, i;
    while (target.firstChild) { target.removeChild(target.firstChild); }
    if (svgNs) {
      doc = new DOMParser().parseFromString('<svg xmlns="' + svgNs + '">' + markup + '</svg>', 'image/svg+xml');
      nodes = doc.documentElement.childNodes;
    } else {
      doc = new DOMParser().parseFromString(markup, 'text/html');
      nodes = doc.body.childNodes;
    }
    var list = [];
    for (i = 0; i < nodes.length; i++) { list.push(nodes[i]); }
    for (i = 0; i < list.length; i++) { target.appendChild(document.importNode(list[i], true)); }
  }
  function showContent(markup) {
    document.getElementById('loading-container').style.display = 'none';
    document.getElementById('main-content').style.display = 'block';
    setMarkup(document.getElementById('content'), markup);
  }

  // ── Fetch helpers ─────────────────────────────────────────────────────
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function memoizedPromise(cache, key, loader, shouldCache) {
    if (Object.prototype.hasOwnProperty.call(cache, key)) {
      return Promise.resolve(cache[key]);
    }
    var request;
    try { request = loader(); } catch (e) { return Promise.reject(e); }
    cache[key] = request;
    return request.then(function (value) {
      if (shouldCache && !shouldCache(value)) { delete cache[key]; }
      else { cache[key] = value; }
      return value;
    }, function (err) {
      delete cache[key];
      throw err;
    });
  }

  function makeOpts() {
    return {
      method: 'GET',
      credentials: 'include',
      // no-store: never serve these from the HTTP cache. Core SDP sends
      // cache-control:no-cache with a language-INDEPENDENT ETag, so after a
      // user switches UI language a conditional request gets a 304 and the
      // browser replays the PREVIOUS language's body (phase / meta-phase /
      // label names lag one language behind). A full fetch always returns
      // the current user language.
      cache: 'no-store',
      headers: { 'HPMC-CSRF-TOKEN': XSRF_TOKEN, 'Content-Type': 'application/json' }
    };
  }

  function fetchWithRetry(url, opts, maxRetries) {
    maxRetries = maxRetries || 3;
    function attempt(n) {
      var p;
      try { p = fetch(url, opts); } catch (e) { return Promise.reject(e); }
      return p.then(
        function (res) {
          if (res.ok) { return res.json(); }
          if ((res.status === 429 || res.status >= 500) && n < maxRetries - 1) {
            return delay(1000 * (n + 1)).then(function () { return attempt(n + 1); });
          }
          return res.text().then(function (t) {
            throw new Error('HTTP ' + res.status + ' — ' + t.substring(0, 600));
          });
        },
        function (err) {
          if (n < maxRetries - 1) {
            return delay(1000 * (n + 1)).then(function () { return attempt(n + 1); });
          }
          throw err;
        }
      );
    }
    return attempt(0);
  }

  function getCurrentEntityId() {
    var raw = getHashParam('entity_ids') || getQueryParam('entity_ids');
    if (!raw) { return null; }
    var ids = raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return ids.length > 0 ? ids[0] : null;
  }

  // Map an Core SDP entity_type token to its REST collection by pluralising
  // the SINGULAR token — work_item→work_items, test→tests, task→tasks,
  // process→processes, requirement_document→requirement_documents.
  // English pluralisation: -s/-x/-z/-ch/-sh → +es; consonant+y → +ies;
  // else +s. fetchEntity falls back to /work_items if a token doesn't resolve.
  function endpointFor(entityType) {
    var t = (entityType || '').toLowerCase().replace(new RegExp('[^a-z_]', 'g'), '');
    if (!t) { return '/work_items'; }
    if (/(s|x|z|ch|sh)$/.test(t)) { return '/' + t + 'es'; }
    if (new RegExp('[^aeiou]y$').test(t))     { return '/' + t.slice(0, -1) + 'ies'; }
    return '/' + t + 's';
  }

  // REST collection for the CURRENT entity. Core SDP collections are keyed by
  // the TOP-LEVEL type, never the subtype: a Manual Test is subtype
  // 'manual_test' but lives under /tests (all test subtypes share /tests,
  // all work_item subtypes share /work_items). Reading or writing the entity
  // must therefore resolve the collection from item.type — using the subtype
  // yields a non-existent collection (/manual_tests) that then wrongly falls
  // back to /work_items and 404s. Prefers the loaded item.type, then the URL
  // entity_type hint (available before lastData is set, during load), then an
  // optional caller fallback. Writes still fall back to /work_items at the
  // call site for genuine work_item subtypes.
  function entityCollection(fallbackType) {
    var ty = (lastData && lastData.item && lastData.item.type) ||
      window.__lastEntityTypeHint || fallbackType || '';
    return endpointFor(ty);
  }

  function fetchEntity(id, entityType) {
    var endpoint = endpointFor(entityType);
    // Standalone entities (bdd_spec, model, unit, process, …) have NO
    // `subtype` field — requesting it returns HTTP 400. Known standalone
    // collections skip it up front; any other collection that rejects it is
    // remembered so later loads and polls do not repeat the failing request.
    function get(ep, withSubtype) {
      var fields = withSubtype ? 'id,name,subtype,phase' : 'id,name,phase';
      return fetchWithRetry(BASE + ep + '/' + encodeURIComponent(id) + '?fields=' + fields, makeOpts());
    }
    function getAuto(ep) {
      if (_noSubtypeEndpoints[ep]) { return get(ep, false); }
      return get(ep, true).catch(function () {
        return get(ep, false).then(function (r) { _noSubtypeEndpoints[ep] = true; return r; });
      });
    }
    return getAuto(endpoint)
      .catch(function (err) {
        // Derived endpoint wrong (a subtype token with no own collection):
        // fall back to the polymorphic /work_items root.
        if (endpoint !== '/work_items') {
          return getAuto('/work_items');
        }
        throw err;
      });
  }
  var _noSubtypeEndpoints = { '/tasks': true, '/bdd_specs': true, '/models': true, '/units': true };

  // ── Fetch current-entity ALLOWED transitions (business-rule aware) ──
  // Static /transitions gives the workflow definition (all potential
  // transitions), but business rules can block some transitions for the
  // CURRENT entity instance. This function attempts to fetch the runtime
  // ── Entity-specific BLOCKED transitions (Block-Transition rules) ─────
  // Business Rules of type "Block Transition" disable specific outgoing
  // transitions for an item. The diagram reflects them by rendering the
  // blocked target phase as a DISABLED chip with no arrow (see
  // buildVisibleGraph / renderWorkflowSVG 'blocked' state).
  //
  // DATA SOURCE (verified by runtime probing on qa91):
  //   Block-Transition rules ARE stored in the queryable `business_rules`
  //   REST entity. Each rule has:
  //     • category   = entity subtype ("defect", "story", …)
  //     • is_active  = boolean
  //     • actions[]  = array of { "<action-type>": {…} }; a block rule
  //                    contains { "block-transition": { field:"phase",
  //                    from:"reference(\"entity\")(\"phase\")(\"<id>\")",
  //                    to:  "reference(\"entity\")(\"phase\")(\"<id>\")" } }
  //     • condition  = boolean fact-tree gating whether the block applies
  //                    to THIS item (e.g. defect_type == "Clone").
  //   from/to phase ids are the last quoted token in the reference string
  //   (a phase logical name like "phase.defect.new" or an opaque id).
  //
  //   fetchBlockedTargetsForEntity fetches the subtype's block rules,
  //   keeps those whose `from` == the current phase, evaluates each
  //   rule's condition against the item, and returns a map
  //   { targetPhaseId: 1 } of the targets that are actually blocked.
  //   A `blocked_targets` query/hash param (comma-separated ids) is still
  //   honoured as a manual override and merged in. Returns null only when
  //   there are no rules and no override (diagram shows all transitions).

  var _blockRulesCache = {};   // subtype -> [ {from,to,field,condition} ]
  var _listNodeCache   = {};   // logical_name -> id (or '' when unresolved)

  function _lastQuoted(s) {
    if (!s) { return null; }
    // Rule phase refs look like: reference("entity")("phase")("phase.defect.new")
    // The phase id is the LAST quoted token — which is followed by ')',
    // not end-of-string, so we scan all quoted tokens and keep the last.
    var re = new RegExp('"([^"]*)"', 'g');
    var m, last = null;
    while ((m = re.exec(String(s))) !== null) { last = m[1]; }
    return last;
  }

  // Fetch + cache the raw ACTIVE rule rows for a subtype (shared by the
  // block-transition and phase-read-only extractors). Pages through the
  // whole business_rules collection once; both extractors reuse the rows.
  var _rawRulesCache = {};
  var _rawRulesPromise = null;
  function fetchRawRules(subtype) {
    subtype = (subtype || '').toLowerCase();
    if (_rawRulesCache[subtype]) { return Promise.resolve(_rawRulesCache[subtype]); }
    if (_rawRulesPromise) {
      return _rawRulesPromise.then(function (rows) {
        _rawRulesCache[subtype] = rows;
        return rows;
      });
    }

    var FIELDS = 'actions,condition,is_active,category,relevant_phase';
    var PAGE = 1000;
    var acc = [];
    function page(offset) {
      var url = BASE + '/business_rules?fields=' + encodeURIComponent(FIELDS) +
        '&limit=' + PAGE + '&offset=' + offset;
      return fetch(url, makeOpts()).then(function (res) {
        if (!res.ok) { return null; }
        return res.json();
      }).then(function (j) {
        if (!j) { return acc; }
        var rows = j.data || [];
        for (var i = 0; i < rows.length; i++) { acc.push(rows[i]); }
        var total = j.total_count || acc.length;
        if (rows.length === PAGE && acc.length < total) { return page(offset + PAGE); }
        return acc;
      });
    }
    _rawRulesPromise = page(0).then(function (rows) {
      _rawRulesCache[subtype] = rows;
      return rows;
    }).catch(function () { return []; });
    return _rawRulesPromise.then(function (rows) {
      _rawRulesCache[subtype] = rows;
      return rows;
    });
  }

  // Fetch + cache all ACTIVE block-transition rules for a subtype.
  function fetchAllBlockRules(subtype) {
    subtype = (subtype || '').toLowerCase();
    if (_blockRulesCache[subtype]) { return Promise.resolve(_blockRulesCache[subtype]); }
    return fetchRawRules(subtype).then(function (rows) {
      var out = [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (!r || r.is_active === false) { continue; }
        if (r.category && String(r.category).toLowerCase() !== subtype) { continue; }
        var acts = r.actions || [];
        for (var a = 0; a < acts.length; a++) {
          var act = acts[a];
          if (act && act['block-transition']) {
            var bt = act['block-transition'];
            out.push({
              from: _lastQuoted(bt.from),
              to: _lastQuoted(bt.to),
              field: bt.field || 'phase',
              condition: r.condition || null
            });
          }
        }
      }
      _blockRulesCache[subtype] = out;
      return out;
    }).catch(function () { return []; });
  }

  // Collect entity-field names and customization-list logical names that
  // a rule condition references, so we can fetch just what we need.
  // The entity token in `entity("<type>")(...)` is left unanchored so
  // conditions on any entity type parse, not just work_item.
  var _RX_FIELD = new RegExp('^entity\\("[a-z_]+"\\)\\("([a-z-]+)"\\)\\("([^"]+)"\\)$');
  var _RX_LIST  = new RegExp('^customization\\("lists"\\)\\("([^"]+)"\\)\\("value"\\)$');
  var _RX_ROLES = /^session\("current-user"\)\("roles"\)$/;

  // `flags` (optional) receives {roles:true} when a condition reads the
  // current user's roles, so the caller only looks them up when needed.
  function _collectRefs(node, fieldSet, lnSet, flags) {
    if (!node || typeof node !== 'object') { return; }
    if (typeof node.fact === 'string') {
      var mf = _RX_FIELD.exec(node.fact);
      if (mf) {
        var fld = mf[2];
        if (fld !== 'phase' && fld !== 'phase.master_phase') { fieldSet[fld] = 1; }
      }
      var ml = _RX_LIST.exec(node.fact);
      if (ml) { lnSet[ml[1]] = 1; }
      if (flags && _RX_ROLES.test(node.fact)) { flags.roles = true; }
    }
    var keys = Object.keys(node);
    for (var k = 0; k < keys.length; k++) {
      var v = node[keys[k]];
      if (v && typeof v === 'object') {
        if (v.length !== undefined) {
          for (var i = 0; i < v.length; i++) { _collectRefs(v[i], fieldSet, lnSet, flags); }
        } else {
          _collectRefs(v, fieldSet, lnSet, flags);
        }
      }
    }
  }

  // REST collection used to read the item that rule conditions are evaluated
  // against. itemType is the TOP-LEVEL type of the item that was just loaded
  // (work_item, test, requirement, …); it is preferred over entityCollection(),
  // which reads lastData and can still describe the PREVIOUS entity while a
  // new one is loading — evaluating a rule against the wrong collection.
  function _itemCollection(entityType, itemType) {
    return itemType ? endpointFor(itemType) : entityCollection(entityType);
  }

  // Fetch the specific item fields referenced by matched rule conditions.
  // entityType here is the block-rule SUBTYPE; the collection for reading the
  // entity is keyed by its top-level type (itemType when known).
  function fetchItemFields(entityId, entityType, names, itemType) {
    if (!names.length) { return Promise.resolve({}); }
    var ep = _itemCollection(entityType, itemType);
    var url = BASE + ep + '/' + encodeURIComponent(entityId) +
      '?fields=' + encodeURIComponent(names.join(','));
    return fetch(url, makeOpts()).then(function (res) {
      if (!res.ok) { return {}; }
      return res.json();
    }).then(function (obj) { return obj || {}; }).catch(function () { return {}; });
  }

  // Normalise a REST field value to an array of ids (for collection fields) or
  // a single id string (for a reference), used by contains-style conditions.
  function _collectionToIds(v) {
    if (v === null || v === undefined) { return v; }
    if (v && v.data && v.data.length !== undefined) {
      var ids = [];
      for (var i = 0; i < v.data.length; i++) {
        if (v.data[i] && v.data[i].id !== undefined) { ids.push(String(v.data[i].id)); }
      }
      return ids;
    }
    if (typeof v === 'object') { return (v.id !== undefined) ? String(v.id) : null; }
    return v;
  }

  // Resolve a 2-level nested field path such as "parent.user_tags": Core SDP
  // cannot return dotted cross-entity fields in one request (fields=parent.x
  // → HTTP 400), so walk it in two hops — read the reference (parent), then
  // read that referenced entity's sub-field (user_tags). Returns an array of
  // ids for a collection sub-field, a bare id for a reference, or undefined.
  function fetchNestedField(entityId, entityType, path, itemType) {
    var parts = path.split('.');
    if (parts.length !== 2) { return Promise.resolve(undefined); }
    var ep = _itemCollection(entityType, itemType);
    var url = BASE + ep + '/' + encodeURIComponent(entityId) +
      '?fields=' + encodeURIComponent(parts[0]);
    return fetch(url, makeOpts()).then(function (res) {
      if (!res.ok) { return null; }
      return res.json();
    }).then(function (obj) {
      if (!obj) { return undefined; }
      var ref = obj[parts[0]];
      if (!ref || typeof ref !== 'object' || ref.id === undefined) { return undefined; }
      var coll = endpointFor(ref.type || '');
      var url2 = BASE + coll + '/' + encodeURIComponent(ref.id) +
        '?fields=' + encodeURIComponent(parts[1]);
      return fetch(url2, makeOpts()).then(function (r2) {
        if (!r2.ok) { return undefined; }
        return r2.json();
      }).then(function (o2) {
        if (!o2) { return undefined; }
        return _collectionToIds(o2[parts[1]]);
      });
    }).catch(function () { return undefined; });
  }

  // Fetch all condition-referenced fields, splitting flat names (one request)
  // from dotted nested paths (resolved individually via fetchNestedField), and
  // return a single merged map keyed by the original field names.
  function fetchConditionFields(entityId, entityType, names, itemType) {
    var flat = [], nested = [];
    for (var i = 0; i < names.length; i++) {
      if (names[i].indexOf('.') >= 0) { nested.push(names[i]); } else { flat.push(names[i]); }
    }
    var jobs = [fetchItemFields(entityId, entityType, flat, itemType)];
    for (var n = 0; n < nested.length; n++) { jobs.push(fetchNestedField(entityId, entityType, nested[n], itemType)); }
    return Promise.all(jobs).then(function (results) {
      var merged = results[0] || {};
      for (var k = 0; k < nested.length; k++) { merged[nested[k]] = results[k + 1]; }
      return merged;
    });
  }

  // Resolve customization list-node logical names → ids (cached).
  function resolveListNodes(names) {
    var out = {};
    var need = [];
    for (var i = 0; i < names.length; i++) {
      if (_listNodeCache[names[i]] !== undefined) { out[names[i]] = _listNodeCache[names[i]]; }
      else { need.push(names[i]); }
    }
    if (!need.length) { return Promise.resolve(out); }
    var expr = [];
    for (var n = 0; n < need.length; n++) { expr.push('logical_name=\'' + need[n] + '\''); }
    var url = BASE + '/list_nodes?query=' + encodeURIComponent('"' + expr.join('||') + '"') +
      '&fields=id,logical_name&limit=200';
    return fetch(url, makeOpts()).then(function (res) {
      if (!res.ok) { return out; }
      return res.json().then(function (j) {
        var rows = (j && j.data) ? j.data : [];
        for (var r = 0; r < rows.length; r++) {
          if (rows[r].logical_name) {
            _listNodeCache[rows[r].logical_name] = rows[r].id;
            out[rows[r].logical_name] = rows[r].id;
          }
        }
        // Mark unresolved so we don't refetch endlessly.
        for (var m = 0; m < need.length; m++) {
          if (_listNodeCache[need[m]] === undefined) { _listNodeCache[need[m]] = ''; out[need[m]] = ''; }
        }
        return out;
      });
    }).catch(function () { return out; });
  }

  // Roles of the logged-in user, as 'ROLE:<logical_name>' tokens matching
  // _resolveFact's customization("roles")(…) values. the host's REST API has no
  // "current workspace user" endpoint, so resolve the site user's email and
  // read that workspace user's roles. Cached on success only; resolves null
  // (rule stays indeterminate → not blocked) when the user can't be resolved.
  var _userRolesPromise = null;
  function fetchCurrentUserRoles() {
    if (_userRolesPromise) { return _userRolesPromise; }
    _userRolesPromise = fetch(OCTANE_URL + '/api/current_user', makeOpts()).then(function (res) {
      return res.ok ? res.json() : null;
    }).then(function (u) {
      var email = u && (u.email || u.name);
      if (!email) { return null; }
      var q = '"email=\'' + String(email).replace(/\\/g, '\\\\').replace(/'/g, '\\\'') + '\'"';
      var url = BASE + '/workspace_users?query=' + encodeURIComponent(q) + '&fields=id,roles&limit=2';
      return fetch(url, makeOpts()).then(function (res) { return res.ok ? res.json() : null; });
    }).then(function (j) {
      var rows = j && j.data;
      if (!rows || rows.length !== 1 || !rows[0].roles || !rows[0].roles.data) { return null; }
      var out = [];
      for (var i = 0; i < rows[0].roles.data.length; i++) {
        var lg = rows[0].roles.data[i].logical_name;
        if (lg) { out.push('ROLE:' + lg); }
      }
      return out;
    }).catch(function () { return null; }).then(function (roles) {
      if (roles === null) { _userRolesPromise = null; }
      return roles;
    });
    return _userRolesPromise;
  }

  // ── Condition evaluator ──────────────────────────────────────────────
  // Returns true / false / null(indeterminate). Supports the fact grammar
  // observed in Core SDP block-transition rules: and/or/not, eq/not-eq,
  // is-empty, contains, plus fact & literal operands. A `meta-ui` wrapper
  // key is ignored (the sibling logical operator is evaluated). Facts the
  // evaluator can't resolve yield null; a rule only blocks when its
  // condition evaluates to exactly true. A bare `literal` condition (e.g.
  // an "always" rule stored as {literal:{type:"bool",value:true}}) is its
  // boolean value.
  function _resolveFact(s, ctx) {
    if (typeof s !== 'string') { return null; }
    if (/\("is-modified"\)\s*$/.test(s)) { return false; }       // no live edit event
    if (s.indexOf('event(') === 0) { return null; }               // event-scoped, N/A at view
    var mp = new RegExp('^reference\\("entity"\\)\\("phase"\\)\\("([^"]+)"\\)$').exec(s);
    if (mp) { return 'PHASE:' + mp[1]; }
    // Generic single-entity reference literal, e.g. a user_tag / release ref
    // reference("entity")("user_tag")("1060027") → the bare id, so it can be
    // compared against (or found within) a resolved field value.
    var mgr = new RegExp('^reference\\("entity"\\)\\("[a-z_]+"\\)\\("([^"]+)"\\)$').exec(s);
    if (mgr) { return String(mgr[1]); }
    var mf = _RX_FIELD.exec(s);
    if (mf) {
      var fld = mf[2];
      if (fld === 'phase' || fld === 'phase.master_phase') { return 'PHASE:' + ctx.currentPhaseId; }
      var v = ctx.itemFields[fld];
      if (v === undefined) { return null; }
      if (v === null) { return ''; }
      if (v.push !== undefined) { return v; }                     // collection → array of ids
      if (typeof v === 'object') {
        // Multi-value REST field: {total_count, data:[{id,…}]} → array of ids.
        if (v.data && v.data.length !== undefined) { return _collectionToIds(v); }
        return 'LN:' + (v.id || '');
      }
      return String(v);
    }
    var ml = _RX_LIST.exec(s);
    if (ml) { var id = ctx.listNodes[ml[1]]; return id ? ('LN:' + id) : null; }
    var mr = new RegExp('^customization\\("roles"\\)\\("([^"]+)"\\)$').exec(s);
    if (mr) { return 'ROLE:' + mr[1]; }
    if (/^session\("current-workspace"\)\("id"\)$/.test(s)) { return String(WORKSPACE); }
    if (_RX_ROLES.test(s)) { return ctx.userRoles || null; }
    return null;
  }

  function _resolveOperand(op, ctx) {
    if (!op || typeof op !== 'object') { return null; }
    if (op.literal) { return (op.literal.value === undefined) ? null : op.literal.value; }
    if (op.fact !== undefined) { return _resolveFact(op.fact, ctx); }
    return null;
  }

  // Comparison form of a resolved operand. A single-reference field resolves
  // to 'LN:<id>' while a reference literal resolves to the bare '<id>' (and
  // multi-value fields to arrays of bare ids), so drop the LN: marker and
  // stringify scalars (bool literal vs. a stringified bool field) before
  // comparing. PHASE: / ROLE: tokens are already symmetric and kept as is.
  function _normVal(v) {
    if (v === null || v === undefined) { return v; }
    if (v.push !== undefined) {
      var out = [];
      for (var i = 0; i < v.length; i++) { out.push(_normVal(v[i])); }
      return out;
    }
    var s = String(v);
    return s.indexOf('LN:') === 0 ? s.substring(3) : s;
  }

  function _isEmptyVal(v) {
    return v === null || v === undefined || v === '' || (v && v.length === 0);
  }

  function _evalCond(node, ctx) {
    if (!node || typeof node !== 'object') { return null; }
    var keys = [];
    var kk = Object.keys(node);
    for (var i = 0; i < kk.length; i++) { if (kk[i] !== 'meta-ui') { keys.push(kk[i]); } }
    if (!keys.length) { return null; }
    var op = keys[0];
    var val = node[op];
    var r, a, b, sawNull, j;

    if (op === 'literal') {
      if (val && typeof val.value === 'boolean') { return val.value; }
      if (val && val.type === 'bool' && (val.value === 'true' || val.value === 'false')) { return val.value === 'true'; }
      return null;
    }
    if (op === 'and') {
      sawNull = false;
      for (j = 0; j < val.length; j++) { r = _evalCond(val[j], ctx); if (r === false) { return false; } if (r === null) { sawNull = true; } }
      return sawNull ? null : true;
    }
    if (op === 'or') {
      sawNull = false;
      for (j = 0; j < val.length; j++) { r = _evalCond(val[j], ctx); if (r === true) { return true; } if (r === null) { sawNull = true; } }
      return sawNull ? null : false;
    }
    if (op === 'not') { r = _evalCond(val, ctx); return (r === null) ? null : !r; }
    if (op === 'eq' || op === 'not-eq') {
      a = _normVal(_resolveOperand(val[0], ctx)); b = _normVal(_resolveOperand(val[1], ctx));
      // A multi-value operand has no single value to compare: indeterminate.
      if (a === null || b === null || a.push !== undefined || b.push !== undefined) { return null; }
      var eq = (a === b);
      return (op === 'eq') ? eq : !eq;
    }
    if (op === 'is-empty') { a = _resolveOperand(val, ctx); return (a === null) ? null : _isEmptyVal(a); }
    if (op === 'contains') {
      a = _normVal(_resolveOperand(val[0], ctx)); b = _normVal(_resolveOperand(val[1], ctx));
      if (a === null || b === null || !a || a.push === undefined || b.push !== undefined) { return null; }
      return a.indexOf(b) >= 0;
    }
    if (op === 'fact') { r = _resolveFact(val, ctx); return (r === null) ? null : !!r; }
    return null;
  }

  function fetchBlockedTargetsForEntity(entityId, entityType, currentPhaseId, itemType) {
    var manual = null;
    if (!currentPhaseId) { return Promise.resolve(manual); }

    return fetchAllBlockRules(entityType).then(function (rules) {
      var matched = [];
      for (var i = 0; i < rules.length; i++) {
        var ru = rules[i];
        if (ru.field === 'phase' && ru.to) {
          if (ru.from === currentPhaseId) { matched.push(ru); }
        }
      }

      if (!matched.length) { return manual; }

      // Gather item fields + list nodes referenced by matched conditions.
      var fieldSet = {}, lnSet = {}, flags = {};
      for (var m = 0; m < matched.length; m++) { _collectRefs(matched[m].condition, fieldSet, lnSet, flags); }

      return Promise.all([
        fetchConditionFields(entityId, entityType, Object.keys(fieldSet), itemType),
        resolveListNodes(Object.keys(lnSet)),
        flags.roles ? fetchCurrentUserRoles() : Promise.resolve(null)
      ]).then(function (res) {
        var ctx = {
          currentPhaseId: currentPhaseId,
          itemFields: res[0] || {},
          listNodes: res[1] || {},
          userRoles: res[2] || null
        };

        var blocked = {};
        var count = 0;
        if (manual) { Object.keys(manual).forEach(function (k) { blocked[k] = 1; count++; }); }
        for (var r = 0; r < matched.length; r++) {
          var cond = matched[r].condition;
          // No condition, or condition that evaluates to true → blocked.
          var verdict = (cond === null || cond === undefined) ? true : _evalCond(cond, ctx);
          if (verdict === true && !blocked[matched[r].to]) { blocked[matched[r].to] = 1; count++; }
        }
        return blocked;
      });
    }).catch(function () {
      return manual;
    });
  }


  // ── Entity-specific PHASE READ-ONLY (Make-Field-Read-Only rules) ─────
  // Business Rules of type "Make field read-only" can lock the `phase`
  // field for an item by condition. When one applies to THIS item, the
  // diagram is still shown for reference, but phases are NOT hoverable or
  // clickable/selectable and the "select a phase to change…" caption is
  // dropped (the phase simply can't be changed).
  //
  // Core SDP stores the action in business_rules.actions as a
  // {"<action-type>": {...}} entry (same collection as block-transition).
  // We detect any action that makes the phase field read-only.
  var _roRulesCache = {};

  function _actionMakesPhaseReadOnly(act) {
    if (!act || typeof act !== 'object') { return false; }
    var keys = Object.keys(act);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var lk  = key.toLowerCase();
      var val = act[key];
      var isRoKey   = new RegExp('read[-_ ]?only').test(lk);
      var isMetaKey = (lk === 'set-metadata' || lk === 'set-field-metadata' || lk === 'update-metadata');
      if (!isRoKey && !isMetaKey) { continue; }

      // Verified shape (qa9): set-metadata makes a field read-only via
      //   fact:  entity("<type>")("customization")("fields")("<field>")("editable")
      //   value: { literal: { type:"bool", value:false } }
      var factStr = (val && typeof val.fact === 'string') ? val.fact : '';
      var mm = new RegExp('\\("customization"\\)\\("fields"\\)\\("([^"]+)"\\)\\("([^"]+)"\\)\\s*$').exec(factStr);
      if (mm) {
        var field = mm[1];
        var prop  = mm[2];
        var targetsPhase  = (field === 'phase' || field === 'phase.master_phase');
        var valueIsFalse  = !!(val && val.value && val.value.literal && val.value.literal.value === false);
        if (targetsPhase && prop === 'editable' && valueIsFalse) { return true; }
      }

      // Fallback heuristic for any other encoding.
      var fieldRef = val && (val.field || val['field-name'] || val.name);
      var fld = fieldRef ? (_lastQuoted(fieldRef) || String(fieldRef)) : '';
      var touchesPhase = fld === 'phase' || new RegExp('(^|[^a-z])phase$').test(fld) || /\("phase"\)/.test(factStr);
      var blob = JSON.stringify(val || {}).toLowerCase();
      var indicatesReadOnly = isRoKey ||
        (/editable/.test(blob) && /"value"\s*:\s*false/.test(blob));
      if (touchesPhase && indicatesReadOnly) { return true; }
    }
    return false;
  }

  // Fetch + cache all ACTIVE rules that make the phase field read-only.
  function fetchAllPhaseReadOnlyRules(subtype) {
    subtype = (subtype || '').toLowerCase();
    if (_roRulesCache[subtype]) { return Promise.resolve(_roRulesCache[subtype]); }
    return fetchRawRules(subtype).then(function (rows) {
      var out = [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (!r || r.is_active === false) { continue; }
        if (r.category && String(r.category).toLowerCase() !== subtype) { continue; }
        var acts = r.actions || [];
        for (var a = 0; a < acts.length; a++) {
          if (_actionMakesPhaseReadOnly(acts[a])) {
            out.push({
              condition: r.condition || null,
              relevantPhase: (r.relevant_phase && r.relevant_phase.id) ? String(r.relevant_phase.id) : null
            });
            break;
          }
        }
      }
      _roRulesCache[subtype] = out;
      return out;
    }).catch(function () { return []; });
  }

  function fetchPhaseReadOnlyForEntity(entityId, entityType, currentPhaseId, itemType) {
    return fetchAllPhaseReadOnlyRules(entityType).then(function (rules) {
      if (!rules || !rules.length) { return false; }

      // Scope by relevant_phase: a rule with a relevant_phase applies only
      // in that phase; an empty relevant_phase applies to every phase.
      var scoped = [];
      for (var i = 0; i < rules.length; i++) {
        var rp = rules[i].relevantPhase;
        if (rp && currentPhaseId && rp !== currentPhaseId) { continue; }
        scoped.push(rules[i]);
      }
      if (!scoped.length) { return false; }

      var fieldSet = {}, lnSet = {}, flags = {};
      for (var m = 0; m < scoped.length; m++) { _collectRefs(scoped[m].condition, fieldSet, lnSet, flags); }

      return Promise.all([
        fetchConditionFields(entityId, entityType, Object.keys(fieldSet), itemType),
        resolveListNodes(Object.keys(lnSet)),
        flags.roles ? fetchCurrentUserRoles() : Promise.resolve(null)
      ]).then(function (res) {
        var ctx = {
          currentPhaseId: currentPhaseId,
          itemFields: res[0] || {},
          listNodes: res[1] || {},
          userRoles: res[2] || null
        };
        for (var r = 0; r < scoped.length; r++) {
          var cond = scoped[r].condition;
          // No condition, or condition evaluating to true → phase read-only.
          var verdict = (cond === null || cond === undefined) ? true : _evalCond(cond, ctx);
          if (verdict === true) { return true; }
        }
        return false;
      });
    }).catch(function () {
      return false;
    });
  }


  // ── Parse transitions API response ────────────────────────────────────
  function parseTransitionData(data) {
    if (!data || !data.data || !data.data.length) { return null; }
    var transitions = [];
    var phaseNames  = {};

    function toBool(v) {
      if (v === true || v === 1 || v === '1') { return true; }
      if (typeof v === 'string') {
        var s = v.toLowerCase();
        return s === 'true' || s === 'yes' || s === 'y';
      }
      return false;
    }
    for (var i = 0; i < data.data.length; i++) {
      var t = data.data[i];
      if (t.source_phase && t.target_phase && t.source_phase.id && t.target_phase.id) {
        // is_primary is the boolean Core SDP sets on the recommended "Next"
        // transition out of each phase (confirmed via metadata/fields on
        // the transition entity). It is the authoritative source for the
        // primary spine — no path heuristics required.
        var pref = toBool(t.is_primary);
        var prefOrder = null;

        transitions.push({
          from: t.source_phase.id,
          to: t.target_phase.id,
          pref: pref,
          prefOrder: prefOrder
        });
        if (t.source_phase.name) { phaseNames[t.source_phase.id] = t.source_phase.name; }
        if (t.target_phase.name) { phaseNames[t.target_phase.id] = t.target_phase.name; }
      }
    }
    return transitions.length ? { transitions: transitions, phaseNames: phaseNames } : null;
  }

  // Transition field set. `is_primary` is the boolean Core SDP sets on the
  // recommended "Next" transition out of each phase (the marker shown in
  // the phase dropdown). Confirmed to exist on the transition entity via
  // metadata/fields. Requesting it alongside source/target gives us the
  // authoritative primary spine with no path heuristics. NOTE: it must be
  // requested by itself with source/target only — bundling unknown field
  // names (e.g. recommendation_order) makes Core SDP reject the whole list.
  var TRANSITION_FIELDS = 'is_primary,source_phase{id,name},target_phase{id,name}';

  var _transitionQueryCache = {};
  function fetchTransitionQuery(queryExpr) {
    var cacheKey = userLangToken() + '|' + queryExpr;
    return memoizedPromise(_transitionQueryCache, cacheKey, function () {
      return fetchTransitionQueryUncached(queryExpr);
    }, function (result) { return result !== null; });
  }

  function fetchTransitionQueryUncached(queryExpr) {
    var url = BASE + '/transitions' +
      '?query="' + queryExpr + '"' +
      '&fields=' + encodeURIComponent(TRANSITION_FIELDS) + '&limit=50';
    var p;
    try { p = fetch(url, makeOpts()); } catch (e) { return Promise.resolve(null); }
    return p.then(function (res) {
      if (!res.ok) { return null; }
      return res.json().then(parseTransitionData);
    }).catch(function () { return null; });
  }

  // ── Fetch transitions OUT of a single phase (source = phaseId) ────────
  function fetchTransitionsFromPhase(phaseId) {
    if (!phaseId) { return Promise.resolve(null); }
    return fetchTransitionQuery('source_phase={id=\'' + phaseId + '\'}');
  }

  // ── Fetch transitions INTO a single phase (target = phaseId) ──────────
  function fetchTransitionsToPhase(phaseId) {
    if (!phaseId) { return Promise.resolve(null); }
    return fetchTransitionQuery('target_phase={id=\'' + phaseId + '\'}');
  }

  // ── Fetch the CURRENT workflow's transitions (entity-scoped) ──────────
  // Transitions never cross entity types, so the connected component of
  // the transition graph that contains the current phase IS exactly the
  // current entity's workflow. We discover it with a both-direction BFS
  // from the current phase (out via source_phase, in via target_phase).
  //
  // Two important properties:
  //   • Entity scoping is automatic — phases from OTHER workflows are
  //     never reached, so the diagram can't mix workflows or duplicate
  //     labels coming from sibling entity types.
  //   • The connected component is START-INDEPENDENT — BFS from any node
  //     in it yields the same set. So the node set (and therefore the
  //     fixed layout) does NOT change when the current phase changes.
  function fetchAllTransitions(subtype, seedIds) {
    // Accept a single phase id (string) or a list of seed phase ids. The BFS
    // explores the connected transition component containing ANY seed, so
    // seeding from the whole workflow family keeps a deprecated/deleted
    // current phase (disconnected from the live graph) from collapsing the
    // diagram to a single orphaned node.
    var seeds = [];
    if (typeof seedIds === 'string') {
      if (seedIds) { seeds.push(seedIds); }
    } else if (seedIds && seedIds.length) {
      for (var si = 0; si < seedIds.length; si++) {
        if (seedIds[si]) { seeds.push(seedIds[si]); }
      }
    }
    if (!seeds.length) { return Promise.resolve({ transitions: [], phaseNames: {} }); }

    var acc     = { transitions: [], phaseNames: {}, seen: {} };
    var known   = {};   // every phase id discovered so far
    var queried = {};   // phase ids we've already expanded
    for (var sk = 0; sk < seeds.length; sk++) { known[seeds[sk]] = 1; }

    var MAX_NODES = 150; // safety bound against pathological graphs

    function mergeOne(data) {
      if (!data) { return; }
      for (var k = 0; k < data.transitions.length; k++) {
        var t   = data.transitions[k];
        var key = t.from + '|' + t.to;
        if (!acc.seen[key]) { acc.seen[key] = 1; acc.transitions.push(t); }
        if (t.from) { known[t.from] = 1; }
        if (t.to)   { known[t.to]   = 1; }
      }
      Object.keys(data.phaseNames).forEach(function (id) {
        acc.phaseNames[id] = data.phaseNames[id];
      });
    }

    function step() {
      var frontier = [];
      var keys = Object.keys(known);
      for (var i = 0; i < keys.length; i++) {
        if (!queried[keys[i]]) { frontier.push(keys[i]); }
      }
      if (!frontier.length || keys.length > MAX_NODES) {
        return Promise.resolve();
      }
      var promises = [];
      for (var j = 0; j < frontier.length; j++) {
        queried[frontier[j]] = 1;
        promises.push(fetchTransitionsFromPhase(frontier[j])); // outgoing
        promises.push(fetchTransitionsToPhase(frontier[j]));   // incoming
      }
      return Promise.all(promises).then(function (results) {
        for (var r = 0; r < results.length; r++) { mergeOne(results[r]); }
        return step();
      });
    }

    return step().then(function () {
      return { transitions: acc.transitions, phaseNames: acc.phaseNames };
    });
  }

  // ── Fetch phases with meta-phase grouping ─────────────────────────────
  // Returns { phaseId: { name, metaId, metaName, metaOrder } } or null
  // Tries multiple query strategies because Core SDP versions differ on
  // whether /phases accepts entity_type filters and what the metaphase
  // field is called (metaphase vs meta_phase).
  var _phasesCache = {};
  function fetchPhases(subtype) {
    return memoizedPromise(_phasesCache, userLangToken(), function () {
      return fetchPhasesUncached(subtype);
    }, function (result) { return !!result; });
  }

  function fetchPhasesUncached(subtype) {
    function parsePhasesResponse(data) {
      if (!data || !data.data || !data.data.length) { return null; }
      var result = {};
      for (var i = 0; i < data.data.length; i++) {
        var ph = data.data[i];
        if (!ph.id) { continue; }
        var meta = ph.metaphase || ph.meta_phase || ph.metaPhase || {};
        // Skip phases with no metaphase data — they would all collapse
        // into one "_no_meta" row and break the layout
        if (!meta.id) { continue; }
        // Description may be HTML (rich text) or plain. We strip tags
        // when showing in tooltip — see setupTooltips().
        var desc = ph.description || ph.long_description || '';
        result[ph.id] = {
          name:        ph.name  || ph.id,
          description: desc,
          // logical_name encodes the owning entity subtype, e.g.
          // "phase.defect.opened". This is the authoritative signal for
          // scoping the diagram to a single workflow — phase IDs alone
          // can be opaque (custom phases), but logical_name still carries
          // the "phase.<subtype>." prefix. Falls back to the id.
          logical:     ph.logical_name || ph.id,
          metaId:      meta.id,
          metaName:    meta.name || '',
          metaOrder:   (meta.order !== undefined) ? meta.order : 999,
          // Workflow-definition order: the index at which the API
          // returned this phase. This is the only stable, name- and
          // edge-independent intra-band ordering signal Core SDP exposes
          // (phases carry no per-phase rank/x/y), so the layout uses it
          // to decide which phase is the band's primary (col 0) spine.
          defOrder:    i
        };

      }
      return Object.keys(result).length ? result : null;
    }

    function tryFetch(url) {
      var p;
      try { p = fetch(url, makeOpts()); } catch (e) { return Promise.resolve(null); }
      return p.then(function (res) {
        if (!res.ok) { return null; }
        return res.json().then(parsePhasesResponse);
      }).catch(function () { return null; });
    }

    // the host's /phases endpoint does NOT accept an `entity_type` filter
    // in this version (returns 400) — skip the filtered call entirely so
    // it doesn't show up as a noisy 4xx in DevTools. Fetch all phases in
    // the workspace and let layoutWithMeta pick the ones it needs by ID.
    // If `metaphase` isn't recognised on this build, fall back to the
    // snake-case `meta_phase` field name.
    // Try description first; if 400, fall back without; then snake-case.
    var url1 = BASE + '/phases?fields=id,name,logical_name,description,metaphase{id,name,order}&limit=500';
    var url2 = BASE + '/phases?fields=id,name,logical_name,metaphase{id,name,order}&limit=500';
    var url3 = BASE + '/phases?fields=id,name,logical_name,meta_phase{id,name,order}&limit=500';

    return tryFetch(url1).then(function (r) {
      if (r) { return r; }
      return tryFetch(url2);
    }).then(function (r) {
      if (r) { return r; }
      return tryFetch(url3);
    });
  }

  // ── Fetch the full meta-phase ladder ──────────────────────────────────
  // Returns { metaId: { name, order } } for ALL meta-phases in the
  // workspace, or {} on failure. Used to render the progress rail with
  // the COMPLETE ladder of a workflow family (e.g. New → In Progress →
  // In Testing → In Delivery → Done) even when the current entity's
  // workflow has no phase occupying one of the stages.
  var _metaphasesCache = {};
  function fetchMetaphases() {
    return memoizedPromise(_metaphasesCache, userLangToken(), function () {
      return fetchMetaphasesUncached();
    }, function (result) { return !!result; });
  }

  function fetchMetaphasesUncached() {
    function parse(data) {
      if (!data || !data.data || !data.data.length) { return null; }
      var out = {};
      for (var i = 0; i < data.data.length; i++) {
        var m = data.data[i];
        if (!m.id) { continue; }
        out[m.id] = {
          name:  m.name || m.id,
          order: (m.order !== undefined && m.order !== null) ? m.order : 999
        };
      }
      return Object.keys(out).length ? out : null;
    }
    var url = BASE + '/metaphases?fields=id,name,order&limit=200';
    var p;
    try { p = fetch(url, makeOpts()); } catch (e) { return Promise.resolve({}); }
    return p.then(function (res) {
      if (!res.ok) { return {}; }
      return res.json().then(function (d) { return parse(d) || {}; });
    }).catch(function () { return {}; });
  }

  // ── Entity-type labels (customizable per workspace) ──────────────────
  // the host's admin-configurable entity display names live in the
  // `entity_labels` collection: each row has `entity_type` (the token, e.g.
  // "defect"), `language` ("lang.en", …), `single_capitalized` (title-case,
  // e.g. "Issue") and `single` (sentence-case, e.g. "BDD specification").
  // We cache two entity_type -> label maps (capitalized for the title,
  // single for inline sentence use) in the current user's language, so the
  // labels match the host's own localized display names.
  var _entityLabels = null;
  var _entityLabelsSingle = null;

  // The current user's Core SDP language token (lang.en/lang.jpn/…). Core SDP
  // sets <html lang> on the SPA (same-origin parent) to the user's UI
  // language; entity_labels rows are keyed by these tokens. Maps the HTML
  // primary subtag to the entity_labels token, defaulting to English.
  function userLangToken() {
    var code = '';
    try {
      var pdoc = (window.parent && window.parent !== window) ? window.parent.document : document;
      code = (pdoc.documentElement.getAttribute('lang') || '').toLowerCase();
    } catch (e) { code = ''; }
    if (!code) { try { code = (navigator.language || '').toLowerCase(); } catch (e2) { code = ''; } }
    var primary = code.split('-')[0];
    var map = {
      en: 'lang.en', ja: 'lang.jpn', fr: 'lang.fr', es: 'lang.esp',
      de: 'lang.de', zh: 'lang.chs', ru: 'lang.ru', pt: 'lang.ptb'
    };
    return map[primary] || 'lang.en';
  }

  // ── Static UI strings (i18n) ─────────────────────────────────────────
  // Phase / meta-phase / field / entity-label NAMES already arrive localized
  // from REST (the plugin reads as the logged-in user). These are the
  // plugin's OWN chrome strings, which REST can't supply, keyed by the 8
  // system languages. {placeholders} are filled by i18n(); English is the
  // fallback for any missing language or key.
  var I18N = {
    'lang.en': {
      panel_title: 'Workflow',
      caption_main: 'Showing transitions from the current phase',
      caption_tail: '. Select an available phase to change the {entity}\u2019s phase',
      back: 'Back to transitions from current phase',
      progress_complete: 'Workflow complete',
      progress_one: '{n} step remaining',
      progress_many: '{n} steps remaining',
      progress_step: 'Step {current} of {total}',
      legend_current: 'Current',
      legend_canmove: 'Can move to',
      legend_other: 'Other',
      empty_select: 'Select an entity to view its workflow',
      no_workflow: 'No workflow for {entity}',
      err_required: 'Can\u2019t change phase \u2014 this transition requires \u201c{fields}\u201d. Set it on the entity first, then try again.',
      err_fields_fallback: 'one or more fields',
      err_generic: 'Could not change phase: {msg}',
      err_unknown: 'unknown error',
      btn_change: 'Change phase',
      btn_cancel: 'Cancel',
      btn_save: 'Save',
      aria_close: 'Close',
      modal_change: 'Change phase to {name}?',
      modal_fields: 'Set required fields to change phase to {name}',
      field_enter: 'Enter {label}',
      select_value: 'Select a value',
      search_ph: 'Search\u2026',
      search_aria: 'Search values',
      no_values: 'No values',
      err_session: 'Your session has expired. Reload Core SDP and sign in again.',
      err_denied: 'You do not have permission to change this phase.',
      err_gone: 'This item no longer exists or was moved. Refresh the list and try again.',
      err_conflict: 'This item was changed by someone else. Reload it and try again.',
      err_rate: 'Too many requests. Wait a moment and try again.',
      err_network: 'Network problem. Check your connection and try again.',
      err_load: 'Could not load the workflow: {msg}',
      chip_current: 'current phase',
      chip_available: 'available, select to change phase',
      chip_blocked: 'blocked by a business rule',
      chip_unavailable: 'not available from the current phase',
      phase_changed: 'Phase changed to {name}'
    },
    'lang.fr': {
      panel_title: 'Flux de travail',
      caption_main: 'Affichage des transitions depuis la phase actuelle',
      caption_tail: '. S\u00e9lectionnez une phase disponible pour modifier la phase de {entity}',
      back: 'Retour aux transitions depuis la phase actuelle',
      progress_complete: 'Flux de travail termin\u00e9',
      progress_one: '{n} \u00e9tape restante',
      progress_many: '{n} \u00e9tapes restantes',
      progress_step: '\u00c9tape {current} sur {total}',
      legend_current: 'Actuelle',
      legend_canmove: 'Peut passer \u00e0',
      legend_other: 'Autre',
      empty_select: 'S\u00e9lectionnez un \u00e9l\u00e9ment pour afficher son flux de travail',
      no_workflow: 'Aucun flux de travail pour {entity}',
      err_required: 'Impossible de changer de phase \u2014 cette transition requiert \u00ab\u00a0{fields}\u00a0\u00bb. D\u00e9finissez-le d\u2019abord sur l\u2019\u00e9l\u00e9ment, puis r\u00e9essayez.',
      err_fields_fallback: 'un ou plusieurs champs',
      err_generic: 'Impossible de changer de phase\u00a0: {msg}',
      err_unknown: 'erreur inconnue',
      btn_change: 'Changer de phase',
      btn_cancel: 'Annuler',
      btn_save: 'Enregistrer',
      aria_close: 'Fermer',
      modal_change: 'Changer la phase en {name}\u00a0?',
      modal_fields: 'D\u00e9finir les champs requis pour changer la phase en {name}',
      field_enter: 'Saisir {label}',
      select_value: 'S\u00e9lectionner une valeur',
      search_ph: 'Rechercher\u2026',
      search_aria: 'Rechercher des valeurs'
    },
    'lang.esp': {
      panel_title: 'Flujo de trabajo',
      caption_main: 'Mostrando transiciones desde la fase actual',
      caption_tail: '. Seleccione una fase disponible para cambiar la fase de {entity}',
      back: 'Volver a las transiciones desde la fase actual',
      progress_complete: 'Flujo de trabajo completado',
      progress_one: '{n} paso restante',
      progress_many: '{n} pasos restantes',
      progress_step: 'Paso {current} de {total}',
      legend_current: 'Actual',
      legend_canmove: 'Puede pasar a',
      legend_other: 'Otro',
      empty_select: 'Seleccione un elemento para ver su flujo de trabajo',
      no_workflow: 'Sin flujo de trabajo para {entity}',
      err_required: 'No se puede cambiar de fase \u2014 esta transici\u00f3n requiere \u00ab{fields}\u00bb. Establ\u00e9zcalo primero en el elemento e int\u00e9ntelo de nuevo.',
      err_fields_fallback: 'uno o varios campos',
      err_generic: 'No se pudo cambiar de fase: {msg}',
      err_unknown: 'error desconocido',
      btn_change: 'Cambiar fase',
      btn_cancel: 'Cancelar',
      btn_save: 'Guardar',
      aria_close: 'Cerrar',
      modal_change: '\u00bfCambiar la fase a {name}?',
      modal_fields: 'Establecer los campos requeridos para cambiar la fase a {name}',
      field_enter: 'Introducir {label}',
      select_value: 'Seleccionar un valor',
      search_ph: 'Buscar\u2026',
      search_aria: 'Buscar valores'
    },
    'lang.de': {
      panel_title: 'Workflow',
      caption_main: '\u00dcberg\u00e4nge von der aktuellen Phase',
      caption_tail: '. W\u00e4hlen Sie eine verf\u00fcgbare Phase, um die Phase von {entity} zu \u00e4ndern',
      back: 'Zur\u00fcck zu den \u00dcberg\u00e4ngen von der aktuellen Phase',
      progress_complete: 'Workflow abgeschlossen',
      progress_one: '{n} Schritt verbleibend',
      progress_many: '{n} Schritte verbleibend',
      progress_step: 'Schritt {current} von {total}',
      legend_current: 'Aktuell',
      legend_canmove: 'Kann wechseln zu',
      legend_other: 'Andere',
      empty_select: 'W\u00e4hlen Sie ein Element, um seinen Workflow anzuzeigen',
      no_workflow: 'Kein Workflow f\u00fcr {entity}',
      err_required: 'Phase kann nicht ge\u00e4ndert werden \u2014 f\u00fcr diesen \u00dcbergang ist \u201e{fields}\u201c erforderlich. Legen Sie es zuerst am Element fest und versuchen Sie es erneut.',
      err_fields_fallback: 'ein oder mehrere Felder',
      err_generic: 'Phase konnte nicht ge\u00e4ndert werden: {msg}',
      err_unknown: 'unbekannter Fehler',
      btn_change: 'Phase \u00e4ndern',
      btn_cancel: 'Abbrechen',
      btn_save: 'Speichern',
      aria_close: 'Schlie\u00dfen',
      modal_change: 'Phase in {name} \u00e4ndern?',
      modal_fields: 'Erforderliche Felder festlegen, um die Phase in {name} zu \u00e4ndern',
      field_enter: '{label} eingeben',
      select_value: 'Wert ausw\u00e4hlen',
      search_ph: 'Suchen\u2026',
      search_aria: 'Werte suchen'
    },
    'lang.jpn': {
      panel_title: '\u30ef\u30fc\u30af\u30d5\u30ed\u30fc',
      caption_main: '\u73fe\u5728\u306e\u30d5\u30a7\u30fc\u30ba\u304b\u3089\u306e\u9077\u79fb\u3092\u8868\u793a\u3057\u3066\u3044\u307e\u3059',
      caption_tail: '\u3002\u4f7f\u7528\u53ef\u80fd\u306a\u30d5\u30a7\u30fc\u30ba\u3092\u9078\u629e\u3057\u3066\u3001{entity}\u306e\u30d5\u30a7\u30fc\u30ba\u3092\u5909\u66f4\u3057\u307e\u3059',
      back: '\u73fe\u5728\u306e\u30d5\u30a7\u30fc\u30ba\u304b\u3089\u306e\u9077\u79fb\u306b\u623b\u308b',
      progress_complete: '\u30ef\u30fc\u30af\u30d5\u30ed\u30fc\u5b8c\u4e86',
      progress_one: '\u6b8b\u308a{n}\u30b9\u30c6\u30c3\u30d7',
      progress_many: '\u6b8b\u308a{n}\u30b9\u30c6\u30c3\u30d7',
      progress_step: '\u30b9\u30c6\u30c3\u30d7 {current}/{total}',
      legend_current: '\u73fe\u5728',
      legend_canmove: '\u79fb\u52d5\u53ef\u80fd',
      legend_other: '\u305d\u306e\u4ed6',
      empty_select: '\u30ef\u30fc\u30af\u30d5\u30ed\u30fc\u3092\u8868\u793a\u3059\u308b\u30a8\u30f3\u30c6\u30a3\u30c6\u30a3\u3092\u9078\u629e\u3057\u3066\u304f\u3060\u3055\u3044',
      no_workflow: '{entity}\u306e\u30ef\u30fc\u30af\u30d5\u30ed\u30fc\u306f\u3042\u308a\u307e\u305b\u3093',
      err_required: '\u30d5\u30a7\u30fc\u30ba\u3092\u5909\u66f4\u3067\u304d\u307e\u305b\u3093 \u2014 \u3053\u306e\u9077\u79fb\u306b\u306f\u300c{fields}\u300d\u304c\u5fc5\u8981\u3067\u3059\u3002\u5148\u306b\u30a8\u30f3\u30c6\u30a3\u30c6\u30a3\u3067\u8a2d\u5b9a\u3057\u3066\u304b\u3089\u3001\u3082\u3046\u4e00\u5ea6\u304a\u8a66\u3057\u304f\u3060\u3055\u3044\u3002',
      err_fields_fallback: '1\u3064\u4ee5\u4e0a\u306e\u30d5\u30a3\u30fc\u30eb\u30c9',
      err_generic: '\u30d5\u30a7\u30fc\u30ba\u3092\u5909\u66f4\u3067\u304d\u307e\u305b\u3093\u3067\u3057\u305f: {msg}',
      err_unknown: '\u4e0d\u660e\u306a\u30a8\u30e9\u30fc',
      btn_change: '\u30d5\u30a7\u30fc\u30ba\u3092\u5909\u66f4',
      btn_cancel: '\u30ad\u30e3\u30f3\u30bb\u30eb',
      btn_save: '\u4fdd\u5b58',
      aria_close: '\u9589\u3058\u308b',
      modal_change: '\u30d5\u30a7\u30fc\u30ba\u3092{name}\u306b\u5909\u66f4\u3057\u307e\u3059\u304b\uff1f',
      modal_fields: '\u30d5\u30a7\u30fc\u30ba\u3092{name}\u306b\u5909\u66f4\u3059\u308b\u305f\u3081\u306b\u5fc5\u9808\u30d5\u30a3\u30fc\u30eb\u30c9\u3092\u8a2d\u5b9a',
      field_enter: '{label}\u3092\u5165\u529b',
      select_value: '\u5024\u3092\u9078\u629e',
      search_ph: '\u691c\u7d22\u2026',
      search_aria: '\u5024\u3092\u691c\u7d22'
    },
    'lang.chs': {
      panel_title: '\u5de5\u4f5c\u6d41',
      caption_main: '\u6b63\u5728\u663e\u793a\u5f53\u524d\u9636\u6bb5\u7684\u8f6c\u6362',
      caption_tail: '\u3002\u9009\u62e9\u4e00\u4e2a\u53ef\u7528\u9636\u6bb5\u4ee5\u66f4\u6539{entity}\u7684\u9636\u6bb5',
      back: '\u8fd4\u56de\u5f53\u524d\u9636\u6bb5\u7684\u8f6c\u6362',
      progress_complete: '\u5de5\u4f5c\u6d41\u5df2\u5b8c\u6210',
      progress_one: '\u5269\u4f59 {n} \u6b65',
      progress_many: '\u5269\u4f59 {n} \u6b65',
      progress_step: '\u7b2c {current} \u6b65\uff0c\u5171 {total} \u6b65',
      legend_current: '\u5f53\u524d',
      legend_canmove: '\u53ef\u8f6c\u5230',
      legend_other: '\u5176\u4ed6',
      empty_select: '\u9009\u62e9\u4e00\u4e2a\u5b9e\u4f53\u4ee5\u67e5\u770b\u5176\u5de5\u4f5c\u6d41',
      no_workflow: '{entity}\u6ca1\u6709\u5de5\u4f5c\u6d41',
      err_required: '\u65e0\u6cd5\u66f4\u6539\u9636\u6bb5 \u2014 \u6b64\u8f6c\u6362\u9700\u8981\u201c{fields}\u201d\u3002\u8bf7\u5148\u5728\u5b9e\u4f53\u4e0a\u8bbe\u7f6e\u5b83\uff0c\u7136\u540e\u91cd\u8bd5\u3002',
      err_fields_fallback: '\u4e00\u4e2a\u6216\u591a\u4e2a\u5b57\u6bb5',
      err_generic: '\u65e0\u6cd5\u66f4\u6539\u9636\u6bb5\uff1a{msg}',
      err_unknown: '\u672a\u77e5\u9519\u8bef',
      btn_change: '\u66f4\u6539\u9636\u6bb5',
      btn_cancel: '\u53d6\u6d88',
      btn_save: '\u4fdd\u5b58',
      aria_close: '\u5173\u95ed',
      modal_change: '\u5c06\u9636\u6bb5\u66f4\u6539\u4e3a {name}\uff1f',
      modal_fields: '\u8bbe\u7f6e\u5fc5\u586b\u5b57\u6bb5\u4ee5\u5c06\u9636\u6bb5\u66f4\u6539\u4e3a {name}',
      field_enter: '\u8f93\u5165{label}',
      select_value: '\u9009\u62e9\u4e00\u4e2a\u503c',
      search_ph: '\u641c\u7d22\u2026',
      search_aria: '\u641c\u7d22\u503c'
    },
    'lang.ru': {
      panel_title: '\u0420\u0430\u0431\u043e\u0447\u0438\u0439 \u043f\u0440\u043e\u0446\u0435\u0441\u0441',
      caption_main: '\u041f\u043e\u043a\u0430\u0437\u0430\u043d\u044b \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u044b \u0438\u0437 \u0442\u0435\u043a\u0443\u0449\u0435\u0439 \u0444\u0430\u0437\u044b',
      caption_tail: '. \u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0443\u044e \u0444\u0430\u0437\u0443, \u0447\u0442\u043e\u0431\u044b \u0438\u0437\u043c\u0435\u043d\u0438\u0442\u044c \u0444\u0430\u0437\u0443 {entity}',
      back: '\u041d\u0430\u0437\u0430\u0434 \u043a \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0430\u043c \u0438\u0437 \u0442\u0435\u043a\u0443\u0449\u0435\u0439 \u0444\u0430\u0437\u044b',
      progress_complete: '\u0420\u0430\u0431\u043e\u0447\u0438\u0439 \u043f\u0440\u043e\u0446\u0435\u0441\u0441 \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043d',
      progress_one: '\u041e\u0441\u0442\u0430\u043b\u0441\u044f {n} \u0448\u0430\u0433',
      progress_many: '\u041e\u0441\u0442\u0430\u043b\u043e\u0441\u044c \u0448\u0430\u0433\u043e\u0432: {n}',
      progress_step: '\u0428\u0430\u0433 {current} \u0438\u0437 {total}',
      legend_current: '\u0422\u0435\u043a\u0443\u0449\u0430\u044f',
      legend_canmove: '\u041c\u043e\u0436\u043d\u043e \u043f\u0435\u0440\u0435\u0439\u0442\u0438 \u043a',
      legend_other: '\u0414\u0440\u0443\u0433\u0430\u044f',
      empty_select: '\u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u043e\u0431\u044a\u0435\u043a\u0442, \u0447\u0442\u043e\u0431\u044b \u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440\u0435\u0442\u044c \u0435\u0433\u043e \u0440\u0430\u0431\u043e\u0447\u0438\u0439 \u043f\u0440\u043e\u0446\u0435\u0441\u0441',
      no_workflow: '\u041d\u0435\u0442 \u0440\u0430\u0431\u043e\u0447\u0435\u0433\u043e \u043f\u0440\u043e\u0446\u0435\u0441\u0441\u0430 \u0434\u043b\u044f {entity}',
      err_required: '\u041d\u0435 \u0443\u0434\u0430\u0451\u0442\u0441\u044f \u0438\u0437\u043c\u0435\u043d\u0438\u0442\u044c \u0444\u0430\u0437\u0443 \u2014 \u0434\u043b\u044f \u044d\u0442\u043e\u0433\u043e \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0430 \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044f \u00ab{fields}\u00bb. \u0421\u043d\u0430\u0447\u0430\u043b\u0430 \u0437\u0430\u0434\u0430\u0439\u0442\u0435 \u0435\u0433\u043e \u0434\u043b\u044f \u043e\u0431\u044a\u0435\u043a\u0442\u0430, \u0437\u0430\u0442\u0435\u043c \u043f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u0435 \u043f\u043e\u043f\u044b\u0442\u043a\u0443.',
      err_fields_fallback: '\u043e\u0434\u043d\u043e \u0438\u043b\u0438 \u043d\u0435\u0441\u043a\u043e\u043b\u044c\u043a\u043e \u043f\u043e\u043b\u0435\u0439',
      err_generic: '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0438\u0437\u043c\u0435\u043d\u0438\u0442\u044c \u0444\u0430\u0437\u0443: {msg}',
      err_unknown: '\u043d\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043d\u0430\u044f \u043e\u0448\u0438\u0431\u043a\u0430',
      btn_change: '\u0418\u0437\u043c\u0435\u043d\u0438\u0442\u044c \u0444\u0430\u0437\u0443',
      btn_cancel: '\u041e\u0442\u043c\u0435\u043d\u0430',
      btn_save: '\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c',
      aria_close: '\u0417\u0430\u043a\u0440\u044b\u0442\u044c',
      modal_change: '\u0418\u0437\u043c\u0435\u043d\u0438\u0442\u044c \u0444\u0430\u0437\u0443 \u043d\u0430 {name}?',
      modal_fields: '\u0417\u0430\u0434\u0430\u0442\u044c \u043e\u0431\u044f\u0437\u0430\u0442\u0435\u043b\u044c\u043d\u044b\u0435 \u043f\u043e\u043b\u044f \u0434\u043b\u044f \u0438\u0437\u043c\u0435\u043d\u0435\u043d\u0438\u044f \u0444\u0430\u0437\u044b \u043d\u0430 {name}',
      field_enter: '\u0412\u0432\u0435\u0434\u0438\u0442\u0435 {label}',
      select_value: '\u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u0437\u043d\u0430\u0447\u0435\u043d\u0438\u0435',
      search_ph: '\u041f\u043e\u0438\u0441\u043a\u2026',
      search_aria: '\u041f\u043e\u0438\u0441\u043a \u0437\u043d\u0430\u0447\u0435\u043d\u0438\u0439'
    },
    'lang.ptb': {
      panel_title: 'Fluxo de trabalho',
      caption_main: 'Mostrando transi\u00e7\u00f5es da fase atual',
      caption_tail: '. Selecione uma fase dispon\u00edvel para alterar a fase de {entity}',
      back: 'Voltar para as transi\u00e7\u00f5es da fase atual',
      progress_complete: 'Fluxo de trabalho conclu\u00eddo',
      progress_one: '{n} etapa restante',
      progress_many: '{n} etapas restantes',
      progress_step: 'Etapa {current} de {total}',
      legend_current: 'Atual',
      legend_canmove: 'Pode ir para',
      legend_other: 'Outra',
      empty_select: 'Selecione um item para ver seu fluxo de trabalho',
      no_workflow: 'Sem fluxo de trabalho para {entity}',
      err_required: 'N\u00e3o \u00e9 poss\u00edvel alterar a fase \u2014 esta transi\u00e7\u00e3o requer \u201c{fields}\u201d. Defina-o no item primeiro e tente novamente.',
      err_fields_fallback: 'um ou mais campos',
      err_generic: 'N\u00e3o foi poss\u00edvel alterar a fase: {msg}',
      err_unknown: 'erro desconhecido',
      btn_change: 'Alterar fase',
      btn_cancel: 'Cancelar',
      btn_save: 'Salvar',
      aria_close: 'Fechar',
      modal_change: 'Alterar a fase para {name}?',
      modal_fields: 'Definir os campos obrigat\u00f3rios para alterar a fase para {name}',
      field_enter: 'Inserir {label}',
      select_value: 'Selecionar um valor',
      search_ph: 'Pesquisar\u2026',
      search_aria: 'Pesquisar valores'
    }
  };

  // Resolve a chrome string for the current user language, filling {params}.
  // Falls back to English per-key, then to the raw key.
  function i18n(key, params) {
    var tbl = I18N[userLangToken()] || I18N['lang.en'];
    var s = tbl[key];
    if (s === undefined) { s = I18N['lang.en'][key]; }
    if (s === undefined) { s = key; }
    if (params) {
      for (var p in params) {
        if (params.hasOwnProperty(p)) {
          s = s.split('{' + p + '}').join(String(params[p]));
        }
      }
    }
    return s;
  }


  function isKnownPanelTitle(label) {
    return Object.keys(I18N).some(function (lang) {
      return I18N[lang].panel_title === label;
    });
  }

  function syncPanelToggleTitle(frame, title) {
    var doc = frame.ownerDocument;
    // The rail button is a sibling of the panel content, outside its header.
    var selector = 'button[data-aid="panel-item-$$external_entity-phase-inspector"]';
    for (var container = frame.parentElement; container && container !== doc.body; container = container.parentElement) {
      if (container.querySelectorAll('iframe').length !== 1) { break; }
      var toggles = container.querySelectorAll(selector);
      if (!toggles.length) { continue; }
      if (toggles.length !== 1) { return; }
      var toggle = toggles[0];
      var label = toggle.querySelector('[data-aid="panel-item-label-$$external_entity-phase-inspector"]');
      if (!label || !isKnownPanelTitle(label.textContent.trim())) { return; }
      var previous = label.textContent.trim();
      if (previous !== title) { label.textContent = label.textContent.replace(previous, title); }
      var accessibleTitle = toggle.getAttribute('aria-label');
      if (!accessibleTitle || isKnownPanelTitle(accessibleTitle)) {
        if (accessibleTitle !== title) { toggle.setAttribute('aria-label', title); }
      }
      var tooltip = toggle.getAttribute('title');
      if (tooltip && isKnownPanelTitle(tooltip) && tooltip !== title) {
        toggle.setAttribute('title', title);
      }
      return;
    }
  }

  var HOST_ACTION_NAME = 'entity-phase-inspector';
  var HOST_TAB_NAME = '$$external_' + HOST_ACTION_NAME;

  function localizeKnownTitle(owner, key, title) {
    var value = owner && owner[key];
    if (typeof value !== 'string' || value === title || !isKnownPanelTitle(value)) { return false; }
    owner[key] = title;
    return true;
  }

  // Replaces the default title inside host text such as "<title> toggle switch".
  function replaceKnownTitle(value, title) {
    if (!value || value.indexOf(title) !== -1) { return value; }
    var titles = Object.keys(I18N).map(function (lang) { return I18N[lang].panel_title; })
      .sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < titles.length; i++) {
      if (value.indexOf(titles[i]) !== -1) { return value.replace(titles[i], title); }
    }
    return value;
  }

  // Core SDP copies the static manifest title into an in-memory sidebar model
  // that renders the tab tooltip, panel header and "Manage sidebar" dialog.
  // Rename only those copies: saved sidebar settings store tab names, not labels.
  function localizeHostSidebarModel(doc, title) {
    var ng;
    try { ng = doc.defaultView.angular; } catch (e) { return; }
    if (!ng || typeof ng.element !== 'function') { return; }
    try {
      var inj = ng.element(doc.body).injector();
      if (inj && inj.has('externalActionPanelService')) {
        var byModule = inj.get('externalActionPanelService').panelsForModule || {};
        Object.keys(byModule).forEach(function (module) {
          (byModule[module] || []).forEach(function (panel) {
            if (panel && panel.name === HOST_ACTION_NAME) { localizeKnownTitle(panel, 'label', title); }
          });
        });
      }
    } catch (e) { /* Other Core SDP builds keep the DOM fallback. */ }
    var containers = doc.querySelectorAll('[data-aid="right-panel-container"]');
    for (var c = 0; c < containers.length; c++) {
      var scope = null;
      var changed = false;
      // Requires Angular debug info; otherwise the DOM fallback applies.
      try { scope = ng.element(containers[c]).scope(); } catch (e) { scope = null; }
      for (var s = scope; s; s = s.$parent) {
        [s.tabs, s.fullListOfAvailableModuleTabs, [s.currentActiveTab]].forEach(function (tabs) {
          if (!Array.isArray(tabs)) { return; }
          tabs.forEach(function (tab) {
            if (tab && tab.name === HOST_TAB_NAME && localizeKnownTitle(tab, 'displayName', title)) {
              changed = true;
            }
          });
        });
      }
      if (changed && typeof scope.$applyAsync === 'function') { scope.$applyAsync(); }
    }
  }

  // DOM fallback for sidebar models the plugin cannot reach.
  function syncManageSidebarsTitle(doc, title) {
    var dialogs = doc.getElementsByClassName('manage-sidebars-dialog');
    for (var d = 0; d < dialogs.length; d++) {
      var rows = dialogs[d].querySelectorAll('[data-aid="' + HOST_TAB_NAME + '"]');
      for (var r = 0; r < rows.length; r++) {
        var hasDefaultTitle = false;
        var textNodes = doc.createTreeWalker(rows[r], 4 /* SHOW_TEXT */, null, false);
        var text;
        while ((text = textNodes.nextNode())) {
          var label = text.nodeValue.trim();
          if (!isKnownPanelTitle(label)) { continue; }
          hasDefaultTitle = true;
          if (label !== title) { text.nodeValue = text.nodeValue.replace(label, title); }
        }
        // Leave an admin-customized title and its accessible name untouched.
        if (!hasDefaultTitle) { continue; }
        var named = rows[r].querySelectorAll('[aria-label],[title]');
        for (var n = 0; n < named.length; n++) {
          ['aria-label', 'title'].forEach(function (attr) {
            var value = named[n].getAttribute(attr);
            var localized = replaceKnownTitle(value, title);
            if (localized !== value) { named[n].setAttribute(attr, localized); }
          });
        }
      }
    }
  }

  var manageSidebarsObserver = null;

  function watchManageSidebarsDialog(doc) {
    if (manageSidebarsObserver || typeof MutationObserver !== 'function' || !doc.body) { return; }
    var dialogs = doc.getElementsByClassName('manage-sidebars-dialog');
    // Core SDP mounts dialogs as new <body> children and fills them afterwards.
    // Watch only those overlays, not every grid and panel update in the host.
    manageSidebarsObserver = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        if (records[i].target !== doc.body) { continue; }
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (added[j].nodeType === 1) {
            manageSidebarsObserver.observe(added[j], { childList: true, subtree: true });
          }
        }
      }
      if (dialogs.length) { syncManageSidebarsTitle(doc, i18n('panel_title')); }
    });
    manageSidebarsObserver.observe(doc.body, { childList: true });
    window.addEventListener('pagehide', function () {
      manageSidebarsObserver.disconnect();
      manageSidebarsObserver = null;
    }, { once: true });
  }

  function syncPanelTitle() {
    var title = i18n('panel_title');
    if (document.title !== title) { document.title = title; }
    if (!window.parent || window.parent === window) { return; }

    // The manifest title is static and belongs to Core SDP, not this document.
    // Core SDP documents a dialog-title event, but no sidebar-title event.
    // As with the host-grid integration, use the same-origin parent DOM.
    var frame;
    try { frame = window.frameElement; } catch (e) { frame = null; }
    if (frame) {
      if (frame.getAttribute('title') !== title) { frame.setAttribute('title', title); }
      var doc = frame.ownerDocument;
      localizeHostSidebarModel(doc, title);
      syncManageSidebarsTitle(doc, title);
      watchManageSidebarsDialog(doc);
      syncPanelToggleTitle(frame, title);
      var panelSelector = 'aside,[role="complementary"],[class*="panel"],[class*="sidebar"]';
      var titleSelector = 'header,h1,h2,h3,h4,h5,h6,[role="heading"],' +
        '[class*="title"],[class*="header"],[data-aid*="title"],[data-aid*="header"]';
      for (var panel = frame.parentElement; panel && panel !== doc.body; panel = panel.parentElement) {
        if (panel.querySelectorAll('iframe').length !== 1) { break; }
        if (!panel.matches(panelSelector)) { continue; }
        var headings = panel.querySelectorAll(titleSelector);
        var hasHeading = false;
        for (var i = 0; i < headings.length; i++) {
          var heading = headings[i];
          if (heading.contains(frame)) { continue; }
          hasHeading = true;
          var textNodes = doc.createTreeWalker(heading, 4 /* SHOW_TEXT */, null, false);
          var text;
          while ((text = textNodes.nextNode())) {
            var label = text.nodeValue.trim();
            if (!isKnownPanelTitle(label)) { continue; }
            // Replace only the label, preserving close buttons and bindings.
            if (label !== title) { text.nodeValue = text.nodeValue.replace(label, title); }
            return;
          }
        }
        // A custom title is a boundary, not a reason to search other panels.
        if (hasHeading) { break; }
      }
    }
  }

  function fetchEntityLabels() {
    if (_entityLabels) { return Promise.resolve(_entityLabels); }
    var url = BASE + '/entity_labels?fields=entity_type,language,single,single_capitalized&limit=1000';
    var p;
    try { p = fetch(url, makeOpts()); } catch (e) { _entityLabels = {}; _entityLabelsSingle = {}; return Promise.resolve(_entityLabels); }
    return p.then(function (res) {
      if (!res.ok) { return null; }
      return res.json();
    }).then(function (j) {
      var userTok = userLangToken();
      // Priority per type: user language → English → any available language.
      var pref = {}, en = {}, any = {}, prefS = {}, enS = {}, anyS = {};
      var rows = (j && j.data) ? j.data : [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (!r || !r.entity_type || !r.single_capitalized) { continue; }
        var et = String(r.entity_type).toLowerCase();
        if (r.language === userTok) {
          pref[et] = r.single_capitalized;
          if (r.single) { prefS[et] = r.single; }
        } else if (r.language === 'lang.en') {
          en[et] = r.single_capitalized;
          if (r.single) { enS[et] = r.single; }
        } else {
          if (any[et] === undefined) { any[et] = r.single_capitalized; }
          if (anyS[et] === undefined && r.single) { anyS[et] = r.single; }
        }
      }
      var labels = {}, labelsS = {};
      // Overlay in ascending priority so the user language wins.
      Object.keys(any).forEach(function (k) { labels[k] = any[k]; });
      Object.keys(en).forEach(function (k) { labels[k] = en[k]; });
      Object.keys(pref).forEach(function (k) { labels[k] = pref[k]; });
      Object.keys(anyS).forEach(function (k) { labelsS[k] = anyS[k]; });
      Object.keys(enS).forEach(function (k) { labelsS[k] = enS[k]; });
      Object.keys(prefS).forEach(function (k) { labelsS[k] = prefS[k]; });
      _entityLabels = labels;
      _entityLabelsSingle = labelsS;
      return labels;
    }).catch(function () { _entityLabels = {}; _entityLabelsSingle = {}; return _entityLabels; });
  }

  // Build the full meta-phase ladder for the workflow family, ordered by
  // Build the meta-phase ladder for the workflow, ordered by meta-phase
  // order. ONLY meta-phases that actually contain a phase in THIS
  // workflow are included — empty family stages (e.g. "In Delivery" for a
  // defect) are omitted so neither the grid nor the rail shows empty rows.
  // `allMetaphases` is used only to source authoritative names/orders.
  function buildMetaLadder(allMetaphases, scopedPhaseMeta, currentPhaseId) {
    var ladder = [];
    var seen   = {};
    if (scopedPhaseMeta) {
      Object.keys(scopedPhaseMeta).forEach(function (pid) {
        var pm = scopedPhaseMeta[pid];
        if (pm && pm.metaId && !seen[pm.metaId]) {
          var am = allMetaphases && allMetaphases[pm.metaId];
          ladder.push({
            metaId: pm.metaId,
            name:   (am && am.name) || pm.metaName || pm.metaId,
            order:  (am && am.order !== undefined && am.order !== null) ? am.order
                    : (pm.metaOrder !== undefined ? pm.metaOrder : 999)
          });
          seen[pm.metaId] = 1;
        }
      });
    }
    ladder.sort(function (a, b) {
      if (a.order !== b.order) { return a.order - b.order; }
      return a.metaId < b.metaId ? -1 : (a.metaId > b.metaId ? 1 : 0);
    });
    return ladder;
  }

  // ── Transition direction using metaphase order ────────────────────────
  // Returns 'forward', 'backward', or 'branch' (same metaphase)
  function transitionDir(subtype, fromId, toId, phaseMeta) {
    if (phaseMeta && phaseMeta[fromId] && phaseMeta[toId]) {
      var fromO = phaseMeta[fromId].metaOrder;
      var toO   = phaseMeta[toId].metaOrder;
      if (fromO === toO)    { return 'branch'; }
      if (toO   >  fromO)  { return 'forward'; }
      return 'backward';
    }
    return 'branch';
  }

  // ── Progress ──────────────────────────────────────────────────────────
  function calcProgress(subtype, currentPhaseId, phaseMeta) {
    if (!currentPhaseId || !phaseMeta || !phaseMeta[currentPhaseId]) { return null; }
    var curOrder = phaseMeta[currentPhaseId].metaOrder;
    var metas = {};
    Object.keys(phaseMeta).forEach(function (pid) {
      var p = phaseMeta[pid];
      if (!p || !p.metaId) { return; }
      if (!metas[p.metaId]) {
        metas[p.metaId] = { order: p.metaOrder };
      }
    });
    var rows = Object.keys(metas).map(function (id) {
      return { id: id, order: metas[id].order };
    }).sort(function (a, b) { return a.order - b.order; });
    var idx = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].order === curOrder) { idx = i; break; }
    }
    if (idx < 0) { return null; }
    return { current: idx + 1, total: rows.length, remaining: rows.length - idx - 1 };
  }

  // ── Layout constants (matched to Figma) ──────────────────────────────
  // Pill dimensions / spacing from the Figma node spec.
  //   chip = px-[6px] py-[4px] text-[12px] leading-[16px] rounded-[100px]
  //   row gap = gap-[32px] between chips, col gap = gap-[24px] horizontally
  // NW (chip width) is dynamic — see resolveNW. Everything else
  // (row spacing, padding, COLUMN GAP) is fixed.
  //
  // Chip width floats between two hard bounds:
  //   NW_MAX_ABS — chips GROW up to here when the panel is wide, so the
  //     longest label shows in full (see idealNW). Caps runaway width.
  //   NW_MIN_ABS — chips SQUEEZE down to here when the panel is narrow,
  //     accepting truncation; below this the container scrolls horizontally.
  var NW_MAX_ABS = 150;
  var NW_MIN_ABS = 50;
  var NH       = 24;
  var ROW_H    = 56;
  // Column gap is CONSTANT and never shrinks. Fixed inter-column spacing
  // keeps the transition-arrow geometry stable at every panel width.
  var COL_GAP  = 24;
  var PAD_TOP  = 20;
  var PAD_LEFT = 16;

  // Current chip width — recomputed on every render based on
  // available container width. Set in render(), read everywhere else.
  var NW = NW_MAX_ABS;

  // Center-X of column index col, using the current NW
  function colX(col) {
    return PAD_LEFT + NW / 2 + col * (NW + COL_GAP);
  }

  // Ideal chip width = just wide enough to show the LONGEST phase label
  // with no truncation, clamped to [NW_MIN_ABS, NW_MAX_ABS]. Inverse of the
  // chip truncation formula (maxCh = (NW - 12) / 6.6  ->  NW = maxCh*6.6 + 12).
  // When the panel has room, chips grow to this so long labels (e.g.
  // "Converted to Feature") render in full instead of truncating.
  function idealNW(phaseNames) {
    var longest = 0;
    if (phaseNames) {
      for (var k in phaseNames) {
        if (phaseNames.hasOwnProperty(k)) {
          var n = phaseNames[k];
          var len = n ? String(n).length : 0;
          if (len > longest) { longest = len; }
        }
      }
    }
    var need = Math.ceil(longest * 6.6) + 12;
    if (need < NW_MIN_ABS) { need = NW_MIN_ABS; }
    if (need > NW_MAX_ABS) { need = NW_MAX_ABS; }
    return need;
  }

  // Pick a chip width that fits all columns at the FIXED column gap. Chips
  // grow up to idealW (to show the longest label) when there's room, and
  // shrink down to NW_MIN_ABS when tight; once even NW_MIN_ABS overflows the
  // container scrolls horizontally. The column gap is never touched.
  function resolveNW(containerW, maxCol, idealW) {
    var hi        = (idealW !== undefined && idealW !== null) ? idealW : NW_MAX_ABS;
    var numCols   = maxCol + 1;
    var fixed     = 2 * PAD_LEFT + (numCols - 1) * COL_GAP;
    var fit       = Math.floor((containerW - fixed) / numCols);
    if (fit >= hi)         { return hi; }
    if (fit <= NW_MIN_ABS) { return NW_MIN_ABS; }
    return fit;
  }

  // ── Generated workflow layout (keyed by stable phase ID) ─────────────
  // Module-level cache: workflow signature -> structural layout. The
  // signature is derived ONLY from the phase set + meta-phase metadata,
  // never from currentPhase / edges, so the structural layout is built
  // once per workflow definition and reused as the entity changes phase.
  var _wfLayoutCache = {};


  function workflowSignature(ids, phaseMeta, horizontalLayout, allTransitions, metaLadder) {
    var sorted = ids.slice().sort();
    var parts = [];
    for (var i = 0; i < sorted.length; i++) {
      var id = sorted[i];
      var pm = (phaseMeta && phaseMeta[id]) || {};
      var hl = (horizontalLayout && horizontalLayout[id]) || {};
      parts.push(id + '~' + (pm.metaId || '') + '~' +
        (pm.metaOrder !== undefined ? pm.metaOrder : '') + '~' +
        (pm.order !== undefined ? pm.order
          : (pm.rank !== undefined ? pm.rank
          : (pm.defOrder !== undefined ? pm.defOrder : ''))) + '~' +
        (hl.x !== undefined ? hl.x : '') + ',' +
        (hl.y !== undefined ? hl.y : ''));
    }
    // Include a digest of the transition set so the cache is invalidated
    // if the workflow definition changes (new transition added/removed).
    var tSig = '';
    if (allTransitions && allTransitions.length) {
      var tParts = [];
      for (var j = 0; j < allTransitions.length; j++) {
        tParts.push(
          (allTransitions[j].from || '') + '>' + (allTransitions[j].to || '') +
          '#' + (allTransitions[j].pref ? '1' : '0') +
          ':' + (allTransitions[j].prefOrder !== undefined && allTransitions[j].prefOrder !== null
            ? allTransitions[j].prefOrder : '')
        );
      }
      tSig = tParts.sort().join(',');
    }
    // Include the meta-phase ladder so empty bands (stages with no phase)
    // are reflected in the cached structural layout.
    var lSig = '';
    if (metaLadder && metaLadder.length) {
      var lParts = [];
      for (var l = 0; l < metaLadder.length; l++) {
        lParts.push((metaLadder[l].metaId || '') + ':' +
          (metaLadder[l].order !== undefined ? metaLadder[l].order : ''));
      }
      lSig = lParts.join(',');
    }
    return parts.join('|') + '||' + tSig + '||' + lSig;
  }

  // Deterministic intra-band / fallback ordering signal for a phase.
  // Priority: explicit phase order -> rank -> workflow-definition order.
  // NEVER uses phase name, currentPhase, or any edge/connectivity data.
  function phaseRankOf(id, phaseMeta) {
    var pm = phaseMeta && phaseMeta[id];
    if (pm) {
      if (pm.order    !== undefined && pm.order    !== null) { return pm.order; }
      if (pm.rank     !== undefined && pm.rank     !== null) { return pm.rank; }
      if (pm.defOrder !== undefined && pm.defOrder !== null) { return pm.defOrder; }
    }
    return 1e9;
  }

  // ── Primary / recommended path (the source of truth for the spine) ───
  // Preferred source: recommendation metadata on transitions
  // (is_primary/is_recommended/is_default/recommendation_order, etc.)
  // when exposed by the current Core SDP build. Fallback source: graph
  // derivation from real transitions + meta-phase order.
  //
  //   The primary spine is the MINIMUM-NODE path of real transitions that
  //   starts in the first meta-phase band, ends in the last band, and
  //   ADVANCES through every band in order WITHOUT skipping a band.
  //
  // Each step either advances to the next band, or stays in the same band
  // when a real forward transition links two of its phases. Because we
  // minimise nodes, a same-band phase joins the spine ONLY when it is
  // REQUIRED to reach the next band (e.g. Fixed -> Proposed Closed ->
  // Closed, where there is no Fixed -> Closed edge). Optional same-band
  // alternatives (Deferred, Duplicate, ...) are never required to advance,
  // so they never land on the spine.
  //
  // This reproduces the author's recommended path from the graph alone:
  //   defect: New -> Opened -> Fixed -> Proposed Closed -> Closed
  //   issue : New -> In Progress -> Code Review -> Fixed -> In Testing -> Done
  //
  // NEVER uses: edge/degree counts, currentPhase, visible edges, routing,
  // labels, or hardcoded phase names. realBandIndexOf maps a metaId to its
  // position among the NON-EMPTY bands (so "advance by one band" means the
  // next band that actually has phases).
  function computePrimarySpine(ids, phaseMeta, allTransitions, realBandIndexOf, nodeSetMap) {
    function bIdx(id) {
      var p = phaseMeta && phaseMeta[id];
      var mid = (p && p.metaId) ? p.metaId : null;
      return (mid !== null && realBandIndexOf[mid] !== undefined) ? realBandIndexOf[mid] : -1;
    }

    var minBand = 1e9, maxBand = -1;
    var i;
    for (i = 0; i < ids.length; i++) {
      var bx = bIdx(ids[i]);
      if (bx < 0) { continue; }
      if (bx < minBand) { minBand = bx; }
      if (bx > maxBand) { maxBand = bx; }
    }
    if (maxBand < 0) { return []; }

    function buildAdj(restrictToPreferredWhenPresent) {
      // Spine-eligible adjacency: u -> v where band(v) == band(u)+1
      // (advance exactly one band, never skip) OR band(v) == band(u) and
      // rank(u) < rank(v) (same-band forward; rank keeps this acyclic).
      var allOut = {};
      var prefOut = {};
      var nT = allTransitions ? allTransitions.length : 0;

      for (var ti = 0; ti < nT; ti++) {
        var tr = allTransitions[ti] || {};
        var u = tr.from, v = tr.to;
        if (!u || !v || !nodeSetMap[u] || !nodeSetMap[v]) { continue; }
        var bu = bIdx(u), bv = bIdx(v);
        if (bu < 0 || bv < 0) { continue; }
        var ok = false;
        if (bv === bu + 1) { ok = true; }
        else if (bv === bu && phaseRankOf(u, phaseMeta) < phaseRankOf(v, phaseMeta)) { ok = true; }
        if (!ok) { continue; }

        if (!allOut[u]) { allOut[u] = []; }
        allOut[u].push({
          to: v,
          pref: !!tr.pref,
          prefOrder: (tr.prefOrder !== undefined && tr.prefOrder !== null) ? tr.prefOrder : null
        });
        if (tr.pref || (tr.prefOrder !== undefined && tr.prefOrder !== null)) {
          if (!prefOut[u]) { prefOut[u] = []; }
          prefOut[u].push({
            to: v,
            pref: !!tr.pref,
            prefOrder: (tr.prefOrder !== undefined && tr.prefOrder !== null) ? tr.prefOrder : null
          });
        }
      }

      var adj = {};
      var srcs = Object.keys(allOut);
      for (var si = 0; si < srcs.length; si++) {
        var src = srcs[si];
        var cands = (restrictToPreferredWhenPresent && prefOut[src] && prefOut[src].length)
          ? prefOut[src]
          : allOut[src];

        // Choose a single deterministic preferred next target if this
        // source exposes recommendation metadata; otherwise keep all
        // structural candidates for graph fallback.
        if (restrictToPreferredWhenPresent && prefOut[src] && prefOut[src].length) {
          cands.sort(function (a, b) {
            var ao = (a.prefOrder !== null) ? a.prefOrder : 1e9;
            var bo = (b.prefOrder !== null) ? b.prefOrder : 1e9;
            if (ao !== bo) { return ao - bo; }
            if (a.pref !== b.pref) { return a.pref ? -1 : 1; }
            var ra = phaseRankOf(a.to, phaseMeta), rb = phaseRankOf(b.to, phaseMeta);
            if (ra !== rb) { return ra - rb; }
            return a.to < b.to ? -1 : (a.to > b.to ? 1 : 0);
          });
          if (!adj[src]) { adj[src] = {}; }
          adj[src][cands[0].to] = 1;
        } else {
          if (!adj[src]) { adj[src] = {}; }
          for (var ci = 0; ci < cands.length; ci++) { adj[src][cands[ci].to] = 1; }
        }
      }

      return { adj: adj };
    }

    function solveWithAdj(adj) {
      // Topological order: (bandIndex asc, phaseRank asc, id asc). Every
      // spine-eligible edge points strictly later in this order, so a single
      // forward sweep computes the minimum node count to each node.
      var topo = [];
      for (var ii = 0; ii < ids.length; ii++) { if (bIdx(ids[ii]) >= 0) { topo.push(ids[ii]); } }
      topo.sort(function (a, b) {
        var ba = bIdx(a), bb = bIdx(b);
        if (ba !== bb) { return ba - bb; }
        var ra = phaseRankOf(a, phaseMeta), rb = phaseRankOf(b, phaseMeta);
        if (ra !== rb) { return ra - rb; }
        return a < b ? -1 : (a > b ? 1 : 0);
      });

      var dist = {}, par = {};
      for (var p = 0; p < topo.length; p++) {
        if (bIdx(topo[p]) === minBand) { dist[topo[p]] = 1; par[topo[p]] = null; }
      }
      for (var q = 0; q < topo.length; q++) {
        var uu = topo[q];
        if (dist[uu] === undefined) { continue; }
        var outs = adj[uu] ? Object.keys(adj[uu]) : [];
        outs.sort(function (a, b) {
          var ra = phaseRankOf(a, phaseMeta), rb = phaseRankOf(b, phaseMeta);
          if (ra !== rb) { return ra - rb; }
          return a < b ? -1 : (a > b ? 1 : 0);
        });
        for (var k = 0; k < outs.length; k++) {
          var vv = outs[k];
          var nd = dist[uu] + 1;
          if (dist[vv] === undefined || nd < dist[vv]) { dist[vv] = nd; par[vv] = uu; }
        }
      }

      // Best terminal: a last-band node with the fewest nodes; tie-break by
      // phaseRank asc then id asc (deterministic).
      var best = null;
      for (var r = 0; r < topo.length; r++) {
        var t = topo[r];
        if (bIdx(t) !== maxBand || dist[t] === undefined) { continue; }
        if (best === null || dist[t] < dist[best]) { best = t; continue; }
        if (dist[t] === dist[best]) {
          var rb2 = phaseRankOf(best, phaseMeta), rt = phaseRankOf(t, phaseMeta);
          if (rt < rb2 || (rt === rb2 && t < best)) { best = t; }
        }
      }
      if (best === null) { return []; }

      var path = [], cur = best;
      while (cur !== null && cur !== undefined) { path.unshift(cur); cur = par[cur]; }
      return path;
    }

    // ── Authoritative spine: follow the is_primary "Next" chain ───────
    // Core SDP marks exactly ONE outgoing transition per phase as primary
    // (the "Next" button in the phase dropdown). Those primary edges form
    // a functional chain (phase -> its single recommended next phase).
    // BUT the primary set also includes REOPEN/RESTORE transitions that
    // point BACKWARD (e.g. Duplicate -> New, Done -> In Progress,
    // Rejected -> In Progress). Those backward primary edges create
    // cycles and, worse, give the genuine start phase (New) a primary
    // in-edge — which would wrongly disqualify it as a chain head.
    // So we build the chain from FORWARD primary edges only (target band
    // >= source band) and pick the head whose forward chain is the main
    // trunk reaching the terminal band.
    function followPrimaryChain() {
      var primaryNext = {};
      var hasFwdPrimaryIn = {};
      var nT = allTransitions ? allTransitions.length : 0;
      for (var ti = 0; ti < nT; ti++) {
        var tr = allTransitions[ti] || {};
        if (!tr.pref) { continue; }
        var u = tr.from, v = tr.to;
        if (!u || !v || !nodeSetMap[u] || !nodeSetMap[v]) { continue; }
        var bu = bIdx(u), bv = bIdx(v);
        if (bu < 0 || bv < 0) { continue; }
        // Skip backward (reopen/restore) primary edges entirely.
        if (bv < bu) { continue; }
        if (primaryNext[u] === undefined) { primaryNext[u] = v; }
        hasFwdPrimaryIn[v] = 1;
      }
      // Chain head(s): a forward-primary source with no forward-primary
      // edge pointing in. With backward edges removed, the true start
      // (New) is now a head again.
      var heads = [];
      Object.keys(primaryNext).forEach(function (u) {
        if (!hasFwdPrimaryIn[u]) { heads.push(u); }
      });
      if (!heads.length) { return { path: [], primaryNext: primaryNext }; }

      // Walk a head's forward-primary chain; return its node path.
      function walkChain(head) {
        var path = [];
        var seen = {};
        var cur = head;
        while (cur !== undefined && cur !== null && !seen[cur]) {
          seen[cur] = 1;
          path.push(cur);
          cur = primaryNext[cur];
        }
        return path;
      }
      // Distinct bands a path covers (how far up the ladder it reaches).
      function bandsCovered(path) {
        var seenB = {}, n = 0;
        for (var k = 0; k < path.length; k++) {
          var bb = bIdx(path[k]);
          if (bb >= 0 && !seenB[bb]) { seenB[bb] = 1; n++; }
        }
        return n;
      }
      // How many OTHER heads this head feeds via a single transition of
      // ANY kind. The genuine start (New) flows out to the alternative
      // entry phases (New -> Deferred, New -> Awaiting Decision, ...),
      // so it feeds the most other heads — the strongest "root" signal.
      var headSet = {};
      for (var hh = 0; hh < heads.length; hh++) { headSet[heads[hh]] = 1; }
      function feedsCount(head) {
        var feeds = {};
        for (var tj = 0; tj < nT; tj++) {
          var et = allTransitions[tj] || {};
          if (et.from !== head) { continue; }
          var tgt = et.to;
          if (tgt && tgt !== head && headSet[tgt]) { feeds[tgt] = 1; }
        }
        return Object.keys(feeds).length;
      }

      var info = {};
      for (var hi = 0; hi < heads.length; hi++) {
        var hId = heads[hi];
        var chain = walkChain(hId);
        info[hId] = {
          band: bIdx(hId),
          cover: bandsCovered(chain),
          feeds: feedsCount(hId),
          len: chain.length,
          rank: phaseRankOf(hId, phaseMeta)
        };
      }
      // Select the trunk head: lowest start band, then the chain that
      // reaches the most bands (terminal trunk), then the head that feeds
      // the most other heads (the root), then the shortest such chain
      // (direct trunk over a longer detour), then rank/id.
      heads.sort(function (a, b) {
        var ia = info[a], ib = info[b];
        if (ia.band !== ib.band) { return ia.band - ib.band; }
        if (ia.cover !== ib.cover) { return ib.cover - ia.cover; }
        if (ia.feeds !== ib.feeds) { return ib.feeds - ia.feeds; }
        if (ia.len !== ib.len) { return ia.len - ib.len; }
        if (ia.rank !== ib.rank) { return ia.rank - ib.rank; }
        return a < b ? -1 : (a > b ? 1 : 0);
      });
      return { path: walkChain(heads[0]), primaryNext: primaryNext };
    }

    var result = followPrimaryChain();
    var primaryPath = result.path;
    if (primaryPath.length > 1) { return { path: primaryPath, primaryNext: result.primaryNext }; }

    // Fallback (no is_primary metadata): pure structural graph derivation.
    var pass2 = buildAdj(false);
    var fallbackPath = solveWithAdj(pass2.adj);
    return { path: fallbackPath, primaryNext: result.primaryNext };
  }

  // Build a deterministic structural layout keyed by stable phase ID.
  //   Input : in-scope phase IDs, phase metadata, optional horizontal
  //           layout coords, and the full transition set (for static
  //           forward-path spine detection — independent of currentPhase).
  //   Output: { layout: { id: {col,row,kind,metaId} }, maxCol,
  //             bands: [{metaId, topRow, botRow}] }
  //
  // Source-of-truth priority (none depend on currentPhase / edges):
  //   A. If horizontalLayout coordinates are supplied, use them via
  //      SEMANTIC INVERSION — the original horizontal X progression
  //      becomes the vertical Y order, and the original vertical Y
  //      stacking becomes the horizontal X order:
  //          verticalRow = rank(originalX);  verticalCol = rank(originalY)
  //   B. Otherwise fall back to metadata + primary-path topology:
  //      1. group phases by meta-phase id,
  //      2. order meta-phase bands by meta-phase order (then metaId,
  //         then the supplied ladder which may inject EMPTY bands),
  //      3. derive the PRIMARY SPINE via computePrimarySpine() — the
  //         minimum-node real-transition path that advances through every
  //         band without skipping. This is the recommended path and is
  //         currentPhase-independent.
  //      4. spine phases occupy col 0 on consecutive rows (a band may own
  //         MORE THAN ONE spine row when two of its phases are chained,
  //         e.g. Fixed -> Proposed Closed).
  //      5. remaining same-band phases are horizontal SIBLINGS at the
  //         band's first spine row (col 1, 2, …) — alternatives sit
  //         side-by-side, never stacked, exactly like the host's own editor.
  //
  // Spine selection uses the PRIMARY-PATH derivation (a real graph path),
  // NOT degree, NOT edge count, NOT currentPhase, NOT visible edges, NOT
  // routing groups, NOT labels.
  function buildWorkflowLayoutMap(ids, phaseMeta, horizontalLayout, allTransitions, metaLadder) {
    // ── A. Semantic inversion of explicit horizontal coordinates ──────
    if (horizontalLayout) {
      var withCoords = [];
      for (var h = 0; h < ids.length; h++) {
        var hc = horizontalLayout[ids[h]];
        if (hc && hc.x !== undefined && hc.y !== undefined) { withCoords.push(ids[h]); }
      }
      // Only trust the coordinate path when every in-scope phase has a
      // coordinate; otherwise fall through to the metadata layout.
      if (withCoords.length === ids.length && ids.length) {
        var xsMap = {}, ysMap = {};
        for (var c1 = 0; c1 < ids.length; c1++) {
          xsMap[horizontalLayout[ids[c1]].x] = 1;
          ysMap[horizontalLayout[ids[c1]].y] = 1;
        }
        var xs = Object.keys(xsMap).map(Number).sort(function (a, b) { return a - b; });
        var ys = Object.keys(ysMap).map(Number).sort(function (a, b) { return a - b; });
        var rowOfX = {}, colOfY = {};
        for (var xi = 0; xi < xs.length; xi++) { rowOfX[xs[xi]] = xi; }   // origX -> row
        for (var yi = 0; yi < ys.length; yi++) { colOfY[ys[yi]] = yi; }   // origY -> col

        var hLayout = {}, hMaxCol = 0, hBandsByMeta = {};
        for (var c2 = 0; c2 < ids.length; c2++) {
          var hid  = ids[c2];
          var hco  = horizontalLayout[hid];
          var hrow = rowOfX[hco.x];
          var hcol = colOfY[hco.y];
          var hpm  = phaseMeta && phaseMeta[hid];
          var hmid = (hpm && hpm.metaId) ? hpm.metaId : null;
          hLayout[hid] = {
            col: hcol, row: hrow,
            kind: (hcol === 0 ? 'primary' : 'parallel'),
            metaId: hmid
          };
          if (hcol > hMaxCol) { hMaxCol = hcol; }
          if (hmid) {
            if (!hBandsByMeta[hmid]) { hBandsByMeta[hmid] = { top: hrow, bot: hrow }; }
            if (hrow < hBandsByMeta[hmid].top) { hBandsByMeta[hmid].top = hrow; }
            if (hrow > hBandsByMeta[hmid].bot) { hBandsByMeta[hmid].bot = hrow; }
          }
        }
        var hBands = Object.keys(hBandsByMeta).map(function (m) {
          return { metaId: m, topRow: hBandsByMeta[m].top, botRow: hBandsByMeta[m].bot };
        }).sort(function (a, b) { return a.topRow - b.topRow; });
        return { layout: hLayout, maxCol: hMaxCol, bands: hBands };
      }
    }

    // ── B. Metadata + static-topology fallback ────────────────────────
    var bands = {};
    var noMeta = [];
    var i;
    for (i = 0; i < ids.length; i++) {
      var pm = phaseMeta && phaseMeta[ids[i]];
      if (pm && pm.metaId) {
        if (!bands[pm.metaId]) {
          bands[pm.metaId] = {
            order: (pm.metaOrder !== undefined ? pm.metaOrder : 999),
            ids: []
          };
        }
        bands[pm.metaId].ids.push(ids[i]);
      } else {
        noMeta.push(ids[i]);
      }
    }

    var bandIds = Object.keys(bands).sort(function (a, b) {
      var d = bands[a].order - bands[b].order;
      if (d !== 0) { return d; }
      return a < b ? -1 : (a > b ? 1 : 0);
    });

    // When a meta-phase ladder is supplied it is the authoritative band
    // ORDER. Only meta-phases that actually contain a phase are kept —
    // empty family stages (e.g. "In Delivery" for a defect) are dropped so
    // neither the grid nor the rail shows an empty row. Any band present in
    // the phases but missing from the ladder is appended after, in its own
    // metaOrder.
    if (metaLadder && metaLadder.length) {
      var ordered = [];
      var inLadder = {};
      for (var lm = 0; lm < metaLadder.length; lm++) {
        var lmid = metaLadder[lm].metaId;
        if (lmid && bands[lmid] && !inLadder[lmid]) { ordered.push(lmid); inLadder[lmid] = 1; }
      }
      var leftover = [];
      for (var bk = 0; bk < bandIds.length; bk++) {
        if (!inLadder[bandIds[bk]]) { leftover.push(bandIds[bk]); }
      }
      bandIds = ordered.concat(leftover);
    }

    // Build a metaId -> bandIndex map over all (non-empty) bands for row
    // ordering and the meta rail.
    var bandIndexOf = {};
    for (var bi = 0; bi < bandIds.length; bi++) { bandIndexOf[bandIds[bi]] = bi; }

    // Non-empty bands only, in the same relative order — this is what the
    // spine search walks, so "advance one band" means the next band that
    // actually contains phases (empty ladder bands never break the chain).
    var realBandIds = [];
    for (bi = 0; bi < bandIds.length; bi++) {
      if (bands[bandIds[bi]] && bands[bandIds[bi]].ids.length) { realBandIds.push(bandIds[bi]); }
    }
    var realBandIndexOf = {};
    for (bi = 0; bi < realBandIds.length; bi++) { realBandIndexOf[realBandIds[bi]] = bi; }

    var nodeSetMap = {};
    for (i = 0; i < ids.length; i++) { nodeSetMap[ids[i]] = 1; }

    // ── Derive the primary / recommended spine (currentPhase-free) ────
    var spineResult = computePrimarySpine(ids, phaseMeta, allTransitions, realBandIndexOf, nodeSetMap);
    var spine = spineResult.path;
    var primaryNext = spineResult.primaryNext || {};
    var spineSet = {}, spineOrder = {};
    for (i = 0; i < spine.length; i++) { spineSet[spine[i]] = 1; spineOrder[spine[i]] = i; }

    // Helper: sort a list by phaseRank asc then stable id asc.
    function byRankThenId(list) {
      return list.slice().sort(function (a, b) {
        var ra = phaseRankOf(a, phaseMeta), rb = phaseRankOf(b, phaseMeta);
        if (ra !== rb) { return ra - rb; }
        return a < b ? -1 : (a > b ? 1 : 0);
      });
    }

    // ── Flow-aware secondary placement helpers ───────────────────────
    // Secondary (non-spine) phases are positioned to mirror the native
    // Core SDP editor's "true" flow: their column order follows the actual
    // forward transitions (A -> B reads left to right) and their row is
    // anchored to the in-band phase that feeds them. This uses the FULL
    // transition closure (currentPhase-independent) — never the current
    // phase, never visible edges — so the layout stays stable.
    var edgeSet = {};
    (function () {
      var nT = allTransitions ? allTransitions.length : 0;
      for (var ti = 0; ti < nT; ti++) {
        var tr = allTransitions[ti] || {};
        if (tr.from && tr.to && nodeSetMap[tr.from] && nodeSetMap[tr.to]) {
          edgeSet[tr.from + '|' + tr.to] = 1;
        }
      }
    }());
    function hasEdge(u, v) { return edgeSet[u + '|' + v] === 1; }

    // Deterministic flow order of a member list: topological sort over the
    // real ONE-WAY in-band transitions (u -> v exists but v -> u does not),
    // tie-broken by phaseRank then id. One-way edges encode the genuine
    // forward flow (A -> B reads left to right) and are virtually always a
    // DAG; bidirectional pairs are mutual alternatives, so rank decides
    // their order. Definition order (rank) NEVER overrides a real one-way
    // transition. A lowest-rank cycle-break guarantees termination.
    function flowOrder(members) {
      var indeg = {}, adj = {}, a, x, y;
      for (a = 0; a < members.length; a++) { indeg[members[a]] = 0; adj[members[a]] = []; }
      for (x = 0; x < members.length; x++) {
        for (y = 0; y < members.length; y++) {
          if (x === y) { continue; }
          var u = members[x], v = members[y];
          // One-way forward edge only (ignore mutual/bidirectional pairs).
          if (hasEdge(u, v) && !hasEdge(v, u)) {
            adj[u].push(v); indeg[v]++;
          }
        }
      }
      function rankCmp(p, q) {
        var rp = phaseRankOf(p, phaseMeta), rq = phaseRankOf(q, phaseMeta);
        if (rp !== rq) { return rp - rq; }
        return p < q ? -1 : (p > q ? 1 : 0);
      }
      var out = [], emitted = {}, remaining = members.slice();
      function release(node) {
        emitted[node] = 1;
        out.push(node);
        for (var e = 0; e < adj[node].length; e++) {
          var w = adj[node][e];
          if (!emitted[w]) { indeg[w]--; }
        }
      }
      while (out.length < members.length) {
        // Pick all currently-ready (indeg 0, not emitted), lowest rank first.
        var ready = [];
        for (var r = 0; r < remaining.length; r++) {
          var id = remaining[r];
          if (!emitted[id] && indeg[id] === 0) { ready.push(id); }
        }
        if (!ready.length) {
          // Cycle: break it by releasing the lowest-rank unemitted node.
          for (var c = 0; c < remaining.length; c++) {
            if (!emitted[remaining[c]]) { ready.push(remaining[c]); }
          }
        }
        ready.sort(rankCmp);
        release(ready[0]);
      }
      return out;
    }

    var layout = {};
    var maxCol = 0;
    var bandRanges = [];
    var row = 0;

    // Walk bands IN ORDER. For each band:
    //   • spine members (chained on the recommended path) stack VERTICALLY
    //     on col 0, each on its own row, in spine order;
    //   • the remaining members are flow-aware SIBLINGS: ordered left→right
    //     by their real forward transitions and anchored to the ROW of the
    //     in-band phase that feeds them (so a phase reached only from a
    //     later spine member sits on that member's row);
    //   • a band with NO spine member (off the recommended path) gets its
    //     own fresh row with its first member on col 0;
    //   • an EMPTY ladder band reserves one row so the rail shows it.
    for (var b = 0; b < bandIds.length; b++) {
      var mid = bandIds[b];
      var bandMembers = (bands[mid] && bands[mid].ids) ? bands[mid].ids : [];

      if (!bandMembers.length) {
        // Empty ladder stage (e.g. "In Delivery"): reserve a rail row.
        bandRanges.push({ metaId: mid, topRow: row, botRow: row });
        row = row + 1;
        continue;
      }

      var spineMembers = [];
      var siblingMembers = [];
      for (var m = 0; m < bandMembers.length; m++) {
        if (spineSet[bandMembers[m]]) { spineMembers.push(bandMembers[m]); }
        else { siblingMembers.push(bandMembers[m]); }
      }
      spineMembers.sort(function (a, b2) { return spineOrder[a] - spineOrder[b2]; });

      var topRow = row;
      var firstSpineRow;

      if (spineMembers.length) {
        // Vertical spine stack (col 0), one row each.
        var placedPos = {};
        var occupied = {};
        for (var s = 0; s < spineMembers.length; s++) {
          layout[spineMembers[s]] = { col: 0, row: row, kind: 'primary', metaId: mid };
          placedPos[spineMembers[s]] = { row: row, col: 0 };
          occupied[row + ',0'] = 1;
          row = row + 1;
        }
        firstSpineRow = topRow;

        // Siblings: flow-ordered, each anchored to the row of the placed
        // band member (spine OR an earlier sibling) that feeds it, at the
        // next free column. Falls back to the first spine row when nothing
        // in the band feeds it (e.g. it's entered from an earlier band).
        var orderedSibs = flowOrder(siblingMembers);
        for (var g = 0; g < orderedSibs.length; g++) {
          var sib = orderedSibs[g];
          var anchor = null;
          for (var pk in placedPos) {
            if (!placedPos.hasOwnProperty(pk) || pk === sib) { continue; }
            if (!hasEdge(pk, sib)) { continue; }
            var pp = placedPos[pk];
            if (anchor === null || pp.row < anchor.row ||
                (pp.row === anchor.row && pp.col < anchor.col)) {
              anchor = pp;
            }
          }
          var targetRow = anchor ? anchor.row : firstSpineRow;
          var scol = anchor ? (anchor.col + 1) : 1;
          while (occupied[targetRow + ',' + scol]) { scol++; }
          layout[sib] = { col: scol, row: targetRow, kind: 'parallel', metaId: mid };
          occupied[targetRow + ',' + scol] = 1;
          placedPos[sib] = { row: targetRow, col: scol };
          if (scol > maxCol) { maxCol = scol; }
        }
        bandRanges.push({ metaId: mid, topRow: topRow, botRow: row - 1 });
      } else {
        // Off-spine band: first member (in flow order) is the local col-0
        // anchor, the rest are horizontal siblings on the same row, also
        // ordered by their real forward transitions.
        var orderedOff = flowOrder(siblingMembers);
        for (var g2 = 0; g2 < orderedOff.length; g2++) {
          layout[orderedOff[g2]] = {
            col: g2, row: row,
            kind: (g2 === 0 ? 'primary' : 'parallel'),
            metaId: mid
          };
          if (g2 > maxCol) { maxCol = g2; }
        }
        bandRanges.push({ metaId: mid, topRow: row, botRow: row });
        row = row + 1;
      }
    }

    // Phases with no meta-phase data: stack deterministically below the
    // bands in col 0 so they always have a stable, visible position.
    if (noMeta.length) {
      var sortedNoMeta = byRankThenId(noMeta);
      for (i = 0; i < sortedNoMeta.length; i++) {
        layout[sortedNoMeta[i]] = { col: 0, row: row, kind: 'secondary', metaId: null };
        row++;
      }
    }

    return { layout: layout, maxCol: maxCol, bands: bandRanges, primaryNext: primaryNext, spine: spine };
  }

  function getWorkflowLayout(ids, phaseMeta, horizontalLayout, allTransitions, metaLadder) {
    var sig = workflowSignature(ids, phaseMeta, horizontalLayout, allTransitions, metaLadder);
    if (_wfLayoutCache[sig]) { return _wfLayoutCache[sig]; }
    var built = buildWorkflowLayoutMap(ids, phaseMeta, horizontalLayout, allTransitions, metaLadder);
    _wfLayoutCache[sig] = built;
    return built;
  }


  // ── Layout: project the generated structural map into pixels ─────────
  // Node x/y come ONLY from the cached structural map (col/row). Pixel
  // coordinates are recomputed each render for the current chip width
  // (NW), but the structural placement never depends on currentPhase,
  // reachable targets, visible edges, routing groups, or transitions.
  function layoutByMeta(subtype, allTransitions, phaseMeta, phaseNames, currentPhaseId, horizontalLayout, metaLadder) {
    var i;

    // Node set comes from the WORKFLOW DEFINITION: every scoped phase in
    // phaseMeta (already filtered to this subtype), plus the transition
    // closure and the current phase. Seeding from phaseMeta means all of
    // the workflow's phases render even if a phase has no transition, and
    // foreign phases never appear because they were scoped out upstream.
    var nodeSet = {};
    if (phaseMeta) {
      Object.keys(phaseMeta).forEach(function (id) { nodeSet[id] = 1; });
    }
    for (i = 0; i < allTransitions.length; i++) {
      if (allTransitions[i].from) { nodeSet[allTransitions[i].from] = 1; }
      if (allTransitions[i].to)   { nodeSet[allTransitions[i].to]   = 1; }
    }
    if (currentPhaseId) { nodeSet[currentPhaseId] = 1; }
    var ids = Object.keys(nodeSet);
    if (!ids.length) { return { positions: {}, metaYPositions: [], maxCol: 0 }; }

    // Structural layout (cached per workflow signature; currentPhase- and
    // edge-independent).
    var built = getWorkflowLayout(ids, phaseMeta, horizontalLayout, allTransitions, metaLadder);
    var map   = built.layout;

    // Project structural {col,row} to pixel positions for the current NW.
    var positions = {};
    Object.keys(map).forEach(function (id) {
      var m = map[id];
      positions[id] = {
        x: colX(m.col),
        y: PAD_TOP + m.row * ROW_H,
        col: m.col,
        metaId: m.metaId,
        kind: m.kind
      };
    });

    // Meta-phase rail rows from the band ranges (labels prefer live
    // meta-phase names; fall back to the ladder name, then the metaId).
    var liveName = {};
    for (i = 0; i < ids.length; i++) {
      var pmn = phaseMeta && phaseMeta[ids[i]];
      if (pmn && pmn.metaId && pmn.metaName && !liveName[pmn.metaId]) {
        liveName[pmn.metaId] = pmn.metaName;
      }
    }
    if (metaLadder) {
      for (i = 0; i < metaLadder.length; i++) {
        if (metaLadder[i].metaId && metaLadder[i].name && !liveName[metaLadder[i].metaId]) {
          liveName[metaLadder[i].metaId] = metaLadder[i].name;
        }
      }
    }
    var metaYPositions = [];
    for (i = 0; i < built.bands.length; i++) {
      var bd = built.bands[i];
      metaYPositions.push({
        metaId: bd.metaId,
        name:   liveName[bd.metaId] || bd.metaId || '',
        y:      PAD_TOP + bd.topRow * ROW_H,
        topY:   PAD_TOP + bd.topRow * ROW_H,
        botY:   PAD_TOP + bd.botRow * ROW_H
      });
    }

    return { positions: positions, metaYPositions: metaYPositions, maxCol: built.maxCol, primaryNext: built.primaryNext, spine: built.spine || [] };
  }

  // ── Sequential fallback layout (no meta-phase data) ───────────────────
  function layoutSequential(subtype, allTransitions) {
    var allIds = {};
    for (var c = 0; c < allTransitions.length; c++) {
      if (allTransitions[c].from) { allIds[allTransitions[c].from] = 1; }
      if (allTransitions[c].to)   { allIds[allTransitions[c].to]   = 1; }
    }
    var ordered = Object.keys(allIds).sort();

    var positions = {};
    for (var d = 0; d < ordered.length; d++) {
      positions[ordered[d]] = { x: colX(0), y: PAD_TOP + d * ROW_H, col: 0, metaId: null };
    }

    var maxCol = 0;
    return { positions: positions, metaYPositions: [], maxCol: maxCol, primaryNext: {}, spine: [] };
  }

  // ── Layout dispatcher ─────────────────────────────────────────────────
  function layoutPhases(subtype, allTransitions, phaseMeta, phaseNames, currentPhaseId, horizontalLayout, metaLadder) {
    // Deterministic metaphase-band layout is the single source of truth
    // whenever metaphase data is available. Node placement is independent
    // of the current phase, so only edges and chip states change as the
    // entity moves through its workflow. Sequential is the no-meta fallback.
    if (phaseMeta && Object.keys(phaseMeta).length) {
      return layoutByMeta(subtype, allTransitions, phaseMeta, phaseNames, currentPhaseId, horizontalLayout, metaLadder);
    }
    return layoutSequential(subtype, allTransitions);
  }

  // ── Layer 2: transition filtering + node state ──────────────────────
  // Build the visible graph for the CURRENT phase only.
  // - visibleEdges: direct outgoing transitions from currentPhase that
  //   are NOT blocked by a Block-Transition business rule
  // - outgoingTargets: target-id set for reachability styling
  // - blocked: target-id set for outgoing transitions disabled by a
  //   Block-Transition rule (rendered as disabled chips, no arrow)
  // - nodeStateById: current/reachable/blocked/inactive for every node
  // This layer never mutates layout and never decides node placement.
  function buildVisibleGraph(allTransitions, currentPhaseId, nodeIds, blockedTargets, phaseMeta) {
    var visibleEdges = [];
    var outgoingTargets = {};
    var blocked = {};
    var nodeStateById = {};
    var i;
    var hasBlockSet = !!(blockedTargets && typeof blockedTargets === 'object');

    for (i = 0; i < allTransitions.length; i++) {
      var e = allTransitions[i] || {};
      if (e.from !== currentPhaseId) { continue; }
      if (!e.to || e.to === currentPhaseId) { continue; }
      if (hasBlockSet && blockedTargets[e.to]) {
        // A real workflow transition exists here, but a Block-Transition
        // business rule disables it for this item. Record it as blocked
        // and draw NO arrow — the target chip renders disabled.
        blocked[e.to] = 1;
        continue;
      }
      visibleEdges.push(e);
      outgoingTargets[e.to] = 1;
    }

    // Deprecated/deleted current phase: when the current phase is isolated
    // (no incoming AND no outgoing transitions — disconnected from the live
    // workflow), Core SDP still lets the entity move to the workflow's INITIAL
    // phase (e.g. "New"). There is no transition edge, so mark that start
    // phase reachable (clickable) without adding a visible edge/arrow.
    var curHasEdge = false;
    for (i = 0; i < allTransitions.length; i++) {
      var te = allTransitions[i] || {};
      if (te.from === currentPhaseId || te.to === currentPhaseId) { curHasEdge = true; break; }
    }
    if (currentPhaseId && !curHasEdge && nodeIds.length > 1) {
      var startId = initialPhaseId(allTransitions, nodeIds, currentPhaseId, phaseMeta);
      if (startId && startId !== currentPhaseId) { outgoingTargets[startId] = 1; }
    }

    for (i = 0; i < nodeIds.length; i++) {
      var id = nodeIds[i];
      if (id === currentPhaseId) { nodeStateById[id] = 'current'; }
      else if (outgoingTargets[id]) { nodeStateById[id] = 'reachable'; }
      else if (blocked[id]) { nodeStateById[id] = 'blocked'; }
      else { nodeStateById[id] = 'inactive'; }
    }

    return {
      visibleEdges: visibleEdges,
      outgoingTargets: outgoingTargets,
      blocked: blocked,
      nodeStateById: nodeStateById
    };
  }

  // The workflow's initial phase: prefer a phase with no incoming transitions
  // (the entry point) and, among those, the lowest meta/definition order;
  // fall back to the globally lowest-ordered phase when the graph is cyclic.
  function initialPhaseId(allTransitions, nodeIds, currentPhaseId, phaseMeta) {
    var nodeSet = {};
    for (var n = 0; n < nodeIds.length; n++) { nodeSet[nodeIds[n]] = 1; }
    var indeg = {};
    for (var t = 0; t < allTransitions.length; t++) {
      var tr = allTransitions[t] || {};
      if (!tr.to || tr.from === tr.to) { continue; }
      if (nodeSet[tr.to]) { indeg[tr.to] = (indeg[tr.to] || 0) + 1; }
    }
    function order(id) {
      var m = (phaseMeta && phaseMeta[id]) || {};
      var mo = (m.metaOrder !== undefined && m.metaOrder !== null) ? m.metaOrder : 999;
      var dof = (m.defOrder !== undefined && m.defOrder !== null) ? m.defOrder : 999;
      return mo * 1000 + dof;
    }
    var best = null, bestOrd = Infinity, bestEntry = null, bestEntryOrd = Infinity;
    for (var k = 0; k < nodeIds.length; k++) {
      var id = nodeIds[k];
      if (id === currentPhaseId) { continue; }
      var o = order(id);
      if (o < bestOrd) { bestOrd = o; best = id; }
      if (!indeg[id] && o < bestEntryOrd) { bestEntryOrd = o; bestEntry = id; }
    }
    return bestEntry || best;
  }


  // ── SVG workflow diagram ──────────────────────────────────────────────
  // Returns { svg: string, svgH: number }
  // phaseMeta entries carry { name, description, metaId, ... } —
  // description is used in tooltips, falling back to name when empty.
  function renderWorkflowSVG(subtype, layoutResult, visibleEdges, reachable, currentPhaseId, phaseNames, phaseMeta, blocked) {
    var positions  = layoutResult.positions;
    var maxCol     = layoutResult.maxCol || 0;

    // SVG dimensions
    var maxY = PAD_TOP;
    Object.keys(positions).forEach(function (id) {
      if (positions[id].y > maxY) { maxY = positions[id].y; }
    });
    var svgH = maxY + NH / 2 + 20;
    var svgW = 2 * PAD_LEFT + (maxCol + 1) * NW + maxCol * COL_GAP;
    // Reserve right-side room for the same-column LONG skip-arrow
    // L-shape. The path's bulge sits at sX + HW + COL_GAP/2 + 6,
    // and the arrowhead body extends ~6px past the target right edge.
    // When maxCol >= 1, col-1 already provides this room.
    if (maxCol === 0) {
      var bulgeReserve = NW / 2 + COL_GAP / 2 + 6 + 12; // bulge + arrow body
      var minW = PAD_LEFT + NW + bulgeReserve;
      if (svgW < minW) { svgW = Math.ceil(minW); }
    }

    var out = [];
    out.push('<svg width="' + svgW + '" height="' + svgH + '"');
    out.push(' viewBox="0 0 ' + svgW + ' ' + svgH + '">');

    // Arrow markers — exact Figma spec (node 52:23209 SVG asset).
    //   PRIMARY FORWARD (same col, going DOWN to next phase) gets the
    //     big arrowhead: 11.547×10, fill #1C1D1E (Gray/95)
    //   EVERYTHING ELSE (backward, branches, L-shapes, horizontal)
    //     gets the small arrowhead: 5.77×5, fill #323435 (Gray/90)
    out.push('<defs>');
    out.push('<marker id="m-pri" viewBox="0 0 11.547 10" refX="11.547" refY="5"');
    out.push(' markerUnits="userSpaceOnUse" markerWidth="11.547" markerHeight="10" orient="auto">');
    out.push('<path d="M0,0 L11.547,5 L0,10 z" fill="#1C1D1E"/></marker>');
    out.push('<marker id="m-sec" viewBox="0 0 5.77 5.78" refX="5.77" refY="2.89"');
    out.push(' markerUnits="userSpaceOnUse" markerWidth="5.77" markerHeight="5.78" orient="auto">');
    out.push('<path d="M0,0 L5.77,2.89 L0,5.78 z" fill="#323435"/></marker>');
    out.push('</defs>');

    // Vertical rail connecting col-0 nodes (top-most to bottom-most)
    var col0Ys = [];
    Object.keys(positions).forEach(function (id) {
      if (positions[id].col === 0) { col0Ys.push(positions[id].y); }
    });
    col0Ys.sort(function (a, b) { return a - b; });
    if (col0Ys.length > 1) {
      var railX   = colX(0);
      var railTop = col0Ys[0] + NH / 2;
      var railBot = col0Ys[col0Ys.length - 1] - NH / 2;
      // Faint guide rail — matches Figma exactly: stroke black with 5%
      // opacity, 2px wide. Sits behind every chip in col 0.
      out.push('<line x1="' + railX + '" y1="' + railTop + '"');
      out.push(' x2="' + railX + '" y2="' + railBot + '"');
      out.push(' stroke="black" stroke-opacity="0.05" stroke-width="2"/>');
    }

    // Arrows — driven STRICTLY by real transitions from the workflow
    // data (validation rule A: only draw if {from,to} exists in
    // allTransitions). We never infer a transition from visual
    // proximity — horizontal siblings (e.g. Code Review / Pending
    // Support / Converted to Feature) stay disconnected unless a
    // real transition was returned by the REST API.
    //
    // Per Figma (node 52:23209 SVG): every line is 1px #323435; only
    // the PRIMARY FORWARD arrow (same column, going DOWN to the next
    // phase) gets the big 11.5×10 arrowhead in #1C1D1E. Backward,
    // branch, L-shape, and horizontal arrows all use the small 5.77×5
    // arrowhead — they're equally subordinate to the primary route.
    //
    // Transitions that don't involve the current phase are drawn at
    // 55% opacity so the current phase + its direct incoming/outgoing
    // arrows remain the visual focus (guideline #2).
    var strokePrimary   = '#1C1D1E';
    var strokeSecondary = '#4E5156';
    var swPrimary       = '2.2';
    var swSecondary     = '1';
    // Edges ≠ nodes (guideline #5): every phase stays positioned in
    // the layout (handled above by layoutWithMeta), but we render
    // arrows ONLY for valid DIRECT OUTGOING transitions from the
    // current phase. No incoming, no inter-other transitions, no
    // proximity-inferred connections.
    // Layer 3: Edge routing with semantic port-side entry.
    var _HW = NW / 2;
    var _HH = NH / 2;
    // Standoff gap so an arrowhead tip stops just OUTSIDE the target
    // node border instead of landing on (and overlapping) it. Applied to
    // every arrowhead-terminated segment; source-side ends keep no gap.
    // Kept to a hairline (1px) so the arrow visibly reaches the node
    // rather than floating a few pixels short.
    var _GAP = 1;

    // Router output sink — defaults to the main SVG buffer (out). The hover
    // precompute below temporarily redirects it to capture per-target edges.
    var _sink = out;
    var _emit = function (d, marker, isPrimary) {
      var clr = isPrimary ? strokePrimary : strokeSecondary;
      var wid = isPrimary ? swPrimary : swSecondary;
      var opa = isPrimary ? '1' : '0.92';
      _sink.push('<path d="' + d + '" stroke="' + clr + '" stroke-width="' + wid +
               '" stroke-opacity="' + opa + '" fill="none" stroke-linecap="butt"' +
               ' stroke-linejoin="miter"' +
               (marker ? (' marker-end="url(#' + marker + ')"') : '') + '/>');
    };
    var _colClearBetween = function (col, ya, yb) {
      var lo = Math.min(ya, yb), hi = Math.max(ya, yb);
      var ids = Object.keys(positions);
      for (var i = 0; i < ids.length; i++) {
        var p = positions[ids[i]];
        if (p.col !== col) { continue; }
        if (p.y > lo && p.y < hi) { return false; }
      }
      return true;
    };
    var _entryX = function (tp, busX) {
      return (busX >= tp.x) ? (tp.x + _HW) : (tp.x - _HW);
    };
    // Like _entryX but pulled back by _GAP so the arrowhead floats just
    // outside the node edge (approaching from the bus side).
    var _entryXGap = function (tp, busX) {
      return (busX >= tp.x) ? (tp.x + _HW + _GAP) : (tp.x - _HW - _GAP);
    };
    // Point _d_ px from p1 toward p2 (clamped to the segment length).
    var _lerpPt = function (p1, p2, d) {
      var dx = p2.x - p1.x, dy = p2.y - p1.y;
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var t = Math.min(d, len) / len;
      return { x: p1.x + dx * t, y: p1.y + dy * t };
    };
    // Emit an orthogonal polyline with ROUNDED corners (Figma connector
    // style, node 1694:14581). Each interior vertex becomes a quarter
    // quadratic-Bézier arc of radius _CORNER, clamped to half the
    // shorter adjacent segment. Consecutive duplicate points are
    // collapsed so degenerate corners don't appear. Kept at 5 so the
    // shortest routed segment (the 12px node-exit stub → half = 6) never
    // forces a clamp, giving every elbow the same tight radius.
    var _CORNER = 5;
    var _roundedPath = function (pts, marker, isPrimary) {
      var p = [];
      for (var i = 0; i < pts.length; i++) {
        var prev = p[p.length - 1];
        if (!prev || pts[i].x !== prev.x || pts[i].y !== prev.y) { p.push(pts[i]); }
      }
      if (p.length < 2) { return; }
      var d = 'M' + p[0].x + ',' + p[0].y;
      for (var j = 1; j < p.length - 1; j++) {
        var p0 = p[j - 1], p1 = p[j], p2 = p[j + 1];
        var s1 = Math.sqrt(Math.pow(p1.x - p0.x, 2) + Math.pow(p1.y - p0.y, 2));
        var s2 = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));
        var r = Math.min(_CORNER, s1 / 2, s2 / 2);
        var a = _lerpPt(p1, p0, r);
        var b = _lerpPt(p1, p2, r);
        d += ' L' + a.x + ',' + a.y + ' Q' + p1.x + ',' + p1.y + ' ' + b.x + ',' + b.y;
      }
      var last = p[p.length - 1];
      d += ' L' + last.x + ',' + last.y;
      _emit(d, marker, isPrimary);
    };
    var _busXFor = function (srcCol, side) {
      if (side === 'right') { return colX(srcCol) + _HW + COL_GAP / 2; }
      return colX(srcCol) - _HW - COL_GAP / 2;
    };
    var _farGutterX = function (col, side) {
      if (side === 'right') { return colX(col - 1) + _HW + COL_GAP / 2; }
      return colX(col) + _HW + COL_GAP / 2;
    };
    var _sideOf = function (src, tp) {
      if (tp.col > src.col) { return 'right'; }
      if (tp.col < src.col) { return 'left'; }
      // Keep same-column detours on one side to avoid visual chaining
      // between sibling targets that share the same row.
      return 'right';
    };

    // ── Layer 3: Edge routing ─────────────────────────────────────────
    // Rules (spec §11–13):
    //   • Only direct OUTGOING transitions from currentPhase are drawn.
    //   • No incoming, no inter-target, no skeleton, no proximity edges.
    //   • currentPhase affects arrows only — not node positions or which
    //     nodes are rendered.
    //   • Routing never moves nodes; it uses already-fixed positions.
    //
    // The primary FORWARD route (same col as source, going DOWN) gets the
    // large primary arrowhead (m-pri). Every other route uses m-sec.
    //
    // Target classification:
    //   straight-vertical  — same col, col-clear path, direct line
    //   straight-adjacent  — adjacent column (col±1), same row, direct line
    //   same-row-hop       — same row, col distance > 1: bus ABOVE the row
    //                        so the path arches over intermediate chips
    //   routed             — everything else: orthogonal lane router
    // routeFrom(src, targets): route direct transitions from ONE source
    // position to each target position using the exact same rules as the
    // current phase's outgoing edges. Output goes to _sink. Reused to draw
    // a hovered phase's incoming transitions.
    function routeFrom(_src, _targets, _forceSecondary) {
      if (!_src || !_targets || !_targets.length) { return; }

      var _straight = [];
      var _routed = [];
      for (var _i = 0; _i < _targets.length; _i++) {
        var _tg = _targets[_i];
        if (_tg.y === _src.y && Math.abs(_tg.col - _src.col) <= 1) {
          _straight.push(_tg);
        } else if (_tg.col === _src.col && _colClearBetween(_src.col, _src.y, _tg.y)) {
          _straight.push(_tg);
        } else {
          // Everything else — including same-row non-adjacent targets —
          // flows through the ONE shared side trunk (_renderLane). Same
          // row hops used to get their own bus; that produced a second
          // riser + horizontal overlapping the lane trunk right at the
          // source corner. Routing them through the shared trunk keeps a
          // single clean branch bus per side (spec §6).
          _routed.push(_tg);
        }
      }

      // Primary = the nearest same-column forward straight target. Skipped
      // when the caller forces uniform secondary styling (the incoming-
      // transitions view, where no edge is the recommended primary spine).
      var _primary = null;
      if (!_forceSecondary) {
        for (var _s = 0; _s < _straight.length; _s++) {
          var _st = _straight[_s];
          if (_st.col === _src.col && _st.y > _src.y && (!_primary || _st.y < _primary.y)) {
            _primary = _st;
          }
        }
      }

      // Draw straight routes.
      for (var _s2 = 0; _s2 < _straight.length; _s2++) {
        var _q = _straight[_s2];
        var _d;
        var _isPrimary = (_q === _primary);
        if (_q.y === _src.y) {
          _d = (_q.x > _src.x)
            ? ('M' + (_src.x + _HW) + ',' + _src.y + ' L' + (_q.x - _HW - _GAP) + ',' + _q.y)
            : ('M' + (_src.x - _HW) + ',' + _src.y + ' L' + (_q.x + _HW + _GAP) + ',' + _q.y);
        } else if (_q.y > _src.y) {
          _d = 'M' + _src.x + ',' + (_src.y + _HH) + ' L' + _q.x + ',' + (_q.y - _HH - _GAP);
        } else {
          _d = 'M' + _src.x + ',' + (_src.y - _HH) + ' L' + _q.x + ',' + (_q.y + _HH + _GAP);
        }
        _emit(_d, _isPrimary ? 'm-pri' : 'm-sec', _isPrimary);
      }

      // Same-row long hops are handled by the shared side trunk below
      // (_renderLane) so there is exactly ONE branch bus per side.

      // Same-row branches route through the gap toward the diagram
      // INTERIOR: up when a row exists above the source, otherwise down.
      // Routing them up from a TOP-row source would put the trunk above
      // the topmost chips, leaving stubs sticking out the top edge.
      var _hasAbove = false;
      var _posIds = Object.keys(positions);
      for (var _ha = 0; _ha < _posIds.length; _ha++) {
        if (positions[_posIds[_ha]].y < _src.y) { _hasAbove = true; break; }
      }
      var _sameRowDir = _hasAbove ? -1 : 1;

      var _renderLane = function (side, dir) {
        var laneTargets = [];
        for (var a = 0; a < _routed.length; a++) {
          var tt = _routed[a];
          if (_sideOf(_src, tt) !== side) { continue; }
          // Assign each target to the up (dir<0) or down (dir>0) trunk.
          // Same-row hops follow _sameRowDir so they ride the shared
          // interior trunk instead of poking above/below the diagram.
          var belongsDir;
          if (tt.y > _src.y) { belongsDir = 1; }
          else if (tt.y < _src.y) { belongsDir = -1; }
          else { belongsDir = _sameRowDir; }
          if (belongsDir === dir) { laneTargets.push(tt); }
        }
        if (!laneTargets.length) { return; }

        var mainBusX = _busXFor(_src.col, side);
        var exitX = (side === 'right') ? (_src.x + _HW) : (_src.x - _HW);
        // Far-column branches leave the shared bus at the row-gap midpoint
        // so their horizontal threads between rows without grazing chips.
        var cornerY = _src.y + dir * (ROW_H / 2);

        // Each target is drawn as ONE rounded polyline. All branches on a
        // side share the same bus X (mainBusX) / gutter X, so their
        // verticals overlap into a single visual trunk — identical routing
        // to the prior shared-bus version but with Figma rounded corners.
        for (var a2 = 0; a2 < laneTargets.length; a2++) {
          var t = laneTargets[a2];
          if (Math.abs(t.col - _src.col) <= 1) {
            // Near column: exit → bus → target row → side entry.
            _roundedPath([
              { x: exitX,    y: _src.y },
              { x: mainBusX, y: _src.y },
              { x: mainBusX, y: t.y },
              { x: _entryXGap(t, mainBusX), y: t.y }
            ], 'm-sec', false);
          } else {
            // Far column: bus → row-gap corner → gutter → target row → entry.
            var gx = _farGutterX(t.col, side);
            _roundedPath([
              { x: exitX,    y: _src.y },
              { x: mainBusX, y: _src.y },
              { x: mainBusX, y: cornerY },
              { x: gx,       y: cornerY },
              { x: gx,       y: t.y },
              { x: _entryXGap(t, gx), y: t.y }
            ], 'm-sec', false);
          }
        }
      };

      _renderLane('right', 1);
      _renderLane('right', -1);
      _renderLane('left', 1);
      _renderLane('left', -1);
    }

    // Base diagram: current phase → its direct targets.
    var _srcBase = positions[currentPhaseId];
    if (_srcBase) {
      var _seen = {}, _baseTargets = [];
      for (var _e = 0; _e < visibleEdges.length; _e++) {
        var _t = visibleEdges[_e];
        if (_t.from !== currentPhaseId) { continue; }
        if (!_t.to || _t.to === currentPhaseId || _seen[_t.to]) { continue; }
        var _tp = positions[_t.to];
        if (!_tp) { continue; }
        _seen[_t.to] = 1; _baseTargets.push(_tp);
      }
      routeFrom(_srcBase, _baseTargets);
    }

    // Precompute each phase's INCOMING transitions with the SAME router,
    // stashed for the muted-phase hover reveal (setupTooltips reads this).
    var _allTr = (lastData && lastData.allTransitions) || [];
    var _hoverMap = {};
    var _allIds = Object.keys(positions);
    for (var _hi = 0; _hi < _allIds.length; _hi++) {
      var _P = _allIds[_hi];
      var _ptp = positions[_P];
      var _seenS = {}, _buf = [];
      _sink = _buf;
      for (var _tj = 0; _tj < _allTr.length; _tj++) {
        var _tr = _allTr[_tj];
        if (!_tr || _tr.to !== _P || !_tr.from || _tr.from === _P) { continue; }
        if (_seenS[_tr.from]) { continue; }
        var _sp = positions[_tr.from];
        if (!_sp) { continue; }
        _seenS[_tr.from] = 1;
        routeFrom(_sp, [_ptp], true);
      }
      _hoverMap[_P] = _buf.join('');
    }
    _sink = out;
    lastHoverEdges = _hoverMap;

    // Legacy grouped renderer removed: the unified router above is now
    // the single transition-rendering path.

    // Nodes — drawn last so they sit on top of arrows and rail
    var ids = Object.keys(positions);
    for (var c = 0; c < ids.length; c++) {
      var id      = ids[c];
      var pos     = positions[id];
      var name    = phaseNames[id] || (phaseMeta && phaseMeta[id] && phaseMeta[id].name) || id;
      var isCur   = (id === currentPhaseId);
      var isBlocked = !isCur && !!(blocked && blocked[id]);
      var isReach = !isCur && !isBlocked && reachable[id];

      var hw = NW / 2;
      var hh = NH / 2;
      var rx = pos.x - hw;
      var ry = pos.y - hh;
      var pillR = hh; // fully rounded pill

      // Chip styles — exact Figma values (Phase chip styles, node 3389:109316).
      //   current  : bg #c7e3ff (jato-background-rows-selected), border 1.5px
      //              #3382ff (color/electric/2385), text #313233 Roboto SemiBold
      //   available: bg #ffffff (jato-background-elevation-level-1), border 1px
      //              #cad1db (jato-control-border-primary-neutral-light),
      //              text #313233 Roboto Regular
      //   muted    : inactive/disabled chip (Chip - Disabled, JATO UX) —
      //              bg #FAFAFA (background/elevation/base), NO border,
      //              text #1E1E1E (text-color/primary). Covers both
      //              non-reachable phases and Block-Transition targets.
      var fill, bClr, bW, tClr, fW;
      if (isCur) {
        fill = '#c7e3ff'; bClr = '#3382ff'; bW = '1.5'; tClr = '#313233'; fW = '600';
      } else if (isBlocked) {
        // A transition blocked by a business rule is not available, so its
        // target looks and behaves exactly like a non-reachable phase (no
        // border, no arrow, same tooltip).
        fill = '#FAFAFA'; bClr = 'none'; bW = '0'; tClr = '#1E1E1E'; fW = '400';
      } else if (isReach) {
        fill = '#ffffff'; bClr = '#cad1db'; bW = '1'; tClr = '#313233'; fW = '400';
      } else {
        fill = '#FAFAFA'; bClr = 'none'; bW = '0'; tClr = '#1E1E1E'; fW = '400';
      }

      // Wrap chip in a <g> so it acts as a single hit target for the
      // tooltip + carries metadata via data- attributes (consumed by
      // setupTooltips() after the SVG is in the DOM).
      var desc = (phaseMeta && phaseMeta[id] && phaseMeta[id].description) || '';
      var stateStr = isCur ? 'current' : (isBlocked ? 'blocked' : (isReach ? 'reachable' : 'inactive'));
      // NOTE: We deliberately do NOT add an SVG <title> element — the
      // browser's native tooltip would duplicate (and on hover delay)
      // our custom tooltip, plus <title> rendered the raw HTML
      // description as literal text. The custom .phase-tooltip handles
      // both visual and accessible (role="tooltip") presentation.
      var _muted = (stateStr === 'inactive' || stateStr === 'blocked');
      var _actionable = (stateStr === 'reachable') && ALLOW_PHASE_CHANGE && !(lastData && lastData.phaseReadOnly);
      var _stateLabel = stateStr === 'current' ? i18n('chip_current')
        : (stateStr === 'blocked' ? i18n('chip_blocked')
        : (_actionable ? i18n('chip_available') : i18n('chip_unavailable')));
      out.push('<g class="chip-hit' + (_muted ? ' chip-muted' : '') + '" tabindex="0" role="button"' +
        (_actionable ? '' : ' aria-disabled="true"') + (isCur ? ' aria-current="true"' : '') +
        ' aria-describedby="phase-tip" aria-label="' + escapeHtml(name + ', ' + _stateLabel) +
        '" data-name="' + escapeHtml(name) + '"');
      out.push(' data-id="' + escapeHtml(id) + '" data-state="' + stateStr + '"');
      out.push(' data-desc="' + escapeHtml(desc) + '">');
      out.push('<rect x="' + rx + '" y="' + ry + '"');
      out.push(' width="' + NW + '" height="' + NH + '" rx="' + pillR + '"');
      out.push(' fill="' + fill + '" stroke="' + bClr + '" stroke-width="' + bW + '"/>');

      // Label truncates by current chip width. px-6 padding leaves
      // (NW - 12)px for text; at 12px Roboto, ~6.6px per char.
      var maxCh = Math.floor((NW - 12) / 6.6);
      if (maxCh < 2) { maxCh = 2; }
      var label = name.length > maxCh ? name.substring(0, maxCh - 1) + '…' : name;

      out.push('<text x="' + pos.x + '" y="' + (pos.y + 1) + '"');
      out.push(' text-anchor="middle" dominant-baseline="middle"');
      out.push(' font-family="Roboto,-apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif"');
      out.push(' font-size="12" font-weight="' + fW + '" fill="' + tClr + '"');
      out.push(' pointer-events="none">');
      out.push(escapeHtml(label));
      out.push('</text>');
      out.push('</g>');
    }

    out.push('</svg>');
    return { svg: out.join(''), svgH: svgH };
  }

  // ── Meta-phase rail (HTML, outside SVG) ──────────────────────────────
  // Shows a vertical rail with line segments connecting metaphase rows,
  // color-coded: done = green-ish, current = blue, future = light gray.
  function renderMetaBar(metaYPositions, currentPhaseId, phaseMeta, svgH, positions) {
    if (!metaYPositions || metaYPositions.length < 1) { return ''; }

    var curMetaId = (phaseMeta && phaseMeta[currentPhaseId])
      ? phaseMeta[currentPhaseId].metaId : null;

    // Find index of the current metaphase by ID match first
    var curIdx = -1;
    for (var i = 0; i < metaYPositions.length; i++) {
      if (metaYPositions[i].metaId === curMetaId) { curIdx = i; break; }
    }
    // Generated-layout fallback: if the current phase's metaId did not
    // match any band by ID, find the band by checking which row range
    // contains the current phase's Y position.
    if (curIdx < 0 && positions && positions[currentPhaseId]) {
      var curY = positions[currentPhaseId].y;
      for (var ii = 0; ii < metaYPositions.length; ii++) {
        var mb = metaYPositions[ii];
        if (curY >= mb.topY && curY <= mb.botY) { curIdx = ii; break; }
      }
    }

    var metaHtml = '<div class="meta-bar" style="height:' + svgH + 'px">';

    // Line segments connecting consecutive rows
    for (var j = 0; j < metaYPositions.length - 1; j++) {
      var y1  = metaYPositions[j].y;
      var y2  = metaYPositions[j + 1].y;
      var segH = y2 - y1;
      var cls = 'meta-seg';
      if (j < curIdx)       { cls += ' seg-done'; }
      else if (j === curIdx) { cls += ' seg-active'; }
      metaHtml += '<div class="' + cls + '" style="top:' + y1 + 'px;height:' + segH + 'px"></div>';
    }

    // Dot + label for each metaphase row
    for (var k = 0; k < metaYPositions.length; k++) {
      var meta   = metaYPositions[k];
      var state  = '';
      if (meta.metaId === curMetaId) { state = ' is-current'; }
      else if (k < curIdx)           { state = ' is-done'; }
      metaHtml += '<div class="meta-bar-item' + state + '" style="top:' + meta.y + 'px">';
      metaHtml += '<div class="meta-bar-dot"></div>';
      metaHtml += '<div class="meta-bar-label">' + escapeHtml(meta.name) + '</div>';
      metaHtml += '</div>';
    }

    metaHtml += '</div>';
    return metaHtml;
  }

  // ── Progress bar ──────────────────────────────────────────────────────
  function renderProgress(subtype, currentPhaseId, phaseMeta) {
    var prog = calcProgress(subtype, currentPhaseId, phaseMeta);
    if (!prog) { return ''; }
    var pct    = Math.round((prog.current / prog.total) * 100);
    var rem    = prog.remaining;
    var remTxt = rem === 0 ? i18n('progress_complete')
      : i18n(rem > 1 ? 'progress_many' : 'progress_one', { n: rem });
    return '<div class="phase-progress">' +
      '<div class="phase-progress-meta">' +
        '<span class="phase-progress-step">' + escapeHtml(i18n('progress_step', { current: prog.current, total: prog.total })) + '</span>' +
        '<span class="phase-progress-rem' + (rem === 0 ? ' done' : '') + '">' + escapeHtml(remTxt) + '</span>' +
      '</div>' +
      '<div class="phase-progress-track">' +
        '<div class="phase-progress-fill" style="width:' + pct + '%"></div>' +
      '</div>' +
    '</div>';
  }

  // ── Legend ────────────────────────────────────────────────────────────
  function renderLegend() {
    return '<div class="workflow-legend">' +
      '<span class="legend-item"><span class="legend-swatch current"></span>' + escapeHtml(i18n('legend_current')) + '</span>' +
      '<span class="legend-item"><span class="legend-swatch fwd"></span>' + escapeHtml(i18n('legend_canmove')) + '</span>' +
      '<span class="legend-item"><span class="legend-swatch other"></span>' + escapeHtml(i18n('legend_other')) + '</span>' +
    '</div>';
  }

  // ── Empty state ───────────────────────────────────────────────────────
  function renderEmpty() {
    return '<div class="empty-state">' +
      '<div class="empty-state-icon">&#128203;</div>' +
      '<div class="empty-state-title">' + escapeHtml(i18n('empty_select')) + '</div>' +
    '</div>';
  }

  // the host's native empty-state telescope illustration (sprite symbol
  // s-empty-state-no-data-2-lg) — the same art shown for "Select a single
  // test". Inlined so the plugin iframe is self-contained.
  var NO_WORKFLOW_ART =
    '<svg width="100" height="100" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<path d="m83.5 48.1 2.1-4.9-22.8-10.5-3.3 7.9zM22 5.7 10.9 32.2l-.2.5L23 35.8l10.1-24.2zM51.9 67.112 47.9 76l-.3.7h18.2l-4.41-9.001A8.83 8.83 0 0 1 57.1 68.8a8.8 8.8 0 0 1-5.2-1.688M66.7 78.4H46.9l-2.152 4.798c3.652-.321 7.611-.498 11.752-.498 4.441 0 8.674.203 12.541.57L66.8 78.7zM33.3 15.6 26 33.1l30.5 10.1 6.1-14.5zM84.3 12.8l.4 2.9 2.2-1.9c.1-.1.3-.1.4-.1l2.9.5-1.1-2.7c-.1-.2-.1-.3 0-.4l1.4-2.6-2.9.3c-.1 0-.2 0-.3-.1l-2-2.1-.7 2.8c0 .1-.1.2-.2.3L81.8 11l2.3 1.5c.1.1.2.2.2.3" style="fill:none"></path>' +
      '<circle cx="57.1" cy="60" r="5.3" style="fill:none"></circle>' +
      '<path d="M71.03 83.476 73.4 88.3c.1.3.1.5 0 .7 0 .2-.2.4-.4.5-.1.1-.4.1-.6 0s-.4-.2-.5-.4l-2.859-5.83c-3.867-.366-8.1-.57-12.541-.57-4.141 0-8.1.177-11.752.498L42.1 89.1c-.1.2-.3.3-.5.4-.3.1-.5.1-.7 0-.3-.1-.4-.3-.5-.5-.1-.3-.1-.5 0-.7l2.219-4.895C31.331 84.612 23.5 87.245 23.5 90.3c0 4.197 14.775 7.6 33 7.6s33-3.403 33-7.6c0-2.996-7.531-5.586-18.47-6.824" style="fill:#efefef"></path>' +
      '<path d="M58.015 51.246 58.1 44.3l.9-2.1 25.6 8.1 7.3-17.4-1.6-.7-4 9.4-22.7-10.5 1.3-3.2L34 14l1.3-3.1-14.1-7.6L8.4 33.9l15.7 4 1.3-3.2.2.1 30.7 10.1v6.34c.264-.023.53-.04.8-.04q.464 0 .915.046M85.6 43.2l-2.1 4.9-24-7.5 3.3-7.9zM23 35.8l-12.3-3.1.2-.5L22 5.7l11.1 5.9zm3-2.7 7.3-17.5 29.3 13.1-6.1 14.5zM40.4 89c.1.2.2.4.5.5.2.1.4.1.7 0 .2-.1.4-.2.5-.4l2.648-5.902L46.9 78.4h19.8l.1.3 2.241 4.57L71.9 89.1c.1.2.3.3.5.4s.5.1.6 0c.2-.1.4-.3.4-.5.1-.2.1-.4 0-.7l-2.37-4.824-8.229-16.752a8.7 8.7 0 0 1-1.412.975L65.8 76.7H47.6l.3-.7 4-8.888a8.7 8.7 0 0 1-1.344-1.212l-7.937 17.505L40.4 88.3c-.1.2-.1.4 0 .7M83.7 13.1l.5 3.5q0 .3.3.3c.1.1.3 0 .4-.1l2.6-2.3 3.4.6c.2 0 .3 0 .4-.2.1-.1.1-.3.1-.4L90 11.4l1.7-3.1c.1-.1.1-.3 0-.4s-.2-.2-.4-.2l-3.5.3-2.4-2.5c-.1-.1-.2-.1-.3-.1H85c-.1 0-.3.2-.3.3l-.8 3.4-3.2 1.5c-.1.1-.2.2-.2.4s.1.3.2.4zm.7-3.4c.1-.1.2-.2.2-.3l.7-2.8 2 2.1c.1.1.2.1.3.1l2.9-.3-1.4 2.6c-.1.1-.1.2 0 .4l1.1 2.7-2.9-.5c-.1 0-.3 0-.4.1l-2.2 1.9-.4-2.9c0-.1-.1-.2-.2-.3L81.8 11z" style="fill:#96999c"></path>' +
      '<path d="M51.9 67.112a8.8 8.8 0 0 0 5.2 1.688 8.83 8.83 0 0 0 4.29-1.101A8.759 8.759 0 0 0 65.9 60c0-4.591-3.423-8.303-7.885-8.754a9 9 0 0 0-.915-.046q-.405.002-.8.04a8.74 8.74 0 0 0-8 8.76 8.77 8.77 0 0 0 3.6 7.112M62.4 60c0 2.9-2.4 5.3-5.3 5.3s-5.3-2.4-5.3-5.3 2.4-5.3 5.3-5.3c3 0 5.3 2.4 5.3 5.3" style="fill:#e8cc1c"></path>' +
    '</svg>';

  // ── No-workflow state ───────────────────────────────────────────────────
  // Shown for entities that don't support a phase workflow, mirroring
  // the host's native "no selection" empty state (illustration + message).
  function renderNoWorkflow(item) {
    var label = escapeHtml(entityTypeLabel(item) || 'entity');
    return '<div class="empty-state fade-in">' +
      '<div class="empty-state-art">' + NO_WORKFLOW_ART + '</div>' +
      '<div class="empty-state-sys-text">' + i18n('no_workflow', { entity: label }) + '</div>' +
    '</div>';
  }

  // ── Entity-type display label (for the panel title) ──────────────────
  // Friendly entity-type name for the panel title. Prefers the workspace's
  // customizable label from entity_labels (fetched into _entityLabels);
  // falls back to a humanised subtype token (process -> "Process").
  function entityTypeLabel(item) {
    var st = (item && item.subtype) ? String(item.subtype).toLowerCase() : '';
    var ty = (item && item.type) ? String(item.type).toLowerCase() : '';
    if (_entityLabels) {
      if (st && _entityLabels[st]) { return _entityLabels[st]; }
      if (ty && _entityLabels[ty]) { return _entityLabels[ty]; }
    }
    var raw = st || ty || '';
    raw = raw.replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    return raw || 'Phase';
  }

  // Sentence-case entity label for inline use (e.g. "the bdd specification's
  // phase"). Prefers the workspace's `single` entity_labels value (keeps
  // acronym casing like "BDD specification"); falls back to a lowercased
  // title label, then a humanised token.
  function entityTypeLabelSingle(item) {
    var st = (item && item.subtype) ? String(item.subtype).toLowerCase() : '';
    var ty = (item && item.type) ? String(item.type).toLowerCase() : '';
    if (_entityLabelsSingle) {
      if (st && _entityLabelsSingle[st]) { return _entityLabelsSingle[st]; }
      if (ty && _entityLabelsSingle[ty]) { return _entityLabelsSingle[ty]; }
    }
    var cap = entityTypeLabel(item);
    return cap ? cap.toLowerCase() : '';
  }

  // ── Render panel ──────────────────────────────────────────────────────
  function renderPanel(item, visibleEdges, reachable, phaseNames, phaseMeta, layoutResult, blocked) {
    var subtype = item.subtype || '';
    var phaseId = item.phase && item.phase.id ? item.phase.id : '';

    var svgResult = renderWorkflowSVG(
      subtype, layoutResult, visibleEdges, reachable, phaseId, phaseNames, phaseMeta, blocked
    );
    var metaBar = renderMetaBar(layoutResult.metaYPositions, phaseId, phaseMeta, svgResult.svgH, layoutResult.positions);

    // Rail LEFT, diagram RIGHT. A fixed-height header sits above the workflow:
    // by default it shows a status caption; when a muted phase is pinned it
    // swaps in-place to the "Back to transitions from current phase" button.
    // Both share the same font + height, so the swap never shifts the layout.
    // When the phase is read-only (a business rule locks it) we drop the
    // "Select an available phase…" sentence — the phase can't be changed.
    var readOnly = !!(lastData && lastData.phaseReadOnly);
    var caption = i18n('caption_main') +
      (readOnly ? '' : i18n('caption_tail', {
        entity: escapeHtml(entityTypeLabelSingle(item) || 'entity')
      }));
    return '<div class="panel-body fade-in">' +
      '<div class="wf-header">' +
        '<span class="wf-caption">' + caption + '</span>' +
        '<button type="button" class="wf-back">' +
          '<span class="wf-back-arrow" aria-hidden="true">&#8592;</span>' +
          escapeHtml(i18n('back')) +
        '</button>' +
      '</div>' +
      '<div class="workflow-area">' +
        metaBar +
        '<div class="workflow-container">' + svgResult.svg + '</div>' +
      '</div>' +
    '</div>';
  }

  // ── Tooltip wiring (custom dark tooltip, dismisses on mouseleave) ────
  // The tooltip uses `position: fixed` so it can escape the panel-body's
  // overflow:hidden box (otherwise tooltips near the panel header get
  // clipped). It prefers showing ABOVE the chip; if there isn't enough
  // viewport space, it flips below. Content prefers the phase
  // `description` (admin-configured) and falls back to the phase name.
  function stripHtml(s) {
    if (!s) { return ''; }
    // DOMParser builds an inert document: no scripts run and no images load,
    // unlike innerHTML on a live element.
    var text = '';
    try {
      text = new DOMParser().parseFromString(String(s), 'text/html').body.textContent || '';
    } catch (e) { text = String(s).replace(new RegExp('<[^>]*>', 'g'), ' '); }
    return text.replace(/\s+/g, ' ').trim();
  }

  // ── Phase-change flow (click an allowed phase → confirm → update) ─────
  // Feature flag: make reachable ("allowed") phases clickable so the user
  // can move the entity to one of them. Clicking optimistically restyles
  // the chosen chip as the current phase (no re-layout) and opens the
  // "Lightweight – Question message" confirmation dialog. On confirm the
  // real Core SDP phase is written and the workflow reloads; on cancel the
  // optimistic restyle is reverted.
  var ALLOW_PHASE_CHANGE = true;

  // JATO "status_question" icon (Figma 3090:16382) — purple rounded square
  // with a white question mark. Inlined so the modal needs no asset fetch.
  var QUESTION_ICON_SVG =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" ' +
    'xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<rect width="16" height="16" rx="4" fill="#5407B3"/>' +
    '<path d="M7.90771 4.4002C6.96456 4.4002 6.2 5.16476 6.2 6.10788C6.2 ' +
    '6.43925 5.93137 6.70788 5.6 6.70788C5.26863 6.70788 5 6.43925 5 ' +
    '6.10788C5 4.502 6.30183 3.2002 7.90771 3.2002C9.51359 3.2002 10.8154 ' +
    '4.502 10.8154 6.10788V6.13795L10.8124 6.16788C10.715 7.13751 10.1917 ' +
    '7.6135 9.74373 8.02107C9.65333 8.10331 9.56599 8.18276 9.48583 ' +
    '8.26291C9.38047 8.36828 9.27014 8.47232 9.17119 8.56562C9.12937 ' +
    '8.60506 9.0889 8.64322 9.0524 8.67809C8.92093 8.80372 8.81663 8.90924 ' +
    '8.73267 9.01186C8.58644 9.19059 8.51672 9.34109 8.50853 9.53073C8.50799 ' +
    '9.54344 8.50771 10.5563 8.50771 10.5694C8.50771 10.9008 8.23909 11.1694 ' +
    '7.90771 11.1694C7.57634 11.1694 7.30771 10.9008 7.30771 10.5694C7.30771 ' +
    '10.5564 7.30783 9.54355 7.30806 9.53073C7.3179 8.98916 7.53365 8.5823 ' +
    '7.80392 8.25198C7.9363 8.09018 8.08441 7.94329 8.22338 7.8105C8.27191 ' +
    '7.76412 8.31837 7.72034 8.36378 7.67753C8.45632 7.59031 8.54454 ' +
    '7.50715 8.63731 7.41438C8.78506 7.26663 8.9121 7.14785 9.02108 ' +
    '7.04595C9.40268 6.68914 9.56284 6.53939 9.61518 6.07835C9.59942 ' +
    '5.14885 8.8414 4.4002 7.90771 4.4002ZM7.90771 13.0502C8.25289 13.0502 ' +
    '8.53271 12.7704 8.53271 12.4252C8.53271 12.08 8.25289 11.8002 7.90771 ' +
    '11.8002C7.56254 11.8002 7.28271 12.08 7.28271 12.4252C7.28271 12.7704 ' +
    '7.56254 13.0502 7.90771 13.0502Z" fill-rule="evenodd" ' +
    'clip-rule="evenodd" fill="white"/></svg>';

  // JATO "icon_close-small" (Figma 368:298) — header close (X).
  var CLOSE_ICON_SVG =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" ' +
    'xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M4 4L12 12M12 4L4 12" stroke="currentColor" ' +
    'stroke-width="1.33" stroke-linecap="round"/></svg>';

  // JATO input chevron (base-input trailing icon) — points down when closed.
  var CHEVRON_ICON_SVG =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" ' +
    'xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M4.5 6.5L8 10L11.5 6.5" stroke="currentColor" ' +
    'stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // Provisional change awaiting confirmation. Holds the target phase id and
  // the saved chip styles so a cancel can restore the diagram exactly.
  var pendingPhaseChange = null;
  // Phase change this panel is saving right now, and a counter bumped on each
  // save. The external-change poll stays quiet while a save is in flight: the
  // server reports the new phase before the host's save call returns, and a
  // poll-triggered reload then would refresh the panel twice.
  var savingPhaseChange  = null;
  var phaseSaveSeq       = 0;
  // Phase whose chip should regain focus after the next render (keyboard users).
  var restoreFocusId     = null;

  // Polite screen-reader announcement (status region in index.html).
  function announce(msg) {
    var el = document.getElementById('epi-live');
    if (!el) { return; }
    el.textContent = '';
    setTimeout(function () { el.textContent = msg; }, 50);
  }
  var phaseModalEl       = null;
  // Modal mode: 'confirm' (simple yes/no) or 'fields' (required-field picker).
  var phaseModalMode     = 'confirm';
  // Shared JATO-style value dropdown (floating list) reused by every
  // reference field in the picker, plus the control it's currently open for.
  var selectMenuEl       = null;
  var activeSelect       = null;

  // Write the entity's phase in Core SDP. Resolves the REST collection from the
  // entity's top-level TYPE (test→/tests, work_item→/work_items) via
  // entityCollection, then falls back to the polymorphic /work_items root for
  // genuine work_item subtypes. Phase is a reference field. When a
  // transition also requires other mandatory fields, extraFields holds a
  // map of fieldName -> { type, id } reference values sent in the same PUT.
  function changeEntityPhase(newPhaseId, extraFields) {
    var item = lastData && lastData.item;
    if (!item || !item.id) { return Promise.reject(new Error('No entity loaded')); }
    var payload = {
      id: String(item.id),
      phase: { type: 'phase', id: String(newPhaseId) }
    };
    if (extraFields) {
      for (var fk in extraFields) {
        if (extraFields.hasOwnProperty(fk)) { payload[fk] = extraFields[fk]; }
      }
    }
    var body = JSON.stringify(payload);
    function put(ep) {
      return fetch(BASE + ep + '/' + encodeURIComponent(item.id), {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'XSRF-HEADER': csrfToken(),
          'HPECLIENTTYPE': 'HPE_MQM_UI',
          'Content-Type': 'application/json'
        },
        body: body
      }).then(function (res) {
        if (res.ok) { return res.json(); }
        return res.text().then(function (t) {
          var e = new Error('HTTP ' + res.status + ' — ' + t.substring(0, 160));
          e.status = res.status;
          e.body = t;
          throw e;
        });
      });
    }
    var ep = entityCollection();
    return put(ep).catch(function (err) {
      if (ep !== '/work_items' && err && err.status === 404) {
        return put('/work_items');
      }
      throw err;
    });
  }

  // After a successful phase change, make the host Core SDP grid reflect the new
  // phase. the host's SPA (AngularJS) ignores the usual postMessage refresh
  // shapes on this build, but the plugin iframe is same-origin, so we can
  // trigger the grid's own "Refresh" toolbar button directly. We try the
  // known grid-toolbar data-aids first, then an aria-label fallback, walking
  // up the frame chain (parent → top). postMessage is still broadcast as a
  // harmless fallback for other Core SDP versions.
  function refreshHostGrid() {
    var sel = '[data-aid~="tree-toolbar-refresh"],' +
      '[data-aid~="dynamic-toolbar-button-refresh"],' +
      'button[aria-label="Refresh"]';
    var wins = [], seen = [];
    try { if (window.parent && window.parent !== window) { wins.push(window.parent); } } catch (e) {}
    try { if (window.top && window.top !== window && window.top !== window.parent) { wins.push(window.top); } } catch (e2) {}
    for (var i = 0; i < wins.length; i++) {
      var w = wins[i];
      try {
        var doc = w.document; // throws if cross-origin — then we just skip
        var btn = doc.querySelector(sel);
        if (btn) {
          var r = btn.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) { btn.click(); return true; }
        }
      } catch (e3) { /* cross-origin or no access — fall through */ }
      try { w.postMessage({ type: 'refresh' }, window.location.origin); } catch (e4) {}
    }
    return false;
  }

  // After a phase change persists via our own PUT, the host grid's row still
  // shows the OLD phase: the toolbar Refresh only reloads the tree roots
  // (epics/features), not the already-loaded leaf rows. So we update the
  // changed row in place. the host's grid is SlickGrid-backed: its scope exposes
  // slickGrid + a dataSource keyed by entity id. We patch that row's phase ref
  // and re-render just that row. Returns false if the grid/row isn't reachable
  // (then the caller falls back to refreshHostGrid).
  function updateGridRowPhase(id, phaseId, phaseName) {
    try {
      var pdoc = window.parent && window.parent.document;
      var pang = window.parent && window.parent.angular;
      if (!pdoc || !pang || !id) { return false; }
      var sid = String(id);
      var containers = pdoc.querySelectorAll('[data-aid="automation-grid-container"]');
      for (var i = 0; i < containers.length; i++) {
        var sc = pang.element(containers[i]).scope();
        if (!sc || !sc.slickGrid || typeof sc.slickGrid.getData !== 'function') { continue; }
        var ds = sc.slickGrid.getData();
        if (!ds || typeof ds.getIdxById !== 'function' || typeof ds.getItem !== 'function') { continue; }
        var idx = ds.getIdxById(sid);
        if (idx === undefined || idx === null || idx < 0) { continue; }
        var row = ds.getItem(idx);
        if (!row) { continue; }
        if (!row.phase || String(row.phase.id) !== String(phaseId)) {
          var ref = phaseRef(phaseId, phaseName);
          // Grid rows are live Core SDP entity models: assigning would register
          // an unsaved edit and rerun rules, so update the stored value the
          // way the host's grid does for entities saved elsewhere.
          if (typeof row.$setOriginalValue === 'function') { row.$setOriginalValue('phase', ref); }
          else { row.phase = ref; }
        }
        if (typeof ds.updateItem === 'function') { ds.updateItem(sid, row); }
        var rowIdx = typeof ds.getRowIdxById === 'function' ? ds.getRowIdxById(sid) : idx;
        if (sc.slickGrid.invalidateRow) { sc.slickGrid.invalidateRow(rowIdx); }
        if (sc.slickGrid.updateRow) { sc.slickGrid.updateRow(rowIdx); }
        if (sc.slickGrid.render) { sc.slickGrid.render(); }
        return true;
      }
    } catch (e) { /* grid not reachable — caller falls back */ }
    return false;
  }

  // ── Required-field collection for gated transitions ──────────────────
  // Some transitions require mandatory fields to be set first (e.g. a defect
  // leaving \"New\" needs a Target Release). the host's own UI opens the entity
  // edit dialog scoped to those fields; we mirror that inline: the confirm
  // modal expands into a picker, then sends the phase + field value(s) in a
  // single PUT. Only single reference fields are collected here; any other
  // required field type falls back to the friendly \"set it on the entity\"
  // message so we never present a broken form.
  var _fieldMetaCache = {};   // subtype    -> { fieldName: metaRecord }
  var _refOptCache    = {};   // targetType -> [{ id, name }]

  // Does this write error mean a mandatory field is missing?
  function isRequiredFieldError(err) {
    var raw = (err && (err.body || err.message)) || '';
    if (/required_field_missing/.test(raw)) { return true; }
    try {
      var j = JSON.parse(raw.replace(/^HTTP\s+\d+\s+—\s+/, ''));
      if ((j.error_code || '').indexOf('required_field_missing') >= 0) { return true; }
    } catch (e) { /* not JSON */ }
    return /required field/i.test(raw);
  }

  // Pull the technical field name(s) from the host's error description, formatted
  // as: Missing required field 'Target Release' ('release') ...
  function parseRequiredFieldNames(err) {
    var raw = (err && (err.body || err.message)) || '', desc = raw;
    try {
      var j = JSON.parse(raw.replace(/^HTTP\s+\d+\s+—\s+/, ''));
      if (j && j.description) { desc = j.description; }
    } catch (e) { /* use raw */ }
    var names = [], seen = {}, m, re = new RegExp('\'[^\']+\'\\s*\\(\'([^\']+)\'\\)', 'g');
    while ((m = re.exec(desc)) !== null) {
      if (!seen[m[1]]) { seen[m[1]] = 1; names.push(m[1]); }
    }
    return names;
  }

  // Field metadata for a subtype, keyed by field name. Cached per subtype.
  function fetchFieldMeta(subtype) {
    if (_fieldMetaCache[subtype]) { return Promise.resolve(_fieldMetaCache[subtype]); }
    var url = BASE + '/metadata/fields?query=' +
      encodeURIComponent('\"entity_name=\'' + subtype + '\'\"');
    return fetchWithRetry(url, makeOpts()).then(function (res) {
      var map = {}, data = (res && res.data) || [];
      for (var i = 0; i < data.length; i++) {
        if (data[i] && data[i].name) { map[data[i].name] = data[i]; }
      }
      _fieldMetaCache[subtype] = map;
      return map;
    });
  }

  // Selectable values for a reference target entity (id + name). Cached.
  function fetchRefOptions(targetType) {
    if (_refOptCache[targetType]) { return Promise.resolve(_refOptCache[targetType]); }
    var url = BASE + endpointFor(targetType) + '?fields=id,name&limit=500';
    return fetchWithRetry(url, makeOpts()).then(function (res) {
      var data = (res && res.data) || [], opts = [];
      for (var i = 0; i < data.length; i++) {
        opts.push({ id: String(data[i].id), name: data[i].name || ('#' + data[i].id) });
      }
      opts.sort(function (a, b) {
        return String(a.name).toLowerCase() < String(b.name).toLowerCase() ? -1 : 1;
      });
      _refOptCache[targetType] = opts;
      return opts;
    });
  }

  // ── Native Core SDP save bridge ────────────────────────────────────────
  // The plugin iframe is SAME-ORIGIN with the Core SDP app, so it can reach the
  // host AngularJS injector and drive the host's own entity services. A phase
  // change then follows the grid's inline edit (EntitySaveManager): business
  // rules run client-side, a valid result is saved straight away, and only a
  // transition that still needs input opens the host's REAL "Edit <Entity> |
  // ID: #" dialog, scoped to the missing fields.
  function parentInjector() {
    try {
      var w = window.parent;
      if (!w || w === window) { return null; }
      var ng = w.angular;
      if (!ng || typeof ng.element !== 'function') { return null; }
      var inj = ng.element(w.document.body).injector();
      return inj || null;
    } catch (e) { return null; }
  }

  // Host services used by the grid's save flow, or null when any is missing
  // (other Core SDP builds) so the caller falls back to the direct REST update.
  function nativeServices() {
    var inj = parentInjector();
    if (!inj || typeof inj.has !== 'function') { return null; }
    try {
      if (!inj.has('entitiesService') || !inj.has('entityDialog') ||
          !inj.has('entityUIService')) { return null; }
      var svc = {
        es: inj.get('entitiesService'),
        dlg: inj.get('entityDialog'),
        ui: inj.get('entityUIService'),
        notify: inj.has('entityNotifications') ? inj.get('entityNotifications') : null,
        root: inj.has('$rootScope') ? inj.get('$rootScope') : null
      };
      if (!svc.es || typeof svc.es.fetchSingleEntity !== 'function' ||
          !svc.dlg || typeof svc.dlg.showEditEntityDialog !== 'function' ||
          !svc.ui || typeof svc.ui.saveEntity !== 'function') { return null; }
      return svc;
    } catch (e) { return null; }
  }

  function phaseRef(phaseId, phaseName) {
    var pm = lastData && lastData.phaseMeta && lastData.phaseMeta[phaseId];
    return {
      type: 'phase', id: String(phaseId),
      logical_name: String((pm && pm.logical) || phaseId),
      name: String(phaseName || ''), $entityType: 'phase'
    };
  }

  // Load the entity as an Core SDP model with its metadata (all fields plus the
  // business-rule engine). This is the slow step (~5 s on large workspaces),
  // so it starts when a phase chip is clicked and overlaps the confirmation.
  // Cached per entity + current phase, and short-lived so a stale model never
  // reaches the server.
  var NATIVE_PREP_TTL_MS = 30000;
  var _nativePrep = null;
  function prepareNativeEntity() {
    var item = lastData && lastData.item;
    if (!item || !item.id) { return Promise.resolve(null); }
    var key = String(item.id) + '|' + String((item.phase && item.phase.id) || '');
    if (_nativePrep && _nativePrep.key === key &&
        Date.now() - _nativePrep.at < NATIVE_PREP_TTL_MS) {
      return _nativePrep.promise;
    }
    var svc = nativeServices();
    if (!svc) { _nativePrep = null; return Promise.resolve(null); }
    var entry = { key: key, at: Date.now(), promise: null };
    entry.promise = Promise.resolve().then(function () {
      // the host's entity-model factory keys on the BASE type (e.g. 'work_item'),
      // NOT the subtype ('defect' is rejected by getEntityDescriptor).
      return svc.es.fetchSingleEntity({
        entityType: item.type || 'work_item', id: String(item.id),
        fields: ['id', 'name', 'phase']
      });
    }).then(function (model) {
      if (!model || typeof model.$getMetadata !== 'function') { return null; }
      return Promise.resolve(model.$getMetadata()).then(function (meta) {
        return meta ? { svc: svc, model: model, meta: meta, id: String(item.id) } : null;
      });
    }).catch(function () { return null; }).then(function (prep) {
      if (!prep && _nativePrep === entry) { _nativePrep = null; }
      return prep;
    });
    _nativePrep = entry;
    return entry.promise;
  }

  // A failed phase change must not leave the optimistic chip styling or the
  // pending flag behind: restore the real diagram, then show the reason.
  function abortPhaseChange(msg) {
    savingPhaseChange = null;
    pendingPhaseChange = null;
    _nativePrep = null;
    renderFromCache();
    showError(msg);
  }

  // Submit the pending phase change exactly like the host's grid: set the phase
  // on the native model, let the business rules run, then save directly when
  // the entity is valid, or open the host's edit dialog (missing fields only)
  // when it is not. The direct REST update with the in-panel field picker is
  // the fallback for hosts without those services.
  function submitPhaseChange(pc) {
    savingPhaseChange = pc;
    phaseSaveSeq++;
    function settle() {
      if (savingPhaseChange === pc) { savingPhaseChange = null; }
    }

    function digest(svc) {
      try {
        if (svc && svc.root && typeof svc.root.$applyAsync === 'function') {
          svc.root.$applyAsync();
        }
      } catch (e) {}
    }

    function finish(saved) {
      var item = lastData && lastData.item;
      settle();
      pendingPhaseChange = null;
      _nativePrep = null;
      if (saved && !updateGridRowPhase(item && item.id, pc.newId, pc.newName)) {
        refreshHostGrid();
      }
      if (saved) { announce(i18n('phase_changed', { name: pc.newName || '' })); }
      restoreFocusId = pc.newId;
      load(true);
    }

    function fail(msg) {
      settle();
      pendingPhaseChange = null;
      _nativePrep = null;
      renderFromCache();
      showError(msg);
    }

    function nativeError(err) {
      var data = err && (err.data || err), body = '';
      try { body = typeof data === 'string' ? data : JSON.stringify(data); } catch (e) {}
      var message = String((err && err.message) || '');
      return friendlyPhaseError({ body: body && body !== '{}' ? body : message, message: message });
    }

    function submitDirectly() {
      showLoading();
      changeEntityPhase(pc.newId, pc.fields).then(function () {
        finish(true);
      }).catch(function (err) {
        settle();
        if (isRequiredFieldError(err)) { handleRequiredFields(pc, err); }
        else { abortPhaseChange(friendlyPhaseError(err)); }
      });
    }

    function saveNatively(svc, model) {
      var p;
      try {
        p = svc.ui.saveEntity(model, {
          keepModificationsMadeAfterSave: true, ignoreSuccessNotification: false
        });
      } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).then(function () {
        try {
          if (svc.notify && typeof svc.notify.notifyOnEntityUpdated === 'function') {
            svc.notify.notifyOnEntityUpdated(model, 'entity-grid-entity-saved', null, false);
          }
        } catch (eN) {}
        digest(svc);
        finish(true);
      }, function (err) {
        try { model.$reset(); } catch (eR) {}
        digest(svc);
        // Core SDP already showed its own dialog for business-rule validation
        // errors and version conflicts; report anything else in the panel.
        if (err && (err.$handled || err.isBusinessRuleValidationError)) { finish(false); }
        else { fail(nativeError(err)); }
      });
    }

    function openDialog(svc, model) {
      var p;
      digest(svc);
      try { p = svc.dlg.showEditEntityDialog(model, { validateAndSave: true }); }
      catch (e) {
        try { model.$reset(); } catch (eR) {}
        digest(svc);
        submitDirectly();
        return;
      }
      Promise.resolve(p).then(function (res) {
        var saved = !!(res && res.result === 'save');
        if (!saved) {
          try { if (model.$isDirty()) { model.$reset(); } } catch (eR) {}
        }
        digest(svc);
        finish(saved);
      }, function () {
        try { model.$reset(); } catch (eR) {}
        digest(svc);
        finish(false);
      });
    }

    // Values collected by the in-panel picker belong to the fallback path.
    if (pc.fields) { submitDirectly(); return; }

    showLoading();
    prepareNativeEntity().then(function (prep) {
      var item = lastData && lastData.item;
      if (!prep || !item || prep.id !== String(item.id)) { submitDirectly(); return; }
      var svc = prep.svc, model = prep.model;
      try { model.phase = phaseRef(pc.newId, pc.newName); }
      catch (eSet) { submitDirectly(); return; }
      digest(svc);
      Promise.resolve(model.$applyFieldValueChange).then(function () {
        return !!prep.meta.valid;
      }, function () { return false; }).then(function (valid) {
        if (valid) { saveNatively(svc, model); } else { openDialog(svc, model); }
      });
    }, submitDirectly);
  }

  // A transition reported missing required fields: resolve their metadata and,
  // when they are all single reference fields, render a picker in the modal.
  function handleRequiredFields(pc, err) {
    pc.fields = pc.fields || {};
    var names = parseRequiredFieldNames(err), need = [];
    for (var i = 0; i < names.length; i++) {
      if (!pc.fields[names[i]]) { need.push(names[i]); }
    }
    if (!need.length) { abortPhaseChange(friendlyPhaseError(err)); return; }
    fetchFieldMeta(lastData.subtype).then(function (meta) {
      var descriptors = [], unsupported = false;
      for (var j = 0; j < need.length; j++) {
        var md = meta[need[j]], ftd = md && md.field_type_data;
        var label = (md && md.label) || need[j];
        if (md && md.field_type === 'reference' && ftd && !ftd.multiple &&
            ftd.targets && ftd.targets.length === 1 && ftd.targets[0].type) {
          descriptors.push({
            name: need[j], label: label, kind: 'reference', target: ftd.targets[0].type
          });
        } else if (md && md.field_type === 'memo') {
          descriptors.push({ name: need[j], label: label, kind: 'memo' });
        } else if (md && md.field_type === 'string') {
          descriptors.push({ name: need[j], label: label, kind: 'string' });
        } else { unsupported = true; }
      }
      if (unsupported || !descriptors.length) {
        abortPhaseChange(friendlyPhaseError(err)); return;
      }
      var proms = [];
      for (var k = 0; k < descriptors.length; k++) {
        (function (d) {
          if (d.kind !== 'reference') { return; }
          proms.push(fetchRefOptions(d.target).then(function (opts) {
            d.options = opts; return d;
          }));
        })(descriptors[k]);
      }
      Promise.all(proms).then(function () {
        // Restore the diagram hidden by showLoading() so the picker overlays
        // the real view and a cancel returns to it cleanly.
        renderFromCache();
        openRequiredFieldsModal(pc, descriptors);
      }).catch(function () { abortPhaseChange(friendlyPhaseError(err)); });
    }).catch(function () { abortPhaseChange(friendlyPhaseError(err)); });
  }

  // Turn an Core SDP write error into an actionable message. The most common
  // case is a transition that requires extra mandatory fields (e.g. Target
  // Release, Resolution) — Core SDP returns platform.required_field_missing
  // with a description like: Missing required field 'Target Release'
  // ('release'). Those fields can't be set from this panel, so we name them
  // and point the user to the entity.
  // Turns "HTTP 500 — {json}" into "HTTP 500 — <description>" (no raw JSON).
  function plainMessage(err) {
    var msg = String((err && err.message) || '');
    var m = new RegExp('^(HTTP\\s+\\d+)\\s+—\\s+(\\{[\\s\\S]*)$').exec(msg);
    if (!m) { return msg.length > 200 ? msg.substring(0, 200) : msg; }
    try {
      var j = JSON.parse(m[2]);
      if (j && j.description) { return m[1] + ' — ' + String(j.description).substring(0, 200); }
    } catch (e) { /* truncated or not JSON */ }
    return m[1];
  }
  function friendlyPhaseError(err) {
    var raw = (err && (err.body || err.message)) || '';
    var desc = raw, code = '';
    try {
      var j = JSON.parse(raw.replace(/^HTTP\s+\d+\s+—\s+/, ''));
      if (j.description) { desc = j.description; }
      if (j.error_code) { code = j.error_code; }
    } catch (e) { /* not JSON — use raw */ }
    if (code.indexOf('required_field_missing') >= 0 || /required field/i.test(desc)) {
      // Core SDP formats each required field as: 'Label' ('technical_name').
      // Only capture labels that carry the ('technical') parenthetical — this
      // skips trailing clauses like "for entity 'Issue'" (no parenthetical),
      // which are NOT required fields and must not be shown to the user.
      var labels = [], m, re = new RegExp('\'([^\']+)\'\\s*\\(\'[^\']+\'\\)', 'g');
      while ((m = re.exec(desc)) !== null) { labels.push(m[1]); }
      // De-dup and keep only human-readable labels.
      var seen = {}, pretty = [];
      for (var i = 0; i < labels.length; i++) {
        var l = labels[i];
        if (new RegExp('[A-Z ]').test(l) && !seen[l]) { seen[l] = 1; pretty.push(l); }
      }
      var fields = pretty.length ? pretty.join(', ') : i18n('err_fields_fallback');
      return i18n('err_required', { fields: fields });
    }
    var st = (err && err.status) || 0;
    if (!st) {
      var sm = new RegExp('HTTP\\s+(\\d{3})').exec(String((err && err.message) || raw));
      if (sm) { st = parseInt(sm[1], 10); }
    }
    if (st === 401) { return i18n('err_session'); }
    if (st === 403) { return i18n('err_denied'); }
    if (st === 404) { return i18n('err_gone'); }
    if (st === 409) { return i18n('err_conflict'); }
    if (st === 429) { return i18n('err_rate'); }
    if (!st && err && err.name === 'TypeError') { return i18n('err_network'); }
    return i18n('err_generic', { msg: plainMessage(err) || i18n('err_unknown') });
  }

  // Read/apply the SVG presentation attributes that define a chip's look so
  // an optimistic phase switch can be previewed and later reverted.
  function readChipStyle(chip) {
    var r = chip.querySelector('rect');
    var t = chip.querySelector('text');
    return {
      chip: chip,
      rFill: r.getAttribute('fill'), rStroke: r.getAttribute('stroke'),
      rSW: r.getAttribute('stroke-width'),
      tFill: t.getAttribute('fill'), tFW: t.getAttribute('font-weight')
    };
  }
  function applyChipStyle(chip, rFill, rStroke, rSW, tFill, tFW) {
    var r = chip.querySelector('rect');
    var t = chip.querySelector('text');
    r.setAttribute('fill', rFill);
    r.setAttribute('stroke', rStroke);
    r.setAttribute('stroke-width', rSW);
    t.setAttribute('fill', tFill);
    t.setAttribute('font-weight', tFW);
  }

  // Build the confirmation dialog once (JATO "Lightweight – Question
  // message", Figma 3325:16672) and wire its buttons. Roboto is used in
  // place of Inter via the CSS classes; every other style matches Figma.
  function ensurePhaseModal() {
    if (phaseModalEl) { return phaseModalEl; }
    var overlay = document.createElement('div');
    overlay.id = 'phase-modal';
    overlay.className = 'phase-modal-overlay';
    overlay.style.display = 'none';
    overlay.innerHTML =
      '<div class="phase-modal" role="dialog" aria-modal="true" ' +
        'aria-labelledby="phase-modal-title">' +
        '<div class="phase-modal-header">' +
          '<span class="phase-modal-icon">' + QUESTION_ICON_SVG + '</span>' +
          '<h3 class="phase-modal-title" id="phase-modal-title"></h3>' +
          '<button type="button" class="phase-modal-close" data-act="cancel" ' +
            'aria-label="' + escapeHtml(i18n('aria_close')) + '">' + CLOSE_ICON_SVG + '</button>' +
        '</div>' +
        '<div class="phase-modal-body" style="display:none"></div>' +
        '<div class="phase-modal-footer">' +
          '<button type="button" class="phase-modal-btn phase-modal-primary" ' +
            'data-act="confirm">' + escapeHtml(i18n('btn_change')) + '</button>' +
          '<button type="button" class="phase-modal-btn phase-modal-secondary" ' +
            'data-act="cancel">' + escapeHtml(i18n('btn_cancel')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    phaseModalEl = overlay;

    var confirmBtn = overlay.querySelector('[data-act="confirm"]');
    confirmBtn.addEventListener('click', function () {
      var pc = pendingPhaseChange;
      if (!pc) { overlay.style.display = 'none'; return; }
      // In field-picker mode, read each widget's value into pc.fields before
      // submitting. The button is disabled until all are set, so values are
      // guaranteed here. Reference fields → { type, id }; text/memo → string.
      if (phaseModalMode === 'fields') {
        closeSelectMenu();
        var fieldEls = overlay.querySelectorAll('.phase-modal-field');
        pc.fields = pc.fields || {};
        for (var fi = 0; fi < fieldEls.length; fi++) {
          var fe = fieldEls[fi];
          var fname = fe.getAttribute('data-field');
          if (fe.getAttribute('data-kind') === 'reference') {
            var sel = fe.querySelector('.jato-select');
            var id = sel && sel.getAttribute('data-value');
            if (!id) { return; }
            pc.fields[fname] = { type: sel.getAttribute('data-target'), id: id };
          } else {
            var inp = fe.querySelector('textarea, input');
            var val = inp ? inp.value.replace(/^\s+|\s+$/g, '') : '';
            if (!val) { return; }
            pc.fields[fname] = val;
          }
        }
      }
      overlay.style.display = 'none';
      overlay.classList.remove('mode-fields');
      phaseModalMode = 'confirm';
      submitPhaseChange(pc);
    });
    // Both the footer Cancel and the header X carry data-act="cancel".
    var cancels = overlay.querySelectorAll('[data-act="cancel"]');
    for (var c = 0; c < cancels.length; c++) {
      cancels[c].addEventListener('click', function () { closePhaseModal(true); });
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) { closePhaseModal(true); }
    });
    document.addEventListener('keydown', function (e) {
      if (!phaseModalEl || phaseModalEl.style.display === 'none') { return; }
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (activeSelect) { closeSelectMenu(true); return; }
        closePhaseModal(true);
        return;
      }
      // Keep Tab / Shift+Tab inside the dialog while it is open.
      if (e.key === 'Tab' && !activeSelect) {
        var f = phaseModalEl.querySelectorAll('button:not([disabled]), input, textarea, .jato-select');
        var vis = [];
        for (var fi = 0; fi < f.length; fi++) {
          if (f[fi].offsetParent !== null) { vis.push(f[fi]); }
        }
        if (!vis.length) { return; }
        var firstEl = vis[0], lastEl = vis[vis.length - 1];
        var cur = document.activeElement;
        if (!phaseModalEl.contains(cur)) { e.preventDefault(); firstEl.focus(); }
        else if (e.shiftKey && cur === firstEl) { e.preventDefault(); lastEl.focus(); }
        else if (!e.shiftKey && cur === lastEl) { e.preventDefault(); firstEl.focus(); }
      }
    });
    return phaseModalEl;
  }

  function openPhaseModal(name) {
    ensurePhaseModal();
    phaseModalMode = 'confirm';
    phaseModalEl.classList.remove('mode-fields');
    closeSelectMenu();
    var titleEl = phaseModalEl.querySelector('.phase-modal-title');
    titleEl.textContent = i18n('modal_change', { name: name });
    var body = phaseModalEl.querySelector('.phase-modal-body');
    if (body) { body.style.display = 'none'; body.innerHTML = ''; }
    var confirmBtn = phaseModalEl.querySelector('[data-act="confirm"]');
    if (confirmBtn) {
      confirmBtn.textContent = i18n('btn_change');
      confirmBtn.disabled = false;
    }
    phaseModalEl.style.display = 'flex';
    if (confirmBtn) { confirmBtn.focus(); }
  }

  // Expand the modal into the required-field picker (Figma 3374:109195 —
  // Roboto in place of Inter). descriptors is an array of
  // { name, label, kind, target?, options? }. Reference fields render the
  // JATO value dropdown; string/memo fields render a JATO base-input. The
  // primary button stays disabled until every field has a value.
  function openRequiredFieldsModal(pc, descriptors) {
    ensurePhaseModal();
    phaseModalMode = 'fields';
    phaseModalEl.classList.add('mode-fields');
    var titleEl = phaseModalEl.querySelector('.phase-modal-title');
    titleEl.textContent = i18n('modal_fields', { name: pc.newName || '' });
    var confirmBtn = phaseModalEl.querySelector('[data-act="confirm"]');
    if (confirmBtn) { confirmBtn.textContent = i18n('btn_save'); }
    var body = phaseModalEl.querySelector('.phase-modal-body');
    body.innerHTML = '';
    body.style.display = 'flex';

    var controls = [];
    function syncConfirm() {
      var all = true;
      for (var i = 0; i < controls.length; i++) {
        if (!controls[i].getValue()) { all = false; break; }
      }
      if (confirmBtn) { confirmBtn.disabled = !all; }
    }

    for (var i = 0; i < descriptors.length; i++) {
      (function (d) {
        var field = document.createElement('div');
        field.className = 'phase-modal-field';
        field.setAttribute('data-field', d.name);
        field.setAttribute('data-kind', d.kind);
        if (d.target) { field.setAttribute('data-target', d.target); }

        var labelRow = document.createElement('div');
        labelRow.className = 'phase-modal-field-label';
        labelRow.innerHTML = '<span class="phase-modal-req">*</span>' +
          '<span class="phase-modal-label-text">' + escapeHtml(d.label) +
          '</span>';
        field.appendChild(labelRow);

        if (d.kind === 'reference') {
          var ctrl = buildSelectControl(d, pc, syncConfirm);
          field.appendChild(ctrl);
          controls.push({ getValue: function () { return ctrl.getAttribute('data-value'); } });
        } else {
          var input;
          if (d.kind === 'memo') {
            input = document.createElement('textarea');
            input.className = 'jato-input jato-textarea';
            input.rows = 3;
          } else {
            input = document.createElement('input');
            input.type = 'text';
            input.className = 'jato-input';
          }
          input.placeholder = i18n('field_enter', { label: String(d.label).toLowerCase() });
          var preVal = pc.fields && pc.fields[d.name];
          if (typeof preVal === 'string') { input.value = preVal; }
          input.addEventListener('input', syncConfirm);
          field.appendChild(input);
          controls.push({ getValue: function () { return (input.value || '').replace(/^\s+|\s+$/g, ''); } });
        }
        body.appendChild(field);
      })(descriptors[i]);
    }

    syncConfirm();
    phaseModalEl.style.display = 'flex';
    var first = body.querySelector('.jato-select, .jato-input');
    if (first) { first.focus(); }
  }

  // Build one JATO value dropdown (base-input + chevron) backed by a shared
  // floating list. Selected id is kept in data-value; the shown text is the
  // option name. onChange re-validates the modal's primary button.
  function buildSelectControl(d, pc, onChange) {
    var ctrl = document.createElement('div');
    ctrl.className = 'jato-select';
    ctrl.setAttribute('tabindex', '0');
    ctrl.setAttribute('role', 'combobox');
    ctrl.setAttribute('aria-haspopup', 'listbox');
    ctrl.setAttribute('aria-expanded', 'false');
    ctrl.setAttribute('aria-controls', 'phase-select-list');
    ctrl.setAttribute('aria-required', 'true');
    ctrl.setAttribute('aria-label', String(d.label || d.name || ''));
    ctrl.setAttribute('data-target', d.target);
    ctrl._options = d.options || [];
    ctrl._onChange = onChange;
    var preId = (pc.fields && pc.fields[d.name] && pc.fields[d.name].id) || '';
    var preName = '';
    for (var i = 0; i < ctrl._options.length; i++) {
      if (String(ctrl._options[i].id) === String(preId)) {
        preName = ctrl._options[i].name; break;
      }
    }
    ctrl.setAttribute('data-value', preId);
    ctrl.innerHTML = '<span class="jato-select-value' +
      (preId ? '' : ' is-placeholder') + '">' +
      escapeHtml(preName || i18n('select_value')) + '</span>' +
      '<span class="jato-select-chevron">' + CHEVRON_ICON_SVG + '</span>';
    ctrl.addEventListener('click', function () {
      if (ctrl === activeSelect) { closeSelectMenu(); } else { openSelectMenu(ctrl); }
    });
    ctrl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault(); openSelectMenu(ctrl);
      }
    });
    return ctrl;
  }

  // Lazily build the single floating dropdown list (search + options) on
  // document.body so it is never clipped by the modal's scroll container.
  function ensureSelectMenu() {
    if (selectMenuEl) { return selectMenuEl; }
    var menu = document.createElement('div');
    menu.id = 'phase-select-menu';
    menu.className = 'jato-select-menu';
    menu.style.display = 'none';
    menu.innerHTML =
      '<div class="jato-select-search">' +
        '<input type="text" class="jato-select-search-input" ' +
          'placeholder="' + escapeHtml(i18n('search_ph')) + '" aria-label="' + escapeHtml(i18n('search_aria')) + '" /></div>' +
      '<div class="jato-select-options" id="phase-select-list" role="listbox"></div>';
    document.body.appendChild(menu);
    selectMenuEl = menu;
    var search = menu.querySelector('.jato-select-search-input');
    search.addEventListener('input', function () { filterSelectOptions(search.value); });
    search.addEventListener('keydown', function (e) {
      var k = e.key;
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        e.preventDefault();
        moveActiveOption(k === 'ArrowDown' ? 1 : -1);
      } else if (k === 'Enter') {
        e.preventDefault();
        var act = menu.querySelector('.jato-select-option.is-active') || visibleOptions()[0];
        if (act && activeSelect) { selectChoose(activeSelect, act.getAttribute('data-id'), act.textContent); }
      }
    });
    menu.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    document.addEventListener('mousedown', function (e) {
      if (!activeSelect) { return; }
      if (activeSelect.contains(e.target)) { return; }
      closeSelectMenu();
    });
    window.addEventListener('scroll', function () {
      if (activeSelect) { closeSelectMenu(); }
    }, true);
    window.addEventListener('resize', function () {
      if (activeSelect) { closeSelectMenu(); }
    });
    return menu;
  }

  function openSelectMenu(control) {
    ensureSelectMenu();
    if (activeSelect && activeSelect !== control) { closeSelectMenu(); }
    activeSelect = control;
    var opts = control._options || [];
    var cur = control.getAttribute('data-value');
    var listEl = selectMenuEl.querySelector('.jato-select-options');
    var optHtml = '';
    for (var i = 0; i < opts.length; i++) {
      var o = opts[i];
      var selCls = (String(o.id) === String(cur)) ? ' is-selected' : '';
      optHtml += '<div class="jato-select-option' + selCls + '" role="option" ' +
        'id="phase-opt-' + i + '" aria-selected="' + (selCls ? 'true' : 'false') + '" ' +
        'data-id="' + escapeHtml(String(o.id)) + '">' +
        escapeHtml(o.name) + '</div>';
    }
    listEl.innerHTML = optHtml || '<div class="jato-select-empty">' + escapeHtml(i18n('no_values')) + '</div>';
    var optionEls = listEl.querySelectorAll('.jato-select-option');
    for (var k = 0; k < optionEls.length; k++) {
      optionEls[k].addEventListener('mousedown', function (e) {
        e.preventDefault();
        selectChoose(control, this.getAttribute('data-id'), this.textContent);
      });
    }
    var search = selectMenuEl.querySelector('.jato-select-search-input');
    search.value = '';
    positionSelectMenu(control);
    control.classList.add('is-open');
    control.setAttribute('aria-expanded', 'true');
    var first = search;
    setTimeout(function () { if (activeSelect === control) { first.focus(); } }, 0);
  }

  function positionSelectMenu(control) {
    var r = control.getBoundingClientRect();
    var menu = selectMenuEl;
    menu.style.position = 'fixed';
    menu.style.width = Math.round(r.width) + 'px';
    menu.style.left = Math.round(r.left) + 'px';
    menu.style.visibility = 'hidden';
    menu.style.display = 'block';
    menu.style.top = '0px';
    var mh = menu.offsetHeight;
    var below = window.innerHeight - r.bottom;
    if (below < mh + 4 && r.top > below) {
      menu.style.top = Math.round(r.top - mh - 2) + 'px';
    } else {
      menu.style.top = Math.round(r.bottom + 2) + 'px';
    }
    menu.style.visibility = '';
  }

  function visibleOptions() {
    var out = [], els = selectMenuEl ? selectMenuEl.querySelectorAll('.jato-select-option') : [];
    for (var i = 0; i < els.length; i++) {
      if (els[i].style.display !== 'none') { out.push(els[i]); }
    }
    return out;
  }

  // Arrow-key highlight inside the open list (aria-activedescendant on the search box).
  function moveActiveOption(step) {
    var opts = visibleOptions();
    if (!opts.length) { return; }
    var idx = -1;
    for (var i = 0; i < opts.length; i++) {
      if (opts[i].classList.contains('is-active')) { idx = i; opts[i].classList.remove('is-active'); }
    }
    idx = idx + step;
    if (idx < 0) { idx = opts.length - 1; }
    if (idx >= opts.length) { idx = 0; }
    opts[idx].classList.add('is-active');
    if (opts[idx].scrollIntoView) { opts[idx].scrollIntoView(false); }
    selectMenuEl.querySelector('.jato-select-search-input').setAttribute('aria-activedescendant', opts[idx].id);
  }

  function filterSelectOptions(q) {
    if (!selectMenuEl) { return; }
    q = (q || '').toLowerCase();
    var els = selectMenuEl.querySelectorAll('.jato-select-option');
    for (var i = 0; i < els.length; i++) {
      els[i].classList.remove('is-active');
      els[i].style.display =
        (els[i].textContent.toLowerCase().indexOf(q) >= 0) ? 'block' : 'none';
    }
    selectMenuEl.querySelector('.jato-select-search-input').removeAttribute('aria-activedescendant');
  }

  function selectChoose(control, id, name) {
    control.setAttribute('data-value', id);
    var valEl = control.querySelector('.jato-select-value');
    valEl.textContent = name;
    valEl.className = 'jato-select-value';
    closeSelectMenu(true);
    if (control._onChange) { control._onChange(); }
  }

  function closeSelectMenu(returnFocus) {
    var was = activeSelect;
    if (selectMenuEl) { selectMenuEl.style.display = 'none'; }
    if (activeSelect) {
      activeSelect.classList.remove('is-open');
      activeSelect.setAttribute('aria-expanded', 'false');
    }
    activeSelect = null;
    if (returnFocus === true && was) { try { was.focus(); } catch (e) { /* ignore */ } }
  }

  function closePhaseModal(revert) {
    closeSelectMenu();
    if (phaseModalEl) {
      phaseModalEl.style.display = 'none';
      phaseModalEl.classList.remove('mode-fields');
    }
    phaseModalMode = 'confirm';
    if (revert && pendingPhaseChange && pendingPhaseChange.saved) {
      var s = pendingPhaseChange.saved;
      // Only revert if the saved chips are still in the live diagram. In the
      // field-picker flow the diagram was re-rendered, so the real current
      // phase is already shown and no manual revert is needed.
      if (s[0] && s[0].chip && document.body.contains(s[0].chip)) {
        for (var i = 0; i < s.length; i++) {
          applyChipStyle(s[i].chip, s[i].rFill, s[i].rStroke, s[i].rSW, s[i].tFill, s[i].tFW);
        }
      }
    }
    var focusId = (revert && pendingPhaseChange) ? pendingPhaseChange.newId : null;
    pendingPhaseChange = null;
    var wfc = document.querySelector('.workflow-container');
    if (focusId && wfc) {
      var fc = wfc.querySelector('.chip-hit[data-id="' + String(focusId).replace(/"/g, '') + '"]');
      if (fc) { try { fc.focus(); } catch (eF) { /* ignore */ } }
    }
  }

  function setupTooltips() {
    // Feature flag: expose the click-to-view-incoming-transitions option on
    // muted/not-reachable phases. Disabled per request — the underlying
    // pin/explore code is kept intact; flip to true to re-enable.
    var ALLOW_INCOMING_EXPLORE = false;

    // The tooltip lives on document.body — NOT inside .panel-body. The
    // panel uses `.fade-in` whose keyframes set `transform: translateY()`
    // with fill-mode `both`, so the settled element keeps a non-none
    // transform. A transformed ancestor becomes the containing block for
    // `position: fixed`, which would offset the tooltip by the panel's
    // position. Anchoring it to <body> keeps `fixed` viewport-relative so
    // the getBoundingClientRect()-based coordinates land exactly.
    var tip = document.getElementById('phase-tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'phase-tip';
      tip.className = 'phase-tooltip';
      tip.setAttribute('role', 'tooltip');
    }
    if (tip.parentNode !== document.body) { document.body.appendChild(tip); }
    var chips = document.querySelectorAll('.chip-hit');
    if (!chips.length) { return; }

    var container = document.querySelector('.workflow-container');
    var SVGNS = 'http://www.w3.org/2000/svg';

    // Direct predecessors: phases with a transition INTO targetId.
    function incomingSources(targetId) {
      var d = lastData;
      if (!d || !targetId) { return []; }
      var trs = d.allTransitions || [];
      var seen = {}, out = [];
      for (var i = 0; i < trs.length; i++) {
        var t = trs[i] || {};
        if (t.to === targetId && t.from && t.from !== targetId && !seen[t.from]) {
          seen[t.from] = 1; out.push(t.from);
        }
      }
      return out;
    }
    function clearHoverEdges() {
      if (!container) { return; }
      var svg = container.querySelector('svg');
      if (!svg) { return; }
      var g = svg.querySelector('.hover-edges');
      if (g) { g.parentNode.removeChild(g); }
    }
    // Inject the precomputed incoming-transition markup for targetId. These
    // paths are routed by the SAME engine as the base diagram, so they read
    // as regular transitions; the mute layer keeps only them + the hovered
    // and source phases visible.
    function drawIncomingEdges(targetId) {
      if (!container) { return; }
      var svg = container.querySelector('svg');
      if (!svg) { return; }
      clearHoverEdges();
      var markup = (lastHoverEdges && lastHoverEdges[targetId]) || '';
      if (!markup) { return; }
      var g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('class', 'hover-edges');
      setMarkup(g, markup, SVGNS);
      // Insert behind the chips (right after the main <defs>).
      svg.insertBefore(g, svg.childNodes[1] || null);
    }
    function clearFocus() {
      clearHoverEdges();
      if (!container) { return; }
      container.classList.remove('wf-focus');
      var on = container.querySelectorAll('.chip-hit.on-path');
      for (var i = 0; i < on.length; i++) { on[i].classList.remove('on-path'); }
    }
    function applyFocus(ids) {
      if (!container) { return; }
      var setm = {};
      for (var i = 0; i < ids.length; i++) { setm[ids[i]] = 1; }
      var all = container.querySelectorAll('.chip-hit');
      for (var j = 0; j < all.length; j++) {
        if (setm[all[j].getAttribute('data-id')]) { all[j].classList.add('on-path'); }
      }
      container.classList.add('wf-focus');
    }

    // Total offset between the chip EDGE and the bubble box:
    //   POINTER_H (7px triangle) + GAP (2px breathing room) = 9px
    // The pointer TIP ends up exactly GAP px from the chip's top/bottom
    // edge, so the bubble opens just outside the chip and never hides it.
    var POINTER_H = 7;
    var GAP       = 2;
    var OFFSET    = POINTER_H + GAP;

    function showTip(chip) {
      // Explorable phases (those with incoming transitions) show the name plus
      // a click hint; the rest show the name plus the admin-configured
      // description. In the DEFAULT view only non-reachable (muted) phases are
      // clickable; once a phase is pinned, any explorable phase can be drilled
      // into — so only advertise the hint when the click actually applies.
      var name  = chip.getAttribute('data-name') || '';
      var id    = chip.getAttribute('data-id');
      var explorable = chip.classList && chip.classList.contains('is-explorable');
      var muted = chip.classList && chip.classList.contains('chip-muted');
      var clickableNow = ALLOW_INCOMING_EXPLORE && explorable && (pinnedId !== null || muted);
      var tipHtml;
      if (clickableNow) {
        // While pinned, the chip is already open — just label it; otherwise
        // invite the click that reveals its incoming transitions.
        tipHtml = '';
        if (name) { tipHtml += '<div class="phase-tip-name">' + escapeHtml(name) + '</div>'; }
        if (pinnedId !== id) {
          tipHtml += '<div class="phase-tip-desc">Click to view incoming transitions to this phase</div>';
        }
        if (!tipHtml) { return; }
      } else {
        var desc = stripHtml(chip.getAttribute('data-desc'));
        if (!name && !desc) { return; }
        tipHtml = '';
        if (name) { tipHtml += '<div class="phase-tip-name">' + escapeHtml(name) + '</div>'; }
        if (desc && desc !== name) { tipHtml += '<div class="phase-tip-desc">' + escapeHtml(desc) + '</div>'; }
      }
      tip.innerHTML = tipHtml;
      tip.classList.remove('below');
      tip.style.removeProperty('--pointer-x');

      // Show off-screen, with NO transform involved, so the measured
      // width/height are the bubble's actual box dimensions and aren't
      // confused by any inherited CSS translateY.
      tip.style.left = '-9999px';
      tip.style.top  = '-9999px';
      tip.classList.add('show');
      var tipR  = tip.getBoundingClientRect();
      var chipR = chip.getBoundingClientRect();

      // Need room above for: bubble height + pointer + gap + a small
      // viewport margin. If not, flip below.
      var below = chipR.top < tipR.height + OFFSET + 4;

      // Compute the EXACT pixel top for the bubble. The pointer tip sits
      // GAP px outside the chip's top (or bottom) EDGE so the chip stays
      // fully visible; the pointer is horizontally centered on the chip.
      var top;
      if (below) {
        top = chipR.bottom + OFFSET;
      } else {
        top = chipR.top - tipR.height - OFFSET;
      }

      // Horizontal: bubble centered on chip, then clamped to viewport.
      // Snap the chip center to a whole pixel so the bubble and pointer
      // share the SAME integer reference — otherwise independent rounding
      // of the bubble left vs the pointer offset drifts them ~1px apart.
      var chipCenterX = Math.round(chipR.left + chipR.width / 2);
      var left        = Math.round(chipCenterX - tipR.width / 2);
      if (left < 6)                                  { left = 6; }
      if (left + tipR.width > window.innerWidth - 6) {
        left = Math.round(window.innerWidth - tipR.width - 6);
      }

      tip.style.left = left + 'px';
      tip.style.top  = Math.round(top) + 'px';
      tip.classList.toggle('below', below);

      // Pointer (::after) stays under the CHIP center, even when the
      // bubble got clamped sideways. --pointer-x is the X offset (px)
      // within the bubble's local box; computed from the SAME integer
      // left + chipCenterX so it lands exactly on the chip center.
      var pointerXInTip = chipCenterX - left;
      if (pointerXInTip < 12)              { pointerXInTip = 12; }
      if (pointerXInTip > tipR.width - 12) { pointerXInTip = tipR.width - 12; }
      tip.style.setProperty('--pointer-x', pointerXInTip + 'px');
    }
    function hideTip() { tip.classList.remove('show'); }

    // Pinned incoming-transitions view. Clicking a muted phase masks the whole
    // workflow (fades everything) and reveals that phase + its incoming phases
    // and transitions, with a "Back to transitions from current phase" bar to
    // dismiss. Clicking the same phase again, the back bar, or empty diagram
    // space returns to the default view.
    var panelBody = document.querySelector('.panel-body');
    var backBar   = document.querySelector('.wf-back');
    var pinnedId  = null;
    function unpin() {
      pinnedId = null;
      clearFocus();
      var pins = container ? container.querySelectorAll('.chip-hit.is-pinned') : [];
      for (var pi = 0; pi < pins.length; pi++) {
        pins[pi].classList.remove('is-pinned');
      }
      if (panelBody) { panelBody.classList.remove('wf-pinned'); }
    }
    function pinTo(chip) {
      var id = chip.getAttribute('data-id');
      if (pinnedId === id) { unpin(); return; }
      unpin();
      pinnedId = id;
      chip.classList.add('is-pinned');
      applyFocus([id].concat(incomingSources(id)));
      drawIncomingEdges(id);
      if (panelBody) { panelBody.classList.add('wf-pinned'); }
    }

    // Shared activation used by both mouse click and keyboard Enter/Space.
    // Returns true when the phase actually opened its incoming view.
    function activate(chip) {
      if (!ALLOW_INCOMING_EXPLORE) { return false; }
      var muted = chip.classList.contains('chip-muted');
      if (pinnedId === null && !muted) { return false; }
      pinTo(chip);
      showTip(chip);
      return true;
    }

    // Geometric center of a chip, read from its rendered <rect>.
    function chipCenter(el) {
      var r = el.querySelector('rect');
      if (!r) { return { cx: 0, cy: 0 }; }
      var x = parseFloat(r.getAttribute('x')) || 0;
      var y = parseFloat(r.getAttribute('y')) || 0;
      var w = parseFloat(r.getAttribute('width')) || 0;
      var h = parseFloat(r.getAttribute('height')) || 0;
      return { cx: x + w / 2, cy: y + h / 2 };
    }

    // Arrow-key navigation: move focus to the nearest chip in the pressed
    // direction, weighting cross-axis drift so movement stays intuitive.
    function moveFocus(current, dir) {
      var cur = chipCenter(current);
      var best = null, bestScore = Infinity;
      for (var m = 0; m < chips.length; m++) {
        var c = chips[m];
        if (c === current) { continue; }
        var cc = chipCenter(c);
        var dx = cc.cx - cur.cx, dy = cc.cy - cur.cy;
        var primary, cross;
        if (dir === 'right') { if (dx <= 1) { continue; } primary = dx; cross = Math.abs(dy); }
        else if (dir === 'left') { if (dx >= -1) { continue; } primary = -dx; cross = Math.abs(dy); }
        else if (dir === 'down') { if (dy <= 1) { continue; } primary = dy; cross = Math.abs(dx); }
        else { if (dy >= -1) { continue; } primary = -dy; cross = Math.abs(dx); }
        var score = primary + cross * 2;
        if (score < bestScore) { bestScore = score; best = c; }
      }
      if (best) { best.focus(); }
    }

    for (var i = 0; i < chips.length; i++) {
      (function (chip) {
        // Any phase with at least one incoming transition is "explorable":
        // clicking it pins that phase's incoming-transitions view. This makes
        // exploration chainable — from Deferred you can click Planned (one of
        // its sources) to see Planned's incoming phases, and so on, walking the
        // graph backwards until you press Back or click empty space.
        var explorable = incomingSources(chip.getAttribute('data-id')).length > 0;
        if (ALLOW_INCOMING_EXPLORE && explorable) { chip.classList.add('is-explorable'); }
        chip.addEventListener('mouseenter', function () { showTip(chip); });
        chip.addEventListener('mouseleave', hideTip);
        chip.addEventListener('focus',      function () { showTip(chip); });
        chip.addEventListener('blur',       hideTip);
        // Keyboard: arrows move focus spatially between phases; Enter/Space
        // activates an explorable phase (same as a click).
        chip.addEventListener('keydown', function (e) {
          var k = e.key;
          if (k === 'Enter' || k === ' ' || k === 'Spacebar') {
            if (chip.classList.contains('is-selectable')) { e.preventDefault(); startPhaseChange(chip); return; }
            if (ALLOW_INCOMING_EXPLORE && explorable) { e.preventDefault(); activate(chip); }
            return;
          }
          var dir = (k === 'ArrowRight') ? 'right'
                  : (k === 'ArrowLeft')  ? 'left'
                  : (k === 'ArrowUp')    ? 'up'
                  : (k === 'ArrowDown')  ? 'down' : null;
          if (dir) { e.preventDefault(); moveFocus(chip, dir); }
        });
        if (explorable) {
          chip.addEventListener('click', function (e) {
            // Default view: only non-reachable (muted) phases open their
            // incoming view. Once a phase is pinned, any explorable phase can
            // be drilled into to walk further back through the graph.
            if (ALLOW_INCOMING_EXPLORE && activate(chip)) { e.stopPropagation(); }
          });
        }

        // ── Allowed (reachable) phase → click to change phase ──────────
        // Reachable phases are clickable with a hover affordance. Clicking
        // optimistically restyles the chosen chip as current (no re-layout),
        // demotes the old current chip, and opens the confirmation dialog.
        // Skipped entirely when the phase is read-only (business-rule
        // locked): no selectable/hover state, no click.
        if (ALLOW_PHASE_CHANGE && !(lastData && lastData.phaseReadOnly) &&
            chip.getAttribute('data-state') === 'reachable') {
          chip.classList.add('is-selectable');
          chip.addEventListener('click', function (e) {
            e.stopPropagation();
            startPhaseChange(chip);
          });
        }
      })(chips[i]);
    }

    function startPhaseChange(chip) {
      if (pendingPhaseChange || savingPhaseChange) { return; }
      var newId   = chip.getAttribute('data-id');
      var newName = chip.getAttribute('data-name');
      var curChip = container.querySelector('.chip-hit[data-state="current"]');
      var saved = [readChipStyle(chip)];
      if (curChip) { saved.push(readChipStyle(curChip)); }
      // Promote the clicked chip to the current look (Figma 3389:109316).
      applyChipStyle(chip, '#c7e3ff', '#3382ff', '1.5', '#313233', '600');
      // Demote the previous current chip to the neutral available look.
      if (curChip) { applyChipStyle(curChip, '#ffffff', '#cad1db', '1', '#313233', '400'); }
      pendingPhaseChange = { newId: newId, newName: newName, saved: saved };
      hideTip();
      openPhaseModal(newName);
      prepareNativeEntity();
    }

    if (restoreFocusId) {
      var rf = container && container.querySelector('.chip-hit[data-id="' + restoreFocusId.replace(/"/g, '') + '"]');
      restoreFocusId = null;
      if (rf) { try { rf.focus(); } catch (eF) { /* ignore */ } }
    }

    // The back bar dismisses the pinned view.
    if (backBar) {
      backBar.addEventListener('click', function (e) {
        e.stopPropagation();
        unpin();
        hideTip();
      });
    }

    // Clicking empty diagram space clears the pin.
    if (container) {
      container.addEventListener('click', function () {
        if (pinnedId) { unpin(); }
      });
    }
  }

  // ── Cached data so we can re-render on container resize without
  //    re-fetching from the network. ─────────────────────────────────────
  var lastData = null;
  // Per-phase INCOMING transition markup (SVG strings), precomputed in
  // renderWorkflowSVG and injected on hover of a muted phase.
  var lastHoverEdges = null;
  // Always render the full workflow (the mode toggle was removed).
  var viewMode = 'all';

  function measureAvailableW() {
    var container = document.querySelector('.workflow-container');
    if (container && container.clientWidth > 0) {
      return container.clientWidth;
    }
    // While loading, the diagram is display:none. Measure an empty CSS layout
    // instead of guessing the rail width: container queries change that width.
    var sidebar = document.querySelector('.core-sdp-sidebar');
    var probe = document.createElement('div');
    probe.className = 'workflow-area';
    probe.style.cssText = 'height:0;margin:0;visibility:hidden;overflow:hidden';
    var rail = document.createElement('div');
    rail.className = 'meta-bar';
    container = document.createElement('div');
    container.className = 'workflow-container';
    probe.appendChild(rail);
    probe.appendChild(container);
    sidebar.appendChild(probe);
    var width = container.clientWidth;
    sidebar.removeChild(probe);
    return width;
  }

  // Resolve the data to render for the active view mode. The LAYOUT is
  // always computed from the full workflow so every phase keeps the exact
  // same coordinates in both modes. 'allowed' mode does NOT re-layout — it
  // only restricts which nodes are rendered:
  //   • the current phase,
  //   • its direct target phases (reachable),
  //   • its blocked direct targets (shown disabled for awareness),
  //   • the primary/recommended path (added in renderFromCache once the
  //     layout — and thus the spine — is known), for orientation.
  // Everything else is hidden and the empty rows collapsed.
  function effectiveData() {
    var d = lastData;
    var curId = (d.item && d.item.phase && d.item.phase.id) ? d.item.phase.id : '';
    var base = {
      transitions: d.allTransitions, phaseMeta: d.phaseMeta, metaLadder: d.metaLadder,
      visibleEdges: d.visibleEdges, reachable: d.reachable, curId: curId
    };
    if (viewMode !== 'allowed') {
      base.blocked = d.blocked;
      base.allowedSet = null;
      return base;
    }
    var allowed = {};
    if (curId) { allowed[curId] = 1; }
    Object.keys(d.reachable || {}).forEach(function (id) { allowed[id] = 1; });
    Object.keys(d.blocked || {}).forEach(function (id) { allowed[id] = 1; });
    base.blocked = d.blocked;
    base.allowedSet = allowed;
    return base;
  }

  // Restrict a layout to the given id set for 'allowed' view mode. Columns
  // and relative row order are preserved (so phases keep their horizontal
  // position and ordering), but empty rows left by hidden phases are
  // collapsed so no vertical gap remains. The meta rail is rebuilt from the
  // visible, compacted rows.
  function filterLayoutToSet(layout, allowedSet) {
    if (!allowedSet) { return layout; }

    var fp = {};
    Object.keys(layout.positions).forEach(function (id) {
      if (allowedSet[id]) { fp[id] = layout.positions[id]; }
    });

    // Map each occupied row to a gap-free index, then re-project pixels.
    var occ = {};
    Object.keys(fp).forEach(function (id) {
      occ[Math.round((fp[id].y - PAD_TOP) / ROW_H)] = 1;
    });
    var occRows = Object.keys(occ).map(function (r) { return parseInt(r, 10); })
      .sort(function (a, b) { return a - b; });
    var rowMap = {};
    for (var i = 0; i < occRows.length; i++) { rowMap[occRows[i]] = i; }

    var positions = {};
    Object.keys(fp).forEach(function (id) {
      var p  = fp[id];
      var nr = rowMap[Math.round((p.y - PAD_TOP) / ROW_H)];
      positions[id] = { x: p.x, y: PAD_TOP + nr * ROW_H, col: p.col, metaId: p.metaId, kind: p.kind };
    });

    // Rebuild the rail: one band per metaId that still has a visible phase,
    // spanning its members' compacted rows.
    var nameOf = {};
    (layout.metaYPositions || []).forEach(function (m) { nameOf[m.metaId] = m.name; });
    var byMeta = {};
    Object.keys(positions).forEach(function (id) {
      var mid = positions[id].metaId;
      if (!mid) { return; }
      var row = Math.round((positions[id].y - PAD_TOP) / ROW_H);
      if (!byMeta[mid]) { byMeta[mid] = { top: row, bot: row }; }
      if (row < byMeta[mid].top) { byMeta[mid].top = row; }
      if (row > byMeta[mid].bot) { byMeta[mid].bot = row; }
    });
    var metaYPositions = Object.keys(byMeta).map(function (mid) {
      return {
        metaId: mid,
        name:   nameOf[mid] || mid,
        y:      PAD_TOP + byMeta[mid].top * ROW_H,
        topY:   PAD_TOP + byMeta[mid].top * ROW_H,
        botY:   PAD_TOP + byMeta[mid].bot * ROW_H
      };
    }).sort(function (a, b) { return a.y - b.y; });

    var out = {};
    Object.keys(layout).forEach(function (k) { out[k] = layout[k]; });
    out.positions = positions;
    out.metaYPositions = metaYPositions;
    return out;
  }

  function renderFromCache() {
    if (!lastData) { return; }

    // Entities with no phase workflow (unsupported types, or no phase set)
    // get a dedicated empty state instead of a blank diagram.
    if (!lastData.nodeCount) { showContent(renderNoWorkflow(lastData.item)); return; }

    var eff = effectiveData();
    var measureW = measureAvailableW();
    if (measureW < 80) { measureW = 80; }

    // Probe layout with NW_MAX_ABS to discover maxCol, then resolve the true
    // chip width for the actual available width: chips grow up to idealNW
    // (the longest label's width) when there's room, and shrink toward
    // NW_MIN_ABS when tight. COL_GAP is constant, so no need to reset it.
    NW = NW_MAX_ABS;
    var probe  = layoutPhases(lastData.subtype, eff.transitions, eff.phaseMeta, lastData.phaseNames, eff.curId, null, eff.metaLadder);
    var idealW = idealNW(lastData.phaseNames);
    NW         = resolveNW(measureW, probe.maxCol, idealW);
    var layout = layoutPhases(lastData.subtype, eff.transitions, eff.phaseMeta, lastData.phaseNames, eff.curId, null, eff.metaLadder);
    // 'Available now' also keeps the primary/recommended path visible for
    // orientation — add its nodes to the visible set before filtering.
    if (eff.allowedSet && layout.spine) {
      for (var si = 0; si < layout.spine.length; si++) { eff.allowedSet[layout.spine[si]] = 1; }
    }
    layout = filterLayoutToSet(layout, eff.allowedSet);

    showContent(renderPanel(
      lastData.item, eff.visibleEdges, eff.reachable,
      lastData.phaseNames, eff.phaseMeta, layout, eff.blocked
    ));
    setupTooltips();
    attachResizeObserver();
  }

  // ── Main load ─────────────────────────────────────────────────────────
  var _loadPromise = null;
  var _loadEntityId = '';
  var _loadAgain = false;
  function load(force) {
    syncPanelTitle();
    var id = getCurrentEntityId();
    if (_loadPromise) {
      if (force || id !== _loadEntityId) { _loadAgain = true; }
      return _loadPromise;
    }
    if (!id) { showContent(renderEmpty()); return Promise.resolve(); }

    var entityTypeHint = getHashParam('entity_type') || getQueryParam('entity_type') || '';
    // Stash so the polling timer can re-fetch with the same hint
    window.__lastEntityTypeHint = entityTypeHint;
    showLoading();
    _loadEntityId = id;
    var request = fetchEntity(id, entityTypeHint).then(function (item) {
      // Resolve subtype with a sensible fallback chain:
      //   1. item.subtype (e.g. "defect", "story", "requirement_document")
      //   2. URL entity_type token (when the API doesn't echo subtype,
      //      which is the case for /requirement_documents)
      //   3. '' when neither is known (block-rule / phase lookups degrade
      //      gracefully rather than assuming a hardcoded subtype)
      var subtype = item.subtype || entityTypeHint || '';
      var phaseId = item.phase && item.phase.id ? item.phase.id : '';

      return Promise.all([
        fetchPhases(subtype),
        fetchMetaphases(),
        fetchBlockedTargetsForEntity(id, (item.subtype || entityTypeHint || ''), phaseId, item.type),
        fetchEntityLabels(),
        fetchPhaseReadOnlyForEntity(id, (item.subtype || entityTypeHint || ''), phaseId, item.type)
      ]).then(function (res) {
        var phaseMetaAll  = res[0] || {};
        var allMetaphases = res[1] || {};
        var blockedTargets = res[2] || null;  // null = no Block-Transition rules applied
        var phaseReadOnly  = res[4] === true;  // true = a Make-Phase-Read-Only rule applies

        // Seed the transition BFS from the current phase AND every phase in
        // the same workflow family (logical_name "phase.<subtype>."). This
        // keeps the ENTIRE workflow visible even when the current phase is
        // deprecated/deleted and disconnected from the live transition graph
        // — BFS from that orphaned phase alone would collapse the diagram to
        // just the deprecated phase. Start-independent: a no-op for healthy
        // workflows (family phases already lie in the current component).
        var _seeds = {};
        if (phaseId) { _seeds[phaseId] = 1; }
        var _fam = 'phase.' + subtype + '.';
        Object.keys(phaseMetaAll).forEach(function (pid) {
          var lg = phaseMetaAll[pid].logical || '';
          if (subtype && lg.indexOf(_fam) === 0) { _seeds[pid] = 1; }
        });

        return fetchAllTransitions(subtype, Object.keys(_seeds)).then(function (allData) {

        // ── Node set = the FULL workflow definition ──────────────────
        // The transition closure (connected component reached from the
        // current phase by the both-direction BFS) IS this entity's
        // workflow — Core SDP transitions never cross workflows, so the
        // closure is already correctly scoped without dropping the
        // workflow's own custom phases (which carry opaque IDs that no
        // logical_name prefix could match).
        //
        // EVERY phase in that closure becomes a node, plus the current
        // phase. This is INDEPENDENT of reachability: all workflow
        // phases are always rendered. currentPhase only drives node
        // styling and which transition arrows are drawn (below).
        var closureTransitions = (allData && allData.transitions) ? allData.transitions : [];
        var bfsNames           = (allData && allData.phaseNames) ? allData.phaseNames : {};

        var nodeIds = {};
        for (var n = 0; n < closureTransitions.length; n++) {
          if (closureTransitions[n].from) { nodeIds[closureTransitions[n].from] = 1; }
          if (closureTransitions[n].to)   { nodeIds[closureTransitions[n].to]   = 1; }
        }
        if (phaseId) { nodeIds[phaseId] = 1; }

        // phaseMeta restricted to the workflow's OWN phases. The
        // workspace /phases call returns every phase in the workspace,
        // so we pick out only those present in the closure — this is
        // what keeps foreign workflows out, NOT a name-prefix filter.
        var phaseMeta = {};
        Object.keys(nodeIds).forEach(function (id) {
          if (phaseMetaAll[id]) { phaseMeta[id] = phaseMetaAll[id]; }
        });

        // Names: prefer phaseMeta, fall back to BFS transition names so
        // custom phases without /phases metadata still get a label.
        var phaseNames = {};
        Object.keys(bfsNames).forEach(function (k) {
          if (nodeIds[k]) { phaseNames[k] = bfsNames[k]; }
        });
        Object.keys(phaseMeta).forEach(function (k) {
          if (phaseMeta[k].name) { phaseNames[k] = phaseMeta[k].name; }
        });

        // The full closure is the edge set used for both layout (static
        // spine detection) and arrow rendering.
        var allTransitions = closureTransitions;

        // Layer 2: direct outgoing edges + node-state reachability.
        // blockedTargets is non-null only when Block-Transition business
        // rules disable one or more outgoing transitions for THIS item.
        // Those targets render as disabled chips with no arrow; null =
        // every outgoing workflow edge is available.
        var visibleGraph = buildVisibleGraph(
          allTransitions,
          phaseId,
          Object.keys(nodeIds),
          blockedTargets,
          phaseMeta
        );
        var reachable = visibleGraph.outgoingTargets;

        // Full meta-phase ladder for the progress rail (includes stages
        // with no phase in this workflow, e.g. "In Delivery").
        var metaLadder = buildMetaLadder(allMetaphases, phaseMeta, phaseId);

        lastData = {
          item:           item,
          subtype:        subtype,
          nodeCount:      Object.keys(nodeIds).length,
          allTransitions: allTransitions,
          visibleEdges:   visibleGraph.visibleEdges,
          reachable:      reachable,
          blocked:        visibleGraph.blocked,
          phaseReadOnly:  phaseReadOnly,
          phaseNames:     phaseNames,
          phaseMeta:      phaseMeta,
          metaLadder:     metaLadder
        };

        renderFromCache();
        });
      });
    }).catch(function (err) {
      showError(i18n('err_load', { msg: plainMessage(err) || i18n('err_unknown') }));
    });
    _loadPromise = request.then(function () {
      _loadPromise = null;
      _loadEntityId = '';
      if (_loadAgain) {
        _loadAgain = false;
        load(true);
      }
    });
    return _loadPromise;
  }

  // ── Resize handling: ResizeObserver on the sidebar element.
  //    window.resize doesn't fire reliably when Core SDP resizes the
  //    iframe via drag handle; observing the actual container does. ──
  var resizeTimer = null;
  var resizeObs   = null;
  var lastObsW    = 0;
  function attachResizeObserver() {
    if (resizeObs) { return; }
    if (typeof ResizeObserver === 'undefined') { return; }
    var sidebar = document.querySelector('.core-sdp-sidebar') || document.body;
    if (!sidebar) { return; }
    lastObsW = sidebar.clientWidth;
    resizeObs = new ResizeObserver(function () {
      var w = sidebar.clientWidth;
      if (Math.abs(w - lastObsW) < 4) { return; }
      lastObsW = w;
      if (resizeTimer) { clearTimeout(resizeTimer); }
      resizeTimer = setTimeout(function () {
        // A reload or phase save in flight renders at the current width when
        // it finishes; re-rendering now would swap the skeleton for stale data.
        if (lastData && !savingPhaseChange && !_loadPromise) { renderFromCache(); }
      }, 90);
    });
    resizeObs.observe(sidebar);
  }

  // ── Auto-refresh on external phase change ────────────────────────────
  // The user can change an entity's phase from the entity header / list
  // dropdown — those happen OUTSIDE this iframe, so we don't get a
  // direct event. Poll the entity every 3 s and, if the phase id has
  // changed, fully reload (so transitions/reachable/highlight all
  // update together). The poll skips while a reload or this panel's own
  // phase save is running: those already end with one fresh render.
  var POLL_MS = 3000;
  var pollTimer = null;
  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }
  function pollTick() {
    syncPanelTitle();
    if (document.hidden) { return; }
    if (savingPhaseChange || _loadPromise) { return; }
    if (!lastData || !lastData.item || !lastData.item.id) { return; }
    var id   = lastData.item.id;
    var hint = window.__lastEntityTypeHint || '';
    var seq  = phaseSaveSeq;
    fetchEntity(id, hint).then(function (fresh) {
      if (savingPhaseChange || _loadPromise || seq !== phaseSaveSeq) { return; }
      var newP = fresh.phase && fresh.phase.id ? fresh.phase.id : '';
      var oldP = lastData.item.phase && lastData.item.phase.id ? lastData.item.phase.id : '';
      if (newP && newP !== oldP) { load(true); }
    }).catch(function (err) {
      // Session ended or access removed: stop polling instead of retrying forever.
      if (err && /HTTP (401|403)/.test(String(err.message))) { stopPolling(); }
    });
  }
  function startPolling() {
    if (!pollTimer && !document.hidden) { pollTimer = setInterval(pollTick, POLL_MS); }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { stopPolling(); } else { startPolling(); pollTick(); }
  });
  window.addEventListener('pagehide', stopPolling);
  startPolling();

  // ── Hash reactivity (Core SDP swaps entity_ids on selection change) ────
  window.onhashchange = load;
  document.addEventListener('DOMContentLoaded', load);

}());
