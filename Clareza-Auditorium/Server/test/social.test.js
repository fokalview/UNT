'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { start, lesson } = require('./helpers');

const name = async (s, who) => (await s.api.get('/v1/me', who.token)).body.username;
async function befriend(s, a, b) {
  assert.equal((await s.api.post('/v1/friends/request', { username: await name(s, b) }, a.token)).body.state, 'outgoing');
  assert.equal((await s.api.post('/v1/friends/' + a.id + '/accept', {}, b.token)).body.state, 'friend');
}
async function school(s) {
  const o = await s.owner(), teacher = await s.member(o, 'teacher');
  const [ana, ben, cal, dee, eli] = [await s.member(o, 'student'), await s.member(o, 'student'), await s.member(o, 'student'), await s.member(o, 'student'), await s.member(o, 'student')];
  const doc = (await s.api.post('/v1/orgs/' + o.org + '/lessons', { scope: 'published', reviewed: true, document: lesson('Circuits') }, teacher.token)).body.document;
  return { o, teacher, ana, ben, cal, dee, eli, doc, H: '/v1/orgs/' + o.org + '/hall' };
}

test('friends: only inside a shared organization, both must agree, and a stranger cannot be told from nobody', async t => {
  const s = await start(); t.after(s.stop);
  const { o, ana, ben, cal } = await school(s); const outsider = await s.owner();
  const R = '/v1/friends/request';
  const none = await s.api.post(R, { username: 'nobody-here' }, ana.token), strange = await s.api.post(R, { username: await name(s, outsider) }, ana.token), self = await s.api.post(R, { username: await name(s, ana) }, ana.token);
  assert.deepEqual([none.status, strange.status, self.status], [404, 404, 404]);
  assert.equal(none.body.error, strange.body.error);

  assert.equal((await s.api.post(R, { username: (await name(s, ben)).toUpperCase() }, ana.token)).body.state, 'outgoing');
  assert.equal((await s.api.post(R, { username: await name(s, ben) }, ana.token)).body.state, 'outgoing'); // asking twice changes nothing
  let mine = (await s.api.get('/v1/friends', ana.token)).body.items, theirs = (await s.api.get('/v1/friends', ben.token)).body.items;
  assert.deepEqual([mine[0].state, theirs[0].state], ['outgoing', 'incoming']);
  assert.equal(mine[0].where, undefined); // not friends yet: no whereabouts
  assert.equal((await s.api.post('/v1/friends/' + ben.id + '/accept', {}, ana.token)).status, 409); // you cannot accept your own request
  assert.equal((await s.api.post('/v1/friends/' + ana.id + '/accept', {}, cal.token)).status, 404);
  assert.equal((await s.api.post('/v1/friends/' + ana.id + '/accept', {}, ben.token)).body.state, 'friend');
  mine = (await s.api.get('/v1/friends', ana.token)).body.items;
  assert.deepEqual([mine[0].state, mine[0].where.place], ['friend', 'offline']);

  // Each asking the other is agreement.
  await s.api.post(R, { username: await name(s, cal) }, ana.token);
  assert.equal((await s.api.post(R, { username: await name(s, ana) }, cal.token)).body.state, 'friend');
  // Unfriending is quiet and complete.
  assert.equal((await s.api.post('/v1/friends/' + ana.id + '/remove', {}, ben.token)).body.state, 'none');
  assert.equal((await s.api.get('/v1/friends', ana.token)).body.items.length, 1);
  assert.equal((await s.api.get('/v1/friends')).status, 401);
});

