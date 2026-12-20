/* Install terms: shown before a bundle is written to the registry; the install continues only after "Accept and continue". */
(function () {
  'use strict';
  var URL_TEXT = 'https://www.opentext.com/agreements';

  function escapeHtml(str) {
    return String(str === undefined || str === null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function build() {
    var ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.style.display = 'flex';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-labelledby', 'hub-terms-title');
    ov.innerHTML =
      '<div class="modal-box modal-box-sm sdp-dialog">' +
      '<div class="modal-header"><h2 id="hub-terms-title">Terms of use</h2></div>' +
      '<div class="modal-body">' +
      '<p>1) By downloading this content you agree to Marketplace Terms of Service and to OpenText EULA and/or Cloud General Terms and Conditions, as applicable. (<a href="' + escapeHtml(URL_TEXT) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(URL_TEXT) + '</a>)</p>' +
      '<p>2) This plugin is provided solely as a pre-release software.</p>' +
      '</div>' +
      '<div class="modal-footer">' +
      '<button type="button" class="btn-primary sdp-btn sdp-btn-primary" data-t="ok">Accept and continue</button>' +
      '<button type="button" class="btn-secondary sdp-btn sdp-btn-secondary" data-t="no">Cancel</button>' +
      '</div></div>';
    return ov;
  }

  /* onAccept runs only when the user accepts; Cancel / Escape / closing leaves everything untouched. */
  function require(onAccept, onDecline) {
    var prev = document.activeElement, ov = build(), ok = ov.querySelector('[data-t="ok"]'), no = ov.querySelector('[data-t="no"]'), done = false;
    function close(accepted) {
      if (done) { return; }
      done = true;
      document.removeEventListener('keydown', onKey, true);
      if (ov.parentNode) { ov.parentNode.removeChild(ov); }
      if (prev && prev.focus) { try { prev.focus(); } catch (e) { /* gone */ } }
      if (accepted) { onAccept(); } else if (onDecline) { onDecline(); }
    }
    function onKey(e) {
      var f, i, first, last;
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(false); return; }
      if (e.key === 'Tab') {
        f = ov.querySelectorAll('a[href],button');
        first = f[0]; last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        else if (!ov.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
        i = 0;
      }
    }
    ok.addEventListener('click', function () { close(true); });
    no.addEventListener('click', function () { close(false); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(ov);
    ok.focus();
  }

  window.HubTerms = { require: require };
}());
