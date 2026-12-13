'use strict';
// Reads the text of a PDF with Node built-ins only. It is a text reader, not a renderer: the
// browser's own PDF viewer shows the pages; this finds the words so a lesson can be built from them.
//
// It handles the common cases: Flate-compressed content, compressed object streams, fonts with a
// ToUnicode map (what Word, PowerPoint, Google Docs, LibreOffice, Chrome and LaTeX export) and
// simple Latin fonts without one. It returns no text for scans (pages that are pictures),
// encrypted files, and fonts that carry no Unicode map; callers must treat empty text as
// "viewable, but not readable".
const zlib = require('node:zlib');

const MAX_STREAM = 40 * 1024 * 1024, MAX_TOTAL = 150 * 1024 * 1024, MAX_PAGES = 2000, MAX_TEXT = 2000000;
const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set('()<>[]{}/%'.split('').map(c => c.charCodeAt(0)));
// Windows-1252 code points for the 0x80-0x9F range; everything else in a simple font maps to Latin-1.
const CP1252 = '€�‚ƒ„…†‡ˆ‰Š‹Œ�Ž��‘’“”•–—˜™š›œ�žŸ';

class Ref { constructor(n) { this.n = n; } }
class Name { constructor(v) { this.v = v; } }
class Op { constructor(v) { this.v = v; } }
const isDict = v => v instanceof Map;
const nameOf = v => v instanceof Name ? v.v : undefined;

