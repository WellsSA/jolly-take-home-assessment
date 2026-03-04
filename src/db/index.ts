import Database from 'better-sqlite3';
import path from 'path';

const DB_PATH = process.env.DB_PATH ?? path.resolve(process.cwd(), 'jolly.db');

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!_db) {
    _db = new Database(DB_PATH);
    _db.pragma('journal_mode = WAL');
    _db.pragma('foreign_keys = ON');
    migrate(_db);
  }
  return _db;
}

export function setDb(db: Database.Database) {
  _db = db;
  migrate(_db);
}

function migrate(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS employees (
      id           TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      point_balance INTEGER NOT NULL DEFAULT 0,
      onboarded    INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS events (
      id          TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      type        TEXT NOT NULL,
      timestamp   TEXT NOT NULL,
      metadata    TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (employee_id) REFERENCES employees(id)
    );

    CREATE INDEX IF NOT EXISTS idx_events_employee ON events(employee_id);
    CREATE INDEX IF NOT EXISTS idx_events_type     ON events(type);

    CREATE TABLE IF NOT EXISTS rules (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      description TEXT,
      event_type  TEXT NOT NULL,
      condition   TEXT NOT NULL,
      points      INTEGER NOT NULL,
      active      INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rules_event_type ON rules(event_type);
    CREATE INDEX IF NOT EXISTS idx_rules_active     ON rules(active);

    CREATE TABLE IF NOT EXISTS reward_grants (
      id          TEXT PRIMARY KEY,
      rule_id     TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      event_id    TEXT NOT NULL,
      points      INTEGER NOT NULL,
      created_at  TEXT NOT NULL,
      UNIQUE (rule_id, event_id),
      FOREIGN KEY (rule_id)     REFERENCES rules(id),
      FOREIGN KEY (employee_id) REFERENCES employees(id),
      FOREIGN KEY (event_id)    REFERENCES events(id)
    );

    CREATE INDEX IF NOT EXISTS idx_grants_employee ON reward_grants(employee_id);
  `);
}
