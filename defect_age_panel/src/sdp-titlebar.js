/* Core SDP item title bar: item title + Version button (reads version.json) + Open-in-new-tab icon.
   ES5, no innerHTML, no logging. Load BEFORE the item script so the launch query is captured intact.
   Config (optional, set before this script): window.SDP_TITLEBAR = { title: 'Name', newTab: true|false, mount: 'element-id' } */
(function () {
    'use strict';
    var cfg = window.SDP_TITLEBAR || {};
    var TITLE = cfg.title || document.title || 'Core SDP';
    var LAUNCH_SEARCH = window.location.search;
    var NS = 'http://www.w3.org/2000/svg';
    var versionInfo = null;
    var versionState = 'idle';

    function cleanText(v, max) {
        return String(v === undefined || v === null ? '' : v).replace(new RegExp('[\\u0000-\\u001f\\u007f]', 'g'), ' ').substring(0, max);
    }

    function isEmbedded() {
        try { return window.self !== window.top; } catch (e) { return true; }
    }

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) { n.className = cls; }
        if (text !== undefined) { n.textContent = text; }
        return n;
    }

    function svgIcon(paths) {
        var s = document.createElementNS(NS, 'svg'), i, p;
        s.setAttribute('class', 'sdp-tb-icon');
        s.setAttribute('viewBox', '0 0 16 16');
        s.setAttribute('aria-hidden', 'true');
        s.setAttribute('focusable', 'false');
        for (i = 0; i < paths.length; i++) {
            p = document.createElementNS(NS, paths[i].t || 'path');
            if (paths[i].d) { p.setAttribute('d', paths[i].d); }
            if (paths[i].cx !== undefined) { p.setAttribute('cx', paths[i].cx); p.setAttribute('cy', paths[i].cy); p.setAttribute('r', paths[i].r); }
            s.appendChild(p);
        }
        return s;
    }

    function iconBtn(id, label, icon) {
        var b = el('button', 'sdp-tb-btn');
        b.type = 'button';
        b.id = id;
        b.title = label;
        b.setAttribute('aria-label', label);
        b.appendChild(icon);
        return b;
    }

    function loadVersion(done) {
        if (versionState === 'ok' || versionState === 'failed') { done(); return; }
        var vHeaders = {};
        try {
            var xt = new URLSearchParams(LAUNCH_SEARCH).get('xsrf_token');
            if (xt) { vHeaders['XSRF-HEADER'] = xt; }
        } catch (e) { /* no token available */ }
        fetch('version.json', { cache: 'no-store', credentials: 'same-origin', headers: vHeaders })
            .then(function (r) { if (!r.ok) { throw new Error('http'); } return r.json(); })
            .then(function (d) {
                if (d && d.version && d.buildDate) {
                    versionInfo = { name: cleanText(d.name || TITLE, 120), version: cleanText(d.version, 60), buildDate: cleanText(d.buildDate, 60) };
                    versionState = 'ok';
                } else { versionState = 'failed'; }
            })
            .catch(function () { versionState = 'failed'; })
            .then(done);
    }

    function build() {
        var bar = el('div', 'sdp-titlebar'), group = el('div', 'sdp-tb-title-group'), h1 = el('h1', 'sdp-tb-title', TITLE);
        var tools = el('div', 'sdp-tb-tools'), newTab = null, vBtn, pop, dl, unavailable, status, copyBtn, vName, vVal, vDate, actions;
        var mount = cfg.mount ? document.getElementById(cfg.mount) : null;

        h1.id = 'sdp-tb-title';
        group.appendChild(h1);
        bar.appendChild(group);

        if (cfg.newTab !== false && isEmbedded()) {
            newTab = iconBtn('sdp-tb-newtab', 'Open in new tab', svgIcon([
                { d: 'M6.5 2.75h-3a.75.75 0 0 0-.75.75v9c0 .414.336.75.75.75h9a.75.75 0 0 0 .75-.75v-3' },
                { d: 'M9.5 2.75h3.75V6.5M13.25 2.75L7.5 8.5' }
            ]));
            newTab.addEventListener('click', function () {
                try { window.open(window.location.origin + window.location.pathname + LAUNCH_SEARCH, '_blank', 'noopener,noreferrer'); } catch (e) { /* ignore */ }
            });
            tools.appendChild(newTab);
        }

        vBtn = iconBtn('sdp-tb-version-btn', 'Version', svgIcon([
            { t: 'circle', cx: '8', cy: '8', r: '6.25' },
            { d: 'M8 7.25v3.75' },
            { t: 'circle', cx: '8', cy: '4.9', r: '.55' }
        ]));
        vBtn.setAttribute('aria-haspopup', 'dialog');
        vBtn.setAttribute('aria-expanded', 'false');
        vBtn.setAttribute('aria-controls', 'sdp-tb-version-pop');
        tools.appendChild(vBtn);

        pop = el('div', 'sdp-tb-pop');
        pop.id = 'sdp-tb-version-pop';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', 'Version');
        pop.tabIndex = -1;
        pop.hidden = true;
        pop.appendChild(el('h2', 'sdp-tb-pop-title', 'Version'));
        unavailable = el('p', 'sdp-tb-msg', 'Version unavailable');
        unavailable.hidden = true;
        pop.appendChild(unavailable);
        dl = el('dl', 'sdp-tb-list');
        vName = el('dd'); vVal = el('dd'); vDate = el('dd');
        dl.appendChild(el('dt', '', 'Item')); dl.appendChild(vName);
        dl.appendChild(el('dt', '', 'Version')); dl.appendChild(vVal);
        dl.appendChild(el('dt', '', 'Build date')); dl.appendChild(vDate);
        pop.appendChild(dl);
        copyBtn = el('button', 'sdp-tb-secondary', 'Copy');
        copyBtn.type = 'button';
        status = el('span', 'sdp-tb-msg');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        actions = el('div', 'sdp-tb-actions');
        actions.appendChild(copyBtn);
        actions.appendChild(status);
        pop.appendChild(actions);
        tools.appendChild(pop);
        bar.appendChild(tools);

        if (mount) { mount.appendChild(bar); } else { document.body.insertBefore(bar, document.body.firstChild); }

        function render() {
            var ok = versionState === 'ok' && versionInfo;
            unavailable.hidden = !!ok;
            dl.hidden = !ok;
            copyBtn.hidden = !ok;
            status.textContent = '';
            if (ok) {
                vName.textContent = versionInfo.name;
                vVal.textContent = versionInfo.version;
                vDate.textContent = versionInfo.buildDate;
            }
        }
        function close(returnFocus) {
            if (pop.hidden) { return; }
            pop.hidden = true;
            vBtn.setAttribute('aria-expanded', 'false');
            if (returnFocus) { vBtn.focus(); }
        }
        function open() {
            pop.hidden = false;
            vBtn.setAttribute('aria-expanded', 'true');
            loadVersion(function () { render(); pop.focus(); });
        }
        vBtn.addEventListener('click', function () { if (pop.hidden) { open(); } else { close(true); } });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { close(true); } });
        document.addEventListener('click', function (e) {
            if (!pop.hidden && !pop.contains(e.target) && !vBtn.contains(e.target)) { close(false); }
        });
        copyBtn.addEventListener('click', function () {
            if (!versionInfo) { return; }
            var text = versionInfo.name + ' ' + versionInfo.version + ' (' + versionInfo.buildDate + ')';
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(function () { status.textContent = 'Copied'; }, function () { status.textContent = 'Copy failed'; });
            } else { status.textContent = 'Copy not available'; }
        });
        return { newTab: newTab, vBtn: vBtn };
    }

    /* When framed in a host dialog, the host title bar shows the name; mirror our icons there and keep ours as an invisible popover anchor. */
    function addHostButtons(hostBar, srcs) {
        var hd = hostBar.ownerDocument, wrap, i, src, p, svg, st;
        if (hostBar.querySelector('.sdp-tb-host-btns')) { return; }
        wrap = hd.createElement('div');
        wrap.className = 'sdp-tb-host-btns';
        wrap.style.cssText = 'position:absolute;top:0;right:56px;height:100%;display:flex;align-items:center;gap:4px;z-index:2';
        for (i = 0; i < srcs.length; i++) {
            src = srcs[i];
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
            wrap.appendChild(p);
        }
        hostBar.style.position = 'relative';
        hostBar.appendChild(wrap);
    }

    function initHostTitle(btns) {
        var fe, dlg, t;
        if (!isEmbedded()) { return; }
        try {
            fe = window.frameElement;
            dlg = fe && fe.closest ? fe.closest('external-action-dialog') : null;
            t = dlg ? dlg.querySelector('.title-bar__title') : null;
            if (!t) { return; }
            if (!t.textContent.trim()) { t.textContent = TITLE; }
            document.body.classList.add('sdp-host-title');
            addHostButtons(dlg.querySelector('.title-bar'), [btns.newTab, btns.vBtn]);
        } catch (e) { /* cross-origin or unknown host markup: keep the in-frame title and icons */ }
    }

    function start() {
        var btns = build();
        initHostTitle(btns);
    }
    /* Called by the item's own initHostTitle(name) wrapper: sets the visible name (title bar and host dialog title). */
    window.SDP_TITLEBAR_API = {
        setTitle: function (name) {
            var t = document.getElementById('sdp-tb-title'), fe, dlg, ht;
            TITLE = cleanText(name, 120) || TITLE;
            if (t) { t.textContent = TITLE; }
            try {
                fe = window.frameElement;
                dlg = fe && fe.closest ? fe.closest('external-action-dialog') : null;
                ht = dlg ? dlg.querySelector('.title-bar__title') : null;
                if (ht && !ht.textContent.trim()) { ht.textContent = TITLE; }
            } catch (e) { /* cross-origin host: ignore */ }
        }
    };
    if (document.body) { start(); } else { document.addEventListener('DOMContentLoaded', start); }
}());
