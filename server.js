'use strict';
const { openDb, seed } = require('./src/db');
const { createApp, createServices } = require('./src/app');

const db = openDb();
if (process.env.NO_SEED !== '1' && seed(db)) {
  // サンプルの生産実績・出荷実績を登録
  const svc = createServices(db);
  // [日付, 製品ID, ロット, ショット, 良品, 不良, 材料使用率(標準比), 稼働時間(h)]
  const { estimateMaterialKg } = require('./public/cost.js');
  const costs = Object.fromEntries(svc.productsWithCost().map((p) => [p.id, p]));
  const prods = [
    ['2026-11-04', 1, 'L261104-1', 1250, 9930, 70, 1.02, 6.4],
    ['2026-11-05', 2, 'L261105-1', 820, 1590, 50, 1.04, 8.9],
    ['2026-11-06', 3, 'L261106-1', 600, 1186, 14, 0.99, 8.8],
    ['2026-11-10', 4, 'L261110-1', 210, 203, 7, 1.06, 4.3],
    ['2026-11-12', 5, 'L261112-1', 2500, 39800, 200, 1.0, 0],
    ['2026-11-18', 1, 'L261118-1', 1300, 10320, 80, 1.0, 0],
  ];
  for (const [date, product_id, lot_no, shots, good_qty, defect_qty, ratio, machine_hours] of prods) {
    const material_used_kg = Math.round(estimateMaterialKg(costs[product_id], shots) * ratio * 100) / 100;
    svc.createProduction({ date, product_id, lot_no, shots, good_qty, defect_qty, material_used_kg, machine_hours });
  }
  const ships = [
    ['2026-11-08', 1, 18000, 'A自動車 第1工場'],
    ['2026-11-15', 2, 1800, 'A自動車 第2工場'],
    ['2026-11-15', 3, 1200, 'B自動車 本社工場'],
    ['2026-11-20', 4, 300, 'B自動車 本社工場'],
    ['2026-11-22', 5, 60000, 'A自動車 第1工場'],
    ['2026-11-25', 1, 12000, 'A自動車 第1工場'],
  ];
  for (const [date, item_id, qty, partner] of ships)
    svc.createTransaction({ date, item_type: 'product', item_id, type: 'shipment', qty, partner });
  console.log('サンプルデータを登録しました');
}

const app = createApp(db);
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`原価計算・在庫管理システム: http://localhost:${port}`));
