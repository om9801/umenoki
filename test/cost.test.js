'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calcCost, calcActualCost, estimateMaterialKg } = require('../public/cost.js');

const base = {
  part_weight_g: 10, runner_weight_g: 20, runner_recycle_rate: 0, cavities: 4,
  cycle_time_s: 36, defect_rate: 0, material_price: 500, material_loss_rate: 0,
  machine_rate: 4000, operators: 0.5, labor_rate: 3000, mold_cost: 4000000,
  mold_depreciation_shots: 1000000, secondary_cost: 1, packaging_cost: 0.5,
  overhead_rate: 10, selling_price: 20,
};
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('基本の原価計算', () => {
  const c = calcCost(base);
  // 材料: (10 + 20/4) g = 15g → 0.015kg × 500 = 7.5円
  close(c.material_cost, 7.5);
  // 機械: 36/4/3600 h × 4000 = 10円
  close(c.machine_cost, 10);
  // 労務: 0.0025h × 0.5人 × 3000 = 3.75円
  close(c.labor_cost, 3.75);
  // 金型: 4,000,000 / 1,000,000 / 4 = 1円
  close(c.mold_cost, 1);
  close(c.manufacturing_cost, 7.5 + 10 + 3.75 + 1 + 1 + 0.5);
  close(c.total_cost, c.manufacturing_cost * 1.1);
  close(c.profit, 20 - c.total_cost);
  close(c.good_per_hour, 400);
  close(c.shot_weight_g, 60);
});

test('不良率・ロス率・ランナー再利用を反映', () => {
  const c = calcCost({ ...base, defect_rate: 20, material_loss_rate: 10, runner_recycle_rate: 50 });
  // (10 + 20*0.5/4) × 1.1 / 0.8 = 17.1875g
  close(c.material_g_per_good, 17.1875);
  close(c.machine_cost, 10 / 0.8);
  close(c.mold_cost, 1 / 0.8);
});

test('償却ショット0・売価0', () => {
  const c = calcCost({ ...base, mold_depreciation_shots: 0, selling_price: 0 });
  assert.equal(c.mold_cost, 0);
  assert.equal(c.margin, null);
});

test('材料使用量見積と実際原価', () => {
  close(estimateMaterialKg(base, 1000), 60);
  const a = calcActualCost(base, { shots: 1000, good_qty: 4000, defect_qty: 0, material_used_kg: 60, machine_hours: 10 });
  const s = calcCost(base);
  close(a.total_cost, s.total_cost);
  assert.equal(calcActualCost(base, { good_qty: 0 }), null);
});
