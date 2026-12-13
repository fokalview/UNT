'use strict';
// Builders for real file bytes used by the tests: ZIP-based Office files and a small PDF.
const zlib = require('node:zlib');

// A small ZIP writer so the tests can build real .pptx and .docx files.
function zip(entries, { store = false, encrypted = false } = {}) {
  const locals = [], central = []; let offset = 0;
  for (const [name, content] of entries) {
    const raw = Buffer.from(content), data = store ? raw : zlib.deflateRawSync(raw), n = Buffer.from(name);
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(encrypted ? 1 : 0, 6); head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt32LE(zlib.crc32(raw), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(encrypted ? 1 : 0, 8); dir.writeUInt16LE(store ? 0 : 8, 10);
    dir.writeUInt32LE(zlib.crc32(raw), 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(head, n, data); central.push(dir, n); offset += 30 + n.length + data.length;
  }
  const dirBytes = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dirBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dirBytes, end]);
}
const slide = (title, ...lines) => '<p:sld xmlns:a="x"><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>' + title + '</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody>' + lines.map(l => '<a:p><a:r><a:t>' + l + '</a:t></a:r></a:p>').join('') + '</p:txBody></p:sp></p:sld>';
const pptx = () => zip([['[Content_Types].xml', '<Types/>'], ['ppt/slides/slide10.xml', slide('Tenth slide')], ['ppt/slides/slide2.xml', slide('Ohm&apos;s law', 'V = I &#215; R &amp; more')], ['ppt/slides/slide1.xml', slide('Circuits', 'A closed switch completes a circuit.')], ['ppt/notesSlides/notesSlide1.xml', slide('SPEAKER NOTE')]]);
const docx = () => zip([['word/document.xml', '<w:document><w:body><w:p><w:r><w:t>First paragraph.</w:t></w:r></w:p><w:p><w:pPr/></w:p><w:p><w:r><w:t xml:space="preserve">Second </w:t></w:r><w:r><w:tab/><w:t>paragraph &lt;here&gt;.</w:t></w:r></w:p></w:body></w:document>']]);
const b64 = b => Buffer.from(b).toString('base64');
// A small PDF writer: numbered objects, an optional compressed stream each, a cross-reference table.
// Fonts: F1 simple Latin, F2 composite with a Unicode map, F3 composite with none.
function pdf(pageStreams, { compress = true } = {}) {
  const objs = [], add = (dict, stream) => { objs.push({ dict, stream }); return objs.length; };
  const cmap = '/CIDInit /ProcSet findresource begin begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange 2 beginbfchar <0001> <0394> <0002> <00660069> endbfchar 1 beginbfrange <0010> <0012> <0041> endbfrange endcmap';
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const tu = add('<<', cmap), f2 = add('<< /Type /Font /Subtype /Type0 /BaseFont /Test /ToUnicode ' + tu + ' 0 R >>'), f3 = add('<< /Type /Font /Subtype /Type0 /BaseFont /NoMap >>');
  const pagesId = objs.length + 1 + pageStreams.length * 2, kids = [];
  for (const content of pageStreams) { const c = add('<<', content); kids.push(add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 612 792] /Contents ' + c + ' 0 R >>')); }
  add('<< /Type /Pages /Count ' + kids.length + ' /Kids [' + kids.map(k => k + ' 0 R').join(' ') + '] /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R /F3 ' + f3 + ' 0 R >> >> >>');
  const catalog = add('<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>');
  const parts = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')], offsets = []; let at = parts[0].length;
  objs.forEach((o, i) => {
    let body;
    if (o.stream === undefined) body = Buffer.from(o.dict + '\n', 'latin1');
    else { const data = compress ? zlib.deflateSync(Buffer.from(o.stream, 'latin1')) : Buffer.from(o.stream, 'latin1'); body = Buffer.concat([Buffer.from(o.dict + ' /Length ' + data.length + (compress ? ' /Filter /FlateDecode' : '') + ' >>\nstream\n', 'latin1'), data, Buffer.from('\nendstream\n', 'latin1')]); }
    const chunk = Buffer.concat([Buffer.from((i + 1) + ' 0 obj\n', 'latin1'), body, Buffer.from('endobj\n', 'latin1')]); offsets.push(at); at += chunk.length; parts.push(chunk);
  });
  parts.push(Buffer.from('xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + catalog + ' 0 R >>\nstartxref\n' + at + '\n%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}
const PAGE1 = 'BT /F1 12 Tf 72 720 Td (Series \\(and parallel\\) circuits) Tj 0 -16 Td [(In a series circuit the same curr) -20 (ent flows.) -400 (Next)] TJ /F2 12 Tf 0 -16 Td <0001> Tj <00100011001200020002> Tj ET';
const PAGE2 = 'q 1 0 0 1 0 0 cm BI /W 1 /H 1 /BPC 8 /CS /G ID \x00 EI Q BT /F1 10 Tf 1 0 0 1 72 700 Tm (caf\\351 \\223quoted\\224) Tj 1 0 0 1 72 688 Tm (Second line) Tj /F3 10 Tf 0 -14 Td <00410042> Tj ET';
const SCAN = 'q 100 0 0 100 0 0 cm /Im1 Do Q';
const xlsx = () => zip([
  ['xl/workbook.xml', '<workbook><sheets><sheet name="Grades &amp; marks" sheetId="1" r:id="rId2"/><sheet name="Empty" sheetId="2" r:id="rId3"/></sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId2" Type="http://x/worksheet" Target="worksheets/sheet7.xml"/><Relationship Id="rId3" Type="http://x/worksheet" Target="/xl/worksheets/sheet8.xml"/></Relationships>'],
  ['xl/sharedStrings.xml', '<sst><si><t>Student</t></si><si><r><t>Qu</t></r><r><t xml:space="preserve">iz 1</t></r><rPh><t>IGNORED</t></rPh></si><si><t>Ada &lt;L&gt;</t></si></sst>'],
  ['xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="0.0&quot;d&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>'],
  ['xl/worksheets/sheet7.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Joined</t></is></c></row>'
    + '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>0.30000000000000004</v></c><c r="C3" t="b"><v>1</v></c><c r="D3" s="1"><v>46369</v></c><c r="E3" s="2"><v>46369.75</v></c><c r="F3" s="3"><v>2.5</v></c><c r="G3"><f>SUM(B3:B3)</f><v></v></c><c r="H3" t="str"><f>A3</f><v>text result</v></c></row></sheetData></worksheet>'],
  ['xl/worksheets/sheet8.xml', '<worksheet><sheetData/></worksheet>']]);

module.exports = { zip, slide, pptx, docx, xlsx, pdf, PAGE1, PAGE2, SCAN, b64 };
