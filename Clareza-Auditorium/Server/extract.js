'use strict';
// Reads an uploaded teaching file two ways, with Node built-ins only:
//   extract(name, buffer) -> { kind, text }   plain text, the source for a lesson
//   view(kind, buffer)    -> a structure the dashboard draws so the file can be looked at
// Supported: .pdf, .docx, .pptx, .xlsx, .csv, .txt, .md.
// Office files are shown as their content (headings, paragraphs, tables, slides, sheets), not as a
// pixel copy of the page: fonts, colours, pictures, charts and animations are not reproduced.
// A PDF is shown by the browser's own viewer from the original bytes.
const zlib = require('node:zlib');
const { pdfText } = require('./pdf');

const MAX_ENTRIES = 5000, MAX_INFLATED = 30 * 1024 * 1024;
class ExtractError extends Error {}
const bad = message => { throw new ExtractError(message); };

// Minimal ZIP reader: central directory only, stored and deflate entries, no ZIP64, no encryption.
// `wanted(name)` selects the entries to inflate; everything else is never decompressed.
function readZip(buffer, wanted) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535); i--) if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) bad('This file is not a valid Office document.');
  const count = buffer.readUInt16LE(eocd + 10), size = buffer.readUInt32LE(eocd + 12);
  let offset = buffer.readUInt32LE(eocd + 16);
  if (count === 0xFFFF || offset === 0xFFFFFFFF || count > MAX_ENTRIES || offset + size > buffer.length) bad('This document is too large or uses an unsupported format.');
  const files = new Map(); let total = 0;
  for (let n = 0; n < count; n++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) bad('This file is not a valid Office document.');
    const flags = buffer.readUInt16LE(offset + 8), method = buffer.readUInt16LE(offset + 10), packed = buffer.readUInt32LE(offset + 20), unpacked = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28), extra = buffer.readUInt16LE(offset + 30), comment = buffer.readUInt16LE(offset + 32), local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extra + comment;
    if (!wanted(name)) continue;
    if (flags & 1) bad('Password-protected documents cannot be read.');
    if (packed === 0xFFFFFFFF || unpacked === 0xFFFFFFFF || local === 0xFFFFFFFF) bad('This document is too large or uses an unsupported format.');
    total += unpacked; if (total > MAX_INFLATED) bad('This document expands to more than 30 MB of text.');
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) bad('This file is not a valid Office document.');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (start + packed > buffer.length) bad('This file is not a valid Office document.');
    const data = buffer.subarray(start, start + packed);
    let content;
    if (method === 0) content = data;
    else if (method === 8) { try { content = zlib.inflateRawSync(data, { maxOutputLength: Math.min(MAX_INFLATED, unpacked + 1024) }); } catch { bad('This document could not be decompressed.'); } }
    else bad('This document uses an unsupported compression method.');
    files.set(name, content.toString('utf8'));
  }
  return files;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] === undefined ? m : ENTITIES[e];
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : '';
});
const attr = (tag, name) => { const m = new RegExp('\\b' + name + '="([^"]*)"').exec(tag); return m ? decode(m[1]) : undefined; };
// Text of one XML paragraph: runs joined, explicit tabs and breaks kept as spaces.
function runText(block, t) {
  const run = new RegExp('<' + t + '(?: [^>]*)?>([\\s\\S]*?)</' + t + '>|<(?:w:tab|w:br|a:br)[ /]', 'g');
  let line = '', m;
  while ((m = run.exec(block))) line += m[1] === undefined ? ' ' : decode(m[1]);
  return line.replace(/\s+/g, ' ').trim();
}
// Relationship file: id -> target path, resolved against the folder of the part that owns it.
function rels(xml, base) {
  const map = new Map();
  for (const m of (xml || '').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id'), target = attr(m[0], 'Target'); if (!id || !target || attr(m[0], 'TargetMode') === 'External') continue;
    const parts = (target[0] === '/' ? target.slice(1) : base + target).split('/'), out = [];
    for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
    map.set(id, { path: out.join('/'), type: (attr(m[0], 'Type') || '').split('/').pop() });
  }
  return map;
}

