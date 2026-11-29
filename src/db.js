'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS materials (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  grade         TEXT DEFAULT '',
  supplier      TEXT DEFAULT '',
  unit_price    REAL NOT NULL DEFAULT 0,   -- 円/kg
  loss_rate     REAL NOT NULL DEFAULT 0,   -- %
  safety_stock  REAL NOT NULL DEFAULT 0,   -- kg
  note          TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS machines (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  tonnage      REAL NOT NULL DEFAULT 0,    -- 型締力 t
  hourly_rate  REAL NOT NULL DEFAULT 0,    -- 機械チャージ 円/h（償却・電力・保全・間接費）
  note         TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS molds (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  code                TEXT NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  cavities            INTEGER NOT NULL DEFAULT 1,
  cost                REAL NOT NULL DEFAULT 0,      -- 金型費 円
  depreciation_shots  INTEGER NOT NULL DEFAULT 0,   -- 償却ショット数
  owner               TEXT DEFAULT '自社',          -- 自社 / 客先支給（支給型は償却0にする）
  note                TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS products (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  part_no              TEXT NOT NULL UNIQUE,
  name                 TEXT NOT NULL,
  customer             TEXT DEFAULT '',
  vehicle_model        TEXT DEFAULT '',
  material_id          INTEGER NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
  machine_id           INTEGER NOT NULL REFERENCES machines(id) ON DELETE RESTRICT,
  mold_id              INTEGER NOT NULL REFERENCES molds(id) ON DELETE RESTRICT,
  part_weight_g        REAL NOT NULL DEFAULT 0,
  runner_weight_g      REAL NOT NULL DEFAULT 0,
  runner_recycle_rate  REAL NOT NULL DEFAULT 0,
  cycle_time_s         REAL NOT NULL DEFAULT 0,
  defect_rate          REAL NOT NULL DEFAULT 0,
  operators            REAL NOT NULL DEFAULT 0,
  secondary_cost       REAL NOT NULL DEFAULT 0,
  packaging_cost       REAL NOT NULL DEFAULT 0,
  selling_price        REAL NOT NULL DEFAULT 0,
  safety_stock         REAL NOT NULL DEFAULT 0,
  note                 TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS productions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  date              TEXT NOT NULL,
  product_id        INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  lot_no            TEXT DEFAULT '',
  shots             INTEGER NOT NULL DEFAULT 0,
  good_qty          INTEGER NOT NULL DEFAULT 0,
  defect_qty        INTEGER NOT NULL DEFAULT 0,
  material_used_kg  REAL NOT NULL DEFAULT 0,
  machine_hours     REAL NOT NULL DEFAULT 0,
  note              TEXT DEFAULT '',
  created_at        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 在庫トランザクション（数量は符号付き：入庫 +、出庫 −）
CREATE TABLE IF NOT EXISTS transactions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  date           TEXT NOT NULL,
  item_type      TEXT NOT NULL CHECK (item_type IN ('material','product')),
  item_id        INTEGER NOT NULL,
  type           TEXT NOT NULL CHECK (type IN ('receipt','issue','production','consumption','shipment','adjust')),
  qty            REAL NOT NULL,
  unit_cost      REAL,
  lot_no         TEXT DEFAULT '',
  partner        TEXT DEFAULT '',
  production_id  INTEGER REFERENCES productions(id) ON DELETE CASCADE,
  note           TEXT DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_tx_item ON transactions(item_type, item_id);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
`;

const DEFAULT_SETTINGS = {
  company_name: '梅の木樹脂工業',
  labor_rate: '2800', // 円/h
  overhead_rate: '8', // %
};

function openDb(file) {
  const target = file || process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.db');
  if (target !== ':memory:') fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** サンプルデータ投入（材料マスタが空の場合のみ） */
function seed(db) {
  const count = db.prepare('SELECT COUNT(*) c FROM materials').get().c;
  if (count > 0) return false;
  tx(db, () => {
    const m = db.prepare(
      'INSERT INTO materials(code,name,grade,supplier,unit_price,loss_rate,safety_stock) VALUES (?,?,?,?,?,?,?)'
    );
    [
      ['M-PP01', 'PP（タルク20%）', 'TSOP-20 黒', '三和樹脂商事', 420, 2, 1500],
      ['M-ABS01', 'ABS', '耐熱グレード ナチュラル', '東洋ポリマー', 560, 2, 800],
      ['M-PA01', 'PA66-GF30', '30%ガラス繊維強化 黒', '中部エンプラ', 980, 3, 600],
      ['M-PC01', 'PC/ABS', '難燃 グレー', '東洋ポリマー', 780, 2, 400],
      ['M-POM01', 'POM', 'コポリマー 標準', '中部エンプラ', 650, 1.5, 300],
    ].forEach((r) => m.run(...r));

    const mc = db.prepare('INSERT INTO machines(code,name,tonnage,hourly_rate) VALUES (?,?,?,?)');
    [
      ['IM-080', '80t 電動成形機 #1', 80, 2600],
      ['IM-180', '180t 電動成形機 #3', 180, 3800],
      ['IM-450', '450t 油圧成形機 #6', 450, 6200],
      ['IM-850', '850t 油圧成形機 #8', 850, 9800],
    ].forEach((r) => mc.run(...r));

    const md = db.prepare(
      'INSERT INTO molds(code,name,cavities,cost,depreciation_shots,owner) VALUES (?,?,?,?,?,?)'
    );
    [
      ['K-1001', 'コネクタハウジング 8個取り', 8, 4800000, 1000000, '自社'],
      ['K-2001', 'エアコンルーバー 2個取り', 2, 6500000, 300000, '自社'],
      ['K-3001', 'ラジエータブラケット 2個取り', 2, 8200000, 250000, '自社'],
      ['K-4001', 'ドアトリムアッパー 1個取り', 1, 32000000, 200000, '自社'],
      ['K-5001', 'クリップ 16個取り', 16, 3600000, 2000000, '客先支給'],
    ].forEach((r) => md.run(...r));

    const p = db.prepare(`INSERT INTO products(part_no,name,customer,vehicle_model,material_id,machine_id,mold_id,
      part_weight_g,runner_weight_g,runner_recycle_rate,cycle_time_s,defect_rate,operators,
      secondary_cost,packaging_cost,selling_price,safety_stock) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    [
      ['82824-12A00', 'コネクタハウジング 12極', 'A自動車', 'セダンX', 4, 1, 1, 3.2, 6.0, 0, 18, 0.8, 0.25, 0.4, 0.3, 14.5, 20000],
      ['55660-34B10', 'エアコン吹出口ルーバー', 'A自動車', 'SUV-Z', 2, 2, 2, 42, 14, 30, 38, 2.5, 0.5, 18, 4.5, 165, 3000],
      ['16533-7C020', 'ラジエータブラケット', 'B自動車', 'コンパクトC', 3, 3, 3, 185, 32, 0, 52, 1.2, 0.5, 6, 6.5, 330, 1500],
      ['67710-9D300', 'ドアトリムアッパー（左）', 'B自動車', 'ミニバンM', 1, 4, 4, 1450, 85, 50, 72, 3.0, 1.0, 120, 45, 1680, 400],
      ['90467-05E11', 'トリムクリップ', 'A自動車', '共通', 5, 1, 5, 0.9, 4.0, 0, 14, 0.5, 0.2, 0, 0.1, 4.8, 50000],
    ].forEach((r) => p.run(...r));

    // 在庫初期データ・入庫実績
    const t = db.prepare(
      'INSERT INTO transactions(date,item_type,item_id,type,qty,unit_cost,lot_no,partner,note) VALUES (?,?,?,?,?,?,?,?,?)'
    );
    t.run('2026-11-01', 'material', 1, 'receipt', 3000, 420, 'PP-2611-01', '三和樹脂商事', '期首在庫');
    t.run('2026-11-01', 'material', 2, 'receipt', 1500, 560, 'ABS-2611-01', '東洋ポリマー', '期首在庫');
    t.run('2026-11-01', 'material', 3, 'receipt', 1000, 980, 'PA-2611-01', '中部エンプラ', '期首在庫');
    t.run('2026-11-01', 'material', 4, 'receipt', 500, 780, 'PCA-2611-01', '東洋ポリマー', '期首在庫');
    t.run('2026-11-01', 'material', 5, 'receipt', 250, 650, 'POM-2611-01', '中部エンプラ', '期首在庫');
    t.run('2026-11-01', 'product', 1, 'adjust', 26000, null, '', '', '期首在庫');
    t.run('2026-11-01', 'product', 2, 'adjust', 2200, null, '', '', '期首在庫');
    t.run('2026-11-01', 'product', 3, 'adjust', 1800, null, '', '', '期首在庫');
    t.run('2026-11-01', 'product', 4, 'adjust', 350, null, '', '', '期首在庫');
    t.run('2026-11-01', 'product', 5, 'adjust', 62000, null, '', '', '期首在庫');
  });
  return true;
}

module.exports = { openDb, seed, tx };
