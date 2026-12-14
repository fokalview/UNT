'use strict';
// Staff ranks, strikes and suspensions.
//
// Ranks, highest first: owner, enforcer (the "Observer & Enforcer"), teacher, student. Anyone can give a strike only to
// someone of a lower rank, so teachers strike students, enforcers strike teachers and students, and the owner anyone else.
// An automated monitor (an AI service the organization connects) can strike students only, with a key the server holds.
//
// Five strikes suspend a person in that organization for two hours: they are taken out of the hall and out of any class
// they are in, and cannot enter either until the time is up. Strikes count for 30 days, and a suspension wipes the count.
// Every strike says who or what gave it and why; the person can see their own, and staff can take one back.
const crypto = require('node:crypto');
const RANK = { student: 1, teacher: 2, enforcer: 3, owner: 4 };
const STRIKES_TO_BAN = 5, BAN_MS = 2 * 3600000, STRIKE_WINDOW_MS = 30 * 24 * 3600000;

module.exports = function moderation({ one, all, run, tx, newId, fail, now, limit, roleIn, route, appendEvent, publish, monitorKey }) {
  const roleOf = (userId, orgId) => { const m = one('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', orgId, userId); return m ? m.role : null; };
  const staff = role => RANK[role] >= RANK.teacher;

  function banned(userId, orgId) { return one('SELECT * FROM bans WHERE org_id = ? AND user_id = ? AND lifted_at IS NULL AND until > ? ORDER BY until DESC', orgId, userId, now()) || null; }
  function assertFree(user, orgId) {
    const b = banned(user.id, orgId);
    if (b) { const e = new Error('You are suspended here until ' + new Date(b.until).toISOString() + '.'); e.status = 403; e.until = b.until; throw e; }
  }
  // Strikes that still count: not taken back, from the last 30 days, and given after the last suspension began.
  function active(userId, orgId) {
    const last = one('SELECT MAX(starts_at) AS t FROM bans WHERE org_id = ? AND user_id = ?', orgId, userId).t || 0;
    return all('SELECT * FROM strikes WHERE org_id = ? AND user_id = ? AND revoked_at IS NULL AND created_at > ? AND created_at > ? ORDER BY created_at', orgId, userId, now() - STRIKE_WINDOW_MS, last);
  }

  // Takes a suspended person out of everything they are in, in this organization only.
  function removeFromEverything(userId, orgId) {
    run('DELETE FROM hall_presence WHERE user_id = ? AND org_id = ?', userId, orgId);
    const out = [];
    for (const s of all("SELECT s.* FROM sessions s JOIN session_members m ON m.session_id = s.id WHERE m.user_id = ? AND m.left_at IS NULL AND s.state = 'live' AND s.org_id = ?", userId, orgId)) {
      run('UPDATE session_members SET left_at = ? WHERE session_id = ? AND user_id = ?', now(), s.id, userId);
      out.push([s.id, appendEvent(s, userId, 'removed', { reason: 'suspended' })]);
    }
    return out;
  }

  function give(orgId, targetId, reason, by, source) {
    reason = String(reason || '').trim();
    if (reason.length < 3 || reason.length > 500) fail(400, 'Give the reason in 3 to 500 characters.');
    let ban = null, events = [];
    const strike = newId();
    tx(() => {
      run('INSERT INTO strikes (id, org_id, user_id, by_id, source, reason, created_at) VALUES (?,?,?,?,?,?,?)', strike, orgId, targetId, by, source, reason, now());
      if (banned(targetId, orgId)) return;
      if (active(targetId, orgId).length >= STRIKES_TO_BAN) {
        ban = { id: newId(), until: now() + BAN_MS };
        run('INSERT INTO bans (id, org_id, user_id, starts_at, until, reason) VALUES (?,?,?,?,?,?)', ban.id, orgId, targetId, now(), ban.until, STRIKES_TO_BAN + ' strikes');
        events = removeFromEverything(targetId, orgId);
      }
    });
    for (const [sessionId, e] of events) publish(sessionId, [e]);
    return { strikeId: strike, strikes: ban ? STRIKES_TO_BAN : active(targetId, orgId).length, of: STRIKES_TO_BAN, suspendedUntil: ban ? ban.until : (banned(targetId, orgId) || {}).until || 0 };
  }

  function strike(user, orgId, targetId, body) {
    limit('strike:' + user.id, 60, 3600000);
    const mine = roleIn(user, orgId), theirs = roleOf(String(targetId), orgId);
    if (!theirs || String(targetId) === user.id) fail(404, 'Not found.');
    if (!staff(mine)) fail(403, 'Only staff can give strikes.');
    if (RANK[theirs] >= RANK[mine]) fail(403, 'You can give strikes only to people below your rank.');
    return give(orgId, String(targetId), body.reason, user.id, 'staff');
  }

  // The automated monitor signs in with a key, not as a person, and may strike students only.
  function monitorStrike(req, orgId, body) {
    const key = String(req.headers['x-clareza-monitor-key'] || '');
    const ok = monitorKey && key.length === monitorKey.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(monitorKey));
    if (!ok) fail(404, 'Not found.');
    if (!one('SELECT 1 AS x FROM orgs WHERE id = ?', orgId)) fail(404, 'Not found.');
    if (roleOf(String(body.userId), orgId) !== 'student') fail(403, 'The monitor can give strikes to students only.');
    return give(orgId, String(body.userId), body.reason, null, 'monitor');
  }

  function revoke(user, strikeId) {
    const s = one('SELECT * FROM strikes WHERE id = ?', String(strikeId)); if (!s) fail(404, 'Not found.');
    const role = roleIn(user, s.org_id);
    if (s.by_id !== user.id && RANK[role] < RANK.enforcer) fail(403, 'Only whoever gave the strike, an enforcer or the owner can take it back.');
    run('UPDATE strikes SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL', now(), user.id, s.id);
    return { revoked: true };
  }
  function lift(user, banId) {
    const b = one('SELECT * FROM bans WHERE id = ?', String(banId)); if (!b) fail(404, 'Not found.');
    if (RANK[roleIn(user, b.org_id)] < RANK.enforcer) fail(403, 'Only an enforcer or the owner can end a suspension early.');
    run('UPDATE bans SET lifted_at = ?, lifted_by = ? WHERE id = ? AND lifted_at IS NULL', now(), user.id, b.id);
    return { lifted: true };
  }

  const strikeOut = r => ({ id: r.id, reason: r.reason, createdAt: r.created_at, source: r.source, by: r.source === 'monitor' ? 'Automated monitor' : r.by_name || 'Staff', revoked: !!r.revoked_at });
  // What a person can see about themselves.
  function standing(user, orgId) {
    roleIn(user, orgId);
    const b = banned(user.id, orgId);
    return { strikes: active(user.id, orgId).length, of: STRIKES_TO_BAN, suspendedUntil: b ? b.until : 0,
      items: all('SELECT s.*, u.username AS by_name FROM strikes s LEFT JOIN users u ON u.id = s.by_id WHERE s.org_id = ? AND s.user_id = ? AND s.created_at > ? ORDER BY s.created_at DESC', orgId, user.id, now() - STRIKE_WINDOW_MS).map(strikeOut) };
  }
  // Anyone can be reported, staff included. A report is read only by people ranked above the person it is about, so a
  // teacher never reads reports about themselves or other teachers. Nobody in an organization ranks above its owner, so
  // reports about an owner are kept for the platform's own review and shown to no one in the organization.
  function reviewers(role) { return role === 'owner' ? 'platform' : role === 'enforcer' ? 'owner' : role === 'teacher' ? 'enforcers and owner' : 'staff'; }
  function reportsFor(user, orgId) {
    const mine = RANK[roleIn(user, orgId)];
    if (mine < RANK.teacher) fail(403, 'Only staff can read reports.');
    return all('SELECT r.id, r.reason, r.created_at AS createdAt, a.username AS reporter, b.username AS subject, b.id AS subjectId, m.role AS subjectRole FROM reports r JOIN users a ON a.id = r.reporter_id JOIN users b ON b.id = r.subject_id LEFT JOIN memberships m ON m.org_id = r.org_id AND m.user_id = r.subject_id WHERE r.org_id = ? ORDER BY r.created_at DESC LIMIT 500', orgId)
      .filter(r => r.subjectId !== user.id && (RANK[r.subjectRole] || 0) < mine).slice(0, 200);
  }

  // The staff view: who is suspended, recent strikes, and reports.
  function overview(user, orgId) {
    if (!staff(roleIn(user, orgId))) fail(403, 'Moderation is for staff.');
    return {
      suspended: all('SELECT b.id, b.until, b.reason, u.id AS userId, u.username FROM bans b JOIN users u ON u.id = b.user_id WHERE b.org_id = ? AND b.lifted_at IS NULL AND b.until > ? ORDER BY b.until', orgId, now()).map(b => ({ id: b.id, userId: b.userId, username: b.username, until: b.until, reason: b.reason })),
      strikes: all('SELECT s.*, u.username AS by_name, t.username AS target FROM strikes s LEFT JOIN users u ON u.id = s.by_id JOIN users t ON t.id = s.user_id WHERE s.org_id = ? AND s.created_at > ? ORDER BY s.created_at DESC LIMIT 200', orgId, now() - STRIKE_WINDOW_MS).map(r => ({ ...strikeOut(r), userId: r.user_id, username: r.target })),
      reports: reportsFor(user, orgId),
    };
  }
  // The owner appoints enforcers and teachers. The owner's own rank cannot be changed here.
  function setRole(user, orgId, targetId, body) {
    if (roleIn(user, orgId) !== 'owner') fail(403, 'Only the owner can change ranks.');
    const theirs = roleOf(String(targetId), orgId); if (!theirs) fail(404, 'Not found.');
    if (theirs === 'owner') fail(403, 'The owner\'s rank cannot be changed.');
    if (!['enforcer', 'teacher', 'student'].includes(body.role)) fail(400, 'Rank must be enforcer, teacher or student.');
    run('UPDATE memberships SET role = ? WHERE org_id = ? AND user_id = ?', body.role, orgId, String(targetId));
    return { userId: String(targetId), role: body.role };
  }

  route('POST', '/v1/orgs/:org/members/:id/strike', c => strike(c.user, c.p.org, c.p.id, c.body));
  route('POST', '/v1/orgs/:org/members/:id/role', c => setRole(c.user, c.p.org, c.p.id, c.body));
  route('POST', '/v1/orgs/:org/monitor/strike', c => monitorStrike(c.req, c.p.org, c.body), { open: true });
  route('POST', '/v1/strikes/:id/revoke', c => revoke(c.user, c.p.id));
  route('POST', '/v1/bans/:id/lift', c => lift(c.user, c.p.id));
  route('GET', '/v1/orgs/:org/standing', c => standing(c.user, c.p.org));
  route('GET', '/v1/orgs/:org/moderation', c => overview(c.user, c.p.org));
  return { banned, assertFree, rank: role => RANK[role] || 0, reportsFor, reviewers, roleOf };
};
