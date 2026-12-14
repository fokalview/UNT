'use strict';
// SQLite store for the hosted Clareza service. One file, real transactions.
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (
  org_id TEXT NOT NULL REFERENCES orgs(id), user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('owner','teacher','student')), PRIMARY KEY (org_id, user_id));
CREATE TABLE IF NOT EXISTS invites (
  code_hash TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
  role TEXT NOT NULL CHECK (role IN ('teacher','student')), created_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL, used_by TEXT);
CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), family_id TEXT NOT NULL, parent_id TEXT,
  version INTEGER NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id),
  scope TEXT NOT NULL CHECK (scope IN ('study','draft','published')),
  approval TEXT NOT NULL, approved_by TEXT, approved_at TEXT, class_type TEXT NOT NULL,
  title TEXT NOT NULL, document TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE (family_id, version));
CREATE INDEX IF NOT EXISTS lessons_org ON lessons(org_id, scope);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), lesson_id TEXT NOT NULL REFERENCES lessons(id),
  host_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('live','ended')),
  visibility TEXT NOT NULL CHECK (visibility IN ('org','invite')), join_code_hash TEXT,
  section INTEGER NOT NULL DEFAULT 0, playing INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL, ended_at INTEGER);
CREATE INDEX IF NOT EXISTS sessions_org ON sessions(org_id, state);
CREATE TABLE IF NOT EXISTS session_members (
  session_id TEXT NOT NULL REFERENCES sessions(id), user_id TEXT NOT NULL REFERENCES users(id),
  joined_at INTEGER NOT NULL, left_at INTEGER, PRIMARY KEY (session_id, user_id));
CREATE TABLE IF NOT EXISTS session_events (
  session_id TEXT NOT NULL REFERENCES sessions(id), seq INTEGER NOT NULL, at_ms INTEGER NOT NULL,
  actor_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (session_id, seq));
CREATE TABLE IF NOT EXISTS progress (
  user_id TEXT NOT NULL REFERENCES users(id), lesson_id TEXT NOT NULL REFERENCES lessons(id),
  section INTEGER NOT NULL, quiz_index INTEGER NOT NULL, score INTEGER NOT NULL, clock REAL NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, lesson_id));
CREATE TABLE IF NOT EXISTS quiz_attempts (
  user_id TEXT NOT NULL REFERENCES users(id), lesson_id TEXT NOT NULL REFERENCES lessons(id),
  question INTEGER NOT NULL, selected INTEGER NOT NULL, correct INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id, question));
CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, session_id TEXT NOT NULL REFERENCES sessions(id),
  lesson_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id), section INTEGER NOT NULL,
  text TEXT NOT NULL, shared INTEGER NOT NULL, answer TEXT, answered_by TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS build_events (
  org_id TEXT NOT NULL, family_id TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL,
  actor_id TEXT NOT NULL, type TEXT NOT NULL, lesson_id TEXT NOT NULL, summary TEXT NOT NULL,
  PRIMARY KEY (family_id, seq));
CREATE TABLE IF NOT EXISTS schedule_slots (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), lesson_id TEXT NOT NULL REFERENCES lessons(id),
  host_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, room TEXT NOT NULL,
  starts_at INTEGER NOT NULL, capacity INTEGER NOT NULL, session_id TEXT REFERENCES sessions(id),
  cancelled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS schedule_org ON schedule_slots(org_id, starts_at);
CREATE TABLE IF NOT EXISTS schedule_signups (
  slot_id TEXT NOT NULL REFERENCES schedule_slots(id), user_id TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL, PRIMARY KEY (slot_id, user_id));
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), owner_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, kind TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, text TEXT NOT NULL,
  created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS files_org ON files(org_id, created_at);
CREATE TABLE IF NOT EXISTS file_pages (
  file_id TEXT NOT NULL REFERENCES files(id), page INTEGER NOT NULL, mime TEXT NOT NULL,
  width INTEGER NOT NULL, height INTEGER NOT NULL, data BLOB NOT NULL, text TEXT NOT NULL,
  PRIMARY KEY (file_id, page));
CREATE TABLE IF NOT EXISTS session_files (
  session_id TEXT NOT NULL REFERENCES sessions(id), file_id TEXT NOT NULL, PRIMARY KEY (session_id, file_id));
CREATE TABLE IF NOT EXISTS friendships (
  user_a TEXT NOT NULL REFERENCES users(id), user_b TEXT NOT NULL REFERENCES users(id), requested_by TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','accepted')), created_at INTEGER NOT NULL, PRIMARY KEY (user_a, user_b));
CREATE TABLE IF NOT EXISTS blocks (
  user_id TEXT NOT NULL REFERENCES users(id), blocked_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, PRIMARY KEY (user_id, blocked_id));
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL REFERENCES users(id), subject_id TEXT NOT NULL REFERENCES users(id),
  org_id TEXT NOT NULL REFERENCES orgs(id), reason TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), leader_id TEXT NOT NULL REFERENCES users(id),
  gather_instance INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS party_members (
  party_id TEXT NOT NULL REFERENCES parties(id), user_id TEXT NOT NULL REFERENCES users(id),
  state TEXT NOT NULL CHECK (state IN ('invited','member')), invited_by TEXT NOT NULL, PRIMARY KEY (party_id, user_id));
CREATE TABLE IF NOT EXISTS hall_presence (
  user_id TEXT PRIMARY KEY REFERENCES users(id), org_id TEXT NOT NULL REFERENCES orgs(id), instance INTEGER NOT NULL,
  circle TEXT, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('queued','running','ready','failed')),
  input TEXT NOT NULL, output TEXT, error TEXT, usage TEXT, created_at INTEGER NOT NULL, finished_at INTEGER);
`;

function open(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA); // idempotent: every statement is IF NOT EXISTS
  // Columns added after the first release. Existing databases gain them in place; no data is rewritten.
  const addColumns = (table, columns) => { const have = new Set(db.prepare('PRAGMA table_info(' + table + ')').all().map(c => c.name)); for (const [name, type] of columns) if (!have.has(name)) db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' ' + type); };
  addColumns('invites', [['id', 'TEXT'], ['label', 'TEXT'], ['created_at', 'INTEGER'], ['revoked', 'INTEGER NOT NULL DEFAULT 0']]);
  addColumns('files', [['page_state', "TEXT NOT NULL DEFAULT 'none'"], ['page_count', 'INTEGER NOT NULL DEFAULT 0'], ['page_error', 'TEXT']]);
  addColumns('sessions', [['board_file', 'TEXT'], ['board_page', 'INTEGER NOT NULL DEFAULT 1']]);
  addColumns('orgs', [['hall_open_talk', 'INTEGER NOT NULL DEFAULT 1']]);
  db.exec('UPDATE invites SET id = lower(hex(randomblob(16))) WHERE id IS NULL');
  return db;
}

module.exports = { open };
