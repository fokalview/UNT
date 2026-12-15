'use strict';
// Friends, parties and the entrance hall: who a student can find, who they arrive with, and who can hear whom.
//
// The rules, all enforced here and never in a client:
// - Friends are made only between people who share an organization. A block ends the friendship and hides each
//   from the other everywhere. Anyone can report someone; only the organization's staff read reports.
// - The hall has numbered instances per organization, each with a capacity. A party arrives in the same
//   instance; a friend can be followed into theirs.
// - In the open hall anyone can talk to anyone (an organization can turn that off). Sitting down at a seating
//   group puts a person in its lounge, which is quieter (the room treats it so) but still part of the hall.
//   Anyone seated there can start a private meeting: then the people in that circle hear only each other, nobody
//   outside hears them, and the free seats are closed until the meeting ends. It ends when someone seated ends it
//   or when the last person stands up.
// - A class is never interrupted. A party can invite someone who is in class, and a leader can gather the party,
//   but neither moves that person: the only way to be with them is to join their class, under the class's own rules.
// Seating groups in the hall: seats, and where the table stands (metres, matching the Unity hall). The white line
// around each one has a radius of 3.1 m; walking out past it stands you up.
// Each seat is where the furniture is in the Unity hall: two places on the sofa on the far side of the table and an
// armchair either side of it, all facing the table.
const seatsAt = side => [[side * 1.75, -.45], [side * 1.75, .45], [-side * .5, -1.55], [-side * .5, 1.55]];
const CIRCLES = { 'lounge-left': { seats: 4, x: -6.2, z: -7.5, at: seatsAt(-1) }, 'lounge-right': { seats: 4, x: 6.2, z: -7.5, at: seatsAt(1) } };
const RING = 3.1;
// Voices carry this far across the open floor. Clients fade a voice out over the last few metres, as it would in a large room.
const EARSHOT = 18;
// Where people can stand: the floor of the hall between its outer walls, short of the fountain basin at the far end.
const BOUNDS = { x: [-15.5, 15.5], z: [-15.5, 13.2] };
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const round = v => Math.round(v * 100) / 100;
const FRESH_MS = 90000;                                   // a person is "in the hall" while their client keeps checking in
const PARTY_MAX = 8;

// Class instances: any number of copies of a published lesson can run at once. A student takes one alone (a private copy),
// with their party (a copy only party members can enter), or with the general audience (shared copies of up to 30 people by default
// that fill one at a time and run on their own). A teacher's own class is separate and works as before.
//
// Voice: the server never carries audio. It passes connection messages between two people only while at least one of them
// may hear the other, and tells each client whom it may send its microphone to. Observers (owner and enforcers) hear
// everyone in their hall instance, circles included, and everyone there is told an observer is present.
const SIGNAL_MAX = 20000;

