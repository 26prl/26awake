"use strict";
// База данных SQLite. Файл базы — data/course.db (или DB_PATH).
// На Node.js 22.13+ используется встроенный node:sqlite; на более старом Node (часто на обычном хостинге) —
// пакет better-sqlite3 (ставится через npm install, интерфейс тот же).
const fs = require("node:fs");
const path = require("node:path");

function openDatabase(file) {
  if (!process.env.FORCE_BETTER_SQLITE) {
    try { const { DatabaseSync } = require("node:sqlite"); return new DatabaseSync(file); } catch { /* нет node:sqlite */ }
  }
  let Better;
  try { Better = require("better-sqlite3"); } catch {
    throw new Error("Нужен Node.js 22.13+ или пакет better-sqlite3: выполните npm install в папке сайта.");
  }
  return new Better(file);
}

const file = process.env.DB_PATH || path.join(__dirname, "data", "course.db");
if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
const db = openDatabase(file);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  pass TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0,
  old_price INTEGER NOT NULL DEFAULT 0,
  cover TEXT NOT NULL DEFAULT '',
  pay_note TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS modules (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY,
  module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  duration TEXT NOT NULL DEFAULT '',
  video_url TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  is_free INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS enrollments (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'admin',
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, course_id)
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  contact TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',  -- new | approved | rejected
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  done_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, lesson_id)
);
CREATE TABLE IF NOT EXISTS last_seen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, course_id)
);
`);

const q = (sql) => db.prepare(sql);
const one = (sql, ...a) => q(sql).get(...a);
const all = (sql, ...a) => q(sql).all(...a);
const run = (sql, ...a) => q(sql).run(...a);

function tx(fn) {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}

// Программа курса: модули с уроками, по порядку.
function outline(courseId) {
  const modules = all("SELECT * FROM modules WHERE course_id = ? ORDER BY position, id", courseId);
  const lessons = all(`SELECT l.* FROM lessons l JOIN modules m ON m.id = l.module_id
                       WHERE m.course_id = ? ORDER BY l.position, l.id`, courseId);
  for (const m of modules) m.lessons = lessons.filter((l) => l.module_id === m.id);
  return modules;
}

const flatLessons = (modules) => modules.flatMap((m) => m.lessons);

function hasAccess(user, courseId) {
  if (!user) return false;
  if (user.is_admin) return true;
  return !!one("SELECT 1 FROM enrollments WHERE user_id = ? AND course_id = ?", user.id, courseId);
}

function grant(userId, courseId, source = "admin") {
  run("INSERT OR IGNORE INTO enrollments (user_id, course_id, source) VALUES (?, ?, ?)", userId, courseId, source);
  run("UPDATE requests SET status = 'approved' WHERE user_id = ? AND course_id = ? AND status = 'new'", userId, courseId);
}

function courseProgress(userId, courseId) {
  const total = one(`SELECT COUNT(*) n FROM lessons l JOIN modules m ON m.id = l.module_id WHERE m.course_id = ?`, courseId).n;
  const done = one(`SELECT COUNT(*) n FROM progress p JOIN lessons l ON l.id = p.lesson_id JOIN modules m ON m.id = l.module_id
                    WHERE p.user_id = ? AND m.course_id = ?`, userId, courseId).n;
  return { total, done, percent: total ? Math.round((done / total) * 100) : 0 };
}

module.exports = { db, one, all, run, tx, outline, flatLessons, hasAccess, grant, courseProgress };