test('block and report: a block hides both people from each other; only staff read reports', async t => {
  const s = await start(); t.after(s.stop);
  const { o, teacher, ana, ben, cal, H } = await school(s);
  await befriend(s, ana, ben);
  await s.api.post(H + '/enter', {}, ana.token); await s.api.post(H + '/enter', {}, ben.token);
  assert.equal((await s.api.get(H, ana.token)).body.people.length, 1);
  const party = (await s.api.post('/v1/parties', { orgId: o.org }, ana.token)).body;
  await s.api.post('/v1/parties/' + party.id + '/invite', { userId: ben.id }, ana.token); await s.api.post('/v1/parties/' + party.id + '/accept', {}, ben.token);

  assert.equal((await s.api.post('/v1/users/' + ana.id + '/block', {}, ben.token)).body.blocked, true);
  assert.equal((await s.api.get('/v1/friends', ana.token)).body.items.length, 0);
  assert.equal((await s.api.get(H, ana.token)).body.people.length, 0); // same hall, but neither appears to the other
  assert.equal((await s.api.get(H, ben.token)).body.people.length, 0);
  assert.equal((await s.api.get('/v1/party', ben.token)).body.party, null); // the one who is not the leader left the party
  assert.equal((await s.api.get('/v1/party', ana.token)).body.party.members.length, 1);
  const again = await s.api.post('/v1/friends/request', { username: await name(s, ben) }, ana.token);
  assert.equal(again.status, 404); assert.equal(again.body.error, 'No one by that name in your organizations.');
  assert.equal((await s.api.post('/v1/users/' + ben.id + '/report', { reason: 'testing' }, ana.token)).status, 404);
  // Sitting where a blocked person sits is refused with the ordinary "taken" answer.
  await s.api.post(H + '/sit', { circle: 'lounge-left' }, ben.token);
  assert.equal((await s.api.post(H + '/sit', { circle: 'lounge-left' }, ana.token)).status, 409);
  await s.api.post('/v1/users/' + ana.id + '/unblock', {}, ben.token);
  assert.equal((await s.api.get(H, ana.token)).body.people.length, 1);

  assert.equal((await s.api.post('/v1/users/' + cal.id + '/report', { reason: 'x' }, ana.token)).status, 400);
  assert.equal((await s.api.post('/v1/users/' + cal.id + '/report', { reason: 'Kept shouting over people in the hall.' }, ana.token)).body.reported, true);
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/reports', ana.token)).status, 403);
  const reports = (await s.api.get('/v1/orgs/' + o.org + '/reports', teacher.token)).body.items;
  assert.equal(reports.length, 1); assert.equal(reports[0].subject, await name(s, cal));
  const outsider = await s.owner();
  assert.equal((await s.api.get('/v1/orgs/' + o.org + '/reports', outsider.token)).status, 404);
});

test('hall: instances fill and open, friends and parties arrive together, presence goes stale', async t => {
  let clock = Date.parse('2026-12-14T10:00:00Z');
  const s = await start({ now: () => clock, hallCapacity: 2 }); t.after(s.stop);
  const { o, ana, ben, cal, dee, eli, H } = await school(s); const outsider = await s.owner();
  assert.equal((await s.api.post(H + '/enter', {}, outsider.token)).status, 404);
  assert.equal((await s.api.get(H, ana.token)).status, 409); // not in the hall yet
  assert.equal((await s.api.post(H + '/enter', {}, ana.token)).body.instance, 1);
  assert.equal((await s.api.post(H + '/enter', {}, ben.token)).body.instance, 1);
  assert.equal((await s.api.post(H + '/enter', {}, cal.token)).body.instance, 2); // hall 1 is full, so a second opens
  // Following is for friends, and only where there is room.
  assert.equal((await s.api.post(H + '/enter', { follow: cal.id }, dee.token)).status, 409);
  await befriend(s, dee, cal);
  assert.equal((await s.api.post(H + '/enter', { follow: cal.id }, dee.token)).body.instance, 2);
  await befriend(s, eli, cal);
  assert.equal((await s.api.post(H + '/enter', { follow: cal.id }, eli.token)).status, 409); // full
  assert.equal((await s.api.get('/v1/friends', dee.token)).body.items[0].where.instance, 2);

  // A party lands where its members already are.
  await s.api.post(H + '/leave', {}, ben.token);
  await befriend(s, ana, eli);
  const party = (await s.api.post('/v1/parties', { orgId: o.org }, ana.token)).body;
  await s.api.post('/v1/parties/' + party.id + '/invite', { userId: eli.id }, ana.token); await s.api.post('/v1/parties/' + party.id + '/accept', {}, eli.token);
  assert.equal((await s.api.post(H + '/enter', {}, eli.token)).body.instance, 1);

  // Nobody checking in for a while means nobody there.
  clock += 5 * 60000;
  assert.equal((await s.api.get(H, ana.token)).status, 409);
  assert.equal((await s.api.get('/v1/friends', eli.token)).body.items.find(f => f.id === ana.id).where.place, 'offline');
  assert.equal((await s.api.post(H + '/enter', {}, cal.token)).body.instance, 1);
});

