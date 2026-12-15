'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { start, lesson } = require('./helpers');
const { open } = require('../db');

async function school(s) {
  const o = await s.owner(), teacher = await s.member(o, 'teacher'), boss = await s.member(o, 'teacher'), ana = await s.member(o, 'student'), ben = await s.member(o, 'student');
  assert.equal((await s.api.post('/v1/orgs/' + o.org + '/members/' + boss.id + '/role', { role: 'enforcer' }, o.token)).body.role, 'enforcer');
  return { o, teacher, enforcer: boss, ana, ben, M: '/v1/orgs/' + o.org + '/members/' };
}

test('ranks: only the owner appoints enforcers, and every rank strikes only those below it', async t => {
  const s = await start(); t.after(s.stop);
  const { o, teacher, enforcer, ana, ben, M } = await school(s);
  const R = (who, as, role) => s.api.post(M + who.id + '/role', { role }, as.token);
  assert.equal((await R(ana, teacher, 'teacher')).status, 403);
  assert.equal((await R(ana, enforcer, 'teacher')).status, 403);
  assert.equal((await R(o, o, 'student')).status, 403);            // the owner's rank is fixed
  assert.equal((await R(ana, o, 'king')).status, 400);
  // An enforcer invite can only come from the owner.
  assert.equal((await s.api.post('/v1/orgs/' + o.org + '/invites', { role: 'enforcer' }, enforcer.token)).status, 403);
  assert.equal((await s.api.post('/v1/orgs/' + o.org + '/invites', { role: 'enforcer' }, o.token)).status, 200);
  assert.equal((await s.api.post('/v1/orgs/' + o.org + '/invites', { role: 'student' }, enforcer.token)).status, 200);

  const S = (who, as) => s.api.post(M + who.id + '/strike', { reason: 'Shouting over the class' }, as.token);
  assert.equal((await S(ben, ana)).status, 403);        // students give no strikes
  assert.equal((await S(enforcer, teacher)).status, 403); // nobody strikes upward
  assert.equal((await S(teacher, teacher)).status, 404);  // or themselves
  assert.equal((await S(o, enforcer)).status, 403);
  assert.equal((await S(ana, teacher)).body.strikes, 1);
  assert.equal((await S(teacher, enforcer)).body.strikes, 1);
  assert.equal((await S(enforcer, o)).body.strikes, 1);
  assert.equal((await s.api.post(M + ana.id + '/strike', { reason: 'x' }, teacher.token)).status, 400);
  const outsider = await s.owner();
  assert.equal((await s.api.post(M + ana.id + '/strike', { reason: 'Not my school' }, outsider.token)).status, 404);
});

