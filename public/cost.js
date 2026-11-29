/*
 * 射出成形 製品別 標準原価計算ロジック（サーバー・ブラウザ共通）
 *
 * すべての金額は「良品1個あたり（円）」で算出する。
 * 不良率は良品1個を得るために必要な投入量の割増として扱う。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoldingCost = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const num = (v, d = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };

  /**
   * @param {object} p 製品パラメータ
   *   part_weight_g        製品重量 (g/個)
   *   runner_weight_g      ランナー・スプルー重量 (g/ショット)
   *   runner_recycle_rate  ランナー粉砕再利用率 (%)
   *   cavities             取り数 (個/ショット)
   *   cycle_time_s         成形サイクル (秒/ショット)
   *   defect_rate          不良率 (%)
   *   material_price       材料単価 (円/kg)
   *   material_loss_rate   材料ロス率 (%)（乾燥・パージ・立上げ等）
   *   machine_rate         成形機チャージ (円/h)
   *   operators            作業者数 (人/台)
   *   labor_rate           労務賃率 (円/h)
   *   mold_cost            金型費 (円)
   *   mold_depreciation_shots 金型償却ショット数
   *   secondary_cost       二次加工費 (円/個)（塗装・印刷・組付・検査等）
   *   packaging_cost       梱包・物流費 (円/個)
   *   overhead_rate        一般管理販売費率 (%)
   *   selling_price        売価 (円/個)
   */
  function calcCost(p) {
    const cav = Math.max(1, Math.round(num(p.cavities, 1)));
    const defect = Math.min(Math.max(num(p.defect_rate), 0), 99.9) / 100;
    const yieldRate = 1 - defect;
    const recycle = Math.min(Math.max(num(p.runner_recycle_rate), 0), 100) / 100;
    const loss = Math.max(num(p.material_loss_rate), 0) / 100;

    const partW = num(p.part_weight_g);
    const runnerW = num(p.runner_weight_g);
    const shotWeight = partW * cav + runnerW; // g/ショット
    const runnerNet = runnerW * (1 - recycle); // 再利用されず廃棄となるランナー (g/ショット)
    const gramsPerGood = ((partW + runnerNet / cav) * (1 + loss)) / yieldRate;
    const kgPerGood = gramsPerGood / 1000;

    const materialCost = kgPerGood * num(p.material_price);

    const cycle = num(p.cycle_time_s);
    const hoursPerGood = cycle / cav / 3600 / yieldRate;
    const machineCost = hoursPerGood * num(p.machine_rate);
    const laborCost = hoursPerGood * num(p.operators) * num(p.labor_rate);

    const depShots = num(p.mold_depreciation_shots);
    const moldCost = depShots > 0 ? num(p.mold_cost) / depShots / cav / yieldRate : 0;

    const secondaryCost = num(p.secondary_cost);
    const packagingCost = num(p.packaging_cost);

    const manufacturingCost =
      materialCost + machineCost + laborCost + moldCost + secondaryCost + packagingCost;
    const overheadCost = manufacturingCost * (num(p.overhead_rate) / 100);
    const totalCost = manufacturingCost + overheadCost;

    const price = num(p.selling_price);
    const profit = price - totalCost;
    const margin = price > 0 ? (profit / price) * 100 : null;

    const goodPerHour = cycle > 0 ? (3600 / cycle) * cav * yieldRate : 0;

    return {
      cavities: cav,
      shot_weight_g: shotWeight,
      material_g_per_good: gramsPerGood,
      material_kg_per_good: kgPerGood,
      hours_per_good: hoursPerGood,
      good_per_hour: goodPerHour,
      material_cost: materialCost,
      machine_cost: machineCost,
      labor_cost: laborCost,
      mold_cost: moldCost,
      secondary_cost: secondaryCost,
      packaging_cost: packagingCost,
      manufacturing_cost: manufacturingCost,
      overhead_cost: overheadCost,
      total_cost: totalCost,
      selling_price: price,
      profit: profit,
      margin: margin,
    };
  }

  /**
   * 生産実績から実際原価を算出（良品1個あたり）
   * @param {object} p 製品パラメータ（calcCost と同じ）
   * @param {object} a 実績 { shots, good_qty, defect_qty, material_used_kg, machine_hours }
   */
  function calcActualCost(p, a) {
    const cav = Math.max(1, Math.round(num(p.cavities, 1)));
    const good = num(a.good_qty);
    if (good <= 0) return null;
    const shots = num(a.shots);
    const hours = num(a.machine_hours);
    const materialCost = num(a.material_used_kg) * num(p.material_price);
    const machineCost = hours * num(p.machine_rate);
    const laborCost = hours * num(p.operators) * num(p.labor_rate);
    const depShots = num(p.mold_depreciation_shots);
    const moldCost = depShots > 0 ? (num(p.mold_cost) / depShots) * shots : 0;
    const secondary = num(p.secondary_cost) * good;
    const packaging = num(p.packaging_cost) * good;
    const manufacturing =
      materialCost + machineCost + laborCost + moldCost + secondary + packaging;
    const overhead = manufacturing * (num(p.overhead_rate) / 100);
    const total = manufacturing + overhead;
    return {
      cavities: cav,
      material_cost: materialCost / good,
      machine_cost: machineCost / good,
      labor_cost: laborCost / good,
      mold_cost: moldCost / good,
      secondary_cost: secondary / good,
      packaging_cost: packaging / good,
      manufacturing_cost: manufacturing / good,
      overhead_cost: overhead / good,
      total_cost: total / good,
      defect_rate:
        good + num(a.defect_qty) > 0 ? (num(a.defect_qty) / (good + num(a.defect_qty))) * 100 : 0,
    };
  }

  /** 標準的な材料使用量 (kg) を実績ショット数から見積もる */
  function estimateMaterialKg(p, shots) {
    const cav = Math.max(1, Math.round(num(p.cavities, 1)));
    const shotWeight = num(p.part_weight_g) * cav + num(p.runner_weight_g);
    const recycle = Math.min(Math.max(num(p.runner_recycle_rate), 0), 100) / 100;
    const recycled = num(p.runner_weight_g) * recycle;
    const loss = Math.max(num(p.material_loss_rate), 0) / 100;
    return ((shotWeight - recycled) * num(shots) * (1 + loss)) / 1000;
  }

  return { calcCost, calcActualCost, estimateMaterialKg };
});