test('circles: a lounge is part of the hall until someone starts a private meeting; open talk can be turned off', async t => {
  const s = await start(); t.after(s.stop);
  const { o, teacher, ana, ben, cal, dee, eli, H } = await school(s);
  for (const p of [ana, ben, cal, dee, eli, teacher]) await s.api.post(H + '/enter', {}, p.token);
  const hear = async (who, other) => (await s.api.get(H, who.token)).body.people.find(p => p.id === other.id).hear;
  assert.equal(await hear(ana, ben), 'clear'); // the open floor: anyone talks to anyone

  assert.equal((await s.api.post(H + '/sit', { circle: 'the-fountain' }, ana.token)).status, 400);
  assert.equal((await s.api.post(H + '/sit', { circle: 'lounge-left' }, ana.token)).body.circle, 'lounge-left');
  await s.api.post(H + '/sit', { circle: 'lounge-left' }, ben.token);
  await s.api.post(H + '/sit', { circle: 'lounge-right' }, cal.token);
  assert.equal(await hear(ana, ben), 'clear');
  assert.deepEqual([await hear(ana, dee), await hear(dee, ana), await hear(ana, cal)], ['clear', 'clear', 'clear']); // just sitting: still the hall
  // Only someone seated there can start a meeting.
  assert.equal((await s.api.post(H + '/meeting', { private: true }, dee.token)).status, 409);
  assert.equal((await s.api.post(H + '/meeting', { private: 'yes' }, ana.token)).status, 400);
  const started = (await s.api.post(H + '/meeting', { private: true }, ana.token)).body;
  assert.deepEqual(started.circles.find(c => c.id === 'lounge-left'), { id: 'lounge-left', seats: 4, x: -6.2, z: -7.5, taken: 2, meeting: true, startedByMe: true });
  assert.equal(await hear(ana, ben), 'clear');
  assert.deepEqual([await hear(ana, cal), await hear(cal, ana)], ['none', 'none']);   // a meeting and another circle
  assert.deepEqual([await hear(dee, ana), await hear(ana, dee)], ['none', 'none']);   // outside cannot hear in, inside cannot hear out
  assert.equal(await hear(dee, eli), 'clear');
  assert.equal(await hear(dee, cal), 'clear');                                         // the other lounge is still open
  // The meeting's free seats are closed; its own people can still change seats.
  assert.equal((await s.api.post(H + '/sit', { circle: 'lounge-left' }, dee.token)).status, 409);
  assert.equal((await s.api.post(H + '/sit', { circle: 'lounge-left' }, ben.token)).status, 200);
  // Anyone in it can end it; then the lounge opens to the hall again.
  assert.equal((await s.api.post(H + '/meeting', { private: false }, ben.token)).body.circles.find(c => c.id === 'lounge-left').meeting, false);
  assert.equal(await hear(dee, ana), 'clear');
  // Four seats, then full.
  await s.api.post(H + '/sit', { circle: 'lounge-left' }, dee.token); await s.api.post(H + '/sit', { circle: 'lounge-left' }, eli.token);
  assert.equal((await s.api.post(H + '/sit', { circle: 'lounge-left' }, teacher.token)).status, 409);
  assert.equal((await s.api.get(H, teacher.token)).body.circles.find(c => c.id === 'lounge-left').taken, 4);
  // Standing up puts you back on the open floor.
  assert.equal((await s.api.post(H + '/sit', { circle: null }, eli.token)).body.circle, null);
  assert.equal(await hear(eli, teacher), 'clear');

  // With open talk off, the open floor carries only friends and party members.
  assert.equal((await s.api.post(H + '/settings', { openTalk: false }, teacher.token)).status, 403);
  assert.equal((await s.api.post(H + '/settings', { openTalk: 'no' }, o.token)).status, 400);
  assert.equal((await s.api.post(H + '/settings', { openTalk: false }, o.token)).body.openTalk, false);
  assert.equal(await hear(eli, teacher), 'none');
  await befriend(s, eli, teacher);
  assert.equal(await hear(eli, teacher), 'clear');
  assert.equal(await hear(ana, ben), 'none');  // just sitting together is the open floor, so it follows the same rule
  await s.api.post(H + '/meeting', { private: true }, ana.token);
  assert.equal(await hear(ana, ben), 'clear'); // a meeting carries its own people
  assert.equal(await hear(ana, eli), 'none');
  // A meeting ends when the last person stands up.
  for (const p of [ana, ben, dee]) await s.api.post(H + '/sit', { circle: null }, p.token);
  await s.api.post(H + '/sit', { circle: 'lounge-left' }, eli.token);
  assert.equal((await s.api.get(H, eli.token)).body.circles.find(c => c.id === 'lounge-left').meeting, false);
});

