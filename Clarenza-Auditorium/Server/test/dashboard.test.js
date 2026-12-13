'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { start, lesson } = require('./helpers');
const { extract, toPassages } = require('../extract');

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
const slide = (...lines) => '<p:sld xmlns:a="x">' + lines.map(l => '<a:p><a:r><a:t>' + l + '</a:t></a:r></a:p>').join('') + '</p:sld>';
const pptx = () => zip([['[Content_Types].xml', '<Types/>'], ['ppt/slides/slide10.xml', slide('Tenth slide')], ['ppt/slides/slide2.xml', slide('Ohm&apos;s law', 'V = I &#215; R &amp; more')], ['ppt/slides/slide1.xml', slide('Circuits', 'A closed switch completes a circuit.')], ['ppt/notesSlides/notesSlide1.xml', slide('SPEAKER NOTE')]]);
const docx = () => zip([['word/document.xml', '<w:document><w:body><w:p><w:r><w:t>First paragraph.</w:t></w:r></w:p><w:p><w:pPr/></w:p><w:p><w:r><w:t xml:space="preserve">Second </w:t></w:r><w:r><w:tab/><w:t>paragraph &lt;here&gt;.</w:t></w:r></w:p></w:body></w:document>']]);
const b64 = b => Buffer.from(b).toString('base64');