// Tokenizer over a latin1 string. parse() returns PDF values; bare words come back as Op.
function reader(s, start = 0) {
  let i = start;
  const skip = () => { for (;;) { while (i < s.length && WS.has(s.charCodeAt(i))) i++; if (s[i] === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; } else return; } };
  function literal() {
    let out = '', depth = 1; i++;
    while (i < s.length) {
      const c = s[i++];
      if (c === '\\') {
        const e = s[i++];
        if (e === 'n') out += '\n'; else if (e === 'r') out += '\r'; else if (e === 't') out += '\t'; else if (e === 'b') out += '\b'; else if (e === 'f') out += '\f';
        else if (e >= '0' && e <= '7') { let o = e; while (o.length < 3 && s[i] >= '0' && s[i] <= '7') o += s[i++]; out += String.fromCharCode(parseInt(o, 8) & 255); }
        else if (e === '\r') { if (s[i] === '\n') i++; } else if (e === '\n') { /* line continuation */ } else if (e !== undefined) out += e;
      } else if (c === '(') { depth++; out += c; } else if (c === ')') { if (--depth === 0) break; out += c; } else out += c;
    }
    return out;
  }
  function hex() {
    let h = ''; i++;
    while (i < s.length && s[i] !== '>') { const c = s[i++]; if (/[0-9a-fA-F]/.test(c)) h += c; }
    i++; if (h.length % 2) h += '0';
    let out = ''; for (let k = 0; k < h.length; k += 2) out += String.fromCharCode(parseInt(h.substr(k, 2), 16));
    return out;
  }
  function word() { const a = i; while (i < s.length && !WS.has(s.charCodeAt(i)) && !DELIM.has(s.charCodeAt(i))) i++; return s.slice(a, i); }
  function parse(depth = 0) {
    skip(); if (i >= s.length) return undefined;
    if (depth > 60) throw new Error('nesting');
    const c = s[i];
    if (c === '(') return { str: literal() };
    if (c === '<') {
      if (s[i + 1] !== '<') return { str: hex() };
      i += 2; const map = new Map();
      for (;;) { skip(); if (i >= s.length) break; if (s[i] === '>' && s[i + 1] === '>') { i += 2; break; } const k = parse(depth + 1); if (!(k instanceof Name)) { if (k === undefined) break; continue; } const v = parse(depth + 1); if (v === undefined) break; map.set(k.v, v); }
      return map;
    }
    if (c === '[') { i++; const arr = []; for (;;) { skip(); if (i >= s.length) break; if (s[i] === ']') { i++; break; } const v = parse(depth + 1); if (v === undefined) break; arr.push(v); } return arr; }
    if (c === '/') { i++; return new Name(word().replace(/#([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))); }
    if (c === ')' || c === ']' || c === '>' || c === '{' || c === '}') { i++; return new Op(c); }
    const w = word(); if (!w) { i++; return new Op(c); }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      // "12 0 R" is a reference; look ahead without consuming on failure.
      if (/^\d+$/.test(w)) { const m = /^[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+R(?![^\0\t\n\f\r ()<>\[\]{}\/%])/.exec(s.slice(i, i + 40)); if (m) { i += m[0].length; return new Ref(Number(w)); } }
      return Number(w);
    }
    if (w === 'true') return true; if (w === 'false') return false; if (w === 'null') return null;
    return new Op(w);
  }
  return { parse, skip, get pos() { return i; }, set pos(v) { i = v; } };
}

// PNG and TIFF predictors, used by compressed object streams.
function unpredict(data, parms) {
  const predictor = Number(parms.get('Predictor')) || 1; if (predictor < 2) return data;
  const colors = Number(parms.get('Colors')) || 1, bits = Number(parms.get('BitsPerComponent')) || 8, columns = Number(parms.get('Columns')) || 1;
  const bpp = Math.max(1, (colors * bits + 7) >> 3), rowLen = (colors * bits * columns + 7) >> 3;
  if (predictor === 2) { const out = Buffer.from(data); for (let r = 0; r + rowLen <= out.length; r += rowLen) for (let x = bpp; x < rowLen; x++) out[r + x] = (out[r + x] + out[r + x - bpp]) & 255; return out; }
  const rows = Math.floor(data.length / (rowLen + 1)), out = Buffer.alloc(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)], src = r * (rowLen + 1) + 1, dst = r * rowLen;
    for (let x = 0; x < rowLen; x++) {
      const a = x >= bpp ? out[dst + x - bpp] : 0, b = r ? out[dst - rowLen + x] : 0, c = r && x >= bpp ? out[dst - rowLen + x - bpp] : 0;
      let add = 0;
      if (type === 1) add = a; else if (type === 2) add = b; else if (type === 3) add = (a + b) >> 1;
      else if (type === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + x] = (data[src + x] + add) & 255;
    }
  }
  return out;
}

function ascii85(text) {
  const end = text.indexOf('~>'), src = (end < 0 ? text : text.slice(0, end)).replace(/^<~/, '').replace(/[\0\t\n\f\r ]/g, ''), out = [];
  for (let i = 0; i < src.length;) {
    if (src[i] === 'z') { out.push(0, 0, 0, 0); i++; continue; }
    const group = src.slice(i, i + 5); i += 5;
    let v = 0; for (let k = 0; k < 5; k++) v = v * 85 + (k < group.length ? group.charCodeAt(k) - 33 : 84);
    const bytes = [Math.floor(v / 16777216) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...bytes.slice(0, group.length - 1));
  }
  return Buffer.from(out);
}

function parsePdf(buffer) {
  const s = buffer.toString('latin1'), objects = new Map();
  let budget = MAX_TOTAL, encrypted = /\/Encrypt[\s\/<\d]/.test(s.slice(Math.max(0, s.length - 4096))) ;
  const resolve = (v, hops = 0) => { while (v instanceof Ref && hops++ < 20) v = (objects.get(v.n) || {}).value; return v instanceof Ref ? undefined : v; };

  // Pass 1: every "N G obj" in file order. Later definitions replace earlier ones (incremental saves).
  const head = /(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj(?![A-Za-z])/g; let m;
  while ((m = head.exec(s))) {
    const r = reader(s, head.lastIndex); let value;
    try { value = r.parse(); } catch { continue; }
    const obj = { value }; let end = r.pos;
    if (isDict(value)) {
      r.skip();
      if (s.startsWith('stream', r.pos)) {
        let a = r.pos + 6; if (s[a] === '\r') a++; if (s[a] === '\n') a++;
        const len = value.get('Length'); let b = -1;
        if (typeof len === 'number' && len >= 0 && /^[\r\n ]{0,3}endstream/.test(s.substr(a + len, 12))) b = a + len;
        if (b < 0) { b = s.indexOf('endstream', a); if (b < 0) b = s.length; }
        obj.raw = [a, b]; end = b + 9;
      }
      if (value.has('Encrypt')) encrypted = true;
    }
    objects.set(Number(m[1]), obj); head.lastIndex = Math.max(head.lastIndex, end);
  }
  if (/trailer[\s\S]{0,2000}?\/Encrypt/.test(s)) encrypted = true;

  function streamData(obj) {
    if (!obj || !obj.raw || !isDict(obj.value)) return null;
    if (obj.data !== undefined) return obj.data;
    obj.data = null;
    let data = buffer.subarray(obj.raw[0], obj.raw[1]);
    let filters = resolve(obj.value.get('Filter')), parms = resolve(obj.value.get('DecodeParms'));
    filters = filters === undefined ? [] : Array.isArray(filters) ? filters.map(f => resolve(f)) : [filters];
    parms = Array.isArray(parms) ? parms.map(p => resolve(p)) : [parms];
    try {
      for (let k = 0; k < filters.length; k++) {
        const f = nameOf(filters[k]);
        if (f === 'FlateDecode' || f === 'Fl') {
          let inflated;
          try { inflated = zlib.inflateSync(data, { maxOutputLength: MAX_STREAM }); }
          catch (e) { if (e.code === 'ERR_BUFFER_TOO_LARGE') return null; inflated = zlib.inflateSync(data, { maxOutputLength: MAX_STREAM, finishFlush: zlib.constants.Z_SYNC_FLUSH }); }
          data = isDict(parms[k]) ? unpredict(inflated, parms[k]) : inflated;
        } else if (f === 'ASCIIHexDecode' || f === 'AHx') { data = Buffer.from(data.toString('latin1').replace(/[^0-9a-fA-F]/g, ''), 'hex'); }
        else if (f === 'ASCII85Decode' || f === 'A85') { data = ascii85(data.toString('latin1')); }
        else return null; // images and rarer filters: not text
        budget -= data.length; if (budget < 0) return null;
      }
    } catch { return null; }
    return (obj.data = data);
  }

  // Pass 2: objects stored inside compressed object streams.
  for (const [, obj] of [...objects]) {
    if (!isDict(obj.value) || nameOf(obj.value.get('Type')) !== 'ObjStm') continue;
    const data = streamData(obj); if (!data) continue;
    const text = data.toString('latin1'), n = Number(resolve(obj.value.get('N'))) || 0, first = Number(resolve(obj.value.get('First'))) || 0;
    const nums = text.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k < n && k * 2 + 1 < nums.length; k++) {
      if (objects.has(nums[k * 2]) && !objects.get(nums[k * 2]).fromStream) continue; // a later plain object wins
      try { const value = reader(text, first + nums[k * 2 + 1]).parse(); objects.set(nums[k * 2], { value, fromStream: true }); if (isDict(value) && value.has('Encrypt')) encrypted = true; } catch { /* skip a damaged entry */ }
    }
  }
  return { objects, resolve, streamData, encrypted };
}

// A font's ToUnicode CMap: code -> string, plus the byte length of its codes.
function toUnicode(text) {
  const map = new Map(); let bytes = 0;
  const u16 = h => { let out = ''; for (let k = 0; k + 3 < h.length; k += 4) out += String.fromCharCode(parseInt(h.substr(k, 4), 16)); return h.length === 2 ? String.fromCharCode(parseInt(h, 16)) : out; };
  for (const block of text.match(/begincodespacerange[\s\S]*?endcodespacerange/g) || []) for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) bytes = Math.max(bytes, m[1].length / 2);
  for (const block of text.match(/beginbfchar[\s\S]*?endbfchar/g) || []) for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) { map.set(parseInt(m[1], 16), u16(m[2])); bytes = bytes || m[1].length / 2; }
  for (const block of text.match(/beginbfrange[\s\S]*?endbfrange/g) || []) {
    for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]*)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(m[1], 16), hi = Math.min(parseInt(m[2], 16), lo + 65535); bytes = bytes || m[1].length / 2;
      if (m[3] !== undefined) { const base = u16(m[3]); if (!base) continue; const last = base.charCodeAt(base.length - 1); for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + c - lo)); }
      else { const list = [...m[4].matchAll(/<([0-9a-fA-F]*)>/g)]; for (let c = lo; c <= hi && c - lo < list.length; c++) map.set(c, u16(list[c - lo][1])); }
    }
  }
  return { map, bytes: bytes || 1 };
}