test('party and class: a class is never interrupted; the way to a friend in class is to join the class', async t => {
  const s = await start(); t.after(s.stop);
  const { o, teacher, ana, ben, cal, dee, doc, H } = await school(s);
  await befriend(s, ana, ben); await befriend(s, ana, cal);
  const open = (await s.api.post('/v1/orgs/' + o.org + '/sessions', { lessonId: doc.id }, teacher.token)).body;
  assert.equal((await s.api.post('/v1/sessions/' + open.id + '/join', {}, ben.token)).status, 200);
  assert.deepEqual((({ place, sessionId }) => ({ place, sessionId }))((await s.api.get('/v1/friends', ana.token)).body.items.find(f => f.id === ben.id).where), { place: 'class', sessionId: open.id });

  // Party rules.
  const party = (await s.api.post('/v1/parties', { orgId: o.org }, ana.token)).body, P = '/v1/parties/' + party.id;
  assert.equal((await s.api.post('/v1/parties', { orgId: o.org }, ana.token)).status, 409);
  assert.equal((await s.api.post(P + '/invite', { userId: dee.id }, ana.token)).status, 403); // not a friend
  assert.equal((await s.api.post(P + '/invite', { userId: cal.id }, ben.token)).status, 404); // not in this party
  const invited = (await s.api.post(P + '/invite', { userId: ben.id }, ana.token)).body;
  assert.equal(invited.where.place, 'class'); // the invitation is delivered; the class is untouched
  await s.api.post(P + '/invite', { userId: cal.id }, ana.token);
  assert.equal((await s.api.get('/v1/party', ben.token)).body.invites.length, 1);
  await s.api.post(P + '/accept', {}, ben.token); await s.api.post(P + '/accept', {}, cal.token);
  assert.equal((await s.api.post(P + '/decline', {}, dee.token)).status, 404);

  // Gathering calls the people who are free and names the ones in class without moving them.
  assert.equal((await s.api.post(P + '/gather', {}, ana.token)).status, 409); // the leader is not in the hall yet
  await s.api.post(H + '/enter', {}, ana.token); await s.api.post(H + '/enter', {}, cal.token);
  assert.equal((await s.api.post(P + '/gather', {}, cal.token)).status, 403);
  const g = (await s.api.post(P + '/gather', {}, ana.token)).body;
  assert.deepEqual(g.called.map(m => m.id), [cal.id]);
  assert.deepEqual(g.inClass.map(m => [m.id, m.sessionId]), [[ben.id, open.id]]);
  const rec = (await s.api.get('/v1/sessions/' + open.id + '/recording', teacher.token)).body;
  assert.equal(JSON.stringify(rec).includes('"left"'), false); // nothing in the class's record says Ben left
  assert.equal((await s.api.get('/v1/friends', ana.token)).body.items.find(f => f.id === ben.id).where.place, 'class');

  // Going to a friend: into their class when the class is open to the organization...
  const went = (await s.api.post('/v1/friends/' + ben.id + '/join', {}, ana.token)).body;
  assert.deepEqual([went.place, went.sessionId], ['class', open.id]);
  assert.equal((await s.api.get(H, ana.token)).status, 409); // and out of the hall
  assert.equal((await s.api.post('/v1/friends/' + ben.id + '/join', {}, dee.token)).status, 403); // friends only
  // ...but not into an invite-only one without its code.
  const closed = (await s.api.post('/v1/orgs/' + o.org + '/sessions', { lessonId: doc.id, visibility: 'invite' }, teacher.token)).body;
  await s.api.post('/v1/sessions/' + open.id + '/leave', {}, ben.token);
  await s.api.post('/v1/sessions/' + closed.id + '/join', { code: closed.joinCode }, ben.token);
  await befriend(s, cal, ben);
  assert.equal((await s.api.post('/v1/friends/' + ben.id + '/join', {}, cal.token)).status, 403);
  assert.equal((await s.api.post('/v1/friends/' + ben.id + '/join', { code: closed.joinCode }, cal.token)).body.place, 'class');
  // In the hall: into their instance.
  await s.api.post('/v1/sessions/' + open.id + '/leave', {}, ana.token); await s.api.post(H + '/enter', {}, ana.token);
  await befriend(s, dee, ana);
  assert.equal((await s.api.post('/v1/friends/' + ana.id + '/join', {}, dee.token)).body.hall.instance, 1);

  // The leader leaving hands the party on; the last one out closes it.
  await s.api.post(P + '/leave', {}, ana.token);
  const after = (await s.api.get('/v1/party', ben.token)).body.party;
  assert.equal(after.members.length, 2); assert.ok(after.members.some(m => m.leader));
  await s.api.post(P + '/leave', {}, ben.token); await s.api.post(P + '/leave', {}, cal.token);
  assert.equal((await s.api.get('/v1/party', cal.token)).body.party, null);
});

