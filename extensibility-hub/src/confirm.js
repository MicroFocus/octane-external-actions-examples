/* confirm.js - in-page confirmation dialog for the hub tabs (audit F2: replaces window.confirm).
 * Same markup and classes as #install-modal (modal-overlay / modal-box modal-box-sm sdp-dialog / modal-header /
 * modal-body / modal-footer). Built with createElement + textContent only (no innerHTML).
 * Keyboard: focus is trapped in the dialog, Escape cancels, Cancel has the focus first.
 * Usage: window.HubConfirm.open({ title: '...', text: '...', warning: '...', confirmLabel: 'Remove', danger: true },
 *                                function onConfirm() { ... });
 * ES5 only. */
(function () {
  'use strict';

  var openState = null;

  function mk(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = text; }
    return n;
  }

  function focusables(root) {
    var list = root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    var out = [], i;
    for (i = 0; i < list.length; i++) { if (!list[i].disabled && list[i].offsetParent !== null) { out.push(list[i]); } }
    return out;
  }

  function close(result) {
    if (!openState) { return; }
    var st = openState;
    openState = null;
    document.removeEventListener('keydown', st.onKey, true);
    if (st.overlay.parentNode) { st.overlay.parentNode.removeChild(st.overlay); }
    try { if (st.returnFocus && st.returnFocus.focus) { st.returnFocus.focus(); } } catch (e) { /* element gone */ }
    if (result && st.onConfirm) { st.onConfirm(); }
    if (!result && st.onCancel) { st.onCancel(); }
  }

  function open(opts, onConfirm, onCancel) {
    if (openState) { close(false); }
    opts = opts || {};
    var overlay = mk('div', 'modal-overlay hub-confirm');
    overlay.style.display = 'flex';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    var id = 'hub-confirm-title-' + new Date().getTime();
    overlay.setAttribute('aria-labelledby', id);
    var box = mk('div', 'modal-box modal-box-sm sdp-dialog');
    var head = mk('div', 'modal-header');
    var h = mk('h2', '', opts.title || 'Please confirm');
    h.id = id;
    var x = mk('button', 'btn-ghost modal-close', '\u00d7');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    head.appendChild(h);
    head.appendChild(x);
    var body = mk('div', 'modal-body');
    var lines = String(opts.text || '').split('\n'), i;
    for (i = 0; i < lines.length; i++) { if (lines[i]) { body.appendChild(mk('p', '', lines[i])); } }
    if (opts.warning) {
      var w = mk('div', 'warning-box', opts.warning);
      w.setAttribute('role', 'note');
      body.appendChild(w);
    }
    var foot = mk('div', 'modal-footer');
    var ok = mk('button', opts.danger ? 'btn-danger sdp-btn' : 'btn-primary sdp-btn sdp-btn-primary', opts.confirmLabel || 'OK');
    ok.type = 'button';
    var cancel = mk('button', 'btn-secondary sdp-btn sdp-btn-secondary', opts.cancelLabel || 'Cancel');
    cancel.type = 'button';
    foot.appendChild(ok);
    foot.appendChild(cancel);
    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);

    function onKey(e) {
      if (!openState) { return; }
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        close(false);
        return;
      }
      if (e.key === 'Tab') {
        var f = focusables(box);
        if (!f.length) { e.preventDefault(); return; }
        var first = f[0], last = f[f.length - 1], active = document.activeElement;
        if (!box.contains(active)) { e.preventDefault(); first.focus(); return; }
        if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      }
    }

    openState = { overlay: overlay, onKey: onKey, onConfirm: onConfirm, onCancel: onCancel, returnFocus: document.activeElement };
    ok.addEventListener('click', function () { close(true); });
    cancel.addEventListener('click', function () { close(false); });
    x.addEventListener('click', function () { close(false); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) { close(false); } });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
    cancel.focus();
  }

  window.HubConfirm = { open: open, close: function () { close(false); }, isOpen: function () { return !!openState; } };
})();
