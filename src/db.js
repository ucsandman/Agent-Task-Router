/**
 * Database layer — sql.js (pure JS SQLite, no native deps)
 */
import initSqlJs from 'sql.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let db;
let dbPath;

/**
 * Initialize or get the database
 * @param {string} [customPath] - ':memory:' for in-memory, or file path
 */
export async function initDb(customPath) {
  if (db) return db;

  const SQL = await initSqlJs();
  dbPath = customPath || path.join(__dirname, '..', 'router.db');

  if (dbPath === ':memory:') {
    db = new SQL.Database();
  } else if (fs.existsSync(dbPath)) {
    const buffer = fs.readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  db.run('PRAGMA foreign_keys = ON');
  initSchema(db);
  return db;
}

/**
 * Get the db (must call initDb first)
 */
export function getDb() {
  if (!db) throw new Error('Database not initialized. Call initDb() first.');
  return db;
}

/**
 * Save DB to disk (no-op for :memory:)
 */
export function saveDb() {
  if (!db || dbPath === ':memory:') return;
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
}

/**
 * Close and optionally save
 */
export function closeDb() {
  if (db) {
    saveDb();
    db.close();
    db = null;
  }
}

// --- Helpers to wrap sql.js API into something cleaner ---

/**
 * Run a query that returns rows
 */
export function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

/**
 * Run a query that returns one row
 */
export function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Run a statement (INSERT, UPDATE, DELETE)
 */
export function run(sql, params = []) {
  db.run(sql, params);
  return { changes: db.getRowsModified() };
}

function initSchema(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      endpoint TEXT,
      status TEXT DEFAULT 'available' CHECK(status IN ('available', 'busy', 'offline', 'draining')),
      max_concurrent INTEGER DEFAULT 1,
      current_load INTEGER DEFAULT 0,
      registered_at TEXT DEFAULT (datetime('now')),
      last_heartbeat TEXT DEFAULT (datetime('now')),
      metadata TEXT DEFAULT '{}'
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS capabilities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      skill TEXT NOT NULL,
      priority INTEGER DEFAULT 0,
      UNIQUE(agent_id, skill)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      required_skills TEXT DEFAULT '[]',
      urgency TEXT DEFAULT 'normal' CHECK(urgency IN ('low', 'normal', 'high', 'critical')),
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'assigned', 'in_progress', 'completed', 'failed', 'escalated', 'cancelled')),
      assigned_to TEXT REFERENCES agents(id),
      submitted_at TEXT DEFAULT (datetime('now')),
      assigned_at TEXT,
      completed_at TEXT,
      timeout_seconds INTEGER DEFAULT 3600,
      retry_count INTEGER DEFAULT 0,
      max_retries INTEGER DEFAULT 2,
      result TEXT,
      error TEXT,
      source TEXT DEFAULT 'api',
      metadata TEXT DEFAULT '{}',
      callback_url TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS routing_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL REFERENCES tasks(id),
      agent_id TEXT NOT NULL,
      decision TEXT NOT NULL CHECK(decision IN ('assigned', 'rejected', 'timeout', 'completed', 'failed')),
      score REAL,
      reason TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS agent_metrics (
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      skill TEXT NOT NULL,
      total_tasks INTEGER DEFAULT 0,
      successful_tasks INTEGER DEFAULT 0,
      failed_tasks INTEGER DEFAULT 0,
      avg_duration_seconds REAL DEFAULT 0,
      last_updated TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (agent_id, skill)
    )
  `);

  db.run('CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status)');
  db.run('CREATE INDEX IF NOT EXISTS idx_tasks_assigned ON tasks(assigned_to)');
  db.run('CREATE INDEX IF NOT EXISTS idx_capabilities_skill ON capabilities(skill)');
}
