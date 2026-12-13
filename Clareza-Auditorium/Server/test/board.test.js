'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start, lesson, readEvents } = require('./helpers');
const { pptx, pdf, PAGE1, PAGE2, b64 } = require('./fixtures');
const { createRenderer } = require('../pages');

// A stand-in for the page drawer: n tiny "images" whose bytes say which page they are.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const fake = (n, gate) => ({ available: { office: true, pdf: true, webp: false }, render: async kind => { if (gate) await gate.promise; if (kind === 'csv') throw new Error('LibreOffice could not convert this file.'); return { pages: Array.from({ length: n }, (_, i) => ({ mime: 'image/png', width: 1, height: 1, data: Buffer.concat([PNG, Buffer.from('page' + (i + 1))]), text: 'Text of page ' + (i + 1) })) }; } });
const settle = async (s, id, token) => { for (let i = 0; i < 100; i++) { const f = (await s.api.get('/v1/files/' + id, token)).body; if (f.pageState !== 'pending') return f; await new Promise(r => setTimeout(r, 10)); } throw new Error('pages never settled'); };
const image = (s, id, n, token) => fetch(s.base + '/v1/files/' + id + '/pages/' + n, { headers: token ? { Authorization: 'Bearer ' + token } : {} });

async function classroom(s) {
  const a = await s.owner(), teacher = await s.member(a, 'teacher'), student = await s.member(a, 'student'), outsider = await s.member(a, 'student');
  const published = (await s.api.post('/v1/orgs/' + a.org + '/lessons', { scope: 'published', reviewed: true, document: lesson() }, teacher.token)).body.document;
  const up = async (name, bytes, who = teacher) => (await s.api.post('/v1/orgs/' + a.org + '/files', { name, data: b64(bytes) }, who.token)).body;
  return { a, teacher, student, outsider, published, up };
}

