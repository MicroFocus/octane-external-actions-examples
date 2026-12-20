/* Shared zip helpers (ES5): read and validate the ROOT action-configuration.json of a bundle before anything is uploaded,
 * and add a file to a zip at its root. Used by the Manager, Gallery and Public tabs. No network, no DOM. */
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

  /* Returns { entries:[{name,method,csize,usize,off}], eocd, cdOff, cdSize, count } or { error } for unsupported structures. */
  function zipInfo(buf) {
    var v = new DataView(buf), u8 = new Uint8Array(buf), e, cdOff, cdSize, count, p, i, nl, xl, cl, info, flags;
    for (e = buf.byteLength - 22; e >= 0 && e > buf.byteLength - 22 - 65535; e--) { if (v.getUint32(e, true) === 0x06054b50) { break; } }
    if (e < 0 || v.getUint32(e, true) !== 0x06054b50) { return { error: 'not a valid zip file' }; }
    count = v.getUint16(e + 10, true); cdSize = v.getUint32(e + 12, true); cdOff = v.getUint32(e + 16, true);
    if (count === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) { return { error: 'ZIP64 archives are not supported' }; }
    if (cdOff + cdSize > e) { return { error: 'the zip central directory is corrupt' }; }
    info = { entries: [], eocd: e, cdOff: cdOff, cdSize: cdSize, count: count };
    p = cdOff;
    for (i = 0; i < count; i++) {
      if (p + 46 > e || v.getUint32(p, true) !== 0x02014b50) { return { error: 'the zip central directory is corrupt' }; }
      flags = v.getUint16(p + 8, true);
      nl = v.getUint16(p + 28, true); xl = v.getUint16(p + 30, true); cl = v.getUint16(p + 32, true);
      info.entries.push({
        name: decodeName(u8.subarray(p + 46, p + 46 + nl), (flags & 0x0800) !== 0),
        method: v.getUint16(p + 10, true), csize: v.getUint32(p + 20, true), usize: v.getUint32(p + 24, true), off: v.getUint32(p + 42, true)
      });
      p += 46 + nl + xl + cl;
    }
    return info;
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') { return Promise.reject(new Error('NO_DECOMPRESSION')); }
    var ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter();
    w.write(bytes); w.close();
    return new Response(ds.readable).arrayBuffer();
  }

  function readEntry(buf, ent) {
    var v = new DataView(buf), u8 = new Uint8Array(buf), nl, xl, start, data;
    if (ent.off + 30 > buf.byteLength || v.getUint32(ent.off, true) !== 0x04034b50) { return Promise.reject(new Error('corrupt local header')); }
    nl = v.getUint16(ent.off + 26, true); xl = v.getUint16(ent.off + 28, true);
    start = ent.off + 30 + nl + xl;
    if (start + ent.csize > buf.byteLength) { return Promise.reject(new Error('corrupt entry size')); }
    data = u8.subarray(start, start + ent.csize);
    if (ent.method === 0) { return Promise.resolve(data.slice().buffer); }
    if (ent.method === 8) { return inflateRaw(data); }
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

  /* opts: { registry:[{name}], mode:'add'|'replace', targetName } -> Promise<{ manifest, problems:[{level,msg}], blocking:boolean }> */
  function inspect(buf, opts) {
    opts = opts || {};
    var problems = [], info = zipInfo(buf), i, root = null, nested = false, n, reg, hit, res;
    function add(level, msg) { problems.push({ level: level, msg: msg }); }
    function done(manifest) {
      var b = false, k;
      for (k = 0; k < problems.length; k++) { if (problems[k].level === 'error') { b = true; } }
      return { manifest: manifest || null, problems: problems, blocking: b };
    }
    if (info.error) { add('error', info.error); return Promise.resolve(done(null)); }
    for (i = 0; i < info.entries.length; i++) {
      n = info.entries[i].name;
      if (n === MANIFEST) { root = info.entries[i]; } else if (/(^|\/)action-configuration\.json$/i.test(n)) { nested = true; }
    }
    if (!root) {
      add('error', nested ? 'action-configuration.json must be at the top level of the zip (it was found only inside a folder).' : 'The zip has no action-configuration.json at its top level.');
      return Promise.resolve(done(null));
    }
    if (root.usize > MAX_MANIFEST_BYTES) { add('error', 'action-configuration.json is too large.'); return Promise.resolve(done(null)); }
    return readEntry(buf, root).then(function (ab) {
      var json, m, text = decodeName(new Uint8Array(ab), true), iss;
      if (text.charCodeAt(0) === 0xFEFF) { text = text.slice(1); }
      try { json = JSON.parse(text); } catch (e) { add('error', 'action-configuration.json is not valid JSON.'); return done(null); }
      if (Object.prototype.toString.call(json) === '[object Array]') {
        if (json.length !== 1) { add('error', 'A bundle must contain exactly one action (found ' + json.length + ').'); return done(null); }
        m = json[0];
      } else { m = json; }
      if (!m || typeof m !== 'object' || typeof m.name !== 'string' || !m.name) { add('error', 'The manifest has no action name.'); return done(null); }
      if (/^common$/i.test(m.name)) { add('error', 'The shared "Common" action cannot be installed, replaced or changed.'); }
      if (/^zz/i.test(m.name)) { add('warn', 'The action name starts with "zz" (test copy naming).'); }
      iss = urlTokenIssue(m.url);
      if (iss) { add('error', 'The action url sends the session token to another host (' + iss.host + ').'); }
      if (opts.mode === 'replace' && opts.targetName && m.name !== opts.targetName) {
        add('error', 'The manifest name "' + m.name + '" does not match the action being replaced ("' + opts.targetName + '").');
      }
      if (opts.mode === 'add' && opts.registry) {
        reg = opts.registry;
        for (i = 0; i < reg.length; i++) { if (reg[i] && String(reg[i].name).toLowerCase() === m.name.toLowerCase()) { hit = reg[i]; break; } }
        if (hit) { add('error', 'An action named "' + m.name + '" already exists. Use "Replace bundle" instead.'); }
      }
      res = done(m);
      return res;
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
    if (info.error) { return null; }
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

  var api = { inspect: inspect, zipInfo: zipInfo, addRootFile: addRootFile, urlTokenIssue: urlTokenIssue, MANIFEST: MANIFEST };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  root.HubZip = api;
}(typeof window !== 'undefined' ? window : this));
