'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start } = require('./helpers');
const { extract, view } = require('../extract');
const { zip, slide, pptx, docx, xlsx, pdf, PAGE1, PAGE2, SCAN, b64 } = require('./fixtures');

test('PDF text: fonts, kerning, gaps, inline images, scans, protected and damaged files', () => {
  for (const compress of [true, false]) {
    const read = extract('notes.pdf', pdf([PAGE1, PAGE2], { compress }));
    assert.deepEqual([read.kind, read.pages, read.encrypted], ['pdf', 2, false]);
    // Escaped parentheses, kerning kept inside a word, a wide gap becomes a space, a Unicode-mapped font,
    // Windows-1252 quotes; the font with no Unicode map is skipped, not guessed.
    assert.equal(read.text, 'Series (and parallel) circuits\nIn a series circuit the same current flows. Next\nΔABCfifi\n\ncafé “quoted”\nSecond line');
  }
  assert.deepEqual(view('pdf', pdf([PAGE1])), { kind: 'pdf', pages: 1, encrypted: false });
  const scan = extract('scan.pdf', pdf([SCAN]));
  assert.deepEqual([scan.text, scan.pages], ['', 1]);
  const locked = Buffer.from(pdf([PAGE1]).toString('latin1').replace('/Root', '/Encrypt 99 0 R /Root'), 'latin1');
  assert.deepEqual([extract('locked.pdf', locked).encrypted, extract('locked.pdf', locked).text], [true, '']);
  assert.throws(() => extract('fake.pdf', Buffer.from('<html>not a pdf</html>')), /not a valid PDF/);
  assert.equal(extract('junk.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5000, 7)])).text, '', 'a damaged PDF does not throw');
});

test('Excel and CSV: sheets, strings, dates, formulas, limits', () => {
  const book = view('xlsx', xlsx());
  assert.deepEqual(book.sheets.map(s => s.name), ['Grades & marks', 'Empty'], 'names and order come from the workbook');
  assert.deepEqual(book.sheets[0].rows, [['Student', 'Quiz 1', '', 'Joined', '', '', '', ''], ['', '', '', '', '', '', '', ''],
    ['Ada <L>', '0.3', 'TRUE', '2026-12-13', '2026-12-13 18:00', '2.5', '=SUM(B3:B3)', 'text result']]);
  assert.deepEqual(book.sheets[1].rows, []);
  assert.equal(extract('marks.xlsx', xlsx()).text, 'Grades & marks\nStudent\tQuiz 1\t\tJoined\nAda <L>\t0.3\tTRUE\t2026-12-13\t2026-12-13 18:00\t2.5\t=SUM(B3:B3)\ttext result');
  assert.throws(() => extract('x.xlsx', zip([['docProps/app.xml', '<x/>']])), /No workbook/);
  const wide = zip([['xl/workbook.xml', '<workbook><sheets><sheet name="Big" r:id="r1"/></sheets></workbook>'], ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/s.xml"/></Relationships>'],
    ['xl/worksheets/s.xml', '<worksheet><sheetData>' + Array.from({ length: 600 }, (_, i) => '<row r="' + (i + 1) + '"><c r="A' + (i + 1) + '"><v>' + i + '</v></c><c r="ZZ' + (i + 1) + '"><v>1</v></c></row>').join('') + '</sheetData></worksheet>']]);
  const big = view('xlsx', wide).sheets[0];
  assert.deepEqual([big.rows.length, big.rows[0].length, big.truncated], [500, 1, true]);

  const csv = '﻿name;score\r\n"Lovelace; Ada";9,5\r\n\r\n"Two\nlines";"say ""hi"""\r\n';
  assert.deepEqual(view('csv', Buffer.from(csv)).sheets[0].rows, [['name', 'score'], ['Lovelace; Ada', '9,5'], ['Two\nlines', 'say "hi"']]);
  assert.equal(extract('t.csv', Buffer.from('a,b\n1,2\n')).text, 'a\tb\n1\t2');
});

test('Word and PowerPoint views: structure, slide order, speaker notes', () => {
  const word = zip([['word/document.xml', '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Plants</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Light</w:t></w:r></w:p>'
    + '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Bullet</w:t></w:r></w:p><w:tbl><w:tblPr/><w:tr><w:trPr/><w:tc><w:tcPr/><w:p><w:r><w:t>A</w:t></w:r></w:p><w:p><w:r><w:t>a2</w:t></w:r></w:p></w:tc>'
    + '<w:tc><w:tbl><w:tr><w:tc><w:p><w:r><w:t>nested</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>After.</w:t></w:r></w:p></w:body></w:document>']]);
  assert.deepEqual(view('docx', word).blocks, [{ type: 'heading', level: 1, text: 'Plants' }, { type: 'heading', level: 3, text: 'Light' }, { type: 'item', text: 'Bullet' },
    { type: 'table', rows: [['A\na2', 'nested\nB']] }, { type: 'paragraph', text: 'After.' }]);
  assert.equal(extract('p.docx', word).text, 'Plants\n\nLight\n\nBullet\n\nA a2\tnested B\n\nAfter.');

  // Slides were reordered in PowerPoint: file names keep their old numbers, the presentation lists the new order.
  const deck = zip([['ppt/presentation.xml', '<p:presentation><p:sldIdLst><p:sldId id="1" r:id="rId9"/><p:sldId id="2" r:id="rId3"/></p:sldIdLst></p:presentation>'],
    ['ppt/_rels/presentation.xml.rels', '<Relationships><Relationship Id="rId3" Type="http://x/slide" Target="slides/slide1.xml"/><Relationship Id="rId9" Type="http://x/slide" Target="slides/slide2.xml"/></Relationships>'],
    ['ppt/slides/slide1.xml', slide('Was first, now second', 'Point')], ['ppt/slides/slide2.xml', slide('Moved to the front')],
    ['ppt/slides/_rels/slide2.xml.rels', '<Relationships><Relationship Id="r1" Type="http://x/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>'],
    ['ppt/notesSlides/notesSlide1.xml', '<p:notes><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Say this aloud</a:t></a:r></a:p></p:txBody></p:sp>'
      + '<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody></p:sp></p:notes>']]);
  assert.deepEqual(view('pptx', deck).slides, [{ number: 1, title: 'Moved to the front', lines: [], notes: 'Say this aloud' }, { number: 2, title: 'Was first, now second', lines: [{ text: 'Point', level: 0 }], notes: '' }]);
  assert.equal(extract('d.pptx', deck).text, 'Moved to the front\n\nWas first, now second\nPoint', 'speaker notes stay out of the lesson text');
  assert.throws(() => extract('old.ppt', Buffer.from('x')), /older Office format.*\.pptx/);
  assert.throws(() => extract('deck.key', Buffer.from('x')), /Keynote/);
});

test('viewing files through the API: every kind, staff only, unreadable PDFs kept but not lessons', async t => {
  const s = await start(); t.after(s.stop);
  const a = await s.owner(), teacher = await s.member(a, 'teacher'), student = await s.member(a, 'student'), b = await s.owner('Elsewhere');
  const F = '/v1/orgs/' + a.org + '/files', up = async (name, bytes) => (await s.api.post(F, { name, data: b64(bytes) }, teacher.token)).body;
  const deck = await up('deck.pptx', pptx()), essay = await up('essay.docx', docx()), sheet = await up('marks.xlsx', xlsx()), table = await up('t.csv', 'a,b\n1,2\n'), notes = await up('notes.pdf', pdf([PAGE1, PAGE2])), scan = await up('scan.pdf', pdf([SCAN])), plain = await up('n.md', '# Title\n\nText.');
  const see = async (f, who = teacher) => s.api.get('/v1/files/' + f.id + '/view', who.token);
  assert.equal((await see(deck)).body.slides[0].title, 'Circuits');
  assert.equal((await see(essay, a)).body.blocks.length, 2);
  assert.deepEqual((await see(sheet)).body.sheets.map(x => x.name), ['Grades & marks', 'Empty']);
  assert.deepEqual((await see(table)).body.sheets[0].rows, [['a', 'b'], ['1', '2']]);
  assert.deepEqual((await see(plain)).body, { id: plain.id, name: 'n.md', readable: true, kind: 'md', text: '# Title\n\nText.' });
  assert.deepEqual((await see(notes)).body, { id: notes.id, name: 'notes.pdf', readable: true, kind: 'pdf', pages: 2, encrypted: false });
  assert.equal(notes.readable, true); assert.match(notes.preview, /^Series \(and parallel\) circuits/);
  assert.equal((await see(deck, student)).status, 403); assert.equal((await see(deck, b)).status, 404);
  // A scan is stored and viewable, is listed as unreadable, and cannot start a lesson.
  assert.deepEqual([scan.readable, scan.passages, (await see(scan)).body.readable], [false, 0, false]);
  const refused = await s.api.post('/v1/files/' + scan.id + '/lesson', { level: 'Beginner', minutes: 10 }, teacher.token);
  assert.equal(refused.status, 400); assert.match(refused.body.error, /no readable text/);
  // A lesson job from a PDF uses the words that were read.
  const job = (await s.api.post('/v1/files/' + notes.id + '/lesson', { level: 'Beginner', minutes: 10 }, teacher.token)).body;
  let done; for (let i = 0; i < 50 && !(done && done.state === 'ready'); i++) { await new Promise(r => setTimeout(r, 20)); done = (await s.api.get('/v1/jobs/' + job.id, teacher.token)).body; }
  assert.match(done.document.sections[0].narration, /same current flows/);
  // The page that shows PDFs allows blob frames and nothing wider.
  const csp = (await fetch(s.base + '/dashboard')).headers.get('content-security-policy');
  assert.equal(csp, "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src blob:; object-src blob:; img-src 'self' blob:; media-src 'self' blob:");
});