test('extraction: text, slides in order, Word paragraphs, limits and rejects', () => {
  assert.equal(extract('notes.TXT', Buffer.from('\uFEFFLine one.\r\n\r\nLine two.')).text, 'Line one.\n\nLine two.');
  assert.equal(extract('deck.pptx', pptx()).text, 'Circuits\nA closed switch completes a circuit.\n\nOhm\'s law\nV = I × R & more\n\nTenth slide');
  assert.equal(extract('deck.pptx', zip([['ppt/slides/slide1.xml', slide('Stored')]], { store: true })).text, 'Stored');
  assert.equal(extract('essay.docx', docx()).text, 'First paragraph.\n\nSecond paragraph <here>.');
  assert.throws(() => extract('scan.pdf', Buffer.from('%PDF-1.7')), /export it to Word/);
  assert.throws(() => extract('noext', Buffer.from('x')), /Upload a/);
  assert.throws(() => extract('fake.pptx', Buffer.from('this is not a zip archive at all')), /not a valid Office/);
  assert.throws(() => extract('empty.pptx', zip([['docProps/app.xml', '<x/>']])), /No slides/);
  assert.throws(() => extract('locked.docx', zip([['word/document.xml', 'x']], { encrypted: true })), /Password-protected/);
  assert.throws(() => extract('binary.txt', Buffer.from([65, 0, 66])), /text file/);
  // A decompression bomb is refused, not inflated: the central directory claims more than the limit.
  const bomb = zip([['word/document.xml', 'x']]); bomb.writeUInt32LE(40 * 1024 * 1024, bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
  assert.throws(() => extract('bomb.docx', bomb), /more than 30 MB/);
  // Passages: short neighbours merge, the generator's limits hold, and truncation is reported.
  assert.deepEqual(toPassages('Title\n\nA short line.\n\n' + 'Long paragraph. '.repeat(50)).passages.length, 2);
  const big = toPassages(Array.from({ length: 300 }, (_, i) => 'Paragraph ' + i + ' ' + 'word '.repeat(150)).join('\n\n'));
  assert.equal(big.truncated, true); assert.ok(big.passages.length <= 100 && big.passages.join('').length <= 50000);
  assert.equal(toPassages('One.\n\nTwo.').truncated, false);
});

async function school(s) {
  const a = await s.owner(), teacher = await s.member(a, 'teacher'), second = await s.member(a, 'teacher'), student = await s.member(a, 'student'), other = await s.member(a, 'student');
  return { a, teacher, second, student, other };
}

test('teaching files: upload, list, preview, download, lesson draft, delete, privacy', async t => {
  const s = await start(); t.after(s.stop);
  const { a, teacher, second, student } = await school(s), F = '/v1/orgs/' + a.org + '/files';

  assert.equal((await s.api.post(F, { name: 'x.txt', data: b64('hello') }, student.token)).status, 403, 'students cannot upload teaching files');
  assert.equal((await s.api.post(F, { name: 'x.txt', data: b64('hello') })).status, 401);
  assert.equal((await s.api.post(F, { name: 'x.txt', data: 'not base64 !!' }, teacher.token)).status, 400);
  assert.equal((await s.api.post(F, { name: 'x.txt', data: '' }, teacher.token)).status, 400);
  assert.equal((await s.api.post(F, { name: 'x.pdf', data: b64('%PDF') }, teacher.token)).status, 400);
  assert.equal((await s.api.post(F, { name: 'x.txt', data: b64('   ') }, teacher.token)).status, 400, 'no readable text');
  assert.equal((await s.api.post(F, { name: 'big.txt', data: b64(Buffer.alloc(5 * 1024 * 1024 + 1, 97)) }, teacher.token)).status, 413);
  // The 300 kB cap still protects every other route.
  assert.equal((await s.api.post('/v1/orgs/' + a.org + '/invites', { role: 'student', label: 'x'.repeat(400000) }, teacher.token)).status, 413);

  const deck = (await s.api.post(F, { name: 'C:\\Users\\me\\Circuits "unit 1".pptx', data: b64(pptx()) }, teacher.token)).body;
  assert.equal(deck.name, 'Circuits unit 1.pptx'); assert.equal(deck.kind, 'pptx'); assert.equal(deck.passages, 1);
  assert.match(deck.preview, /^Circuits\nA closed switch/); assert.equal(deck.preview.includes('SPEAKER NOTE'), false, 'speaker notes are not imported');
  const essay = (await s.api.post(F, { name: 'essay.docx', data: b64(docx()) }, second.token)).body;
  const list = (await s.api.get(F, a.token)).body;
  assert.deepEqual(list.items.map(x => x.name).sort(), ['Circuits unit 1.pptx', 'essay.docx']);
  assert.equal(list.usedBytes, deck.size + essay.size); assert.equal(list.items[0].preview, undefined);

  // Students get 403 on every file route; another organization gets 404.
  const b = await s.owner('Elsewhere');
  for (const [who, code] of [[student, 403], [b, 404]]) {
    assert.equal((await s.api.get(F, who.token)).status, code);
    assert.equal((await s.api.get('/v1/files/' + deck.id, who.token)).status, code);
    assert.equal((await fetch(s.base + '/v1/files/' + deck.id + '/download', { headers: { Authorization: 'Bearer ' + who.token } })).status, code);
    assert.equal((await s.api.post('/v1/files/' + deck.id + '/delete', {}, who.token)).status, code);
    assert.equal((await s.api.post('/v1/files/' + deck.id + '/lesson', { level: 'Beginner', minutes: 10 }, who.token)).status, code);
  }

  // Download returns the original bytes as an attachment.
  const dl = await fetch(s.base + '/v1/files/' + deck.id + '/download', { headers: { Authorization: 'Bearer ' + second.token } });
  assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''Circuits%20unit%201\.pptx$/);
  assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), pptx());

  // A lesson draft from the file goes through the ordinary job queue and stays unpublished.
  assert.equal((await s.api.post('/v1/files/' + deck.id + '/lesson', { level: 'Expert', minutes: 10 }, teacher.token)).status, 400);
  const job = (await s.api.post('/v1/files/' + deck.id + '/lesson', { level: 'Beginner', minutes: 10 }, teacher.token)).body;
  assert.equal(job.passages, 1); assert.equal(job.truncated, false);
  let done; for (let i = 0; i < 50 && !(done && done.state === 'ready'); i++) { await new Promise(r => setTimeout(r, 20)); done = (await s.api.get('/v1/jobs/' + job.id, teacher.token)).body; }
  assert.equal(done.state, 'ready'); assert.equal(done.document.title, 'Circuits unit 1'); assert.match(done.document.sections[0].narration, /closed switch/);
  assert.equal((await s.api.get('/v1/orgs/' + a.org + '/lessons', student.token)).body.items.length, 0, 'nothing reaches students until a teacher publishes');

  // Delete: uploader or owner, not another teacher.
  assert.equal((await s.api.post('/v1/files/' + deck.id + '/delete', {}, second.token)).status, 403);
  assert.equal((await s.api.post('/v1/files/' + deck.id + '/delete', {}, teacher.token)).status, 200);
  assert.equal((await s.api.post('/v1/files/' + essay.id + '/delete', {}, a.token)).status, 200);
  assert.equal((await s.api.get('/v1/files/' + deck.id, teacher.token)).status, 404);
  assert.deepEqual((await s.api.get(F, teacher.token)).body, { items: [], usedBytes: 0, limitBytes: 200 * 1024 * 1024 });
});

