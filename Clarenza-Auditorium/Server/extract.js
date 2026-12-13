'use strict';
// Turns an uploaded teaching file into plain text passages. Node built-ins only.
// Supported: .txt, .md, .pptx (slide text, in slide order) and .docx (paragraph text).
// Images, speaker notes, tables' layout, animations and embedded media are not converted.
const zlib = require('node:zlib');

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
// Text of one XML paragraph: runs joined, explicit tabs and breaks kept as spaces.
function paragraphs(xml, p, t) {
  const out = [], para = new RegExp('<' + p + '[ >][\\s\\S]*?</' + p + '>', 'g'), run = new RegExp('<' + t + '(?: [^>]*)?>([\\s\\S]*?)</' + t + '>|<(?:w:tab|w:br|a:br)[ /]', 'g');
  for (const block of xml.match(para) || []) {
    let line = '', m; run.lastIndex = 0;
    while ((m = run.exec(block))) line += m[1] === undefined ? ' ' : decode(m[1]);
    line = line.replace(/\s+/g, ' ').trim(); if (line) out.push(line);
  }
  return out;
}

// extract(name, buffer) -> { kind, text } where passages are separated by blank lines.
function extract(name, buffer) {
  const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1], kind = ext ? ext.toLowerCase() : '';
  if (kind === 'txt' || kind === 'md') {
    if (buffer.includes(0)) bad('This does not look like a text file.');
    return { kind, text: buffer.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim() };
  }
  if (kind === 'pptx') {
    const slides = readZip(buffer, n => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    const ordered = [...slides.keys()].sort((a, b) => Number(/\d+/.exec(a.slice(16))[0]) - Number(/\d+/.exec(b.slice(16))[0]));
    if (!ordered.length) bad('No slides were found in this presentation.');
    return { kind, text: ordered.map(n => paragraphs(slides.get(n), 'a:p', 'a:t').join('\n')).filter(Boolean).join('\n\n') };
  }
  if (kind === 'docx') {
    const doc = readZip(buffer, n => n === 'word/document.xml').get('word/document.xml');
    if (doc === undefined) bad('No document text was found in this file.');
    return { kind, text: paragraphs(doc, 'w:p', 'w:t').join('\n\n') };
  }
  bad('Upload a .txt, .md, .pptx or .docx file. For a PDF, export it to Word or text first.');
}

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

module.exports = { extract, toPassages, readZip, ExtractError };