// ---------- Word ----------
function docxView(buffer) {
  const xml = readZip(buffer, n => n === 'word/document.xml').get('word/document.xml');
  if (xml === undefined) bad('No document text was found in this file.');
  const blocks = [], token = /<w:tbl>|<\/w:tbl>|<w:tr[ >]|<w:tc[ >]|<w:p[ >][\s\S]*?<\/w:p>/g;
  let depth = 0, table = null, m;
  while ((m = token.exec(xml)) && blocks.length < 5000) {
    const t = m[0];
    if (t === '<w:tbl>') { if (++depth === 1) { table = { type: 'table', rows: [] }; blocks.push(table); } }
    else if (t === '</w:tbl>') { if (depth > 0 && --depth === 0) table = null; }
    else if (t.startsWith('<w:tr')) { if (depth === 1 && table.rows.length < 500) table.rows.push([]); }
    else if (t.startsWith('<w:tc')) { if (depth === 1 && table.rows.length) table.rows[table.rows.length - 1].push(''); }
    else {
      const text = runText(t, 'w:t'); if (!text) continue;
      if (depth > 0) { const row = table.rows[table.rows.length - 1]; if (row && row.length) row[row.length - 1] += (row[row.length - 1] ? '\n' : '') + text; continue; }
      const style = (/<w:pStyle\b[^>]*>/.exec(t) || [''])[0], name = attr(style, 'w:val') || '';
      const h = /^(?:Heading|heading|berschrift|Titre)\s?(\d)$/.exec(name);
      if (name === 'Title') blocks.push({ type: 'heading', level: 1, text });
      else if (h) blocks.push({ type: 'heading', level: Math.min(4, Number(h[1]) + 1), text });
      else if (/<w:numPr>/.test(t) || /^List/.test(name)) blocks.push({ type: 'item', text });
      else blocks.push({ type: 'paragraph', text });
    }
  }
  const text = blocks.map(b => b.type === 'table' ? b.rows.map(r => r.map(c => c.replace(/\n/g, ' ')).join('\t')).join('\n') : b.text).filter(Boolean).join('\n\n');
  return { kind: 'docx', blocks, text };
}

// ---------- PowerPoint ----------
function pptxView(buffer) {
  const files = readZip(buffer, n => /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d+\.xml|slides\/_rels\/slide\d+\.xml\.rels|notesSlides\/notesSlide\d+\.xml)$/.test(n));
  // Slide order comes from the presentation, not from file names: reordering slides does not rename them.
  const byId = rels(files.get('ppt/_rels/presentation.xml.rels'), 'ppt/'), order = [];
  for (const m of (files.get('ppt/presentation.xml') || '').matchAll(/<p:sldId\b[^>]*>/g)) { const r = byId.get(attr(m[0], 'r:id')); if (r && files.has(r.path) && !order.includes(r.path)) order.push(r.path); }
  if (!order.length) order.push(...[...files.keys()].filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a.slice(16))[0]) - Number(/\d+/.exec(b.slice(16))[0])));
  if (!order.length) bad('No slides were found in this presentation.');
  const paras = xml => (xml.match(/<a:p[ >][\s\S]*?<\/a:p>/g) || []).map(p => ({ text: runText(p, 'a:t'), level: Number(attr((/<a:pPr\b[^>]*>/.exec(p) || [''])[0], 'lvl')) || 0 })).filter(p => p.text);
  const slides = order.slice(0, 500).map((path, i) => {
    const xml = files.get(path); let title = ''; const lines = [];
    for (const shape of xml.match(/<p:sp>[\s\S]*?<\/p:sp>|<a:tbl>[\s\S]*?<\/a:tbl>/g) || []) {
      if (shape.startsWith('<a:tbl>')) { for (const row of shape.match(/<a:tr[ >][\s\S]*?<\/a:tr>/g) || []) { const cells = (row.match(/<a:tc[ >][\s\S]*?<\/a:tc>/g) || []).map(c => runText(c, 'a:t')); if (cells.some(Boolean)) lines.push({ text: cells.join(' | '), level: 0 }); } continue; }
      const ph = attr((/<p:ph\b[^>]*>/.exec(shape) || [''])[0], 'type'), ps = paras(shape);
      if ((ph === 'title' || ph === 'ctrTitle') && !title) title = ps.map(p => p.text).join(' ');
      else if (ph !== 'sldNum' && ph !== 'dt' && ph !== 'ftr') lines.push(...ps);
    }
    if (!title && !lines.length) lines.push(...paras(xml)); // text outside ordinary shapes
    const noteRel = [...rels(files.get(path.replace('slides/', 'slides/_rels/') + '.rels'), 'ppt/slides/').values()].find(r => r.type === 'notesSlide');
    const noteXml = noteRel && files.get(noteRel.path);
    const notes = noteXml ? (noteXml.match(/<p:sp>[\s\S]*?<\/p:sp>/g) || []).filter(sp => attr((/<p:ph\b[^>]*>/.exec(sp) || [''])[0], 'type') === 'body').flatMap(sp => paras(sp).map(p => p.text)).join('\n') : '';
    return { number: i + 1, title, lines, notes };
  });
  // Speaker notes are shown to the teacher in the viewer but are not part of the lesson source text.
  const text = slides.map(s => [s.title, ...s.lines.map(l => l.text)].filter(Boolean).join('\n')).filter(Boolean).join('\n\n');
  return { kind: 'pptx', slides, text };
}