test('smart board: pages, host-only control, student access only to what was shown, recording', async t => {
  const s = await start({ renderer: fake(3) }); t.after(s.stop);
  const { a, teacher, student, outsider, published, up } = await classroom(s);
  const uploaded = await up('deck.pptx', pptx()); assert.equal(uploaded.pageState, 'pending');
  const deck = await settle(s, uploaded.id, teacher.token), other = await settle(s, (await up('private.pdf', pdf([PAGE1]))).id, teacher.token);
  assert.deepEqual([deck.pageState, deck.pages], ['ready', 3]);

  // Staff can open pages straight from the library; students cannot see the library at all.
  const info = (await s.api.get('/v1/files/' + deck.id + '/pages', teacher.token)).body;
  assert.deepEqual(info.pages, [1, 2, 3].map(page => ({ page, mime: 'image/png', width: 1, height: 1 })));
  assert.equal((await image(s, deck.id, 2, teacher.token)).status, 200);
  for (const route of ['/pages', '/pages/1/text', '/text']) assert.equal((await s.api.get('/v1/files/' + deck.id + route, student.token)).status, 404);
  assert.equal((await image(s, deck.id, 1, student.token)).status, 404); assert.equal((await image(s, deck.id, 1)).status, 401);

  // An invite-only class: only the host and people who joined with the code may see what is on its board.
  const session = (await s.api.post('/v1/orgs/' + a.org + '/sessions', { lessonId: published.id, visibility: 'invite' }, teacher.token)).body;
  const C = '/v1/sessions/' + session.id + '/control';
  assert.equal((await s.api.post('/v1/sessions/' + session.id + '/join', { code: session.joinCode }, student.token)).status, 200);
  assert.equal((await s.api.post(C, { action: 'board', fileId: deck.id }, student.token)).status, 403, 'students do not control the board');
  assert.equal((await s.api.post(C, { action: 'board', fileId: deck.id, page: 4 }, teacher.token)).status, 400);
  assert.equal((await s.api.post(C, { action: 'board', fileId: 'nope' }, teacher.token)).status, 404);
  const following = readEvents(s.base, '/v1/sessions/' + session.id + '/events', student.token, ev => ev.some(e => e.type === 'ended'));
  await new Promise(r => setTimeout(r, 100));
  const shown = (await s.api.post(C, { action: 'board', fileId: deck.id }, teacher.token)).body;
  assert.deepEqual(shown.board, { fileId: deck.id, name: 'deck.pptx', kind: 'pptx', page: 1, pages: 3, state: 'ready' });
  await s.api.post(C, { action: 'board', fileId: deck.id, page: 3 }, teacher.token);
  await s.api.post(C, { action: 'board', fileId: deck.id, page: 3 }, teacher.token); // no change, no event

  // The student in the class now reads the file: image bytes, page text, whole text. Others still cannot.
  const got = await image(s, deck.id, 3, student.token);
  assert.equal(got.status, 200); assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await got.arrayBuffer()).subarray(PNG.length).toString(), 'page3');
  assert.equal((await s.api.get('/v1/files/' + deck.id + '/pages/2/text', student.token)).body.text, 'Text of page 2');
  assert.match((await s.api.get('/v1/files/' + deck.id + '/text', student.token)).body.text, /^Circuits/);
  assert.equal((await s.api.get('/v1/files/' + deck.id + '/pages', student.token)).body.count, 3);
  assert.equal((await image(s, deck.id, 9, student.token)).status, 404); assert.equal((await image(s, deck.id, 'x', student.token)).status, 404);
  assert.equal((await image(s, deck.id, 1, outsider.token)).status, 404, 'not in this class');
  assert.equal((await image(s, other.id, 1, student.token)).status, 404, 'a file that was never on the board stays private');
  for (const route of ['', '/view', '/download']) assert.equal((await fetch(s.base + '/v1/files/' + deck.id + route, { headers: { Authorization: 'Bearer ' + student.token } })).status, 403, 'the library itself stays staff-only');
  assert.equal((await image(s, deck.id, 1, (await s.owner('Elsewhere')).token)).status, 404);

  // A late joiner gets the board in the snapshot; clearing and ending are events too.
  const snap = await readEvents(s.base, '/v1/sessions/' + session.id + '/events', student.token, ev => ev.some(e => e.type === 'snapshot'));
  assert.deepEqual(snap.events[0].data.board, { fileId: deck.id, name: 'deck.pptx', kind: 'pptx', page: 3, pages: 3, state: 'ready' });
  assert.equal((await s.api.post(C, { action: 'board', fileId: null }, teacher.token)).body.board, null);
  await s.api.post(C, { action: 'board', fileId: other.id }, teacher.token);
  await s.api.post(C, { action: 'end' }, teacher.token);
  const live = (await following).events.filter(e => e.type === 'board').map(e => [e.data.payload.fileId === deck.id ? 'deck' : e.data.payload.fileId === other.id ? 'other' : 'clear', e.data.payload.page]);
  assert.deepEqual(live, [['deck', 1], ['deck', 3], ['clear', undefined], ['other', 1]]);
  assert.equal((await s.api.post(C, { action: 'board', fileId: deck.id }, teacher.token)).status, 409, 'an ended class cannot be changed');

  // The recording carries the same board events, and files shown in it stay readable to its audience.
  const rec = (await s.api.get('/v1/sessions/' + session.id + '/recording', student.token)).body;
  assert.equal(rec.events.filter(e => e.type === 'board').length, 4);
  assert.equal((await image(s, other.id, 1, student.token)).status, 200);
  // Deleting a file removes its pages and takes it off every board.
  assert.equal((await s.api.post('/v1/files/' + deck.id + '/delete', {}, teacher.token)).status, 200);
  assert.equal((await image(s, deck.id, 1, student.token)).status, 404);
  assert.equal(s.app.db.prepare('SELECT COUNT(*) AS n FROM file_pages WHERE file_id = ?').get(deck.id).n, 0);
});

