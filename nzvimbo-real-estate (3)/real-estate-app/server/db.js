'use strict';
/**
 * Database layer — built on Node's built-in SQLite (node:sqlite).
 * No external dependencies required.
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'app.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT UNIQUE NOT NULL,
    phone         TEXT,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'buyer', -- buyer | seller | agent | landlord | admin
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS listings (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
    title            TEXT NOT NULL,
    description      TEXT,
    listing_type     TEXT NOT NULL,          -- sale | rent
    price_tier       TEXT NOT NULL DEFAULT 'low_cost', -- low_cost | mid_range | high_cost
    price            REAL NOT NULL,
    currency         TEXT NOT NULL DEFAULT 'USD',
    location_text    TEXT,
    city             TEXT,
    lat              REAL,
    lng              REAL,
    bedrooms         INTEGER,
    bathrooms        INTEGER,
    size_sqm         REAL,
    images           TEXT DEFAULT '[]',      -- JSON array of filenames/urls
    status           TEXT NOT NULL DEFAULT 'active', -- active | pending | sold | rented | removed
    source           TEXT NOT NULL DEFAULT 'internal', -- internal | external
    external_source  TEXT,                   -- name of external marketplace, if imported
    external_url     TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);
  CREATE INDEX IF NOT EXISTS idx_listings_type_tier ON listings(listing_type, price_tier);
  CREATE INDEX IF NOT EXISTS idx_listings_city ON listings(city);

  CREATE TABLE IF NOT EXISTS messages (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    listing_id   INTEGER REFERENCES listings(id) ON DELETE CASCADE,
    sender_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body         TEXT NOT NULL,
    read_at      TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payments (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    listing_id    INTEGER REFERENCES listings(id) ON DELETE SET NULL,
    provider      TEXT NOT NULL,            -- ecocash | onemoney | paypal
    purpose       TEXT NOT NULL,            -- listing_fee | deposit | full_payment
    amount        REAL NOT NULL,
    currency      TEXT NOT NULL DEFAULT 'USD',
    status        TEXT NOT NULL DEFAULT 'pending', -- pending | completed | failed
    provider_ref  TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS favorites (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, listing_id)
  );

  -- Tenant applications on a rental listing. Contact details stay masked to
  -- the landlord until they spend an unlock credit (see server/credits.js).
  CREATE TABLE IF NOT EXISTS leads (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    listing_id        INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    landlord_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    applicant_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    full_name         TEXT NOT NULL,
    phone             TEXT NOT NULL,
    location_text     TEXT,
    occupation        TEXT,
    next_of_kin_name  TEXT,
    next_of_kin_phone TEXT,
    unlocked          INTEGER NOT NULL DEFAULT 0,
    unlocked_at       TEXT,
    created_at        TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_leads_landlord ON leads(landlord_id);

  -- Records that a viewer has paid a credit to read a given counterpart's
  -- side of a message thread (see server/credits.js + routes/messages.js).
  CREATE TABLE IF NOT EXISTS thread_unlocks (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    viewer_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    counterpart_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(viewer_id, counterpart_id)
  );
`);

// --- lightweight migration: add columns that may not exist on an older DB ---
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}
ensureColumn('users', 'unlock_credits', 'unlock_credits INTEGER NOT NULL DEFAULT 0');
ensureColumn('listings', 'property_type', "property_type TEXT NOT NULL DEFAULT 'house'"); // house | office

module.exports = db;