// ---------- Excel and CSV ----------
const MAX_ROWS = 500, MAX_COLS = 50;
const colIndex = ref => { let n = 0; for (const c of ref) { if (c < 'A' || c > 'Z') break; n = n * 26 + c.charCodeAt(0) - 64; } return n - 1; };
// An Excel serial day number as an ISO date (and time when there is one). 1900 date system.
function serialDate(v) {
  const ms = Math.round((v - 25569) * 86400000); if (!Number.isFinite(ms) || v < 1 || v > 2958465) return String(v);
  const iso = new Date(ms).toISOString();
  return v % 1 === 0 ? iso.slice(0, 10) : v < 1 ? iso.slice(11, 16) : iso.slice(0, 16).replace('T', ' ');
}
function tidy(rows) {
  while (rows.length && rows[rows.length - 1].every(c => !c)) rows.pop();
  const width = Math.min(MAX_COLS, rows.reduce((w, r) => { let n = r.length; while (n && !r[n - 1]) n--; return Math.max(w, n); }, 0));
  return rows.map(r => Array.from({ length: width }, (_, i) => r[i] || ''));
}
function xlsxView(buffer) {
  const files = readZip(buffer, n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const book = files.get('xl/workbook.xml'); if (book === undefined) bad('No workbook was found in this file.');
  const shared = ((files.get('xl/sharedStrings.xml') || '').match(/<si>[\s\S]*?<\/si>|<si\/>/g) || []).map(si => decode([...si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join('')));
  // Which cell styles are dates: built-in date formats, or a custom format with day/month/year/hour letters.
  const styles = files.get('xl/styles.xml') || '', custom = new Map();
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) custom.set(attr(m[0], 'numFmtId'), attr(m[0], 'formatCode') || '');
  const dateStyle = ((/<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(styles) || [''])[0].match(/<xf\b[^>]*>/g) || []).map(xf => {
    const id = Number(attr(xf, 'numFmtId')); if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
    const code = custom.get(String(id)); return !!code && /[dmyh]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"|\\./g, '')) && !/^General$/i.test(code);
  });
  const byId = rels(files.get('xl/_rels/workbook.xml.rels'), 'xl/'), sheets = [];
  for (const m of book.matchAll(/<sheet\b[^>]*>/g)) {
    if (sheets.length >= 30) break;
    const r = byId.get(attr(m[0], 'r:id')), xml = r && files.get(r.path); if (xml === undefined) continue;
    const rows = []; let truncated = false, auto = 0;
    for (const rowXml of xml.match(/<row\b[\s\S]*?<\/row>/g) || []) {
      const index = Number(attr((/<row\b[^>]*>/.exec(rowXml) || [''])[0], 'r')) - 1; auto = Number.isInteger(index) && index >= 0 ? index : auto;
      if (auto >= MAX_ROWS) { truncated = true; break; }
      const row = rows[auto] = rows[auto] || []; auto++;
      let next = 0;
      for (const c of rowXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], 'r'), col = ref ? colIndex(ref) : next; next = col + 1;
        if (col < 0 || col >= MAX_COLS) { if (col >= MAX_COLS) truncated = true; continue; }
        const type = attr(c[1], 't'), inner = c[2] || '', v = (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1];
        let value = '';
        if (type === 'inlineStr') value = decode([...inner.matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
        else if (v === undefined || v === '') { const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner); value = f && f[1] ? '=' + decode(f[1]) : ''; } // a formula never calculated shows as its formula
        else if (type === 's') value = shared[Number(v)] || '';
        else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'str' || type === 'e') value = decode(v);
        else { const n = Number(v); value = !Number.isFinite(n) ? decode(v) : dateStyle[Number(attr(c[1], 's'))] ? serialDate(n) : String(Number(n.toPrecision(15))); }
        row[col] = value;
      }
    }
    for (let i = 0; i < rows.length; i++) rows[i] = rows[i] || [];
    sheets.push({ name: attr(m[0], 'name') || 'Sheet ' + (sheets.length + 1), rows: tidy(rows), truncated });
  }
  if (!sheets.length) bad('No sheets were found in this workbook.');
  return { kind: 'xlsx', sheets, text: sheetText(sheets) };
}
const sheetText = sheets => sheets.filter(s => s.rows.length).map(s => (sheets.length > 1 ? s.name + '\n' : '') + s.rows.map(r => r.join('\t').replace(/\t+$/, '')).filter(Boolean).join('\n')).join('\n\n');
function csvView(buffer) {
  if (buffer.includes(0)) bad('This does not look like a text file.');
  const src = buffer.toString('utf8').replace(/^﻿/, ''), first = src.split(/\r?\n/, 1)[0];
  const delimiter = [',', ';', '\t'].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', quoted = false, truncated = false;
  for (let i = 0; i <= src.length; i++) {
    const c = src[i];
    if (quoted) { if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else if (c === undefined) quoted = false; else cell += c; continue; }
    if (c === '"' && cell === '') { quoted = true; continue; }
    if (c === delimiter) { row.push(cell); cell = ''; continue; }
    if (c === '\n' || c === '\r' || c === undefined) {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(Boolean)) { if (rows.length >= MAX_ROWS) { truncated = true; break; } if (row.length > MAX_COLS) truncated = true; rows.push(row.map(x => x.trim())); }
      row = []; continue;
    }
    cell += c;
  }
  const sheets = [{ name: 'Data', rows: tidy(rows), truncated }];
  return { kind: 'csv', sheets, text: sheetText(sheets) };
}

