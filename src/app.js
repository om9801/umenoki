'use strict';
const express = require('express');
const path = require('node:path');
const { tx } = require('./db');
const { calcCost, calcActualCost, estimateMaterialKg } = require('../public/cost.js');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ---------- マスタ定義（汎用CRUD） ---------- */
const MASTERS = {
  materials: {
    fields: ['code', 'name', 'grade', 'supplier', 'unit_price', 'loss_rate', 'safety_stock', 'note'],
    required: ['code', 'name'],
    numeric: ['unit_price', 'loss_rate', 'safety_stock'],
    order: 'code',
  },
  machines: {
    fields: ['code', 'name', 'tonnage', 'hourly_rate', 'note'],
    required: ['code', 'name'],
    numeric: ['tonnage', 'hourly_rate'],
    order: 'code',
  },
  molds: {
    fields: ['code', 'name', 'cavities', 'cost', 'depreciation_shots', 'owner', 'note'],
    required: ['code', 'name', 'cavities'],
    numeric: ['cavities', 'cost', 'depreciation_shots'],
    integer: ['cavities', 'depreciation_shots'],
    min: { cavities: 1 },
    order: 'code',
  },
  products: {
    fields: [
      'part_no', 'name', 'customer', 'vehicle_model', 'material_id', 'machine_id', 'mold_id',
      'part_weight_g', 'runner_weight_g', 'runner_recycle_rate', 'cycle_time_s', 'defect_rate',
      'operators', 'secondary_cost', 'packaging_cost', 'selling_price', 'safety_stock', 'note',
    ],
    required: ['part_no', 'name', 'material_id', 'machine_id', 'mold_id'],
    numeric: [
      'material_id', 'machine_id', 'mold_id', 'part_weight_g', 'runner_weight_g',
      'runner_recycle_rate', 'cycle_time_s', 'defect_rate', 'operators', 'secondary_cost',
      'packaging_cost', 'selling_price', 'safety_stock',
    ],
    integer: ['material_id', 'machine_id', 'mold_id'],
    max: { defect_rate: 99.9, runner_recycle_rate: 100 },
    order: 'part_no',
  },
};

function cleanMaster(def, body, partial) {
  const out = {};
  for (const f of def.fields) {
    if (!(f in body)) continue;
    let v = body[f];
    if (def.numeric.includes(f)) {
      if (v === '' || v === null || v === undefined) v = 0;
      v = Number(v);
      if (!Number.isFinite(v)) throw new HttpError(400, `${f} は数値で入力してください`);
      if (v < ((def.min && def.min[f]) ?? 0)) throw new HttpError(400, `${f} の値が小さすぎます`);
      if (def.max && def.max[f] !== undefined && v > def.max[f])
        throw new HttpError(400, `${f} は ${def.max[f]} 以下で入力してください`);
      if (def.integer && def.integer.includes(f)) v = Math.round(v);
    } else {
      v = v === null || v === undefined ? '' : String(v).trim();
    }
    out[f] = v;
  }
  if (!partial) {
    for (const f of def.required) {
      if (out[f] === undefined || out[f] === '' || out[f] === 0)
        throw new HttpError(400, `${f} は必須です`);
    }
  }
  return out;
}

function sqliteError(e) {
  const msg = String(e.message || e);
  if (msg.includes('UNIQUE')) return new HttpError(409, 'コード（品番）が重複しています');
  if (msg.includes('FOREIGN KEY'))
    return new HttpError(409, '他のデータから参照されているため削除・変更できません');
  return e;
}