function pdfText(buffer) {
  if (buffer.subarray(0, 1024).indexOf('%PDF-') < 0) throw new Error('not a pdf');
  const { objects, resolve, streamData, encrypted } = parsePdf(buffer);
  const fonts = new Map(); // font object -> decoder
  function decoder(fontValue) {
    const font = resolve(fontValue); if (!isDict(font)) return null;
    if (fonts.has(font)) return fonts.get(font);
    let d = null; const tu = font.get('ToUnicode');
    const cmap = tu instanceof Ref ? streamData(objects.get(tu.n)) : null;
    if (cmap) {
      const { map, bytes } = toUnicode(cmap.toString('latin1'));
      d = str => { let out = ''; for (let k = 0; k + bytes <= str.length; k += bytes) { let code = 0; for (let b = 0; b < bytes; b++) code = code * 256 + str.charCodeAt(k + b); const u = map.get(code); out += u !== undefined ? u : bytes === 1 && code >= 32 ? String.fromCharCode(code) : ''; } return out; };
    } else if (nameOf(font.get('Subtype')) !== 'Type0') {
      d = str => { let out = ''; for (let k = 0; k < str.length; k++) { const c = str.charCodeAt(k); out += c >= 0x80 && c <= 0x9F ? CP1252[c - 0x80] : c < 32 && c !== 9 ? '' : String.fromCharCode(c); } return out; };
    } // a composite font without a Unicode map cannot be read
    fonts.set(font, d); return d;
  }

  // Page list in reading order, with inherited resources.
  const pages = [], seen = new Set();
  (function walk(node, inherited, depth) {
    const v = resolve(node); if (!isDict(v) || seen.has(v) || depth > 50 || pages.length >= MAX_PAGES) return; seen.add(v);
    const resources = v.has('Resources') ? v.get('Resources') : inherited, kids = resolve(v.get('Kids'));
    if (Array.isArray(kids)) for (const k of kids) walk(k, resources, depth + 1);
    else if (nameOf(v.get('Type')) === 'Page' || v.has('Contents')) pages.push({ page: v, resources });
  })((() => { for (const [, o] of objects) if (isDict(o.value) && nameOf(o.value.get('Type')) === 'Catalog') return o.value.get('Pages'); })(), undefined, 0);
  if (!pages.length) for (const [, o] of [...objects].sort((a, b) => a[0] - b[0])) if (isDict(o.value) && nameOf(o.value.get('Type')) === 'Page' && pages.length < MAX_PAGES) pages.push({ page: o.value, resources: o.value.get('Resources') });

  const out = []; let total = 0;
  for (const { page, resources } of pages) {
    if (encrypted || total > MAX_TEXT) { out.push(''); continue; }
    let contents = resolve(page.get('Contents')); const chunks = [];
    for (const c of Array.isArray(contents) ? contents : [page.get('Contents')]) { const ref = c instanceof Ref ? objects.get(c.n) : null; const data = ref ? streamData(ref) : null; if (data) chunks.push(data.toString('latin1')); }
    const res = resolve(resources), fontDict = isDict(res) ? resolve(res.get('Font')) : undefined;
    const text = chunks.length ? pageText(chunks.join('\n'), name => isDict(fontDict) ? decoder(fontDict.get(name)) : null) : '';
    total += text.length; out.push(text);
  }
  return { pages: out.length, encrypted, textPages: out, text: out.filter(Boolean).join('\n\n') };
}

