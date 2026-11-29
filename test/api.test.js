'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb, seed } = require('../src/db');
const { createApp } = require('../src/app');

async function setup() {
  const db = openDb(':memory:');
  seed(db);
  const app = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { call, close: () => server.close() };
}

test('API: 原価・生産・在庫の一連の流れ', async (t) => {
  const { call, close } = await setup();
  t.after(close);

  const costs = await call('costs');
  assert.equal(costs.status, 200);
  assert.equal(costs.body.length, 5);
  assert.ok(costs.body.every((p) => p.cost.total_cost > 0));
  // 客先支給型は金型償却0
  assert.equal(costs.body.find((p) => p.part_no === '90467-05E11').cost.mold_cost, 0);

  const inv0 = (await call('inventory')).body;
  const mat0 = inv0.materials.find((m) => m.id === 4).stock;
  const prd0 = inv0.products.find((p) => p.id === 1).stock;

  const pr = await call('productions', 'POST', { date: '2026-11-20', product_id: 1, good_qty: 792, defect_qty: 8 });
  assert.equal(pr.status, 201, JSON.stringify(pr.body));
  const inv1 = (await call('inventory')).body;
  assert.equal(inv1.products.find((p) => p.id === 1).stock, prd0 + 792);
  assert.ok(inv1.materials.find((m) => m.id === 4).stock < mat0);

  const list = (await call('productions')).body;
  assert.equal(list[0].shots, 100); // 800 / 8個取
  assert.ok(Math.abs(list[0].variance) < 1e-6 || list[0].actual_cost > 0);

  // 在庫超過の出荷は拒否
  const ng = await call('transactions', 'POST', { date: '2026-11-21', item_type: 'product', item_id: 1, type: 'shipment', qty: 10 ** 9 });
  assert.equal(ng.status, 409);
  const ok = await call('transactions', 'POST', { date: '2026-11-21', item_type: 'product', item_id: 1, type: 'shipment', qty: 100 });
  assert.equal(ok.status, 201);
  assert.equal((await call('inventory')).body.products.find((p) => p.id === 1).stock, prd0 + 692);

  // 生産実績削除で在庫が戻る
  assert.equal((await call('productions/' + pr.body.id, 'DELETE')).status, 200);
  assert.equal((await call('inventory')).body.materials.find((m) => m.id === 4).stock, mat0);

  // 材料入庫で移動平均単価更新
  await call('transactions', 'POST', { date: '2026-11-22', item_type: 'material', item_id: 4, type: 'receipt', qty: mat0, unit_cost: 880, update_price: true });
  assert.equal((await call('materials/4')).body.unit_price, 830);

  const dash = await call('dashboard');
  assert.equal(dash.status, 200);
});

test('API: マスタCRUDとバリデーション', async (t) => {
  const { call, close } = await setup();
  t.after(close);
  const r = await call('molds', 'POST', { code: 'K-9', name: 'テスト型', cavities: 4, cost: 1000000, depreciation_shots: 100000 });
  assert.equal(r.status, 201);
  assert.equal((await call('molds', 'POST', { code: 'K-9', name: '重複', cavities: 1 })).status, 409);
  assert.equal((await call('molds', 'POST', { code: 'K-10', name: 'x', cavities: 0 })).status, 400);
  assert.equal((await call('molds/' + r.body.id, 'PUT', { cavities: 2 })).body.cavities, 2);
  // 製品から参照中の材料は削除不可
  assert.equal((await call('materials/1', 'DELETE')).status, 409);
  assert.equal((await call('molds/' + r.body.id, 'DELETE')).status, 200);
  const s = await call('settings', 'PUT', { labor_rate: '3000' });
  assert.equal(s.body.labor_rate, '3000');
  assert.equal((await call('settings', 'PUT', { labor_rate: 'abc' })).status, 400);
});