test('five strikes suspend for two hours: out of the hall and the class, and back in when it ends', async t => {
  let clock = Date.parse('2026-12-14T09:00:00Z');
  const s = await start({ now: () => clock, monitorKey: 'monitor-test-key-123' }); t.after(s.stop);
  const { o, teacher, enforcer, ana, ben, M } = await school(s);
  const teacherName = (await s.api.get('/v1/me', teacher.token)).body.username;
  const doc = (await s.api.post('/v1/orgs/' + o.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  const live = (await s.api.post('/v1/orgs/' + o.org + '/sessions', { lessonId: doc.id }, teacher.token)).body;
  await s.api.post('/v1/sessions/' + live.id + '/join', {}, ana.token);
  await s.api.post('/v1/orgs/' + o.org + '/hall/enter', {}, ben.token);

  // The monitor uses its key, not a sign-in, and may strike students only.
  const monitor = (body, key = 'monitor-test-key-123') => fetch(s.base + '/v1/orgs/' + o.org + '/monitor/strike', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-clareza-monitor-key': key }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  assert.equal((await monitor({ userId: ana.id, reason: 'Slur in voice chat' }, 'wrong-key-wrong-key-')).status, 404);
  assert.equal((await monitor({ userId: teacher.id, reason: 'Slur in voice chat' })).status, 403);
  assert.equal((await monitor({ userId: ana.id, reason: 'Slur in voice chat' })).body.strikes, 1);
  for (const by of [teacher, enforcer, o]) await s.api.post(M + ana.id + '/strike', { reason: 'Disrupting the lesson' }, by.token);
  let st = (await s.api.get('/v1/orgs/' + o.org + '/standing', ana.token)).body;
  assert.deepEqual([st.strikes, st.of, st.suspendedUntil], [4, 5, 0]);
  assert.equal(st.items.find(i => i.source === 'monitor').by, 'Automated monitor');
  assert.equal((await s.api.get('/v1/sessions/' + live.id + '/recording', teacher.token)).body.events.some(e => e.type === 'removed'), false);

  const fifth = (await s.api.post(M + ana.id + '/strike', { reason: 'Disrupting the lesson again' }, teacher.token)).body;
  assert.equal(fifth.suspendedUntil, clock + 2 * 3600000);
  const ev = (await s.api.get('/v1/sessions/' + live.id + '/recording', teacher.token)).body.events;
  assert.deepEqual(ev.filter(e => e.type === 'removed').map(e => e.payload.reason), ['suspended']); // taken out of the class
  for (const [method, route, body] of [['post', '/v1/sessions/' + live.id + '/join', {}], ['post', '/v1/orgs/' + o.org + '/hall/enter', {}], ['post', '/v1/orgs/' + o.org + '/sessions', { lessonId: doc.id, visibility: 'invite' }], ['post', '/v1/orgs/' + o.org + '/lessons/' + doc.id + '/attend', { mode: 'alone' }]]) {
    const r = await s.api[method](route, body, ana.token); assert.equal(r.status, 403, route); assert.match(r.body.error, /suspended here until 2026-12-14T11:00:00.000Z/);
  }
  st = (await s.api.get('/v1/orgs/' + o.org + '/standing', ana.token)).body;
  assert.equal(st.suspendedUntil, clock + 2 * 3600000);
  // Staff see it; students do not.
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/moderation', ben.token)).status, 403);
  const ov = (await s.api.get('/v1/orgs/' + o.org + '/moderation', teacher.token)).body;
  assert.equal(ov.suspended.length, 1); assert.equal(ov.strikes.filter(x => x.userId === ana.id).length, 5);

  // A suspended person in the hall is put out on their next check-in.
  for (let i = 0; i < 5; i++) await s.api.post(M + ben.id + '/strike', { reason: 'Harassing people in the hall' }, enforcer.token);
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/hall', ben.token)).status, 403);
  // An enforcer can end a suspension early; a teacher cannot.
  const ids = (await s.api.get('/v1/orgs/' + o.org + '/moderation', teacher.token)).body;
  const benBan = ids.suspended.find(b => b.userId === ben.id);
  assert.equal((await s.api.post('/v1/bans/' + benBan.id + '/lift', {}, teacher.token)).status, 403);
  assert.equal((await s.api.post('/v1/bans/' + benBan.id + '/lift', {}, enforcer.token)).body.lifted, true);
  assert.equal((await s.api.post('/v1/orgs/' + o.org + '/hall/enter', {}, ben.token)).status, 200);

  // After two hours Ana is back with a clean count.
  clock += 2 * 3600000 + 1000;
  assert.equal((await s.api.post('/v1/sessions/' + live.id + '/join', {}, ana.token)).status, 200);
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/standing', ana.token)).body.strikes, 0);

  // Taking back and lifting.
  const one = (await s.api.post(M + ana.id + '/strike', { reason: 'Talking during the quiz' }, teacher.token)).body;
  assert.equal(one.strikes, 1);
  const other = await s.member(o, 'teacher');
  assert.equal((await s.api.post('/v1/strikes/' + one.strikeId + '/revoke', {}, other.token)).status, 403); // not theirs
  assert.equal((await s.api.post('/v1/strikes/' + one.strikeId + '/revoke', {}, teacher.token)).body.revoked, true);
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/standing', ana.token)).body.strikes, 0);

  // Strikes older than 30 days stop counting.
  for (let i = 0; i < 4; i++) await s.api.post(M + ben.id + '/strike', { reason: 'Old trouble' }, teacher.token);
  clock += 31 * 24 * 3600000;
  // Sign-ins last less than a month, so the teacher signs in again.
  teacher.token = (await s.api.post('/v1/auth/login', { username: teacherName, password: 'isolated-test-password' })).body.token;
  const fresh = await s.api.post(M + ben.id + '/strike', { reason: 'New trouble' }, teacher.token); assert.equal(fresh.body.strikes, 1, JSON.stringify(fresh));
});

test('an observer hears every circle, is heard like anyone on the open floor, and is never hidden', async t => {
  const s = await start(); t.after(s.stop);
  const { o, teacher, enforcer, ana, ben } = await school(s); const H = '/v1/orgs/' + o.org + '/hall';
  assert.equal((await s.api.post(H + '/enter', { observe: true }, teacher.token)).status, 403);
  for (const p of [ana, ben]) await s.api.post(H + '/enter', {}, p.token);
  await s.api.post(H + '/sit', { circle: 'lounge-left' }, ana.token); await s.api.post(H + '/meeting', { private: true }, ana.token);
  assert.equal((await s.api.post('/v1/users/' + enforcer.id + '/block', {}, ben.token)).status, 200);
  const look = (await s.api.post(H + '/enter', { observe: true, instance: 1 }, enforcer.token)).body;
  assert.equal(look.observer, true);
  assert.deepEqual(look.people.map(p => [p.id, p.hear]).sort(), [[ana.id, 'clear'], [ben.id, 'clear']].sort());
  const anaView = (await s.api.get(H, ana.token)).body, benView = (await s.api.get(H, ben.token)).body;
  assert.equal(anaView.observed, true); assert.equal(benView.observed, true); // even the person who blocked them sees them
  const seen = v => v.people.find(p => p.id === enforcer.id);
  assert.deepEqual([seen(anaView).observer, seen(anaView).hear, seen(anaView).heardBy], [true, 'none', 'clear']); // in a private meeting: hears no one outside, but is heard by the observer
  assert.equal((await s.api.post(H + '/sit', { circle: 'lounge-right' }, enforcer.token)).status, 409);
  assert.deepEqual((await s.api.get(H + '/instances', teacher.token)).body.items, [{ instance: 1, people: 3, observers: 1 }]);
  assert.equal((await s.api.get(H + '/instances', ana.token)).status, 403);
  // Observing a class: an enforcer can look in on an invite-only class without its code, and the class records it.
  const doc = (await s.api.post('/v1/orgs/' + o.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  const closed = (await s.api.post('/v1/orgs/' + o.org + '/sessions', { lessonId: doc.id, visibility: 'invite' }, teacher.token)).body;
  assert.equal((await s.api.post('/v1/sessions/' + closed.id + '/join', {}, ben.token)).status, 404);
  assert.equal((await s.api.post('/v1/sessions/' + closed.id + '/join', {}, enforcer.token)).status, 200);
  const joined = (await s.api.get('/v1/sessions/' + closed.id + '/recording', teacher.token)).body.events.filter(e => e.type === 'joined');
  assert.equal(joined[0].payload.observer, true);
});

test('voice messages pass only between people who may hear each other', async t => {
  const s = await start(); t.after(s.stop);
  const { o, ana, ben, teacher } = await school(s); const H = '/v1/orgs/' + o.org + '/hall';
  const send = (from, to, kind = 'offer', data = { sdp: 'v=0' }) => s.api.post(H + '/signal', { to: to.id, kind, data }, from.token);
  assert.equal((await send(ana, ben)).status, 409); // nobody is in the hall
  for (const p of [ana, ben, teacher]) await s.api.post(H + '/enter', {}, p.token);
  assert.equal((await send(ana, ben, 'shout')).status, 400);
  assert.equal((await send(ana, ben, 'offer', { sdp: 'x'.repeat(30000) })).status, 413);
  assert.equal((await send(ana, ben)).body.sent, true);
  assert.equal((await send(ana, ben, 'ice', { candidate: 'c1' })).body.sent, true);
  const got = (await s.api.get(H + '/signals', ben.token)).body.items;
  assert.deepEqual(got.map(m => [m.from, m.kind]), [[ana.id, 'offer'], [ana.id, 'ice']]);
  assert.equal((await s.api.get(H + '/signals', ben.token)).body.items.length, 0); // collected once
  // Ana sits down and starts a private meeting: Ben is outside it, so they cannot connect, but either can still hang up.
  await s.api.post(H + '/sit', { circle: 'lounge-left' }, ana.token); await s.api.post(H + '/meeting', { private: true }, ana.token);
  assert.equal((await send(ben, ana)).status, 403);
  assert.equal((await send(ana, teacher)).status, 403);
  assert.equal((await send(ben, ana, 'bye')).status, 200);
  await s.api.post(H + '/meeting', { private: false }, ana.token);
  await s.api.post(H + '/sit', { circle: 'lounge-left' }, ben.token); await s.api.post(H + '/meeting', { private: true }, ben.token);
  assert.equal((await send(ben, ana, 'answer')).status, 200);
});

test('an existing database gains the enforcer rank without losing anyone', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clareza-migrate-')), file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE orgs (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);" +
    "CREATE TABLE memberships (org_id TEXT NOT NULL REFERENCES orgs(id), user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK (role IN ('owner','teacher','student')), PRIMARY KEY (org_id, user_id));" +
    "CREATE TABLE invites (code_hash TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), role TEXT NOT NULL CHECK (role IN ('teacher','student')), created_by TEXT NOT NULL, expires_at INTEGER NOT NULL, used_by TEXT);" +
    "INSERT INTO orgs VALUES ('o1','School','u1',1); INSERT INTO users VALUES ('u1','owner','h',1); INSERT INTO users VALUES ('u2','kid','h',1); INSERT INTO memberships VALUES ('o1','u1','owner'); INSERT INTO memberships VALUES ('o1','u2','student'); INSERT INTO invites VALUES ('c','o1','student','u1',99,NULL);");
  old.close();
  const db = open(file); t.after(() => db.close());
  assert.deepEqual(db.prepare('SELECT user_id, role FROM memberships ORDER BY user_id').all().map(r => ({ ...r })), [{ user_id: 'u1', role: 'owner' }, { user_id: 'u2', role: 'student' }]);
  db.prepare("UPDATE memberships SET role = 'enforcer' WHERE user_id = 'u2'").run();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invites').get().n, 1);
  db.prepare("UPDATE invites SET role = 'enforcer'").run();
  assert.throws(() => db.prepare("UPDATE memberships SET role = 'king' WHERE user_id = 'u2'").run());
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE '%_old'").get().n, 0);
});

test('staff can be reported too, and a report is read only by people ranked above the person it is about', async t => {
  const s = await start(); t.after(s.stop);
  const { o, teacher, enforcer, ana } = await school(s); const other = await s.member(o, 'teacher');
  const name = async who => (await s.api.get('/v1/me', who.token)).body.username;
  const R = '/v1/orgs/' + o.org + '/report';
  assert.equal((await s.api.post(R, { username: 'nobody', reason: 'Yelled at us' }, ana.token)).status, 404);
  assert.equal((await s.api.post(R, { username: await name(ana), reason: 'Myself' }, ana.token)).status, 404);
  assert.equal((await s.api.post(R, { username: await name(teacher), reason: 'Mocked a student in class' }, ana.token)).body.reviewedBy, 'enforcers and owner');
  assert.equal((await s.api.post(R, { username: await name(enforcer), reason: 'Threatened a strike for no reason' }, ana.token)).body.reviewedBy, 'owner');
  assert.equal((await s.api.post(R, { username: await name(o), reason: 'Ignores reports' }, teacher.token)).body.reviewedBy, 'platform');
  assert.equal((await s.api.post('/v1/users/' + ana.id + '/report', { reason: 'Rude in the hall' }, teacher.token)).body.reviewedBy, 'staff');
  const seen = async who => (await s.api.get('/v1/orgs/' + o.org + '/moderation', who.token)).body.reports.map(r => r.subject).sort();
  assert.deepEqual(await seen(teacher), [await name(ana)]);                                   // not the report about themselves
  assert.deepEqual(await seen(other), [await name(ana)]);                                     // nor about a fellow teacher
  assert.deepEqual(await seen(enforcer), [await name(ana), await name(teacher)].sort());     // not about themselves
  assert.deepEqual(await seen(o), [await name(ana), await name(enforcer), await name(teacher)].sort()); // never about the owner
  assert.deepEqual((await s.api.get('/v1/orgs/' + o.org + '/reports', teacher.token)).body.items.map(r => r.subject), [await name(ana)]);
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/reports', ana.token)).status, 403);
});
