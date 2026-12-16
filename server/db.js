const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const DB_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DB_DIR, 'smartsheet-auto-sort.db');

let db = null;
let dbReady = null; // promise that resolves when DB is ready

// Save database to disk
function saveDB() {
  if (!db) return;
  const data = db.export();
  const buffer = Buffer.from(data);
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
  fs.writeFileSync(DB_PATH, buffer);
}

// Auto-save every 5 seconds if there are changes
let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveDB();
    saveTimer = null;
  }, 2000);
}

async function initDB() {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_id TEXT NOT NULL,
      sheet_name TEXT,
      column_id TEXT NOT NULL,
      column_name TEXT,
      direction TEXT DEFAULT 'ASC',
      webhook_id TEXT,
      api_token TEXT NOT NULL,
      last_sorted_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      enabled INTEGER DEFAULT 1,
      UNIQUE(sheet_id, column_id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      config_id INTEGER,
      event_type TEXT NOT NULL,
      message TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (config_id) REFERENCES configs(id)
    )
  `);

  // Migration: add refresh_token and token_expires_at columns for OAuth token refresh
  try { db.run('ALTER TABLE configs ADD COLUMN refresh_token TEXT'); } catch (e) { /* already exists */ }
  try { db.run('ALTER TABLE configs ADD COLUMN token_expires_at TEXT'); } catch (e) { /* already exists */ }
  try { db.run('ALTER TABLE configs ADD COLUMN user_id TEXT'); } catch (e) { /* already exists */ }
  try { db.run('ALTER TABLE configs ADD COLUMN user_email TEXT'); } catch (e) { /* already exists */ }

  // Separate tables for the Incoming Requests (60-day Backlog triage) feature
  db.run(`
    CREATE TABLE IF NOT EXISTS incoming_request_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_id TEXT NOT NULL,
      sheet_name TEXT,
      event_column_id TEXT NOT NULL,
      event_column_name TEXT,
      start_date_column_id TEXT NOT NULL,
      start_date_column_name TEXT,
      days_threshold INTEGER DEFAULT 60,
      api_token TEXT NOT NULL,
      refresh_token TEXT,
      user_id TEXT,
      user_email TEXT,
      last_run_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      enabled INTEGER DEFAULT 1,
      UNIQUE(sheet_id, start_date_column_id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS incoming_request_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      config_id INTEGER,
      event_type TEXT NOT NULL,
      message TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (config_id) REFERENCES incoming_request_configs(id)
    )
  `);

  // Migration: add timezone & token_expires_at columns to incoming_request_configs
  try { db.run("ALTER TABLE incoming_request_configs ADD COLUMN timezone TEXT DEFAULT 'UTC'"); } catch (e) { /* already exists */ }
  try { db.run('ALTER TABLE incoming_request_configs ADD COLUMN token_expires_at TEXT'); } catch (e) { /* already exists */ }

  // Persistent OAuth token store per user so refresh tokens survive restarts & rotate safely
  db.run(`
    CREATE TABLE IF NOT EXISTS oauth_tokens (
      user_id TEXT PRIMARY KEY,
      user_email TEXT,
      access_token TEXT NOT NULL,
      refresh_token TEXT,
      expires_at TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  saveDB();
  console.log('  ✅ Database initialized');
}

function getDB() {
  if (!db) throw new Error('Database not initialized. Call initDB() first.');
  return {
    // Run a query that modifies data (INSERT, UPDATE, DELETE)
    run(sql, params = []) {
      db.run(sql, params);
      scheduleSave();
      return { lastInsertRowid: db.exec("SELECT last_insert_rowid()")[0]?.values[0]?.[0] };
    },
    // Get one row
    get(sql, params = []) {
      const stmt = db.prepare(sql);
      stmt.bind(params);
      let row = null;
      if (stmt.step()) {
        const cols = stmt.getColumnNames();
        const vals = stmt.get();
        row = {};
        cols.forEach((c, i) => (row[c] = vals[i]));
      }
      stmt.free();
      return row;
    },
    // Get all rows
    all(sql, params = []) {
      const stmt = db.prepare(sql);
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) {
        const cols = stmt.getColumnNames();
        const vals = stmt.get();
        const row = {};
        cols.forEach((c, i) => (row[c] = vals[i]));
        rows.push(row);
      }
      stmt.free();
      return rows;
    },
  };
}

// Save on process exit
process.on('exit', saveDB);
process.on('SIGINT', () => { saveDB(); process.exit(); });
process.on('SIGTERM', () => { saveDB(); process.exit(); });

module.exports = { getDB, initDB };