test('invitations: labels, listing, revoking, and who sees what', async t => {
  let clock = Date.parse('2026-12-14T10:00:00Z');
  const s = await start({ now: () => clock }); t.after(s.stop);
  const { a, teacher, second, student } = await school(s), I = '/v1/orgs/' + a.org + '/invites';
  const mine = (await s.api.post(I, { role: 'student', label: 'Ada, Year 9', hours: 2 }, teacher.token)).body;
  const theirs = (await s.api.post(I, { role: 'student' }, second.token)).body;
  assert.equal(mine.label, 'Ada, Year 9'); assert.ok(mine.id && mine.code);
  assert.equal((await s.api.post(I, { role: 'student', label: 'x'.repeat(81) }, teacher.token)).status, 400);

  // A teacher sees only their own; the owner sees all (including the three used to build this school). No codes anywhere.
  let list = (await s.api.get(I, teacher.token)).body.items;
  assert.deepEqual(list.map(x => [x.label, x.status, x.role]), [['Ada, Year 9', 'pending', 'student']]);
  const all = (await s.api.get(I, a.token)).body.items;
  assert.equal(all.length, 6); assert.equal(all.filter(x => x.status === 'used').length, 4);
  assert.equal(JSON.stringify(all).includes(mine.code), false);
  assert.equal((await s.api.get(I, student.token)).status, 403);
  const b = await s.owner('Elsewhere');
  assert.equal((await s.api.get(I, b.token)).status, 404);

  // Revoke: creator or owner; a revoked code no longer registers anyone.
  assert.equal((await s.api.post('/v1/invites/' + theirs.id + '/revoke', {}, teacher.token)).status, 403);
  assert.equal((await s.api.post('/v1/invites/' + theirs.id + '/revoke', {}, b.token)).status, 404);
  assert.equal((await s.api.post('/v1/invites/' + theirs.id + '/revoke', {}, a.token)).body.status, 'revoked');
  assert.equal((await s.api.post('/v1/auth/register', { username: 'latecomer', password: 'isolated-test-password', invite: theirs.code })).status, 400);
  // Used invites cannot be revoked, and show who used them.
  const joined = await s.api.post('/v1/auth/register', { username: 'ada.l', password: 'isolated-test-password', invite: mine.code });
  assert.equal(joined.status, 200);
  assert.equal((await s.api.post('/v1/invites/' + mine.id + '/revoke', {}, teacher.token)).status, 409);
  list = (await s.api.get(I, teacher.token)).body.items;
  assert.deepEqual(list.map(x => [x.status, x.usedBy]), [['used', 'ada.l']]);
  // Expiry shows as a status.
  const brief = (await s.api.post(I, { role: 'student', hours: 1 }, teacher.token)).body; clock += 2 * 3600000;
  assert.equal((await s.api.get(I, teacher.token)).body.items.find(x => x.id === brief.id).status, 'expired');
});