// Interpret the text operators of one page's content stream.
function pageText(content, fontFor) {
  const r = reader(content), stack = [], lines = [];
  let line = '', decode = null, size = 12, y = null, lineY = null, leading = 0, tokens = 0;
  let x = 0, scaleX = 1, scaleY = 1, run = 0; // origin of the current run, text-matrix scale, characters shown since the last move
  // Symbol-font bullets with no Unicode meaning are dropped.
  const flush = () => { const t = line.replace(/[\uE000-\uF8FF\uFFFD]/g, '').replace(/\s+/g, ' ').trim(); if (t) lines.push(t); line = ''; };
  // A new baseline starts a new line. On the same baseline a move is a gap between runs: usually a
  // word or column break, but after a very short run it is often just kerning inside a word
  // ("A" then "TP"), so the gap is compared with a rough width of what was just shown.
  const moveTo = (newX, newY) => {
    if (lineY !== null && Math.abs(newY - lineY) > Math.max(1, size * scaleY * 0.4)) flush();
    else if (line && !/[\s\u00AD-]$/.test(line)) { const gap = (newX - x) / scaleX - run * size * 0.5; if (!(run > 0 && run <= 3 && gap < size * 0.25)) line += ' '; }
    x = newX; y = newY; lineY = newY; run = 0;
  };
  const show = str => { if (!decode || typeof str !== 'string') return; if (lineY === null) lineY = y; const t = decode(str); line += t; run += t.length; };
  for (;;) {
    let t; try { t = r.parse(); } catch { break; }
    if (t === undefined || ++tokens > 3000000) break;
    if (!(t instanceof Op)) { stack.push(t); if (stack.length > 400) stack.shift(); continue; }
    const a = stack, n = a.length;
    switch (t.v) {
      case 'BT': x = 0; y = 0; scaleX = 1; scaleY = 1; break;
      case 'ET': break;
      case 'Tf': { const f = a[n - 2]; decode = f instanceof Name ? fontFor(f.v) : null; if (typeof a[n - 1] === 'number' && a[n - 1] > 0) size = a[n - 1]; break; }
      case 'TL': if (typeof a[n - 1] === 'number') leading = a[n - 1]; break;
      case 'Td': case 'TD': if (typeof a[n - 1] === 'number' && typeof a[n - 2] === 'number') { if (t.v === 'TD') leading = -a[n - 1]; moveTo(x + a[n - 2] * scaleX, (y === null ? 0 : y) + a[n - 1] * scaleY); } break;
      case 'Tm': if (n >= 6 && a.slice(n - 6).every(v => typeof v === 'number')) { const sx = Math.abs(a[n - 6]) || Math.abs(a[n - 5]) || 1, sy = Math.abs(a[n - 3]) || Math.abs(a[n - 4]) || 1; moveTo(a[n - 2], a[n - 1]); scaleX = sx; scaleY = sy; } break;
      case 'T*': moveTo(x, (y === null ? 0 : y) - (leading || size) * scaleY); break;
      case 'Tj': if (a[n - 1] && a[n - 1].str !== undefined) show(a[n - 1].str); break;
      case "'": moveTo(x, (y === null ? 0 : y) - (leading || size) * scaleY); if (a[n - 1] && a[n - 1].str !== undefined) show(a[n - 1].str); break;
      case '"': moveTo(x, (y === null ? 0 : y) - (leading || size) * scaleY); if (a[n - 1] && a[n - 1].str !== undefined) show(a[n - 1].str); break;
      case 'TJ': if (Array.isArray(a[n - 1])) for (const part of a[n - 1]) { if (part && part.str !== undefined) show(part.str); else if (typeof part === 'number' && part < -200 && line && !/\s$/.test(line)) line += ' '; } break;
      case 'ID': { // inline image: skip its binary data
        const end = content.slice(r.pos).search(/[\0\t\n\f\r ]EI(?![A-Za-z0-9])/); r.pos = end < 0 ? content.length : r.pos + end + 3; break; }
      default: break;
    }
    stack.length = 0;
  }
  flush();
  return lines.join('\n');
}

module.exports = { pdfText };