test('positions: people walk the hall, voices stop carrying past earshot, and walking out of a circle stands you up', async t => {
  const s = await start(); t.after(s.stop);
  const { o, ana, ben, cal, eli, H } = await school(s);
  for (const p of [ana, ben]) await s.api.post(H + '/enter', {}, p.token);
  const view = async who => (await s.api.get(H, who.token)).body;
  const me = (await view(ana)).me; assert.equal(me.z, -14); assert.ok(Math.abs(me.x) <= 2);
  assert.equal((await s.api.post(H + '/move', { x: 'left', z: 0, yaw: 0 }, ana.token)).status, 400);
  assert.deepEqual((await s.api.post(H + '/move', { x: 99, z: -99, yaw: -90 }, ana.token)).body, { x: 15.5, z: -15.5, yaw: 270, circle: null }); // kept inside the hall
  await s.api.post(H + '/move', { x: 0, z: -14, yaw: 0 }, ana.token); await s.api.post(H + '/move', { x: 0, z: 3, yaw: 180 }, ben.token);
  let b = (await view(ana)).people[0];
  assert.deepEqual([b.x, b.z, b.yaw, b.distance, b.hear], [0, 3, 180, 17, 'clear']);
  await s.api.post(H + '/move', { x: 0, z: 5, yaw: 180 }, ben.token);
  b = (await view(ana)).people[0];
  assert.deepEqual([b.distance, b.hear, b.heardBy], [19, 'none', 'none']); // out of earshot both ways
  assert.equal((await s.api.post(H + '/signal', { to: ben.id, kind: 'offer', data: {} }, ana.token)).status, 403);
  // Sitting moves you to a free seat around the table; four people get four different seats.
  await s.api.post(H + '/enter', {}, cal.token); await s.api.post(H + '/enter', {}, eli.token);
  const seats = [];
  for (const p of [ana, ben, cal, eli]) { await s.api.post(H + '/sit', { circle: 'lounge-left' }, p.token); seats.push(JSON.stringify((await view(p)).me)); }
  assert.equal(new Set(seats).size, 4);
  // The seats are the furniture in the Unity hall: the sofa's two places and the two armchairs, each facing the table.
  const furniture = [[-7.95, -7.95], [-7.95, -7.05], [-5.7, -9.05], [-5.7, -5.95]];
  for (const seat of seats.map(JSON.parse)) {
    assert.ok(furniture.some(([x, z]) => Math.abs(seat.x - x) < .01 && Math.abs(seat.z - z) < .01), 'a seat at the furniture: ' + JSON.stringify(seat));
    const facing = Math.atan2(-6.2 - seat.x, -7.5 - seat.z) * 180 / Math.PI; assert.ok(Math.abs(((seat.yaw - facing) % 360 + 540) % 360 - 180) < 1, 'facing the table');
  }
  // Ben is seated across the hall from where he stood, so he and Ana now hear each other.
  assert.equal((await view(ana)).people.find(p => p.id === ben.id).hear, 'clear');
  // In a private meeting, walking a step stays seated; walking out past the white line stands you up and out of it.
  await s.api.post(H + '/meeting', { private: true }, ana.token);
  const a0 = (await view(ana)).me;
  assert.equal((await s.api.post(H + '/move', { x: a0.x + .5, z: a0.z, yaw: 0 }, ana.token)).body.circle, 'lounge-left');
  assert.equal((await s.api.post(H + '/move', { x: -6.2, z: -2, yaw: 0 }, ana.token)).body.circle, null);
  assert.equal((await view(ana)).people.find(p => p.id === ben.id).hear, 'none');
  // Following a friend puts you beside them.
  await s.api.post(H + '/leave', {}, cal.token); await befriend(s, cal, ben);
  await s.api.post(H + '/move', { x: 4, z: 4, yaw: 0 }, ben.token);
  const c = (await s.api.post(H + '/enter', { follow: ben.id }, cal.token)).body.me;
  assert.ok(Math.abs(Math.hypot(c.x - 4, c.z - 4) - 1.3) < .05);
});