/* ---------- サービス層 ---------- */
function createServices(db) {
  const settings = () => {
    const s = {};
    for (const r of db.prepare('SELECT key, value FROM settings').all()) s[r.key] = r.value;
    return s;
  };

  const PRODUCT_SQL = `
    SELECT p.*,
      m.code AS material_code, m.name AS material_name, m.unit_price AS material_price, m.loss_rate AS material_loss_rate,
      mc.code AS machine_code, mc.name AS machine_name, mc.hourly_rate AS machine_rate, mc.tonnage,
      md.code AS mold_code, md.name AS mold_name, md.cavities, md.cost AS mold_cost,
      md.depreciation_shots AS mold_depreciation_shots, md.owner AS mold_owner
    FROM products p
    JOIN materials m ON m.id = p.material_id
    JOIN machines mc ON mc.id = p.machine_id
    JOIN molds md ON md.id = p.mold_id`;

  function costParams(row, s = settings()) {
    return {
      ...row,
      labor_rate: Number(s.labor_rate),
      overhead_rate: Number(s.overhead_rate),
      // 客先支給型は自社で償却しない
      mold_depreciation_shots: row.mold_owner === '客先支給' ? 0 : row.mold_depreciation_shots,
    };
  }

  function productsWithCost(id) {
    const s = settings();
    const rows = id
      ? db.prepare(PRODUCT_SQL + ' WHERE p.id = ?').all(id)
      : db.prepare(PRODUCT_SQL + ' ORDER BY p.part_no').all();
    return rows.map((r) => {
      const params = costParams(r, s);
      return { ...params, cost: calcCost(params) };
    });
  }

  function stockOf(itemType, itemId) {
    return db
      .prepare('SELECT COALESCE(SUM(qty),0) q FROM transactions WHERE item_type=? AND item_id=?')
      .get(itemType, itemId).q;
  }

  function inventory() {
    const stockMap = {};
    for (const r of db
      .prepare('SELECT item_type, item_id, SUM(qty) q, MAX(date) last FROM transactions GROUP BY item_type, item_id')
      .all())
      stockMap[r.item_type + ':' + r.item_id] = r;

    const materials = db.prepare('SELECT * FROM materials ORDER BY code').all().map((m) => {
      const st = stockMap['material:' + m.id] || { q: 0, last: null };
      return {
        item_type: 'material', id: m.id, code: m.code, name: m.name, unit: 'kg',
        stock: st.q, last_date: st.last, safety_stock: m.safety_stock,
        unit_cost: m.unit_price, value: st.q * m.unit_price,
        alert: st.q < m.safety_stock,
      };
    });
    const products = productsWithCost().map((p) => {
      const st = stockMap['product:' + p.id] || { q: 0, last: null };
      return {
        item_type: 'product', id: p.id, code: p.part_no, name: p.name, unit: '個',
        customer: p.customer, stock: st.q, last_date: st.last, safety_stock: p.safety_stock,
        unit_cost: p.cost.manufacturing_cost, value: st.q * p.cost.manufacturing_cost,
        alert: st.q < p.safety_stock,
      };
    });
    return { materials, products };
  }

  function listProductions(q = {}) {
    const where = [];
    const args = [];
    if (q.from) { where.push('pr.date >= ?'); args.push(q.from); }
    if (q.to) { where.push('pr.date <= ?'); args.push(q.to); }
    if (q.product_id) { where.push('pr.product_id = ?'); args.push(Number(q.product_id)); }
    const rows = db
      .prepare(
        `SELECT pr.* FROM productions pr ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY pr.date DESC, pr.id DESC`
      )
      .all(...args);
    const products = {};
    for (const p of productsWithCost()) products[p.id] = p;
    return rows.map((r) => {
      const p = products[r.product_id];
      const actual = p ? calcActualCost(p, r) : null;
      const standard = p ? p.cost : null;
      return {
        ...r,
        part_no: p && p.part_no,
        product_name: p && p.name,
        standard_cost: standard && standard.total_cost,
        actual_cost: actual && actual.total_cost,
        variance: actual && standard ? actual.total_cost - standard.total_cost : null,
        actual,
        standard: standard && {
          material_cost: standard.material_cost,
          machine_cost: standard.machine_cost,
          labor_cost: standard.labor_cost,
          mold_cost: standard.mold_cost,
          secondary_cost: standard.secondary_cost,
          packaging_cost: standard.packaging_cost,
          overhead_cost: standard.overhead_cost,
          total_cost: standard.total_cost,
        },
      };
    });
  }

  function createProduction(body) {
    const productId = Number(body.product_id);
    const p = productsWithCost(productId)[0];
    if (!p) throw new HttpError(400, '製品を選択してください');
    const date = String(body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '日付を正しく入力してください');
    const good = Math.round(Number(body.good_qty) || 0);
    const defect = Math.round(Number(body.defect_qty) || 0);
    if (good < 0 || defect < 0 || good + defect <= 0)
      throw new HttpError(400, '良品数・不良数を正しく入力してください');
    let shots = Math.round(Number(body.shots) || 0);
    if (shots <= 0) shots = Math.ceil((good + defect) / p.cavities);
    let kg = Number(body.material_used_kg);
    if (!(kg > 0)) kg = Math.round(estimateMaterialKg(p, shots) * 100) / 100;
    let hours = Number(body.machine_hours);
    if (!(hours > 0)) hours = Math.round(((shots * p.cycle_time_s) / 3600) * 100) / 100;

    return tx(db, () => {
      const matStock = stockOf('material', p.material_id);
      if (matStock < kg - 1e-9)
        throw new HttpError(
          409,
          `材料在庫が不足しています（${p.material_code} 在庫 ${matStock.toFixed(2)}kg / 必要 ${kg.toFixed(2)}kg）`
        );
      const r = db
        .prepare(
          `INSERT INTO productions(date,product_id,lot_no,shots,good_qty,defect_qty,material_used_kg,machine_hours,note)
           VALUES (?,?,?,?,?,?,?,?,?)`
        )
        .run(date, productId, String(body.lot_no || ''), shots, good, defect, kg, hours, String(body.note || ''));
      const prodId = Number(r.lastInsertRowid);
      const ins = db.prepare(
        `INSERT INTO transactions(date,item_type,item_id,type,qty,unit_cost,lot_no,production_id,note)
         VALUES (?,?,?,?,?,?,?,?,?)`
      );
      ins.run(date, 'material', p.material_id, 'consumption', -kg, p.material_price, String(body.lot_no || ''), prodId, `${p.part_no} 生産投入`);
      if (good > 0)
        ins.run(date, 'product', productId, 'production', good, p.cost.manufacturing_cost, String(body.lot_no || ''), prodId, '生産完成');
      return prodId;
    });
  }

  function deleteProduction(id) {
    return tx(db, () => {
      const pr = db.prepare('SELECT * FROM productions WHERE id=?').get(id);
      if (!pr) throw new HttpError(404, '生産実績が見つかりません');
      const after = stockOf('product', pr.product_id) - pr.good_qty;
      if (after < 0)
        throw new HttpError(409, 'この生産分はすでに出荷済みのため削除できません（在庫がマイナスになります）');
      db.prepare('DELETE FROM transactions WHERE production_id=?').run(id);
      db.prepare('DELETE FROM productions WHERE id=?').run(id);
    });
  }

  const TX_TYPES = {
    material: { receipt: 1, issue: -1, adjust: 0 },
    product: { shipment: -1, receipt: 1, adjust: 0 },
  };

  function createTransaction(body) {
    const itemType = body.item_type;
    const type = body.type;
    if (!TX_TYPES[itemType] || TX_TYPES[itemType][type] === undefined)
      throw new HttpError(400, '区分が正しくありません');
    const itemId = Number(body.item_id);
    const table = itemType === 'material' ? 'materials' : 'products';
    const item = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(itemId);
    if (!item) throw new HttpError(400, '品目を選択してください');
    const date = String(body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, '日付を正しく入力してください');
    let qty = Number(body.qty);
    if (!Number.isFinite(qty) || qty === 0) throw new HttpError(400, '数量を入力してください');
    const sign = TX_TYPES[itemType][type];
    if (sign !== 0) qty = Math.abs(qty) * sign; // 調整のみ符号をそのまま使う
    if (itemType === 'product') qty = Math.round(qty);
    const unitCost = body.unit_cost === '' || body.unit_cost == null ? null : Number(body.unit_cost);

    return tx(db, () => {
      const cur = stockOf(itemType, itemId);
      if (cur + qty < -1e-9)
        throw new HttpError(409, `在庫が不足しています（現在庫 ${cur}）`);
      const r = db
        .prepare(
          `INSERT INTO transactions(date,item_type,item_id,type,qty,unit_cost,lot_no,partner,note)
           VALUES (?,?,?,?,?,?,?,?,?)`
        )
        .run(date, itemType, itemId, type, qty, unitCost, String(body.lot_no || ''), String(body.partner || ''), String(body.note || ''));
      // 材料入庫時に単価が入力された場合はマスタ単価を移動平均で更新
      if (itemType === 'material' && type === 'receipt' && unitCost > 0 && body.update_price) {
        const base = Math.max(cur, 0);
        const avg = (base * item.unit_price + qty * unitCost) / (base + qty);
        db.prepare('UPDATE materials SET unit_price=? WHERE id=?').run(Math.round(avg * 100) / 100, itemId);
      }
      return Number(r.lastInsertRowid);
    });
  }

  function listTransactions(q = {}) {
    const where = [];
    const args = [];
    if (q.item_type) { where.push('t.item_type = ?'); args.push(q.item_type); }
    if (q.item_id) { where.push('t.item_id = ?'); args.push(Number(q.item_id)); }
    if (q.from) { where.push('t.date >= ?'); args.push(q.from); }
    if (q.to) { where.push('t.date <= ?'); args.push(q.to); }
    const limit = Math.min(Number(q.limit) || 500, 5000);
    return db
      .prepare(
        `SELECT t.*,
           CASE t.item_type WHEN 'material' THEN m.code ELSE p.part_no END AS item_code,
           CASE t.item_type WHEN 'material' THEN m.name ELSE p.name END AS item_name
         FROM transactions t
         LEFT JOIN materials m ON t.item_type='material' AND m.id=t.item_id
         LEFT JOIN products p ON t.item_type='product' AND p.id=t.item_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY t.date DESC, t.id DESC LIMIT ${limit}`
      )
      .all(...args);
  }

  function deleteTransaction(id) {
    return tx(db, () => {
      const t = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
      if (!t) throw new HttpError(404, '入出庫データが見つかりません');
      if (t.production_id) throw new HttpError(409, '生産実績に紐づくデータは生産実績画面から削除してください');
      if (stockOf(t.item_type, t.item_id) - t.qty < -1e-9)
        throw new HttpError(409, '削除すると在庫がマイナスになるため削除できません');
      db.prepare('DELETE FROM transactions WHERE id=?').run(id);
    });
  }

  function dashboard() {
    const inv = inventory();
    const products = productsWithCost();
    const month = new Date().toISOString().slice(0, 7);
    const monthProd = db
      .prepare(
        `SELECT product_id, SUM(good_qty) good, SUM(defect_qty) defect FROM productions
         WHERE substr(date,1,7)=? GROUP BY product_id`
      )
      .all(month);
    const monthShip = db
      .prepare(
        `SELECT item_id, -SUM(qty) q FROM transactions WHERE item_type='product' AND type='shipment'
         AND substr(date,1,7)=? GROUP BY item_id`
      )
      .all(month);
    const priceMap = Object.fromEntries(products.map((p) => [p.id, p]));
    let sales = 0;
    let grossProfit = 0;
    for (const s of monthShip) {
      const p = priceMap[s.item_id];
      if (!p) continue;
      sales += s.q * p.selling_price;
      grossProfit += s.q * p.cost.profit;
    }
    const good = monthProd.reduce((a, r) => a + r.good, 0);
    const defect = monthProd.reduce((a, r) => a + r.defect, 0);
    return {
      month,
      material_value: inv.materials.reduce((a, r) => a + r.value, 0),
      product_value: inv.products.reduce((a, r) => a + r.value, 0),
      alerts: [...inv.materials, ...inv.products].filter((r) => r.alert),
      month_good: good,
      month_defect: defect,
      month_defect_rate: good + defect > 0 ? (defect / (good + defect)) * 100 : 0,
      month_sales: sales,
      month_profit: grossProfit,
      products: products.map((p) => ({
        id: p.id, part_no: p.part_no, name: p.name, customer: p.customer,
        selling_price: p.selling_price, total_cost: p.cost.total_cost, margin: p.cost.margin,
        material_cost: p.cost.material_cost, machine_cost: p.cost.machine_cost, labor_cost: p.cost.labor_cost,
        mold_cost: p.cost.mold_cost, secondary_cost: p.cost.secondary_cost, packaging_cost: p.cost.packaging_cost,
        overhead_cost: p.cost.overhead_cost,
      })),
      recent_productions: listProductions().slice(0, 8),
    };
  }

  return {
    settings, productsWithCost, inventory, listProductions, createProduction, deleteProduction,
    createTransaction, listTransactions, deleteTransaction, dashboard, stockOf,
  };
}