test('pages: failure, no drawer, still-pending and deletion while drawing', async t => {
  const gate = {}; gate.promise = new Promise(r => { gate.open = r; });
  const s = await start({ renderer: fake(2, gate) }); t.after(s.stop);
  const { a, teacher, published, up } = await classroom(s);
  const slow = await up('slow.pdf', pdf([PAGE1, PAGE2])), doomed = await up('doomed.pdf', pdf([PAGE1])), broken = await up('t.csv', 'a,b\n1,2\n');
  const session = (await s.api.post('/v1/orgs/' + a.org + '/sessions', { lessonId: published.id }, teacher.token)).body;
  const pending = await s.api.post('/v1/sessions/' + session.id + '/control', { action: 'board', fileId: slow.id }, teacher.token);
  assert.equal(pending.status, 409); assert.match(pending.body.error, /still being prepared/);
  assert.equal((await s.api.post('/v1/files/' + doomed.id + '/delete', {}, teacher.token)).status, 200);
  gate.open();
  assert.deepEqual([(await settle(s, slow.id, teacher.token)).pages, (await settle(s, broken.id, teacher.token)).pageState], [2, 'failed']);
  assert.match((await s.api.get('/v1/files/' + broken.id, teacher.token)).body.pageError, /could not convert/);
  assert.equal(s.app.db.prepare('SELECT COUNT(*) AS n FROM file_pages WHERE file_id = ?').get(doomed.id).n, 0, 'pages of a deleted file are not stored');
  // A file with no page images can still go on the board; clients show its text.
  const text = (await s.api.post('/v1/sessions/' + session.id + '/control', { action: 'board', fileId: broken.id }, teacher.token)).body.board;
  assert.deepEqual([text.state, text.page, text.pages], ['failed', 1, 0]);

  // A server with no drawing tools: uploads work, state is "none".
  const plain = await start(); t.after(plain.stop);
  const o = await plain.owner();
  assert.equal((await plain.api.post('/v1/orgs/' + o.org + '/files', { name: 'n.txt', data: b64('Hello.') }, o.token)).body.pageState, 'none');
});

const tools = createRenderer().available;
test('real conversion: LibreOffice, Poppler and WebP on real files', { skip: !tools.office && 'LibreOffice or Poppler is not installed' }, async t => {
  const s = await start({ renderer: createRenderer() }); t.after(s.stop);
  const { teacher, up } = await classroom(s);
  // The hand-built Office fixtures are too bare for LibreOffice, so the Office path is exercised with a text
  // file and a table, which it opens with Writer and Calc.
  const deck = await up('handout.txt', 'Series circuits\n\nIn a series circuit the same current flows through every component.'), table = await up('marks.csv', 'Student,Score\nAda,9\nGrace,7\n'), notes = await up('notes.pdf', pdf([PAGE1, PAGE2]));
  const wait = async id => { for (let i = 0; i < 600; i++) { const f = (await s.api.get('/v1/files/' + id, teacher.token)).body; if (f.pageState !== 'pending') return f; await new Promise(r => setTimeout(r, 100)); } };
  const d = await wait(deck.id), c = await wait(table.id), n = await wait(notes.id);
  assert.deepEqual([d.pageState, d.pages, c.pageState, c.pages, n.pageState, n.pages], ['ready', 1, 'ready', 1, 'ready', 2], d.pageError + c.pageError + n.pageError);
  const first = await image(s, notes.id, 1, teacher.token), bytes = Buffer.from(await first.arrayBuffer());
  if (tools.webp) { assert.equal(first.headers.get('content-type'), 'image/webp'); assert.equal(bytes.subarray(0, 4).toString() + bytes.subarray(8, 12).toString(), 'RIFFWEBP'); }
  else assert.equal(first.headers.get('content-type'), 'image/png');
  const info = (await s.api.get('/v1/files/' + notes.id + '/pages', teacher.token)).body;
  assert.ok(info.pages[0].width > 1000 && info.pages[0].height > info.pages[0].width, 'a portrait page at reading resolution');
  assert.match((await s.api.get('/v1/files/' + notes.id + '/pages/1/text', teacher.token)).body.text, /^Series \(and parallel\) circuits/);
  assert.match((await s.api.get('/v1/files/' + deck.id + '/pages/1/text', teacher.token)).body.text, /same current flows/);
  assert.match((await s.api.get('/v1/files/' + table.id + '/pages/1/text', teacher.token)).body.text, /Ada/);
});