test('analytics: counts only, published lessons only, viewer-local days', async t => {
  let clock = Date.parse('2026-12-14T15:00:00Z');
  const s = await start({ now: () => clock }); t.after(s.stop);
  const { a, teacher, student, other } = await school(s), A = '/v1/orgs/' + a.org + '/analytics';
  const save = (scope, token, title) => s.api.post('/v1/orgs/' + a.org + '/lessons', { scope, reviewed: scope === 'published', document: lesson(title) }, token);
  const published = (await save('published', teacher.token, 'Circuits')).body.document;
  await save('draft', teacher.token, 'Unfinished');
  const secret = (await save('study', student.token, 'My private notes')).body.document;

  assert.equal((await s.api.get(A, student.token)).status, 403);
  assert.equal((await s.api.get(A, (await s.owner('Elsewhere')).token)).status, 404);
  let r = (await s.api.get(A, teacher.token)).body;
  assert.deepEqual(r.totals.members, { owner: 1, teacher: 2, student: 2 });
  assert.deepEqual(r.totals.lessons, { published: 1, drafts: 1 });
  assert.equal(r.totals.activeLearners7d, 0); assert.equal(r.totals.completionRate, 0); assert.equal(r.days.length, 14);

  // Two days ago: one student finishes the lesson and answers the quiz wrong; private study activity happens too.
  clock -= 2 * 86400000;
  await s.api.put('/v1/lessons/' + published.id + '/progress', { section: 1, quizIndex: 1, score: 0, clock: 60, completed: true }, student.token);
  await s.api.post('/v1/lessons/' + published.id + '/attempts', { question: 0, selected: 0 }, student.token);
  await s.api.put('/v1/lessons/' + secret.id + '/progress', { section: 1, quizIndex: 0, score: 0, clock: 5, completed: true }, student.token);
  await s.api.post('/v1/lessons/' + secret.id + '/attempts', { question: 0, selected: 1 }, student.token);
  clock += 2 * 86400000;
  // Today: a live class the other student joins and asks one shared and one private question in; they answer the quiz right.
  const session = (await s.api.post('/v1/orgs/' + a.org + '/sessions', { lessonId: published.id }, teacher.token)).body;
  await s.api.post('/v1/sessions/' + session.id + '/join', {}, other.token);
  await s.api.post('/v1/sessions/' + session.id + '/questions', { text: 'Why does the lamp dim?', shared: true }, other.token);
  await s.api.post('/v1/sessions/' + session.id + '/questions', { text: 'PRIVATE-QUESTION-TEXT', shared: false }, other.token);
  await s.api.put('/v1/lessons/' + published.id + '/progress', { section: 0, quizIndex: 0, score: 0, clock: 10, completed: false }, other.token);
  await s.api.post('/v1/lessons/' + published.id + '/attempts', { question: 0, selected: 1 }, other.token);
  await s.api.post('/v1/orgs/' + a.org + '/schedule', { lessonId: published.id, room: 'Lab 02', startsAt: clock + 3600000 }, teacher.token);
  await s.api.post('/v1/orgs/' + a.org + '/invites', { role: 'student' }, teacher.token);
  await s.api.post('/v1/orgs/' + a.org + '/files', { name: 'notes.txt', data: b64('Some notes.') }, teacher.token);

  r = (await s.api.get(A, teacher.token)).body;
  assert.equal(r.totals.activeLearners7d, 2);
  assert.deepEqual([r.totals.started, r.totals.completed, r.totals.completionRate], [2, 1, 0.5]);
  assert.deepEqual([r.totals.quizAnswers, r.totals.correctRate], [2, 0.5], 'private study answers are not counted');
  assert.deepEqual(r.totals.classes, { live: 1, ended: 0, scheduled: 1 });
  assert.deepEqual([r.totals.pendingInvites, r.totals.files, r.totals.unansweredQuestions], [1, 1, 1]);
  assert.deepEqual(r.days[13], { day: '2026-12-14', quizAnswers: 1, classJoins: 1, lessonsStudied: 1 });
  assert.deepEqual(r.days[11], { day: '2026-12-12', quizAnswers: 1, classJoins: 0, lessonsStudied: 1 });
  assert.equal(r.lessons.length, 1, 'drafts and private study lessons are not listed');
  const row = r.lessons[0];
  assert.deepEqual([row.title, row.started, row.completed, row.quizAnswers, row.correctRate, row.classes, row.sharedQuestions], ['Circuits', 2, 1, 2, 0.5, 1, 1]);
  assert.deepEqual(row.hardestQuestion, { question: 'What does an open switch do?', missRate: 0.5, attempts: 2 });
  const body = JSON.stringify(r);
  for (const leak of ['My private notes', 'PRIVATE-QUESTION-TEXT', student.id, other.id, 'student']) if (leak !== 'student') assert.equal(body.includes(leak), false, 'leaked ' + leak);

  // The same moment falls on a different calendar day for a viewer far east of UTC.
  const east = (await s.api.get(A + '?tz=600', teacher.token)).body;
  assert.equal(east.days[13].day, '2026-12-15'); assert.equal(east.days[13].quizAnswers, 1);
  assert.equal((await s.api.get(A + '?tz=99999', teacher.token)).body.days[13].day, '2026-12-14', 'a silly offset is ignored');
});