/* ---------- Express アプリ ---------- */
function createApp(db) {
  const app = express();
  const svc = createServices(db);
  app.locals.svc = svc;
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const wrap = (fn) => (req, res, next) => {
    try {
      const r = fn(req, res);
      if (r !== undefined) res.json(r);
    } catch (e) {
      next(e);
    }
  };

  for (const [name, def] of Object.entries(MASTERS)) {
    app.get(`/api/${name}`, wrap(() => db.prepare(`SELECT * FROM ${name} ORDER BY ${def.order}`).all()));
    app.get(`/api/${name}/:id`, wrap((req) => {
      const r = db.prepare(`SELECT * FROM ${name} WHERE id=?`).get(Number(req.params.id));
      if (!r) throw new HttpError(404, 'データが見つかりません');
      return r;
    }));
    app.post(`/api/${name}`, wrap((req, res) => {
      const data = cleanMaster(def, req.body || {}, false);
      const cols = Object.keys(data);
      try {
        const r = db
          .prepare(`INSERT INTO ${name}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
          .run(...cols.map((c) => data[c]));
        res.status(201);
        return db.prepare(`SELECT * FROM ${name} WHERE id=?`).get(r.lastInsertRowid);
      } catch (e) {
        throw sqliteError(e);
      }
    }));
    app.put(`/api/${name}/:id`, wrap((req) => {
      const id = Number(req.params.id);
      const data = cleanMaster(def, req.body || {}, true);
      for (const f of def.required)
        if (f in data && (data[f] === '' || data[f] === 0)) throw new HttpError(400, `${f} は必須です`);
      const cols = Object.keys(data);
      if (!cols.length) throw new HttpError(400, '更新項目がありません');
      try {
        const r = db
          .prepare(`UPDATE ${name} SET ${cols.map((c) => c + '=?').join(',')} WHERE id=?`)
          .run(...cols.map((c) => data[c]), id);
        if (!r.changes) throw new HttpError(404, 'データが見つかりません');
      } catch (e) {
        throw sqliteError(e);
      }
      return db.prepare(`SELECT * FROM ${name} WHERE id=?`).get(id);
    }));
    app.delete(`/api/${name}/:id`, wrap((req) => {
      const id = Number(req.params.id);
      if (name === 'materials' || name === 'products') {
        const n = db
          .prepare('SELECT COUNT(*) c FROM transactions WHERE item_type=? AND item_id=?')
          .get(name === 'materials' ? 'material' : 'product', id).c;
        if (n > 0) throw new HttpError(409, '入出庫履歴があるため削除できません');
      }
      try {
        const r = db.prepare(`DELETE FROM ${name} WHERE id=?`).run(id);
        if (!r.changes) throw new HttpError(404, 'データが見つかりません');
      } catch (e) {
        throw sqliteError(e);
      }
      return { ok: true };
    }));
  }

  app.get('/api/settings', wrap(() => svc.settings()));
  app.put('/api/settings', wrap((req) => {
    const allowed = ['company_name', 'labor_rate', 'overhead_rate'];
    const up = db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const k of allowed) {
      if (!(k in (req.body || {}))) continue;
      const v = String(req.body[k]).trim();
      if (k !== 'company_name' && !(Number(v) >= 0)) throw new HttpError(400, `${k} は0以上の数値で入力してください`);
      up.run(k, v);
    }
    return svc.settings();
  }));

  app.get('/api/costs', wrap(() => svc.productsWithCost()));
  app.get('/api/costs/:id', wrap((req) => {
    const r = svc.productsWithCost(Number(req.params.id))[0];
    if (!r) throw new HttpError(404, '製品が見つかりません');
    return r;
  }));

  app.get('/api/inventory', wrap(() => svc.inventory()));
  app.get('/api/dashboard', wrap(() => svc.dashboard()));

  app.get('/api/productions', wrap((req) => svc.listProductions(req.query)));
  app.post('/api/productions', wrap((req, res) => {
    const id = svc.createProduction(req.body || {});
    res.status(201);
    return { id };
  }));
  app.delete('/api/productions/:id', wrap((req) => {
    svc.deleteProduction(Number(req.params.id));
    return { ok: true };
  }));

  app.get('/api/transactions', wrap((req) => svc.listTransactions(req.query)));
  app.post('/api/transactions', wrap((req, res) => {
    const id = svc.createTransaction(req.body || {});
    res.status(201);
    return { id };
  }));
  app.delete('/api/transactions/:id', wrap((req) => {
    svc.deleteTransaction(Number(req.params.id));
    return { ok: true };
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'APIが見つかりません' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'サーバーエラーが発生しました' : err.message });
  });
  return app;
}

module.exports = { createApp, createServices, HttpError };