module.exports = function social({ one, all, run, tx, newId, fail, now, limit, roleIn, route, joinSession, createSession, readableLesson, mod, hallCapacity = 24, openSeats: OPEN_SEATS = 30, iceServers = [{ urls: 'stun:stun.l.google.com:19302' }] }) {
  const pair = (a, b) => (a < b ? [a, b] : [b, a]);
  const blocked = (a, b) => !!one('SELECT 1 AS x FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', a, b, b, a);
  const friends = (a, b) => { const [x, y] = pair(a, b); return !!one("SELECT 1 AS x FROM friendships WHERE user_a = ? AND user_b = ? AND state = 'accepted'", x, y); };
  const shareOrg = (a, b) => !!one('SELECT 1 AS x FROM memberships m JOIN memberships n ON n.org_id = m.org_id WHERE m.user_id = ? AND n.user_id = ?', a, b);
  const person = id => one('SELECT id, username FROM users WHERE id = ?', String(id));
  // Someone you cannot see (not in any of your organizations, or blocked either way) does not exist as far as you can tell.
  function visible(user, id) {
    const p = person(id);
    if (!p || p.id === user.id || !shareOrg(user.id, p.id) || blocked(user.id, p.id)) fail(404, 'Not found.');
    return p;
  }

  // ---------- where someone is ----------
  const liveClass = id => one("SELECT s.id, s.title, s.org_id, s.visibility, s.mode FROM session_members m JOIN sessions s ON s.id = m.session_id WHERE m.user_id = ? AND m.left_at IS NULL AND s.state = 'live' ORDER BY m.joined_at DESC", id);
  const inHall = id => { const h = one('SELECT * FROM hall_presence WHERE user_id = ?', id); return h && now() - h.seen_at <= FRESH_MS ? h : null; };
  function whereIs(id) {
    const h = inHall(id); if (h) return { place: 'hall', orgId: h.org_id, instance: h.instance, inCircle: !!h.circle };
    const c = liveClass(id); if (c) return { place: 'class', orgId: c.org_id, sessionId: c.id, title: c.title, open: c.visibility === 'org', mode: c.mode || 'class' };
    return { place: 'offline' };
  }

  // ---------- friends ----------
  function requestFriend(user, body) {
    limit('friend:' + user.id, 20, 60000);
    const name = String(body.username || '').trim().toLowerCase();
    const p = one('SELECT id, username FROM users WHERE lower(username) = ?', name);
    // One answer for "no such person", "not in your organizations" and "blocked", so none of them can be told apart.
    if (!p || p.id === user.id || !shareOrg(user.id, p.id) || blocked(user.id, p.id)) fail(404, 'No one by that name in your organizations.');
    const [a, b] = pair(user.id, p.id); const f = one('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    if (f && f.state === 'accepted') return { id: p.id, username: p.username, state: 'friend' };
    if (f && f.requested_by === user.id) return { id: p.id, username: p.username, state: 'outgoing' };
    if (f) { run("UPDATE friendships SET state = 'accepted' WHERE user_a = ? AND user_b = ?", a, b); return { id: p.id, username: p.username, state: 'friend' }; } // they had already asked
    run("INSERT INTO friendships (user_a, user_b, requested_by, state, created_at) VALUES (?,?,?,'pending',?)", a, b, user.id, now());
    return { id: p.id, username: p.username, state: 'outgoing' };
  }
  function answerFriend(user, id, accept) {
    const [a, b] = pair(user.id, String(id)); const f = one('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    if (!f) fail(404, 'Not found.');
    if (accept) {
      if (f.state !== 'pending' || f.requested_by === user.id) fail(409, 'There is no request from this person to accept.');
      run("UPDATE friendships SET state = 'accepted' WHERE user_a = ? AND user_b = ?", a, b); return { state: 'friend' };
    }
    run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', a, b); // decline, cancel or unfriend: the same quiet removal
    return { state: 'none' };
  }
  function listFriends(user) {
    const rows = all('SELECT f.*, u.id AS id, u.username FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END WHERE f.user_a = ? OR f.user_b = ? ORDER BY u.username', user.id, user.id, user.id);
    return { items: rows.filter(r => !blocked(user.id, r.id)).map(r => {
      const state = r.state === 'accepted' ? 'friend' : r.requested_by === user.id ? 'outgoing' : 'incoming';
      return { id: r.id, username: r.username, state, ...(state === 'friend' ? { where: whereIs(r.id) } : {}) }; // only friends see where you are
    }) };
  }
  function block(user, id, on) {
    const p = person(id); if (!p || p.id === user.id) fail(404, 'Not found.');
    if (!on) { run('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?', user.id, p.id); return { blocked: false }; }
    run('INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?,?,?)', user.id, p.id, now());
    const [a, b] = pair(user.id, p.id); run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    // They can no longer share a party: whichever of the two is not the leader leaves it. A pending invitation between them goes too.
    for (const m of all('SELECT pm.party_id, p.leader_id FROM party_members pm JOIN parties p ON p.id = pm.party_id WHERE pm.user_id = ? AND pm.party_id IN (SELECT party_id FROM party_members WHERE user_id = ?)', user.id, p.id)) leaveParty(m.leader_id === user.id ? p.id : user.id, m.party_id);
    return { blocked: !!on };
  }
  function report(user, id, body) {
    limit('report:' + user.id, 10, 3600000);
    const p = visible(user, id); const reason = String(body.reason || '').trim();
    if (reason.length < 3 || reason.length > 1000) fail(400, 'Say what happened in 3 to 1000 characters.');
    const org = one('SELECT m.org_id FROM memberships m JOIN memberships n ON n.org_id = m.org_id WHERE m.user_id = ? AND n.user_id = ?', user.id, p.id);
    run('INSERT INTO reports (id, reporter_id, subject_id, org_id, reason, created_at) VALUES (?,?,?,?,?,?)', newId(), user.id, p.id, org.org_id, reason, now());
    return { reported: true, reviewedBy: mod.reviewers(mod.roleOf(p.id, org.org_id)) };
  }
  // Reporting someone by name, for when they are not in front of you (a teacher, say).
  function reportByName(user, orgId, body) {
    roleIn(user, orgId);
    const p = one('SELECT u.id FROM users u JOIN memberships m ON m.user_id = u.id WHERE lower(u.username) = ? AND m.org_id = ?', String(body.username || '').trim().toLowerCase(), orgId);
    if (!p || p.id === user.id) fail(404, 'No one by that name in this organization.');
    return report(user, p.id, body);
  }
  function listReports(user, orgId) { return { items: mod.reportsFor(user, orgId) }; }

  // ---------- parties ----------
  const partyOf = id => one("SELECT p.* FROM parties p JOIN party_members m ON m.party_id = p.id WHERE m.user_id = ? AND m.state = 'member'", id);
  function partyOut(user, p) {
    const members = all("SELECT u.id, u.username, m.state FROM party_members m JOIN users u ON u.id = m.user_id WHERE m.party_id = ? ORDER BY m.state DESC, u.username", p.id);
    return { id: p.id, orgId: p.org_id, leaderId: p.leader_id, gatherInstance: p.gather_instance,
      members: members.filter(m => m.state === 'member').map(m => ({ id: m.id, username: m.username, leader: m.id === p.leader_id, where: whereIs(m.id) })),
      invited: members.filter(m => m.state === 'invited').map(m => ({ id: m.id, username: m.username })),
      classes: all("SELECT s.id, s.title, s.lesson_id, (SELECT COUNT(*) FROM session_members m WHERE m.session_id = s.id AND m.left_at IS NULL) AS present FROM sessions s WHERE s.party_id = ? AND s.state = 'live'", p.id).map(c => ({ sessionId: c.id, title: c.title, lessonId: c.lesson_id, present: c.present })) };
  }
  function createParty(user, body) {
    roleIn(user, String(body.orgId));
    if (partyOf(user.id)) fail(409, 'You are already in a party. Leave it first.');
    const id = newId();
    tx(() => { run('INSERT INTO parties (id, org_id, leader_id, created_at) VALUES (?,?,?,?)', id, String(body.orgId), user.id, now()); run("INSERT INTO party_members (party_id, user_id, state, invited_by) VALUES (?,?,'member',?)", id, user.id, user.id); });
    return partyOut(user, one('SELECT * FROM parties WHERE id = ?', id));
  }
  function myParty(user) {
    const p = partyOf(user.id);
    const invites = all("SELECT p.id, u.username AS fromName FROM party_members m JOIN parties p ON p.id = m.party_id JOIN users u ON u.id = m.invited_by WHERE m.user_id = ? AND m.state = 'invited'", user.id).filter(i => true);
    return { party: p ? partyOut(user, p) : null, invites };
  }
  function invite(user, partyId, body) {
    limit('party:' + user.id, 30, 60000);
    const p = partyOf(user.id); if (!p || p.id !== String(partyId)) fail(404, 'Not found.');
    const other = visible(user, body.userId);
    if (!friends(user.id, other.id)) fail(403, 'You can invite friends only.');
    if (!one('SELECT 1 AS x FROM memberships WHERE org_id = ? AND user_id = ?', p.org_id, other.id)) fail(403, 'This friend is not in the party\'s organization.');
    if (one('SELECT COUNT(*) AS n FROM party_members WHERE party_id = ?', p.id).n >= PARTY_MAX) fail(409, 'A party holds ' + PARTY_MAX + ' people.');
    run("INSERT OR IGNORE INTO party_members (party_id, user_id, state, invited_by) VALUES (?,?,'invited',?)", p.id, other.id, user.id);
    // Being in class does not stop the invitation, and the invitation does not touch the class.
    return { invited: true, where: whereIs(other.id) };
  }
  function answerInvite(user, partyId, accept) {
    const m = one("SELECT * FROM party_members WHERE party_id = ? AND user_id = ? AND state = 'invited'", String(partyId), user.id); if (!m) fail(404, 'Not found.');
    if (!accept) { run('DELETE FROM party_members WHERE party_id = ? AND user_id = ?', m.party_id, user.id); return { party: null }; }
    if (partyOf(user.id)) fail(409, 'You are already in a party. Leave it first.');
    run("UPDATE party_members SET state = 'member' WHERE party_id = ? AND user_id = ?", m.party_id, user.id);
    return { party: partyOut(user, one('SELECT * FROM parties WHERE id = ?', m.party_id)) };
  }
  function leaveParty(userId, partyId) {
    const p = one('SELECT * FROM parties WHERE id = ?', String(partyId)); if (!p || !one('SELECT 1 AS x FROM party_members WHERE party_id = ? AND user_id = ?', p.id, userId)) fail(404, 'Not found.');
    tx(() => {
      run('DELETE FROM party_members WHERE party_id = ? AND user_id = ?', p.id, userId);
      const next = one("SELECT user_id FROM party_members WHERE party_id = ? AND state = 'member' ORDER BY rowid", p.id);
      if (!next) { run('DELETE FROM party_members WHERE party_id = ?', p.id); run('DELETE FROM parties WHERE id = ?', p.id); }
      else if (p.leader_id === userId) run('UPDATE parties SET leader_id = ? WHERE id = ?', next.user_id, p.id);
    });
    return { left: true };
  }
  // The leader calls the party together in the hall. People in the hall are told where to go; people in class are
  // named in the answer and left exactly where they are.
  function gather(user, partyId) {
    const p = partyOf(user.id); if (!p || p.id !== String(partyId)) fail(404, 'Not found.');
    if (p.leader_id !== user.id) fail(403, 'Only the party leader can gather the party.');
    const h = inHall(user.id); if (!h || h.org_id !== p.org_id) fail(409, 'Enter the hall first.');
    run('UPDATE parties SET gather_instance = ? WHERE id = ?', h.instance, p.id);
    const members = partyOut(user, one('SELECT * FROM parties WHERE id = ?', p.id)).members.filter(m => m.id !== user.id);
    return { instance: h.instance,
      called: members.filter(m => m.where.place !== 'class').map(m => ({ id: m.id, username: m.username })),
      inClass: members.filter(m => m.where.place === 'class').map(m => ({ id: m.id, username: m.username, sessionId: m.where.sessionId, title: m.where.title })) };
  }

  // ---------- the hall ----------
  const settings = orgId => { const o = one('SELECT hall_open_talk FROM orgs WHERE id = ?', orgId); return { openTalk: !o || o.hall_open_talk !== 0 }; };
  const occupants = (orgId, instance) => all('SELECT h.*, u.username FROM hall_presence h JOIN users u ON u.id = h.user_id WHERE h.org_id = ? AND h.instance = ? AND h.seen_at >= ? ORDER BY u.username', orgId, instance, now() - FRESH_MS);
  const count = (orgId, instance) => one('SELECT COUNT(*) AS n FROM hall_presence WHERE org_id = ? AND instance = ? AND seen_at >= ?', orgId, instance, now() - FRESH_MS).n;
  function chooseInstance(user, orgId, followId) {
    const roomIn = i => count(orgId, i) < hallCapacity;
    if (followId) { // a friend or party member's instance, if there is room
      const p = visible(user, followId); const h = inHall(p.id), party = partyOf(user.id);
      const together = friends(user.id, p.id) || (party && one("SELECT 1 AS x FROM party_members WHERE party_id = ? AND user_id = ? AND state = 'member'", party.id, p.id));
      if (!together || !h || h.org_id !== orgId) fail(409, 'They are not in this hall right now.');
      if (!roomIn(h.instance)) fail(409, 'That hall is full.');
      return h.instance;
    }
    const party = partyOf(user.id);
    if (party && party.org_id === orgId) { // where most of the party already is
      const best = all("SELECT h.instance, COUNT(*) AS n FROM hall_presence h JOIN party_members m ON m.user_id = h.user_id WHERE m.party_id = ? AND m.state = 'member' AND h.org_id = ? AND h.seen_at >= ? AND h.user_id <> ? GROUP BY h.instance ORDER BY n DESC, h.instance", party.id, orgId, now() - FRESH_MS, user.id).find(r => roomIn(r.instance));
      if (best) return best.instance;
    }
    for (let i = 1; ; i++) if (roomIn(i)) return i; // the first hall with room; a new one opens when all are full
  }
  function enterHall(user, orgId, body) {
    const role = roleIn(user, orgId); mod.assertFree(user, orgId);
    const observe = body.observe === true;
    if (observe && mod.rank(role) < mod.rank('enforcer')) fail(403, 'Only the owner and enforcers can observe.');
    const instance = observe && Number.isInteger(body.instance) && body.instance > 0 ? body.instance : chooseInstance(user, orgId, body.follow);
    // You arrive at the entrance, or beside the friend you followed.
    const friend = body.follow ? inHall(String(body.follow)) : null;
    let x = (Math.random() - .5) * 4, z = -14, yaw = 0;
    if (friend && friend.instance === instance) { const a = Math.random() * Math.PI * 2; x = clamp(friend.x + Math.cos(a) * 1.3, BOUNDS.x); z = clamp(friend.z + Math.sin(a) * 1.3, BOUNDS.z); yaw = Math.atan2(friend.x - x, friend.z - z) * 180 / Math.PI; }
    run('INSERT INTO hall_presence (user_id, org_id, instance, circle, seen_at, observer, x, z, yaw) VALUES (?,?,?,NULL,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET org_id = excluded.org_id, instance = excluded.instance, circle = NULL, seen_at = excluded.seen_at, observer = excluded.observer, x = excluded.x, z = excluded.z, yaw = excluded.yaw', user.id, orgId, instance, now(), observe ? 1 : 0, round(x), round(z), round(yaw));
    return hallState(user, orgId);
  }
  // The hall instances that have people in them, for staff choosing where to observe.
  function instances(user, orgId) {
    if (mod.rank(roleIn(user, orgId)) < mod.rank('teacher')) fail(403, 'This list is for staff.');
    return { items: all('SELECT instance, COUNT(*) AS people, SUM(observer) AS observers FROM hall_presence WHERE org_id = ? AND seen_at >= ? GROUP BY instance ORDER BY instance', orgId, now() - FRESH_MS) };
  }
  // Private meetings. A meeting belongs to a circle in one hall instance and lasts while someone is seated there.
  const seatedIn = (orgId, instance, circle) => occupants(orgId, instance).filter(p => p.circle === circle);
  function meetingOf(p) {
    if (!p || !p.circle) return null;
    const m = one('SELECT * FROM hall_meetings WHERE org_id = ? AND instance = ? AND circle = ?', p.org_id, p.instance, p.circle);
    if (m && !seatedIn(p.org_id, p.instance, p.circle).length) { run('DELETE FROM hall_meetings WHERE org_id = ? AND instance = ? AND circle = ?', p.org_id, p.instance, p.circle); return null; }
    return m;
  }
  // Who each person can hear. This is the privacy rule the voice service must follow.
  function hears(me, other, open) {
    if (me.observer) return 'clear';                       // an observer hears everyone in the instance
    const mine = meetingOf(me), theirs = meetingOf(other);
    if (other.observer) return mine ? 'none' : 'clear';    // and is heard like anyone standing on the open floor
    if (blocked(me.user_id, other.user_id)) return 'none';
    if (mine || theirs) return mine && theirs && me.circle === other.circle ? 'clear' : 'none'; // a meeting is private both ways
    if (Math.hypot(me.x - other.x, me.z - other.z) > EARSHOT) return 'none';  // too far away to be heard
    if (open) return 'clear';
    const party = partyOf(me.user_id);
    return friends(me.user_id, other.user_id) || (party && one("SELECT 1 AS x FROM party_members WHERE party_id = ? AND user_id = ? AND state = 'member'", party.id, other.user_id)) ? 'clear' : 'none';
  }
  // Walking around. Positions are in metres on the hall floor; yaw is the facing, in degrees clockwise from the desk end.
  function move(user, orgId, body) {
    limit('move:' + user.id, 1200, 60000);
    roleIn(user, orgId); mod.assertFree(user, orgId);
    const me = inHall(user.id); if (!me || me.org_id !== orgId) fail(409, 'Enter the hall first.');
    const num = v => { if (typeof v !== 'number' || !Number.isFinite(v)) fail(400, 'x, z and yaw must be numbers.'); return v; };
    const x = clamp(num(body.x), BOUNDS.x), z = clamp(num(body.z), BOUNDS.z), yaw = ((num(body.yaw) % 360) + 360) % 360;
    let circle = me.circle;
    if (circle && Math.hypot(x - CIRCLES[circle].x, z - CIRCLES[circle].z) > RING) circle = null; // walked out of the circle: stood up
    run('UPDATE hall_presence SET x = ?, z = ?, yaw = ?, circle = ?, seen_at = ? WHERE user_id = ?', round(x), round(z), round(yaw), circle, now(), user.id);
    return { x: round(x), z: round(z), yaw: round(yaw), circle };
  }
  function hallState(user, orgId) {
    roleIn(user, orgId);
    if (mod.banned(user.id, orgId)) { run('DELETE FROM hall_presence WHERE user_id = ?', user.id); mod.assertFree(user, orgId); }
    const me = inHall(user.id); if (!me || me.org_id !== orgId) fail(409, 'Enter the hall first.');
    run('UPDATE hall_presence SET seen_at = ? WHERE user_id = ?', now(), user.id);
    // Blocking hides people from each other, but never hides an observer: students always know when one is present.
    const { openTalk } = settings(orgId); const people = occupants(orgId, me.instance).filter(p => p.observer || me.observer || !blocked(user.id, p.user_id));
    const party = partyOf(user.id);
    return { instance: me.instance, capacity: hallCapacity, openTalk, circle: me.circle, observer: !!me.observer, observed: people.some(p => p.observer && p.user_id !== user.id),
      me: { x: me.x, z: me.z, yaw: me.yaw }, earshot: EARSHOT, ring: RING,
      gather: party && party.gather_instance && party.gather_instance !== me.instance && party.leader_id !== user.id ? { instance: party.gather_instance } : null,
      people: people.filter(p => p.user_id !== user.id).map(p => ({ id: p.user_id, username: p.username, circle: p.circle, observer: !!p.observer, friend: friends(user.id, p.user_id), x: p.x, z: p.z, yaw: p.yaw, distance: round(Math.hypot(p.x - me.x, p.z - me.z)), hear: hears(me, p, openTalk), heardBy: hears(p, me, openTalk) })),
      circles: Object.entries(CIRCLES).map(([id, c]) => { const m = meetingOf({ org_id: orgId, instance: me.instance, circle: id });
        return { id, seats: c.seats, x: c.x, z: c.z, taken: people.filter(p => p.circle === id).length, meeting: !!m, startedByMe: !!m && m.started_by === user.id }; }) };
  }
  function sit(user, orgId, body) {
    roleIn(user, orgId); mod.assertFree(user, orgId); const me = inHall(user.id); if (!me || me.org_id !== orgId) fail(409, 'Enter the hall first.');
    if (me.observer) fail(409, 'Observers stay on the open floor.');
    const circle = body.circle == null ? null : String(body.circle);
    if (circle !== null) {
      if (!Object.prototype.hasOwnProperty.call(CIRCLES, circle)) fail(400, 'There is no seating group by that name.');
      // A blocked person's circle is not one you can join, and yours is not one they can.
      const seated = occupants(orgId, me.instance).filter(p => p.circle === circle && p.user_id !== user.id);
      if (seated.some(p => blocked(user.id, p.user_id))) fail(409, 'Those seats are taken.');
      if (seated.length >= CIRCLES[circle].seats) fail(409, 'Those seats are taken.');
      if (circle !== me.circle && meetingOf({ org_id: orgId, instance: me.instance, circle })) fail(409, 'A private meeting is going on there.');
      // Sitting down takes you to a free seat at the table (the nearest one to where you stand), facing it.
      const c = CIRCLES[circle], seat = ([dx, dz]) => ({ x: c.x + dx, z: c.z + dz });
      const free = c.at.map(seat).filter(s => !seated.some(p => Math.hypot(p.x - s.x, p.z - s.z) < .3));
      const { x, z } = free.sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
      run('UPDATE hall_presence SET x = ?, z = ?, yaw = ? WHERE user_id = ?', round(x), round(z), round(((Math.atan2(c.x - x, c.z - z) * 180 / Math.PI) + 360) % 360), user.id);
    }
    run('UPDATE hall_presence SET circle = ?, seen_at = ? WHERE user_id = ?', circle, now(), user.id);
    return hallState(user, orgId);
  }
  // Start or end a private meeting at the circle you are seated in.
  function meeting(user, orgId, body) {
    roleIn(user, orgId); mod.assertFree(user, orgId); const me = inHall(user.id); if (!me || me.org_id !== orgId) fail(409, 'Enter the hall first.');
    if (typeof body.private !== 'boolean') fail(400, 'private must be true or false.');
    if (!me.circle) fail(409, 'Sit down at a seating group first.');
    if (body.private) run('INSERT INTO hall_meetings (org_id, instance, circle, started_by, started_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', orgId, me.instance, me.circle, user.id, now());
    else run('DELETE FROM hall_meetings WHERE org_id = ? AND instance = ? AND circle = ?', orgId, me.instance, me.circle);
    return hallState(user, orgId);
  }
  function leaveHall(user) { run('DELETE FROM hall_presence WHERE user_id = ?', user.id); mail.delete(user.id); return { left: true }; }

  // ---------- voice connection messages ----------
  const mail = new Map(); // user id -> messages waiting to be collected; kept in memory, lost on restart, which only means reconnecting
  function signal(user, orgId, body) {
    limit('signal:' + user.id, 600, 60000);
    roleIn(user, orgId); mod.assertFree(user, orgId);
    const me = inHall(user.id), other = inHall(String(body.to));
    if (!me || me.org_id !== orgId || !other || other.org_id !== orgId || other.instance !== me.instance || other.user_id === user.id) fail(409, 'They are not in your hall.');
    if (!['offer', 'answer', 'ice', 'bye'].includes(body.kind)) fail(400, 'Kind must be offer, answer, ice or bye.');
    const data = body.data === undefined ? null : body.data;
    if (JSON.stringify(data).length > SIGNAL_MAX) fail(413, 'Message too large.');
    const open = settings(orgId).openTalk;
    // A connection may be set up only while at least one of the two may hear the other. Hanging up is always allowed.
    if (body.kind !== 'bye' && hears(me, other, open) === 'none' && hears(other, me, open) === 'none') fail(403, 'You cannot talk to them here.');
    const box = mail.get(other.user_id) || []; if (box.length >= 400) box.splice(0, box.length - 399);
    box.push({ from: user.id, kind: body.kind, data }); mail.set(other.user_id, box);
    return { sent: true };
  }
  function collect(user, orgId) {
    roleIn(user, orgId);
    const box = mail.get(user.id) || []; mail.delete(user.id);
    return { items: box };
  }

  // ---------- class instances ----------
  function attend(user, orgId, lessonId, body) {
    roleIn(user, orgId); mod.assertFree(user, orgId);
    const lesson = readableLesson(user, String(lessonId)); if (lesson.org_id !== orgId) fail(404, 'Not found.');
    const mode = body.mode;
    if (!['alone', 'party', 'open'].includes(mode)) fail(400, 'Mode must be alone, party or open.');
    let session;
    if (mode === 'alone') session = createSession(user, orgId, { lessonId: lesson.id }, { mode: 'alone' });
    else if (mode === 'party') {
      const party = partyOf(user.id); if (!party || party.org_id !== orgId) fail(409, 'Start or join a party first.');
      const running = one("SELECT id FROM sessions WHERE party_id = ? AND lesson_id = ? AND state = 'live' ORDER BY started_at", party.id, lesson.id);
      session = running ? joinSession(user, running.id, {}) : createSession(user, orgId, { lessonId: lesson.id }, { mode: 'party', partyId: party.id });
    } else {
      // The first copy with a free seat; a new copy opens when every running one is full.
      const room = all("SELECT s.id FROM sessions s WHERE s.org_id = ? AND s.lesson_id = ? AND s.mode = 'open' AND s.state = 'live' AND (SELECT COUNT(*) FROM session_members m WHERE m.session_id = s.id AND m.left_at IS NULL) < COALESCE(s.capacity, ?) ORDER BY s.started_at", orgId, lesson.id, OPEN_SEATS)[0];
      session = room ? joinSession(user, room.id, {}) : createSession(user, orgId, { lessonId: lesson.id }, { mode: 'open', capacity: OPEN_SEATS });
    }
    leaveHall(user);
    return session;
  }
  // How many copies of a lesson are running with the general audience, and how full they are.
  function running(user, orgId, lessonId) {
    roleIn(user, orgId);
    return { items: all("SELECT s.id, s.started_at AS startedAt, COALESCE(s.capacity, ?) AS seats, (SELECT COUNT(*) FROM session_members m WHERE m.session_id = s.id AND m.left_at IS NULL) AS present FROM sessions s WHERE s.org_id = ? AND s.lesson_id = ? AND s.mode = 'open' AND s.state = 'live' ORDER BY s.started_at", OPEN_SEATS, orgId, String(lessonId)) };
  }
  function setHall(user, orgId, body) {
    if (roleIn(user, orgId) !== 'owner') fail(403, 'Only the organization owner can change hall settings.');
    if (typeof body.openTalk !== 'boolean') fail(400, 'openTalk must be true or false.');
    run('UPDATE orgs SET hall_open_talk = ? WHERE id = ?', body.openTalk ? 1 : 0, orgId); return settings(orgId);
  }

  // ---------- going to a friend ----------
  // In the hall: arrive in their instance. In class: join that class, if the class would let you in anyway.
  function goTo(user, id, body) {
    const p = visible(user, id); if (!friends(user.id, p.id)) fail(403, 'You can join friends only.');
    const w = whereIs(p.id);
    if (w.place === 'hall') return { place: 'hall', orgId: w.orgId, hall: enterHall(user, w.orgId, { follow: p.id }) };
    if (w.place === 'class') {
      let joined; try { joined = joinSession(user, w.sessionId, { code: body.code }); }
      catch (e) { if (e.status === 404) fail(403, 'You cannot join that class. If it is invite-only, ask its host for the code.'); throw e; }
      leaveHall(user);
      return { place: 'class', sessionId: w.sessionId, title: w.title, session: joined };
    }
    fail(409, 'They are not online right now.');
  }

  route('GET', '/v1/friends', c => listFriends(c.user));
  route('POST', '/v1/friends/request', c => requestFriend(c.user, c.body));
  route('POST', '/v1/friends/:id/accept', c => answerFriend(c.user, c.p.id, true));
  route('POST', '/v1/friends/:id/remove', c => answerFriend(c.user, c.p.id, false));
  route('POST', '/v1/friends/:id/join', c => goTo(c.user, c.p.id, c.body));
  route('POST', '/v1/users/:id/block', c => block(c.user, c.p.id, true));
  route('POST', '/v1/users/:id/unblock', c => block(c.user, c.p.id, false));
  route('POST', '/v1/users/:id/report', c => report(c.user, c.p.id, c.body));
  route('GET', '/v1/orgs/:org/reports', c => listReports(c.user, c.p.org));
  route('POST', '/v1/orgs/:org/report', c => reportByName(c.user, c.p.org, c.body));
  route('GET', '/v1/party', c => myParty(c.user));
  route('POST', '/v1/parties', c => createParty(c.user, c.body));
  route('POST', '/v1/parties/:id/invite', c => invite(c.user, c.p.id, c.body));
  route('POST', '/v1/parties/:id/accept', c => answerInvite(c.user, c.p.id, true));
  route('POST', '/v1/parties/:id/decline', c => answerInvite(c.user, c.p.id, false));
  route('POST', '/v1/parties/:id/leave', c => leaveParty(c.user.id, c.p.id));
  route('POST', '/v1/parties/:id/gather', c => gather(c.user, c.p.id));
  route('POST', '/v1/orgs/:org/hall/enter', c => enterHall(c.user, c.p.org, c.body));
  route('GET', '/v1/orgs/:org/hall', c => hallState(c.user, c.p.org));
  route('POST', '/v1/orgs/:org/hall/sit', c => sit(c.user, c.p.org, c.body));
  route('POST', '/v1/orgs/:org/hall/meeting', c => meeting(c.user, c.p.org, c.body));
  route('POST', '/v1/orgs/:org/hall/leave', c => leaveHall(c.user));
  route('POST', '/v1/orgs/:org/hall/settings', c => setHall(c.user, c.p.org, c.body));
  route('GET', '/v1/orgs/:org/hall/instances', c => instances(c.user, c.p.org));
  route('POST', '/v1/orgs/:org/hall/move', c => move(c.user, c.p.org, c.body));
  // Where browsers look for a way to reach each other. A TURN relay (needed on strict school networks) goes here too.
  route('GET', '/v1/voice/config', () => ({ iceServers }));
  route('POST', '/v1/orgs/:org/hall/signal', c => signal(c.user, c.p.org, c.body));
  route('GET', '/v1/orgs/:org/hall/signals', c => collect(c.user, c.p.org));
  route('POST', '/v1/orgs/:org/lessons/:id/attend', c => attend(c.user, c.p.org, c.p.id, c.body));
  route('GET', '/v1/orgs/:org/lessons/:id/running', c => running(c.user, c.p.org, c.p.id));
};