// ---------- PDF and plain text ----------
function pdfView(buffer) {
  if (buffer.subarray(0, 1024).indexOf('%PDF-') < 0) bad('This file is not a valid PDF.');
  let read; try { read = pdfText(buffer); } catch { read = { pages: 0, encrypted: false, text: '' }; }
  return { kind: 'pdf', pages: read.pages, encrypted: read.encrypted, text: read.text };
}
function textView(kind, buffer) {
  if (buffer.includes(0)) bad('This does not look like a text file.');
  return { kind, text: buffer.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim() };
}

const READERS = { txt: b => textView('txt', b), md: b => textView('md', b), pdf: pdfView, docx: docxView, pptx: pptxView, xlsx: xlsxView, csv: csvView };
const OLDER = { doc: '.docx', xls: '.xlsx', ppt: '.pptx' }, APPLE = { pages: 'Pages', numbers: 'Numbers', key: 'Keynote' };
function kindOf(name) {
  const kind = ((/\.([a-z0-9]+)$/i.exec(name) || [])[1] || '').toLowerCase();
  if (READERS[kind]) return kind;
  if (OLDER[kind]) bad('This is the older Office format. Open it and save it as ' + OLDER[kind] + ', then upload that.');
  if (APPLE[kind]) bad('Export this from ' + APPLE[kind] + ' as PDF or as an Office file, then upload that.');
  bad('Upload a PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), CSV or text file.');
}
// view(kind, buffer) -> what the dashboard draws. The text is left out; it is stored separately.
function view(kind, buffer) { if (!READERS[kind]) bad('This file type cannot be shown.'); const { text, ...rest } = READERS[kind](buffer); return kind === 'txt' || kind === 'md' ? { kind, text } : rest; }
// extract(name, buffer) -> { kind, text } where passages are separated by blank lines.
function extract(name, buffer) { const kind = kindOf(name), read = READERS[kind](buffer); return { kind, text: read.text, pages: read.pages, encrypted: read.encrypted }; }

// Split text into lesson source passages within the generator's limits (100 passages, 50,000 characters).
// Short neighbours are merged so a bulleted slide or a run of one-line paragraphs stays together.
function toPassages(text, maxPassages = 100, maxChars = 50000, target = 600) {
  const blocks = text.split(/\n\s*\n/).map(b => b.replace(/[ \t]+/g, ' ').trim()).filter(Boolean), merged = [];
  for (const b of blocks) {
    const last = merged[merged.length - 1];
    if (last !== undefined && last.length < target / 3 && last.length + b.length + 1 <= target) merged[merged.length - 1] = last + '\n' + b;
    else merged.push(b);
  }
  const passages = []; let used = 0, truncated = false;
  for (const m of merged) {
    if (passages.length >= maxPassages || used >= maxChars) { truncated = true; break; }
    const piece = m.length > maxChars - used ? m.slice(0, maxChars - used) : m;
    if (piece.length < m.length) truncated = true;
    passages.push(piece); used += piece.length;
  }
  return { passages, truncated };
}

module.exports = { extract, view, toPassages, readZip, ExtractError };
