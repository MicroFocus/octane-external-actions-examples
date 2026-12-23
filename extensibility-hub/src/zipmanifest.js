/* Shared zip helpers (ES5): find and validate the action-configuration.json of a bundle before anything is uploaded (flat
 * zip or one wrapping folder, as the native External Action Editor accepts), normalise the layout when the manifest url
 * needs it, and add a file to a zip at its root. Used by the Manager, Gallery and Public tabs. No network, no DOM. */
(function (root) {
  'use strict';

  var MANIFEST = 'action-configuration.json';
  var MAX_MANIFEST_BYTES = 1024 * 1024;

  function decodeName(bytes, utf8) {
    var s = '', i;
    if (typeof TextDecoder !== 'undefined') {
      try { return new TextDecoder(utf8 ? 'utf-8' : 'utf-8').decode(bytes); } catch (e) { /* fall through */ }
    }
    for (i = 0; i < bytes.length; i++) { s += String.fromCharCode(bytes[i]); }
    return s;
  }

  function latin1(bytes) { var s = '', i; for (i = 0; i < bytes.length; i++) { s += String.fromCharCode(bytes[i]); } return s; }

  /* Entry names: strict UTF-8 (a leading BOM is kept, so it can never pass for another name). A name without the UTF-8
   * flag that is not valid UTF-8 is a legacy code-page name: it is mapped byte for byte (legacy:true) so it can be written
   * back unchanged. Invalid UTF-8 under the UTF-8 flag is a corrupt zip. */
  function decodeEntryName(bytes, utf8Flag) {
    var i, ascii = true;
    for (i = 0; i < bytes.length; i++) { if (bytes[i] > 0x7F) { ascii = false; break; } }
    if (ascii) { return { name: latin1(bytes), legacy: false }; }
    if (typeof TextDecoder !== 'undefined') {
      try { return { name: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), legacy: false }; } catch (e) { /* not UTF-8 */ }
      /* the native editor accepts such names too: treat them as legacy code-page names */
    }
    return { name: latin1(bytes), legacy: true };
  }

  function latin1Bytes(s) { var b = new Uint8Array(s.length), i; for (i = 0; i < s.length; i++) { b[i] = s.charCodeAt(i) & 0xFF; } return b; }

  function u64(v, o) {
    var lo = v.getUint32(o, true), hi = v.getUint32(o + 4, true);
    return hi > 0x1FFFFF ? Infinity : hi * 4294967296 + lo;
  }

  /* ZIP64 extended information (extra field 0x0001) of a central directory record: values present only for fields saturated at 0xFFFFFFFF. */
  function zip64Extra(v, start, len, ent) {
    var q = start, end = start + len, id, sz, r;
    while (q + 4 <= end) {
      id = v.getUint16(q, true); sz = v.getUint16(q + 2, true);
      if (id === 0x0001) {
        r = q + 4;
        if (ent.usize === 0xFFFFFFFF && r + 8 <= q + 4 + sz) { ent.usize = u64(v, r); r += 8; }
        if (ent.csize === 0xFFFFFFFF && r + 8 <= q + 4 + sz) { ent.csize = u64(v, r); r += 8; }
        if (ent.off === 0xFFFFFFFF && r + 8 <= q + 4 + sz) { ent.off = u64(v, r); }
        return;
      }
      q += 4 + sz;
    }
  }

  /* Returns { entries:[{name,raw,method,csize,usize,off,...}], eocd, cdOff, cdSize, count, backslash } or { error }.
   * name uses '/' as separator (Windows tools may write '\'); raw is the name as stored. ZIP64 archives are read. */
  function zipInfo(buf) {
    try { return zipInfoRaw(buf); } catch (err) {
      return { error: err && err.message === 'BAD_NAME' ? 'the zip has a file name that is not valid UTF-8' : 'the zip file is corrupt' };
    }
  }

  function zipInfoRaw(buf) {
    var v = new DataView(buf), u8 = new Uint8Array(buf), e, cdOff, cdSize, count, p, i, nl, xl, cl, info, flags, raw, ent, limit, loc, z;
    if (buf.byteLength < 22) { return { error: 'not a valid zip file' }; }
    for (e = buf.byteLength - 22; e >= 0 && e > buf.byteLength - 22 - 65535; e--) { if (v.getUint32(e, true) === 0x06054b50) { break; } }
    if (e < 0 || v.getUint32(e, true) !== 0x06054b50) { return { error: 'not a valid zip file' }; }
    count = v.getUint16(e + 10, true); cdSize = v.getUint32(e + 12, true); cdOff = v.getUint32(e + 16, true); limit = e;
    loc = e - 20;
    if (loc >= 0 && v.getUint32(loc, true) === 0x07064b50) {
      z = u64(v, loc + 8);
      if (z + 56 > loc || v.getUint32(z, true) !== 0x06064b50) {
        if (count === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) { return { error: 'the zip64 directory is corrupt' }; }
      } else {
        count = u64(v, z + 32); cdSize = u64(v, z + 40); cdOff = u64(v, z + 48); limit = z;
      }
    } else if (count === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) {
      return { error: 'the zip64 directory is missing or corrupt' };
    }
    if (cdOff + cdSize > limit || count > 0x7FFFFFFF) { return { error: 'the zip central directory is corrupt' }; }
    info = { entries: [], eocd: e, cdOff: cdOff, cdSize: cdSize, count: count, backslash: false, zip64: limit !== e };
    p = cdOff;
    for (i = 0; i < count; i++) {
      if (p + 46 > limit || v.getUint32(p, true) !== 0x02014b50) { return { error: 'the zip central directory is corrupt' }; }
      flags = v.getUint16(p + 8, true);
      nl = v.getUint16(p + 28, true); xl = v.getUint16(p + 30, true); cl = v.getUint16(p + 32, true);
      if (p + 46 + nl > limit) { return { error: 'the zip central directory is corrupt' }; }
      raw = decodeEntryName(u8.subarray(p + 46, p + 46 + nl), (flags & 0x0800) !== 0);
      ent = {
        name: raw.name.replace(/\\/g, '/'), raw: raw.name, legacy: raw.legacy,
        method: v.getUint16(p + 10, true), csize: v.getUint32(p + 20, true), usize: v.getUint32(p + 24, true), off: v.getUint32(p + 42, true),
        flags: flags, time: v.getUint16(p + 12, true), date: v.getUint16(p + 14, true), crc: v.getUint32(p + 16, true),
        madeBy: v.getUint16(p + 4, true), intAttr: v.getUint16(p + 36, true), extAttr: v.getUint32(p + 38, true)
      };
      if (ent.raw !== ent.name) { info.backslash = true; }
      if (ent.csize === 0xFFFFFFFF || ent.usize === 0xFFFFFFFF || ent.off === 0xFFFFFFFF) { zip64Extra(v, p + 46 + nl, xl, ent); }
      info.entries.push(ent);
      p += 46 + nl + xl + cl;
    }
    return info;
  }

  function inflateRaw(bytes, cap) {
    if (typeof DecompressionStream === 'undefined') { return Promise.reject(new Error('NO_DECOMPRESSION')); }
    var ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(), r = ds.readable.getReader(), parts = [], total = 0;
    w.write(bytes).catch(function () { /* surfaced by the reader */ }); w.close().catch(function () { /* idem */ });
    function pump() {
      return r.read().then(function (st) {
        var out, k, o = 0;
        if (st.done) {
          out = new Uint8Array(total);
          for (k = 0; k < parts.length; k++) { out.set(parts[k], o); o += parts[k].length; }
          return out.buffer;
        }
        total += st.value.length;
        if (cap && total > cap) { r.cancel().catch(function () { /* ignore */ }); throw new Error('the manifest is too large once decompressed'); }
        parts.push(st.value);
        return pump();
      });
    }
    return pump();
  }

  function readEntry(buf, ent) {
    var v = new DataView(buf), u8 = new Uint8Array(buf), nl, xl, start, data;
    if (ent.off + 30 > buf.byteLength || v.getUint32(ent.off, true) !== 0x04034b50) { return Promise.reject(new Error('corrupt local header')); }
    nl = v.getUint16(ent.off + 26, true); xl = v.getUint16(ent.off + 28, true);
    start = ent.off + 30 + nl + xl;
    if (start + ent.csize > buf.byteLength) { return Promise.reject(new Error('corrupt entry size')); }
    data = u8.subarray(start, start + ent.csize);
    if (ent.method === 0) { return Promise.resolve(data.slice().buffer); }
    if (ent.method === 8) { return inflateRaw(data, MAX_MANIFEST_BYTES); }
    return Promise.reject(new Error('unsupported compression method ' + ent.method));
  }

  /* S3: a url that carries the session token must stay on the bundle origin. */
  function urlTokenIssue(url) {
    var u = String(url || '');
    if (u.indexOf('{xsrf_token}') >= 0 && u.indexOf('{bundle_url}/') !== 0) {
      var m = /^[a-z][a-z0-9+.-]*:\/\/([^\/?#]+)/i.exec(u);
      return { host: m ? m[1] : '(unknown host)' };
    }
    return null;
  }

  /* ---- Bundle layout (v1.0.1). The native External Action Editor accepts both a flat zip and a zip whose files sit in one
   * wrapping folder (the manifest url then reads {bundle_url}/<folder>/index.html). The hub accepts the same layouts. ---- */

  /* Archive clutter written by OS zip tools: tolerated, never treated as bundle content, dropped when the zip is repacked. */
  function isNoise(n) {
    var parts = n.replace(/\/+$/, '').split('/'), base = parts[parts.length - 1];
    return parts[0] === '__MACOSX' || base === '.DS_Store' || base === 'Thumbs.db' || base === 'desktop.ini';
  }

  function isDir(n) { return n.charAt(n.length - 1) === '/'; }

  /* Absolute paths, drive letters, ':' (drive or alternate data stream), '..' or empty segments and control characters:
   * never accepted (zip-slip guard). A single trailing '/' marks a directory entry and is allowed. */
  function isUnsafeName(n) {
    var body = String(n || '').replace(/[\/\\]$/, ''), parts = body.split(/[\/\\]/), k;
    if (!body || /[\u0000-\u001F\u007F:]/.test(n) || n.charAt(0) === '/' || n.charAt(0) === '\\') { return true; }
    for (k = 0; k < parts.length; k++) { if (parts[k] === '..' || parts[k] === '') { return true; } }
    return false;
  }

  /* Shallowest action-configuration.json outside the noise. ties > 1 means several candidates at that depth. */
  function locateManifest(entries) {
    var i, n, d, best = null, bestDepth = Infinity, ties = 0;
    for (i = 0; i < entries.length; i++) {
      n = entries[i].name;
      if (isNoise(n) || isDir(n) || !(n === MANIFEST || n.slice(-(MANIFEST.length + 1)) === '/' + MANIFEST)) { continue; }
      d = n.split('/').length;
      if (d < bestDepth) { best = entries[i]; bestDepth = d; ties = 1; } else if (d === bestDepth) { ties++; }
    }
    return { entry: best, ties: ties, dir: best ? best.name.slice(0, best.name.length - MANIFEST.length) : '' };
  }

  /* '{bundle_url}/a/b/index.html?x' -> { dir: 'a/b/', file: 'a/b/index.html' }; null when the url is not inside the bundle. */
  function bundlePath(url) {
    var m = /^\{bundle_url\}\/([^?#]*)/.exec(String(url || '')), p, k;
    if (!m) { return null; }
    p = m[1];
    try { p = decodeURIComponent(p); } catch (e) { /* keep as written */ }
    k = p.lastIndexOf('/');
    return { dir: k >= 0 ? p.slice(0, k + 1) : '', file: p };
  }

  /* Decides what is uploaded. strip = leading folder(s) removed from every entry so the manifest url resolves. */
  function planLayout(entries, dir, url) {
    var bp = bundlePath(url), plan = { strip: '', notes: [], warns: [] }, i, n, want, outside = false;
    if (dir && bp) {
      if (dir.length >= bp.dir.length && dir.slice(dir.length - bp.dir.length) === bp.dir &&
          (dir.length === bp.dir.length || bp.dir === '' || dir.charAt(dir.length - bp.dir.length - 1) === '/')) {
        want = dir.slice(0, dir.length - bp.dir.length);
        for (i = 0; i < entries.length && want; i++) {
          n = entries[i].name;
          if (!isNoise(n) && n.indexOf(want) !== 0 && !(isDir(n) && want.indexOf(n) === 0)) { outside = true; }
        }
        if (want && outside) {
          plan.warns.push('action-configuration.json is in "' + dir + '" and the action url expects it at "' + (bp.dir || 'the top level') +
            '", but other files sit outside "' + want + '", so the zip cannot be flattened safely. It is uploaded unchanged and the page may not load.');
        } else if (want) {
          plan.strip = want;
          plan.notes.push('The wrapping folder "' + want + '" is removed before upload so that the action url ({bundle_url}/' + bp.file + ') finds its files.');
        } else {
          plan.notes.push('The bundle files are in the folder "' + dir + '", which matches the action url ({bundle_url}/' + bp.file + '). The folder is kept, as the native External Action Editor does.');
        }
      } else {
        plan.warns.push('action-configuration.json is in "' + dir + '" but the action url opens {bundle_url}/' + bp.file + '. The zip is uploaded unchanged and the page may not load.');
      }
    }
    if (bp && bp.file && !isDir(bp.file)) {
      want = plan.strip + bp.file;
      for (i = 0, outside = true; i < entries.length; i++) { if (entries[i].name === want) { outside = false; break; } }
      if (outside) { plan.warns.push('The page the action opens ("' + bp.file + '") is not in the zip.'); }
    }
    return plan;
  }

  /* Rewrites the zip with renamed/dropped entries. Compressed data is copied byte for byte (no inflate/deflate); CRCs and
   * sizes come from the central directory, so streamed zips (data descriptors) are handled. rename(name) -> new name | null. */
  function repack(buf, info, rename) {
    var v = new DataView(buf), u8 = new Uint8Array(buf), enc = new TextEncoder(), items = [], i, e, nn, lnl, lxl, start, it,
      total = 22, out, dv, o = 0, cdStart, fl;
    for (i = 0; i < info.entries.length; i++) {
      e = info.entries[i]; nn = rename(e.name);
      if (nn === null) { continue; }
      if (e.flags & 1) { throw new Error('the zip contains encrypted entries'); }
      if (e.method !== 0 && e.method !== 8) { throw new Error('compression method ' + e.method + ' is not supported'); }
      if (isUnsafeName(nn)) { throw new Error('the new name "' + nn + '" would be unsafe'); }
      if (e.off + 30 > buf.byteLength || v.getUint32(e.off, true) !== 0x04034b50) { throw new Error('corrupt local header'); }
      lnl = v.getUint16(e.off + 26, true); lxl = v.getUint16(e.off + 28, true); start = e.off + 30 + lnl + lxl;
      if (start + e.csize > buf.byteLength) { throw new Error('corrupt entry size'); }
      it = { e: e, nb: e.legacy ? latin1Bytes(nn) : enc.encode(nn), data: u8.subarray(start, start + e.csize) };
      if (it.nb.length > 0xFFFF) { throw new Error('a file name is too long'); }
      items.push(it); total += 76 + 2 * it.nb.length + e.csize;
    }
    if (items.length > 0xFFFE || total > 0xFFFFFFFE) { throw new Error('the zip is too large to repack'); }
    out = new Uint8Array(total); dv = new DataView(out.buffer);
    for (i = 0; i < items.length; i++) {
      it = items[i]; e = it.e; it.at = o; fl = e.legacy ? (e.flags & ~0x0808) : ((e.flags & ~0x0008) | 0x0800);
      dv.setUint32(o, 0x04034b50, true); dv.setUint16(o + 4, 20, true); dv.setUint16(o + 6, fl, true); dv.setUint16(o + 8, e.method, true);
      dv.setUint16(o + 10, e.time, true); dv.setUint16(o + 12, e.date, true); dv.setUint32(o + 14, e.crc, true);
      dv.setUint32(o + 18, e.csize, true); dv.setUint32(o + 22, e.usize, true); dv.setUint16(o + 26, it.nb.length, true); dv.setUint16(o + 28, 0, true);
      out.set(it.nb, o + 30); out.set(it.data, o + 30 + it.nb.length); o += 30 + it.nb.length + it.data.length;
    }
    cdStart = o;
    for (i = 0; i < items.length; i++) {
      it = items[i]; e = it.e; fl = e.legacy ? (e.flags & ~0x0808) : ((e.flags & ~0x0008) | 0x0800);
      dv.setUint32(o, 0x02014b50, true); dv.setUint16(o + 4, e.madeBy, true); dv.setUint16(o + 6, 20, true); dv.setUint16(o + 8, fl, true);
      dv.setUint16(o + 10, e.method, true); dv.setUint16(o + 12, e.time, true); dv.setUint16(o + 14, e.date, true); dv.setUint32(o + 16, e.crc, true);
      dv.setUint32(o + 20, e.csize, true); dv.setUint32(o + 24, e.usize, true); dv.setUint16(o + 28, it.nb.length, true);
      dv.setUint16(o + 30, 0, true); dv.setUint16(o + 32, 0, true); dv.setUint16(o + 34, 0, true);
      dv.setUint16(o + 36, e.intAttr, true); dv.setUint32(o + 38, e.extAttr, true); dv.setUint32(o + 42, it.at, true);
      out.set(it.nb, o + 46); o += 46 + it.nb.length;
    }
    dv.setUint32(o, 0x06054b50, true); dv.setUint16(o + 8, items.length, true); dv.setUint16(o + 10, items.length, true);
    dv.setUint32(o + 12, o - cdStart, true); dv.setUint32(o + 16, cdStart, true); dv.setUint16(o + 20, 0, true);
    return out.buffer;
  }

  /* Applies the plan: drops noise and the stripped folder entries. Returns { buf, changed, dropped } (buf unchanged if nothing to do). */
  function normalise(buf, info, strip) {
    var dropped = 0, i, n, needed = !!strip || info.backslash;
    for (i = 0; i < info.entries.length; i++) { if (isNoise(info.entries[i].name)) { needed = true; dropped++; } }
    if (!needed) { return { buf: buf, changed: false, dropped: 0 }; }
    return {
      buf: repack(buf, info, function (name) {
        if (isNoise(name)) { return null; }
        if (!strip) { return name; }
        if (name.indexOf(strip) !== 0) { return null; } /* only parent folder entries of the stripped prefix reach here */
        n = name.slice(strip.length);
        return n ? n : null;
      }),
      changed: true, dropped: dropped
    };
  }

  /* opts: { registry:[{name}], mode:'add'|'replace', targetName }
   * -> Promise<{ manifest, problems:[{level:'error'|'warn'|'info',msg}], blocking:boolean, buf:ArrayBuffer (what to upload), layout }> */
  function inspect(buf, opts) {
    opts = opts || {};
    var problems = [], info = zipInfo(buf), i, root = null, loc, bad = [], n, reg, hit, res;
    function add(level, msg) { problems.push({ level: level, msg: msg }); }
    function done(manifest, out) {
      var b = false, k;
      for (k = 0; k < problems.length; k++) { if (problems[k].level === 'error') { b = true; } }
      return { manifest: manifest || null, problems: problems, blocking: b, buf: (out && out.buf) || buf, layout: (out && out.layout) || null };
    }
    if (info.error) { add('error', info.error); return Promise.resolve(done(null)); }
    if (buf.byteLength > 20 * 1024 * 1024) { add('error', 'The bundle is larger than the 20 MB maximum Core SDP accepts (EXTERNAL_ENTITY_ACTIONS_BUNDLE_MAX_SIZE).'); return Promise.resolve(done(null)); }
    for (i = 0; i < info.entries.length; i++) { n = info.entries[i].raw; if (isUnsafeName(n) || isUnsafeName(info.entries[i].name)) { bad.push(n); } }
    if (bad.length) {
      add('error', 'The zip contains unsafe paths (absolute, drive letter, "..", empty folder name or control character): ' + bad.slice(0, 3).join(', ') + (bad.length > 3 ? ', \u2026' : '') + '.');
      return Promise.resolve(done(null));
    }
    loc = locateManifest(info.entries);
    if (!loc.entry) {
      for (i = 0; i < info.entries.length; i++) {
        n = info.entries[i].name;
        if (!isNoise(n) && /(^|\/)action-configuration\.json$/i.test(n)) { bad.push(n); }
      }
      add('error', bad.length
        ? 'The zip has no action-configuration.json; found "' + bad[0] + '" instead. The file name is case-sensitive and must be all lowercase.'
        : 'The zip has no action-configuration.json.');
      return Promise.resolve(done(null));
    }
    if (loc.ties > 1) {
      add('warn', 'The zip has several action-configuration.json files at the same folder depth. Like the native External Action Editor, the first one in the zip ("' + loc.entry.name + '") is used.');
    }
    var seen = Object.create(null);
    for (i = 0; i < info.entries.length; i++) {
      n = info.entries[i].name;
      if (isNoise(n)) { continue; }
      if ((n in seen)) { bad.push(n); }
      seen[n] = 1;
    }
    if (bad.length) {
      add('error', 'The zip lists the same file more than once (' + bad.slice(0, 3).join(', ') + '), so it is not clear which copy would be used.');
      return Promise.resolve(done(null));
    }
    root = loc.entry;
    for (i = 0, hit = []; i < info.entries.length; i++) {
      n = info.entries[i].name;
      if (!isNoise(n) && !isDir(n) && n.split('/').pop().indexOf('.') < 0) { hit.push(n); }
    }
    if (hit.length) {
      add('error', 'The zip contains files without an extension (' + hit.slice(0, 3).join(', ') + '). Core SDP does not support these ("Files with no extension are not supported"); rename or remove them.');
    }        if (root.usize > MAX_MANIFEST_BYTES) { add('error', 'action-configuration.json is too large.'); return Promise.resolve(done(null)); }
    return readEntry(buf, root).then(function (ab) {
      var json, m, raw = new Uint8Array(ab), text = decodeName(raw, true), iss;
      if (raw.length > 2 && raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF) {
        add('error', 'action-configuration.json starts with a UTF-8 byte-order mark (BOM). Core SDP rejects this ("does not include a single valid action configuration"). Save the file as UTF-8 without BOM.');
        return done(null);
      }
      try { json = JSON.parse(text); } catch (e) { add('error', 'action-configuration.json is not valid JSON.'); return done(null); }
      if (Object.prototype.toString.call(json) === '[object Array]') {
        if (json.length !== 1) { add('error', 'A bundle must contain exactly one action (found ' + json.length + ').'); return done(null); }
        m = json[0];
      } else { m = json; }
      if (!m || typeof m !== 'object' || typeof m.name !== 'string' || !m.name) { add('error', 'The manifest has no action name.'); return done(null); }
      if (typeof m.url !== 'string' && !(m.mode && m.mode.name === 'aviator_chat')) { add('warn', 'The manifest has no url; Core SDP may reject the upload.'); }
      if (typeof m.title !== 'string' || !m.title) { add('warn', 'The manifest has no title; Core SDP may reject the upload.'); }
      if (!m.entity_type) { add('warn', 'The manifest has no entity_type; Core SDP may reject the upload.'); }
      if (/^common$/i.test(m.name)) { add('error', 'The shared "Common" action cannot be installed, replaced or changed.'); }
      if (/^zz/i.test(m.name)) { add('warn', 'The action name starts with "zz" (test copy naming).'); }
      iss = urlTokenIssue(m.url);
      if (iss) { add('error', 'The action url sends the session token to another host (' + iss.host + ').'); }
      if (opts.mode === 'replace' && opts.targetName && m.name !== opts.targetName) {
        add('warn', 'The manifest name "' + m.name + '" differs from the action being replaced ("' + opts.targetName + '"). The server keeps the existing name.');
      }
      if (opts.mode === 'add' && opts.registry) {
        reg = opts.registry;
        var dup = null;
        for (i = 0; i < reg.length; i++) { if (reg[i] && String(reg[i].name).toLowerCase() === m.name.toLowerCase()) { dup = reg[i]; break; } }
        if (dup) { add('error', 'An action named "' + m.name + '" already exists. Use "Replace bundle" instead.'); }
      }
      res = done(m);
      var plan = planLayout(info.entries, loc.dir, m.url), norm, lv, chk;
      for (lv = 0; lv < plan.notes.length; lv++) { add('info', plan.notes[lv]); }
      for (lv = 0; lv < plan.warns.length; lv++) { add('warn', plan.warns[lv]); }
      try {
        norm = normalise(buf, info, plan.strip);
        if (norm.changed) {
          /* the repacked zip is what gets uploaded: check it again (names safe, no duplicates, manifest where expected) */
          chk = zipInfo(norm.buf);
          if (chk.error) { throw new Error(chk.error); }
          seen = Object.create(null);
          for (lv = 0; lv < chk.entries.length; lv++) {
            n = chk.entries[lv].name;
            if (isUnsafeName(chk.entries[lv].raw) || isUnsafeName(n) || isNoise(n) || (n in seen)) { throw new Error('self-check failed on "' + n + '"'); }
            seen[n] = 1;
          }
          if (locateManifest(chk.entries).entry === null || locateManifest(chk.entries).entry.name !== root.name.slice(plan.strip.length) ||
              locateManifest(chk.entries).ties !== 1) { throw new Error('self-check failed on the manifest location'); }
        }
      } catch (e2) {
        add('error', 'The zip needs to be tidied before upload (' + (plan.strip ? 'wrapping folder, ' : '') + 'archive clutter or "\\" separators), but it could not be repacked safely: ' +
          (e2 && e2.message ? e2.message : 'unknown error') + '. Re-create the zip with a standard zip tool.');
        return done(m);
      }
      if (norm.dropped) { add('info', norm.dropped + ' archive clutter entr' + (norm.dropped === 1 ? 'y' : 'ies') + ' (__MACOSX/, .DS_Store, Thumbs.db, desktop.ini) removed before upload.'); }
      if (info.backslash) { add('info', 'Windows-style "\\" path separators were converted to "/" before upload.'); }
      return done(m, { buf: norm.buf, layout: { manifestPath: root.name, strip: plan.strip, repacked: norm.changed, dropped: norm.dropped } });
    }, function (err) {
      add('error', err && err.message === 'NO_DECOMPRESSION'
        ? 'This browser cannot read the zip (DecompressionStream is missing), so the manifest cannot be checked. Use a current Chrome, Edge or Firefox.'
        : 'The manifest could not be read: ' + (err && err.message ? err.message : 'unknown error'));
      return done(null);
    });
  }

  var crcTable = null;
  function crc32(bytes) {
    var c, n, k, crc = -1;
    if (!crcTable) {
      crcTable = [];
      for (n = 0; n < 256; n++) { c = n; for (k = 0; k < 8; k++) { c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); } crcTable[n] = c >>> 0; }
    }
    for (n = 0; n < bytes.length; n++) { crc = crcTable[(crc ^ bytes[n]) & 0xFF] ^ (crc >>> 8); }
    return (crc ^ -1) >>> 0;
  }

  /* Adds a stored file at the zip root. The EOCD comment length is zeroed (the comment is dropped). Returns ArrayBuffer or null. */
  function addRootFile(buf, path, text) {
    var info = zipInfo(buf), data, name, crc, out, dv, src, o, cdNew;
    if (info.error || info.zip64) { return null; }
    data = new TextEncoder().encode(text); name = new TextEncoder().encode(path); crc = crc32(data);
    out = new Uint8Array(buf.byteLength + 30 + name.length + data.length + 46 + name.length);
    dv = new DataView(out.buffer); src = new Uint8Array(buf);
    out.set(src.subarray(0, info.cdOff), 0); o = info.cdOff;
    dv.setUint32(o, 0x04034b50, true); dv.setUint16(o + 4, 20, true); dv.setUint16(o + 6, 0x0800, true); dv.setUint16(o + 8, 0, true);
    dv.setUint16(o + 10, 0, true); dv.setUint16(o + 12, 0x21, true); dv.setUint32(o + 14, crc, true);
    dv.setUint32(o + 18, data.length, true); dv.setUint32(o + 22, data.length, true); dv.setUint16(o + 26, name.length, true); dv.setUint16(o + 28, 0, true);
    out.set(name, o + 30); out.set(data, o + 30 + name.length);
    var lhOff = o; o += 30 + name.length + data.length;
    out.set(src.subarray(info.cdOff, info.cdOff + info.cdSize), o); cdNew = o; o += info.cdSize;
    dv.setUint32(o, 0x02014b50, true); dv.setUint16(o + 4, 20, true); dv.setUint16(o + 6, 20, true); dv.setUint16(o + 8, 0x0800, true);
    dv.setUint16(o + 10, 0, true); dv.setUint16(o + 12, 0, true); dv.setUint16(o + 14, 0x21, true); dv.setUint32(o + 16, crc, true);
    dv.setUint32(o + 20, data.length, true); dv.setUint32(o + 24, data.length, true); dv.setUint16(o + 28, name.length, true);
    dv.setUint32(o + 42, lhOff, true); out.set(name, o + 46); o += 46 + name.length;
    out.set(src.subarray(info.eocd, info.eocd + 22), o);
    dv.setUint16(o + 8, info.count + 1, true); dv.setUint16(o + 10, info.count + 1, true);
    dv.setUint32(o + 12, info.cdSize + 46 + name.length, true); dv.setUint32(o + 16, cdNew, true);
    dv.setUint16(o + 20, 0, true);
    return out.buffer.slice(0, o + 22);
  }

  var api = {
    inspect: inspect, zipInfo: zipInfo, addRootFile: addRootFile, urlTokenIssue: urlTokenIssue, MANIFEST: MANIFEST,
    locateManifest: locateManifest, isNoise: isNoise, isUnsafeName: isUnsafeName, planLayout: planLayout, normalise: normalise
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  root.HubZip = api;
}(typeof window !== 'undefined' ? window : this));
