/* 射出成形 原価計算・在庫管理システム フロントエンド */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (v, d = 0) =>
  v === null || v === undefined || !Number.isFinite(Number(v))
    ? '-'
    : (Math.abs(Number(v)) < 0.5 / 10 ** d ? 0 : Number(v)).toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d });
const yen = (v, d = 2) => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
  const s = fmt(Math.abs(v), d);
  return (Number(v) < 0 && /[1-9]/.test(s) ? '-¥' : '¥') + s;
};
const varYen = (v) => {
  if (v === null || v === undefined) return '-';
  if (Math.abs(v) < 0.005) return '<span class="muted">¥0.00</span>';
  return `<span class="${v > 0 ? 'neg' : 'pos'}">${v > 0 ? '+' : ''}${yen(v)}</span>`;
};
const pct = (v, d = 1) => (v === null || v === undefined ? '-' : fmt(v, d) + '%');
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/* ---------- API ---------- */
async function api(path, opts = {}) {
  const res = await fetch('/api/' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `通信エラー (${res.status})`);
  return data;
}

function toast(msg, isError) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = 'toast'), isError ? 4500 : 2500);
}

/* ---------- Tooltip ---------- */
const tip = $('#tooltip');
document.addEventListener('mousemove', (e) => {
  const el = e.target.closest('[data-tip]');
  if (!el) return tip.classList.remove('show');
  tip.innerHTML = el.dataset.tip;
  tip.classList.add('show');
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14;
  let y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
});

/* ---------- Table ---------- */
/**
 * cols: [{ key, label, num?, d?, fmt?(v,row) => html, csv?(row) => value, sort? }]
 */
function table(cols, rows, opts = {}) {
  const id = 't' + Math.random().toString(36).slice(2, 8);
  const state = { key: opts.sortKey || null, dir: opts.sortDir || 1 };
  const wrap = document.createElement('div');
  wrap.className = 'table-wrap';
  wrap.dataset.tableId = id;

  const value = (c, r) => (c.value ? c.value(r) : r[c.key]);
  const cell = (c, r) => {
    const v = value(c, r);
    if (c.fmt) return c.fmt(v, r);
    if (c.num) return esc(fmt(v, c.d ?? 0));
    return esc(v);
  };

  function render() {
    let data = rows.slice();
    if (state.key) {
      const c = cols.find((x) => x.key === state.key);
      data.sort((a, b) => {
        const va = value(c, a);
        const vb = value(c, b);
        if (typeof va === 'number' || typeof vb === 'number') return ((va ?? -Infinity) - (vb ?? -Infinity)) * state.dir;
        return String(va ?? '').localeCompare(String(vb ?? ''), 'ja') * state.dir;
      });
    }
    const head = cols
      .map(
        (c) =>
          `<th class="${c.num ? 'num' : ''} ${c.sort === false ? '' : 'sortable'}" data-key="${c.key}">${esc(c.label)}${
            state.key === c.key ? (state.dir > 0 ? ' ▲' : ' ▼') : ''
          }</th>`
      )
      .join('');
    const body = data.length
      ? data
          .map(
            (r) =>
              `<tr class="${opts.onRow ? 'clickable' : ''} ${opts.rowClass ? opts.rowClass(r) : ''}" data-id="${esc(r.id)}">${cols
                .map((c) => `<td class="${c.num ? 'num' : ''} ${c.cls || ''}">${cell(c, r)}</td>`)
                .join('')}</tr>`
          )
          .join('')
      : `<tr><td colspan="${cols.length}" class="empty">${esc(opts.empty || 'データがありません')}</td></tr>`;
    const foot = opts.footer ? `<tfoot><tr>${opts.footer(data)}</tr></tfoot>` : '';
    wrap.innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>`;
  }
  wrap.addEventListener('click', (e) => {
    const th = e.target.closest('th.sortable');
    if (th) {
      const k = th.dataset.key;
      state.dir = state.key === k ? -state.dir : 1;
      state.key = k;
      return render();
    }
    if (e.target.closest('button, a')) return;
    const tr = e.target.closest('tr[data-id]');
    if (tr && opts.onRow) opts.onRow(rows.find((r) => String(r.id) === tr.dataset.id));
  });
  wrap.toCSV = (filename) => {
    const exportCols = cols.filter((c) => c.csv !== false);
    const lines = [exportCols.map((c) => c.label)];
    for (const r of rows)
      lines.push(exportCols.map((c) => (typeof c.csv === 'function' ? c.csv(r) : value(c, r) ?? '')));
    const csv = lines
      .map((l) => l.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(','))
      .join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${filename}_${today()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  render();
  return wrap;
}

/* ---------- Modal / Form ---------- */
const modal = $('#modal');
$('#modalClose').onclick = () => modal.close();
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.close();
});

function openModal({ title, html, actions = [], onOpen, wide }) {
  $('#modalTitle').textContent = title;
  $('#modalContent').innerHTML = html;
  $('#modalError').textContent = '';
  modal.style.width = wide ? 'min(1000px, calc(100vw - 24px))' : '';
  const box = $('#modalActions');
  box.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ' + (a.cls || '');
    b.textContent = a.label;
    b.onclick = async () => {
      $('#modalError').textContent = '';
      try {
        b.disabled = true;
        const keep = await a.onClick();
        if (!keep) modal.close();
      } catch (err) {
        $('#modalError').textContent = err.message;
      } finally {
        b.disabled = false;
      }
    };
    box.appendChild(b);
  }
  if (!modal.open) modal.showModal();
  if (onOpen) onOpen($('#modalContent'));
}

/**
 * fields: [{ key, label, type: text|number|select|textarea|date|section, options?: [{value,label}], req?, step?, hint?, full? }]
 */
function formHtml(fields, values = {}) {
  return (
    '<div class="form-grid">' +
    fields
      .map((f) => {
        if (f.type === 'section') return `<div class="form-section">${esc(f.label)}</div>`;
        const v = values[f.key] ?? f.default ?? '';
        let input;
        if (f.type === 'select') {
          input = `<select name="${f.key}">${f.placeholder ? `<option value="">${esc(f.placeholder)}</option>` : ''}${f.options
            .map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`)
            .join('')}</select>`;
        } else if (f.type === 'textarea') {
          input = `<textarea name="${f.key}" rows="2">${esc(v)}</textarea>`;
        } else if (f.type === 'checkbox') {
          return `<label class="field checkbox ${f.full ? 'full' : ''}"><input type="checkbox" name="${f.key}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
        } else {
          input = `<input name="${f.key}" type="${f.type || 'text'}" value="${esc(v)}" ${f.step ? `step="${f.step}"` : f.type === 'number' ? 'step="any"' : ''} ${f.req ? 'required' : ''}>`;
        }
        return `<label class="field ${f.full ? 'full' : ''}"><span>${esc(f.label)}${f.req ? '<span class="req"> *</span>' : ''}</span>${input}${
          f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''
        }</label>`;
      })
      .join('') +
    '</div>'
  );
}

function readForm(root, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'section') continue;
    const el = root.querySelector(`[name="${f.key}"]`);
    if (!el) continue;
    out[f.key] = f.type === 'checkbox' ? el.checked : el.value;
    if (f.req && !out[f.key]) throw new Error(`「${f.label}」を入力してください`);
  }
  return out;
}

/* ---------- Router ---------- */
const views = {};
const main = $('#main');

async function route() {
  const name = location.hash.slice(1) || 'dashboard';
  const view = views[name] || views.dashboard;
  document.querySelectorAll('.sidenav a').forEach((a) => a.classList.toggle('active', a.dataset.view === name));
  $('#sidenav').classList.remove('open');
  main.innerHTML = '<div class="muted">読み込み中...</div>';
  try {
    await view();
  } catch (e) {
    main.innerHTML = `<div class="card"><b class="neg">エラー:</b> ${esc(e.message)}</div>`;
  }
}
window.addEventListener('hashchange', route);
$('#menuBtn').onclick = () => $('#sidenav').classList.toggle('open');

function pageHead(title, desc, toolbarHtml = '') {
  return `<div class="page-head"><div><h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ''}</div><div class="toolbar">${toolbarHtml}</div></div>`;
}

/* ---------- 原価構成 ---------- */
const COST_PARTS = [
  { key: 'material_cost', label: '材料費', color: 'var(--series-1)' },
  { key: 'machine_cost', label: '機械費', color: 'var(--series-2)' },
  { key: 'labor_cost', label: '労務費', color: 'var(--series-3)' },
  { key: 'mold_cost', label: '金型償却費', color: 'var(--series-4)' },
  { key: 'secondary_cost', label: '二次加工費', color: 'var(--series-5)' },
  { key: 'packaging_cost', label: '梱包・物流費', color: 'var(--series-6)' },
  { key: 'overhead_cost', label: '一般管理費', color: 'var(--series-7)' },
];

function legendHtml() {
  return `<div class="legend">${COST_PARTS.map((p) => `<span><i style="background:${p.color}"></i>${p.label}</span>`).join('')}<span><i style="background:var(--text);width:2px"></i>売価</span></div>`;
}

/** 製品ごとの原価構成（売価に対する比率）を横積み上げ棒で表示 */
function costBarsHtml(items) {
  // 尺度は各製品の max(売価, 原価) を 100% として比較（製品間で単価の桁が違うため）
  return `<div class="costbars">${items
    .map((it) => {
      const scale = Math.max(it.selling_price, it.total_cost) || 1;
      const tipRows = COST_PARTS.map(
        (p) => `<tr><td><i style="display:inline-block;width:8px;height:8px;background:${p.color};border-radius:2px"></i> ${p.label}</td><td class="num">${yen(it[p.key])}</td><td class="num">${pct((it[p.key] / (it.total_cost || 1)) * 100)}</td></tr>`
      ).join('');
      const tipHtml = esc(
        `<b>${esc(it.part_no)} ${esc(it.name)}</b><table>${tipRows}<tr><td><b>総原価</b></td><td class="num"><b>${yen(it.total_cost)}</b></td><td></td></tr><tr><td>売価</td><td class="num">${yen(it.selling_price)}</td><td class="num">${it.margin == null ? '' : '利益率 ' + pct(it.margin)}</td></tr></table>`
      );
      const segs = COST_PARTS.filter((p) => it[p.key] > 0)
        .map((p) => `<div class="seg" style="width:${(it[p.key] / scale) * 100}%;background:${p.color}"></div>`)
        .join('');
      const priceLeft = (it.selling_price / scale) * 100;
      const mg = it.margin;
      return `<div class="costbar-row" data-tip="${tipHtml}">
        <div class="lbl"><b>${esc(it.name)}</b><small>${esc(it.part_no)}</small></div>
        <div class="costbar-track"><div class="costbar" style="width:${(it.total_cost / scale) * 100}%">${segs}</div>
          ${it.selling_price > 0 ? `<div class="price-mark" style="left:calc(${priceLeft}% - 1px)"></div>` : ''}</div>
        <div class="val">${yen(it.total_cost)}<br><span class="${mg < 0 ? 'neg' : 'muted'}">${mg == null ? '' : pct(mg)}</span></div>
      </div>`;
    })
    .join('')}</div>`;
}

function marginBadge(m) {
  if (m === null || m === undefined) return '<span class="badge info">売価未設定</span>';
  const cls = m < 0 ? 'bad' : m < 10 ? 'warn' : 'good';
  const icon = m < 0 ? '▼ 赤字 ' : m < 10 ? '△ ' : '● ';
  return `<span class="badge ${cls}">${icon}${pct(m)}</span>`;
}

/* ========== ダッシュボード ========== */
views.dashboard = async () => {
  const d = await api('dashboard');
  main.innerHTML =
    pageHead('ダッシュボード', `${d.month.replace('-', '年')}月の状況`) +
    `<div class="kpis">
      <div class="kpi"><div class="label">材料在庫金額</div><div class="value">${yen(d.material_value, 0)}</div><div class="sub">現在の材料単価で評価</div></div>
      <div class="kpi"><div class="label">製品在庫金額</div><div class="value">${yen(d.product_value, 0)}</div><div class="sub">標準製造原価で評価</div></div>
      <div class="kpi"><div class="label">当月 良品生産数</div><div class="value">${fmt(d.month_good)}<small style="font-size:13px"> 個</small></div><div class="sub">不良 ${fmt(d.month_defect)} 個（不良率 ${pct(d.month_defect_rate, 2)}）</div></div>
      <div class="kpi"><div class="label">当月 出荷売上（標準）</div><div class="value">${yen(d.month_sales, 0)}</div><div class="sub">標準粗利 ${yen(d.month_profit, 0)}</div></div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h2>製品別 原価構成（良品1個あたり）</h2><a class="btn sm" href="#costs">詳細</a></div>
        ${legendHtml()}${costBarsHtml(d.products)}
        <p class="small muted">棒の長さは各製品の「売価または総原価の大きい方」を100%とした比率。縦線が売価。</p></div>
      <div>
        <div class="card"><div class="card-head"><h2>在庫アラート（安全在庫割れ）</h2><a class="btn sm" href="#inventory">在庫一覧</a></div><div id="alerts"></div></div>
        <div class="card"><div class="card-head"><h2>最近の生産実績</h2><a class="btn sm" href="#productions">一覧</a></div><div id="recent"></div></div>
      </div>
    </div>`;
  $('#alerts').appendChild(
    table(
      [
        { key: 'item_type', label: '区分', fmt: (v) => (v === 'material' ? '材料' : '製品') },
        { key: 'code', label: 'コード' },
        { key: 'name', label: '名称' },
        { key: 'stock', label: '在庫', num: true, fmt: (v, r) => `<span class="neg">${fmt(v, r.unit === 'kg' ? 1 : 0)}</span> ${r.unit}` },
        { key: 'safety_stock', label: '安全在庫', num: true, fmt: (v, r) => `${fmt(v)} ${r.unit}` },
      ],
      d.alerts,
      { empty: '安全在庫を下回っている品目はありません' }
    )
  );
  $('#recent').appendChild(
    table(
      [
        { key: 'date', label: '日付' },
        { key: 'product_name', label: '製品' },
        { key: 'good_qty', label: '良品', num: true },
        { key: 'actual_cost', label: '実際原価', num: true, fmt: (v) => yen(v) },
        { key: 'variance', label: '差異', num: true, fmt: (v) => varYen(v) },
      ],
      d.recent_productions
    )
  );
};

/* ========== 製品別原価計算 ========== */
views.costs = async () => {
  const [rows, settings] = await Promise.all([api('costs'), api('settings')]);
  main.innerHTML =
    pageHead(
      '製品別原価計算',
      `標準原価（良品1個あたり）　労務賃率 ¥${fmt(settings.labor_rate)}/h・一般管理費率 ${settings.overhead_rate}%`,
      '<input id="q" placeholder="品番・品名・得意先で絞込"><button class="btn" id="csv">CSV出力</button><button class="btn" id="formula">計算式</button>'
    ) + '<div class="card" id="chartCard"></div><div id="tbl"></div>';

  const cols = [
    { key: 'part_no', label: '品番' },
    { key: 'name', label: '品名' },
    { key: 'customer', label: '得意先' },
    { key: 'material_code', label: '材料' },
    { key: 'cavities', label: '取数', num: true },
    { key: 'cycle_time_s', label: 'CT(秒)', num: true, d: 1 },
    ...COST_PARTS.map((p) => ({ key: p.key, label: p.label, num: true, value: (r) => r.cost[p.key], fmt: (v) => yen(v), csv: (r) => r.cost[p.key].toFixed(3) })),
    { key: 'total_cost', label: '総原価', num: true, value: (r) => r.cost.total_cost, fmt: (v) => `<b>${yen(v)}</b>`, csv: (r) => r.cost.total_cost.toFixed(3) },
    { key: 'selling_price', label: '売価', num: true, fmt: (v) => yen(v) },
    { key: 'profit', label: '利益', num: true, value: (r) => r.cost.profit, fmt: (v) => `<span class="${v < 0 ? 'neg' : ''}">${yen(v)}</span>`, csv: (r) => r.cost.profit.toFixed(3) },
    { key: 'margin', label: '利益率', num: true, value: (r) => r.cost.margin, fmt: (v) => marginBadge(v), csv: (r) => (r.cost.margin == null ? '' : r.cost.margin.toFixed(2)) },
  ];
  let t;
  const render = () => {
    const q = $('#q').value.trim().toLowerCase();
    const filtered = rows.filter((r) => !q || [r.part_no, r.name, r.customer, r.vehicle_model].join(' ').toLowerCase().includes(q));
    $('#chartCard').innerHTML = `<h2>原価構成</h2>${legendHtml()}${costBarsHtml(filtered.map((r) => ({ ...r, ...r.cost, selling_price: r.selling_price })))}`;
    t = table(cols, filtered, { onRow: (r) => showCostDetail(r, settings), sortKey: 'part_no' });
    $('#tbl').replaceChildren(t);
  };
  $('#q').oninput = render;
  $('#csv').onclick = () => t.toCSV('製品別原価');
  $('#formula').onclick = showFormula;
  render();
};

function showFormula() {
  openModal({
    title: '原価計算式（良品1個あたり）',
    html: `<dl class="formula">
      <dt>歩留り</dt><dd>歩留り = 1 − 不良率</dd>
      <dt>材料費</dt><dd>（製品重量 + 廃棄ランナー重量 ÷ 取数）×（1 + 材料ロス率）÷ 歩留り ÷ 1000 × 材料単価(円/kg)<br>廃棄ランナー重量 = ランナー重量 ×（1 − ランナー再利用率）</dd>
      <dt>機械費</dt><dd>サイクルタイム ÷ 取数 ÷ 3600 ÷ 歩留り × 成形機チャージ(円/h)</dd>
      <dt>労務費</dt><dd>サイクルタイム ÷ 取数 ÷ 3600 ÷ 歩留り × 作業者数(人/台) × 労務賃率(円/h)</dd>
      <dt>金型償却費</dt><dd>金型費 ÷ 償却ショット数 ÷ 取数 ÷ 歩留り（客先支給型は 0）</dd>
      <dt>二次加工費・梱包物流費</dt><dd>製品マスタの1個あたり金額</dd>
      <dt>製造原価</dt><dd>上記の合計</dd>
      <dt>一般管理費</dt><dd>製造原価 × 一般管理費率</dd>
      <dt>総原価 / 利益</dt><dd>総原価 = 製造原価 + 一般管理費、利益 = 売価 − 総原価、利益率 = 利益 ÷ 売価</dd>
      <dt>在庫評価</dt><dd>材料：材料マスタの単価、製品：標準製造原価（一般管理費を含まない）</dd>
    </dl>`,
    actions: [{ label: '閉じる', onClick: () => {} }],
  });
}

function showCostDetail(r, settings) {
  const base = { ...r };
  const simFields = [
    { key: 'cycle_time_s', label: 'サイクルタイム(秒)' },
    { key: 'defect_rate', label: '不良率(%)' },
    { key: 'part_weight_g', label: '製品重量(g)' },
    { key: 'runner_weight_g', label: 'ランナー重量(g)' },
    { key: 'material_price', label: '材料単価(円/kg)' },
    { key: 'machine_rate', label: '機械チャージ(円/h)' },
    { key: 'operators', label: '作業者数(人/台)' },
    { key: 'selling_price', label: '売価(円)' },
  ];
  const c = r.cost;
  openModal({
    title: `${r.part_no}　${r.name}`,
    wide: true,
    html: `
      <div class="grid grid-2">
        <div>
          <table class="small">
            <tr><td class="muted">得意先 / 車種</td><td>${esc(r.customer)} / ${esc(r.vehicle_model)}</td></tr>
            <tr><td class="muted">材料</td><td>${esc(r.material_code)} ${esc(r.material_name)}（¥${fmt(r.material_price, 1)}/kg, ロス${r.material_loss_rate}%）</td></tr>
            <tr><td class="muted">成形機</td><td>${esc(r.machine_code)} ${esc(r.machine_name)}（¥${fmt(r.machine_rate)}/h）</td></tr>
            <tr><td class="muted">金型</td><td>${esc(r.mold_code)} ${esc(r.mold_name)}（${r.cavities}個取, ${esc(r.mold_owner)}）</td></tr>
            <tr><td class="muted">ショット重量</td><td>${fmt(c.shot_weight_g, 1)} g（製品 ${r.part_weight_g}g × ${r.cavities} + ランナー ${r.runner_weight_g}g）</td></tr>
            <tr><td class="muted">良品1個あたり材料</td><td>${fmt(c.material_g_per_good, 2)} g</td></tr>
            <tr><td class="muted">時間当たり良品数</td><td>${fmt(c.good_per_hour, 0)} 個/h</td></tr>
          </table>
        </div>
        <div><table class="breakdown small" id="bd"></table></div>
      </div>
      <h3 style="font-size:14px;margin:18px 0 8px">原価シミュレーション（条件を変更すると即時再計算）</h3>
      <div class="sim-grid">${simFields
        .map((f) => `<label class="field">${f.label}<input type="number" step="any" data-sim="${f.key}" value="${base[f.key]}"></label>`)
        .join('')}</div>
      <p class="small muted">シミュレーション結果はマスタには保存されません。変更を反映する場合は各マスタを編集してください。</p>`,
    actions: [
      { label: '製品マスタを編集', onClick: () => editMaster('products', r.id) },
      { label: '閉じる', cls: 'primary', onClick: () => {} },
    ],
    onOpen: (root) => {
      const draw = () => {
        const p = { ...base };
        root.querySelectorAll('[data-sim]').forEach((i) => (p[i.dataset.sim] = Number(i.value)));
        const s = MoldingCost.calcCost(p);
        const changed = root.querySelector('[data-sim]') && simFields.some((f) => Number(p[f.key]) !== Number(base[f.key]));
        const diff = (k) => {
          const dv = s[k] - c[k];
          if (!changed || Math.abs(dv) < 0.0005) return '';
          return `<span class="delta ${dv > 0 ? 'neg' : 'pos'}">${dv > 0 ? '+' : ''}${fmt(dv, 2)}</span>`;
        };
        const rows = COST_PARTS.map(
          (pp) => `<tr><td><span class="swatch" style="background:${pp.color}"></span>${pp.label}</td><td class="num">${yen(s[pp.key])}</td><td class="num">${pct((s[pp.key] / (s.total_cost || 1)) * 100)}</td><td class="num">${diff(pp.key)}</td></tr>`
        ).join('');
        const profitDiff = changed ? s.profit - c.profit : 0;
        root.querySelector('#bd').innerHTML = `<thead><tr><th>原価要素</th><th class="num">円/個</th><th class="num">構成比</th><th class="num">${changed ? '変更差' : ''}</th></tr></thead>
          <tbody>${rows}
          <tr><td>製造原価</td><td class="num">${yen(s.manufacturing_cost)}</td><td></td><td class="num">${diff('manufacturing_cost')}</td></tr></tbody>
          <tfoot><tr><td>総原価</td><td class="num">${yen(s.total_cost)}</td><td></td><td class="num">${diff('total_cost')}</td></tr>
          <tr><td>売価</td><td class="num">${yen(s.selling_price)}</td><td></td><td></td></tr>
          <tr><td>利益 / 利益率</td><td class="num ${s.profit < 0 ? 'neg' : ''}">${yen(s.profit)}</td><td class="num">${marginBadge(s.margin)}</td><td class="num">${
            changed && Math.abs(profitDiff) >= 0.0005 ? `<span class="delta ${profitDiff < 0 ? 'neg' : 'pos'}">${profitDiff > 0 ? '+' : ''}${fmt(profitDiff, 2)}</span>` : ''
          }</td></tr></tfoot>`;
      };
      root.querySelectorAll('[data-sim]').forEach((i) => (i.oninput = draw));
      draw();
    },
  });
}

/* ========== マスタ（汎用） ========== */
const MASTER_DEFS = {
  materials: {
    title: '材料（樹脂）マスタ',
    desc: '樹脂材料の単価・ロス率・安全在庫を管理します',
    fields: [
      { key: 'code', label: '材料コード', req: true },
      { key: 'name', label: '材料名', req: true },
      { key: 'grade', label: 'グレード' },
      { key: 'supplier', label: '仕入先' },
      { key: 'unit_price', label: '単価 (円/kg)', type: 'number' },
      { key: 'loss_rate', label: 'ロス率 (%)', type: 'number', hint: '乾燥・パージ・立上げ等のロス' },
      { key: 'safety_stock', label: '安全在庫 (kg)', type: 'number' },
      { key: 'note', label: '備考', type: 'textarea', full: true },
    ],
    cols: [
      { key: 'code', label: 'コード' },
      { key: 'name', label: '材料名' },
      { key: 'grade', label: 'グレード' },
      { key: 'supplier', label: '仕入先' },
      { key: 'unit_price', label: '単価(円/kg)', num: true, d: 1 },
      { key: 'loss_rate', label: 'ロス率(%)', num: true, d: 1 },
      { key: 'safety_stock', label: '安全在庫(kg)', num: true },
    ],
  },
  machines: {
    title: '成形機マスタ',
    desc: '機械チャージ（償却費・電力・保全・工場間接費を含む時間単価）を設定します',
    fields: [
      { key: 'code', label: '設備コード', req: true },
      { key: 'name', label: '設備名', req: true },
      { key: 'tonnage', label: '型締力 (t)', type: 'number' },
      { key: 'hourly_rate', label: '機械チャージ (円/h)', type: 'number' },
      { key: 'note', label: '備考', type: 'textarea', full: true },
    ],
    cols: [
      { key: 'code', label: 'コード' },
      { key: 'name', label: '設備名' },
      { key: 'tonnage', label: '型締力(t)', num: true },
      { key: 'hourly_rate', label: '機械チャージ(円/h)', num: true },
    ],
  },
  molds: {
    title: '金型マスタ',
    desc: '取数・金型費・償却ショット数を管理します（客先支給型は償却費0）',
    fields: [
      { key: 'code', label: '金型番号', req: true },
      { key: 'name', label: '金型名', req: true },
      { key: 'cavities', label: '取数（キャビティ数）', type: 'number', step: 1, req: true, default: 1 },
      { key: 'cost', label: '金型費 (円)', type: 'number' },
      { key: 'depreciation_shots', label: '償却ショット数', type: 'number', step: 1 },
      { key: 'owner', label: '所有区分', type: 'select', options: [{ value: '自社', label: '自社' }, { value: '客先支給', label: '客先支給（償却なし）' }] },
      { key: 'note', label: '備考', type: 'textarea', full: true },
    ],
    cols: [
      { key: 'code', label: '金型番号' },
      { key: 'name', label: '金型名' },
      { key: 'cavities', label: '取数', num: true },
      { key: 'cost', label: '金型費(円)', num: true },
      { key: 'depreciation_shots', label: '償却ショット', num: true },
      { key: 'owner', label: '所有', fmt: (v) => `<span class="badge ${v === '自社' ? 'info' : 'warn'}">${esc(v)}</span>` },
      { key: 'per_shot', label: '償却/ショット', num: true, value: (r) => (r.owner === '自社' && r.depreciation_shots ? r.cost / r.depreciation_shots : 0), fmt: (v) => yen(v) },
    ],
  },
  products: {
    title: '製品マスタ',
    desc: '成形条件・使用材料・設備・金型・売価を登録します',
    async fields() {
      const [mats, macs, molds] = await Promise.all([api('materials'), api('machines'), api('molds')]);
      return [
        { type: 'section', label: '基本情報' },
        { key: 'part_no', label: '品番', req: true },
        { key: 'name', label: '品名', req: true },
        { key: 'customer', label: '得意先' },
        { key: 'vehicle_model', label: '車種' },
        { type: 'section', label: '使用材料・設備' },
        { key: 'material_id', label: '材料', type: 'select', req: true, placeholder: '選択してください', options: mats.map((m) => ({ value: m.id, label: `${m.code} ${m.name}` })) },
        { key: 'machine_id', label: '成形機', type: 'select', req: true, placeholder: '選択してください', options: macs.map((m) => ({ value: m.id, label: `${m.code} ${m.name}` })) },
        { key: 'mold_id', label: '金型', type: 'select', req: true, placeholder: '選択してください', options: molds.map((m) => ({ value: m.id, label: `${m.code} ${m.name}（${m.cavities}個取）` })) },
        { type: 'section', label: '成形条件' },
        { key: 'part_weight_g', label: '製品重量 (g/個)', type: 'number' },
        { key: 'runner_weight_g', label: 'ランナー重量 (g/ショット)', type: 'number', hint: 'ホットランナーは0' },
        { key: 'runner_recycle_rate', label: 'ランナー再利用率 (%)', type: 'number', hint: '粉砕材として再投入する割合' },
        { key: 'cycle_time_s', label: 'サイクルタイム (秒)', type: 'number' },
        { key: 'defect_rate', label: '標準不良率 (%)', type: 'number' },
        { key: 'operators', label: '作業者数 (人/台)', type: 'number', hint: '0.5 = 1人で2台担当' },
        { type: 'section', label: 'その他費用・売価・在庫' },
        { key: 'secondary_cost', label: '二次加工費 (円/個)', type: 'number', hint: '塗装・印刷・組付・検査など' },
        { key: 'packaging_cost', label: '梱包・物流費 (円/個)', type: 'number' },
        { key: 'selling_price', label: '売価 (円/個)', type: 'number' },
        { key: 'safety_stock', label: '安全在庫 (個)', type: 'number' },
        { key: 'note', label: '備考', type: 'textarea', full: true },
      ];
    },
    cols: [
      { key: 'part_no', label: '品番' },
      { key: 'name', label: '品名' },
      { key: 'customer', label: '得意先' },
      { key: 'vehicle_model', label: '車種' },
      { key: 'part_weight_g', label: '重量(g)', num: true, d: 1 },
      { key: 'cycle_time_s', label: 'CT(秒)', num: true, d: 1 },
      { key: 'defect_rate', label: '不良率(%)', num: true, d: 1 },
      { key: 'selling_price', label: '売価', num: true, fmt: (v) => yen(v) },
      { key: 'safety_stock', label: '安全在庫', num: true },
    ],
  },
};

async function masterFields(name) {
  const f = MASTER_DEFS[name].fields;
  return typeof f === 'function' ? f() : f;
}

async function editMaster(name, id) {
  const def = MASTER_DEFS[name];
  const fields = await masterFields(name);
  const values = id ? await api(`${name}/${id}`) : {};
  const actions = [];
  if (id)
    actions.push({
      label: '削除',
      cls: 'danger',
      onClick: async () => {
        if (!confirm('削除してよろしいですか？')) return true;
        await api(`${name}/${id}`, { method: 'DELETE' });
        toast('削除しました');
        route();
      },
    });
  actions.push(
    { label: 'キャンセル', onClick: () => {} },
    {
      label: id ? '更新' : '登録',
      cls: 'primary',
      onClick: async () => {
        const data = readForm($('#modalContent'), fields);
        await api(id ? `${name}/${id}` : name, { method: id ? 'PUT' : 'POST', body: data });
        toast(id ? '更新しました' : '登録しました');
        route();
      },
    }
  );
  openModal({ title: `${def.title.replace('マスタ', '')} ${id ? '編集' : '新規登録'}`, html: formHtml(fields, values), actions });
}

for (const name of Object.keys(MASTER_DEFS)) {
  views[name] = async () => {
    const def = MASTER_DEFS[name];
    const rows = await api(name);
    main.innerHTML = pageHead(def.title, def.desc, '<input id="q" placeholder="絞込"><button class="btn" id="csv">CSV出力</button><button class="btn primary" id="add">＋ 新規登録</button>') + '<div id="tbl"></div>';
    let t;
    const render = () => {
      const q = $('#q').value.trim().toLowerCase();
      const filtered = rows.filter((r) => !q || Object.values(r).join(' ').toLowerCase().includes(q));
      t = table(def.cols, filtered, { onRow: (r) => editMaster(name, r.id) });
      $('#tbl').replaceChildren(t);
    };
    $('#q').oninput = render;
    $('#add').onclick = () => editMaster(name);
    $('#csv').onclick = () => t.toCSV(def.title);
    render();
  };
}

/* ========== 生産実績 ========== */
views.productions = async () => {
  const month = today().slice(0, 7);
  main.innerHTML =
    pageHead(
      '生産実績・原価差異',
      '生産実績を登録すると材料在庫が引き落とされ、良品が製品在庫に計上されます',
      `<label class="small muted">期間</label><input type="date" id="from" value="${month}-01"><span>〜</span><input type="date" id="to"><button class="btn" id="csv">CSV出力</button><button class="btn primary" id="add">＋ 生産実績登録</button>`
    ) + '<div id="summary"></div><div id="tbl"></div>';
  let t;
  const load = async () => {
    const qs = new URLSearchParams({ from: $('#from').value, to: $('#to').value });
    const rows = await api('productions?' + qs);
    const good = rows.reduce((a, r) => a + r.good_qty, 0);
    const defect = rows.reduce((a, r) => a + r.defect_qty, 0);
    const actualTotal = rows.reduce((a, r) => a + (r.actual_cost || 0) * r.good_qty, 0);
    const stdTotal = rows.reduce((a, r) => a + (r.standard_cost || 0) * r.good_qty, 0);
    $('#summary').innerHTML = `<div class="kpis">
      <div class="kpi"><div class="label">良品数</div><div class="value">${fmt(good)}</div></div>
      <div class="kpi"><div class="label">不良数 / 不良率</div><div class="value">${fmt(defect)}</div><div class="sub">${pct(good + defect ? (defect / (good + defect)) * 100 : 0, 2)}</div></div>
      <div class="kpi"><div class="label">実際原価 合計</div><div class="value">${yen(actualTotal, 0)}</div><div class="sub">標準原価 ${yen(stdTotal, 0)}</div></div>
      <div class="kpi"><div class="label">原価差異（実際−標準）</div><div class="value ${actualTotal - stdTotal > 0 ? 'neg' : 'pos'}">${actualTotal - stdTotal > 0 ? '+' : ''}${yen(actualTotal - stdTotal, 0)}</div><div class="sub">${actualTotal - stdTotal > 0 ? '▲ 不利差異' : '▽ 有利差異'}</div></div>
    </div>`;
    t = table(
      [
        { key: 'date', label: '日付' },
        { key: 'lot_no', label: 'ロットNo' },
        { key: 'part_no', label: '品番' },
        { key: 'product_name', label: '品名' },
        { key: 'shots', label: 'ショット', num: true },
        { key: 'good_qty', label: '良品', num: true },
        { key: 'defect_qty', label: '不良', num: true },
        { key: 'defect_pct', label: '不良率', num: true, value: (r) => r.actual && r.actual.defect_rate, fmt: (v) => pct(v, 2) },
        { key: 'material_used_kg', label: '材料(kg)', num: true, d: 2 },
        { key: 'machine_hours', label: '稼働(h)', num: true, d: 2 },
        { key: 'standard_cost', label: '標準原価', num: true, fmt: (v) => yen(v) },
        { key: 'actual_cost', label: '実際原価', num: true, fmt: (v) => yen(v) },
        { key: 'variance', label: '差異/個', num: true, fmt: (v) => varYen(v) },
        { key: 'act', label: '', sort: false, csv: false, cls: 'actions', fmt: (v, r) => `<button class="btn sm danger" data-del="${r.id}">削除</button>` },
      ],
      rows,
      { onRow: showVariance, empty: '期間内の生産実績はありません' }
    );
    $('#tbl').replaceChildren(t);
  };
  $('#from').onchange = load;
  $('#to').onchange = load;
  $('#csv').onclick = () => t.toCSV('生産実績');
  $('#add').onclick = addProduction;
  $('#tbl').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    if (!confirm('この生産実績を削除しますか？（関連する在庫移動も取り消されます）')) return;
    try {
      await api('productions/' + b.dataset.del, { method: 'DELETE' });
      toast('削除しました');
      load();
    } catch (err) {
      toast(err.message, true);
    }
  });
  await load();
};

function showVariance(r) {
  if (!r.actual) return;
  const rows = COST_PARTS.map((p) => {
    const s = r.standard[p.key];
    const a = r.actual[p.key];
    const v = a - s;
    return `<tr><td><span class="swatch" style="background:${p.color}"></span>${p.label}</td><td class="num">${yen(s)}</td><td class="num">${yen(a)}</td><td class="num ${v > 0.0005 ? 'neg' : v < -0.0005 ? 'pos' : ''}">${v > 0 ? '+' : ''}${fmt(v, 2)}</td><td class="num">${fmt(v * r.good_qty, 0)}</td></tr>`;
  }).join('');
  const tv = r.actual.total_cost - r.standard.total_cost;
  openModal({
    title: `原価差異分析　${r.part_no} ${r.product_name}（${r.date} ${r.lot_no}）`,
    html: `<table class="breakdown"><thead><tr><th>原価要素</th><th class="num">標準/個</th><th class="num">実際/個</th><th class="num">差異/個</th><th class="num">差異額(円)</th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td>総原価</td><td class="num">${yen(r.standard.total_cost)}</td><td class="num">${yen(r.actual.total_cost)}</td><td class="num ${tv > 0 ? 'neg' : 'pos'}">${tv > 0 ? '+' : ''}${fmt(tv, 2)}</td><td class="num">${fmt(tv * r.good_qty, 0)}</td></tr></tfoot></table>
      <p class="small muted">実際原価は実績の材料使用量・稼働時間・ショット数から算出（単価・チャージは現在のマスタ値）。差異がプラスは不利差異。<br>
      材料費差異 → 材料使用量・不良率・ランナー重量を、機械費/労務費差異 → サイクルタイム・段取り・停止時間を確認してください。</p>`,
    wide: true,
    actions: [{ label: '閉じる', cls: 'primary', onClick: () => {} }],
  });
}

async function addProduction() {
  const products = await api('costs');
  const fields = [
    { key: 'date', label: '生産日', type: 'date', req: true, default: today() },
    { key: 'product_id', label: '製品', type: 'select', req: true, placeholder: '選択してください', options: products.map((p) => ({ value: p.id, label: `${p.part_no} ${p.name}` })) },
    { key: 'lot_no', label: 'ロットNo' },
    { key: 'good_qty', label: '良品数 (個)', type: 'number', step: 1, req: true },
    { key: 'defect_qty', label: '不良数 (個)', type: 'number', step: 1, default: 0 },
    { key: 'shots', label: 'ショット数', type: 'number', step: 1, hint: '空欄なら (良品+不良) ÷ 取数' },
    { key: 'material_used_kg', label: '材料使用量 (kg)', type: 'number', hint: '空欄ならショット数から標準量を自動計算' },
    { key: 'machine_hours', label: '稼働時間 (h)', type: 'number', hint: '空欄ならショット数 × CT で自動計算' },
    { key: 'note', label: '備考', type: 'textarea', full: true },
  ];
  openModal({
    title: '生産実績登録',
    html: formHtml(fields) + '<p class="small muted" id="est"></p>',
    actions: [
      { label: 'キャンセル', onClick: () => {} },
      {
        label: '登録',
        cls: 'primary',
        onClick: async () => {
          await api('productions', { method: 'POST', body: readForm($('#modalContent'), fields) });
          toast('生産実績を登録しました');
          route();
        },
      },
    ],
    onOpen: (root) => {
      const est = () => {
        const p = products.find((x) => String(x.id) === root.querySelector('[name=product_id]').value);
        const good = Number(root.querySelector('[name=good_qty]').value) || 0;
        const defect = Number(root.querySelector('[name=defect_qty]').value) || 0;
        if (!p || good + defect <= 0) return ($('#est').textContent = '');
        const shots = Number(root.querySelector('[name=shots]').value) || Math.ceil((good + defect) / p.cavities);
        const kg = MoldingCost.estimateMaterialKg(p, shots);
        $('#est').textContent = `標準見込み：${fmt(shots)} ショット / 材料 ${fmt(kg, 2)} kg（${p.material_code}）/ 稼働 ${fmt((shots * p.cycle_time_s) / 3600, 2)} h`;
      };
      root.querySelectorAll('input, select').forEach((el) => el.addEventListener('input', est));
    },
  });
}

/* ========== 入出庫 ========== */
const TX_LABEL = {
  receipt: '入庫', issue: '出庫', production: '生産完成', consumption: '生産投入', shipment: '出荷', adjust: '棚卸調整',
};
const TX_BADGE = { receipt: 'good', production: 'good', issue: 'warn', consumption: 'warn', shipment: 'info', adjust: 'bad' };

views.transactions = async () => {
  main.innerHTML =
    pageHead(
      '入出庫登録',
      '材料の入庫（購入）・出庫、製品の出荷、棚卸差異の調整を登録します',
      `<select id="ft"><option value="">すべて</option><option value="material">材料</option><option value="product">製品</option></select>
       <input type="date" id="from"><span>〜</span><input type="date" id="to">
       <button class="btn" id="csv">CSV出力</button>
       <button class="btn primary" id="recv">＋ 材料入庫</button><button class="btn primary" id="ship">＋ 製品出荷</button><button class="btn" id="other">その他・棚卸調整</button>`
    ) + '<div id="tbl"></div>';
  let t;
  const load = async () => {
    const qs = new URLSearchParams({ item_type: $('#ft').value, from: $('#from').value, to: $('#to').value });
    const rows = await api('transactions?' + qs);
    t = table(
      [
        { key: 'date', label: '日付' },
        { key: 'item_type', label: '区分', fmt: (v) => (v === 'material' ? '材料' : '製品') },
        { key: 'type', label: '種別', fmt: (v) => `<span class="badge ${TX_BADGE[v]}">${TX_LABEL[v]}</span>`, csv: (r) => TX_LABEL[r.type] },
        { key: 'item_code', label: 'コード' },
        { key: 'item_name', label: '名称' },
        { key: 'qty', label: '数量', num: true, fmt: (v, r) => `<span class="${v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${fmt(v, r.item_type === 'material' ? 2 : 0)}</span> ${r.item_type === 'material' ? 'kg' : '個'}` },
        { key: 'unit_cost', label: '単価', num: true, fmt: (v) => (v == null ? '' : yen(v)) },
        { key: 'lot_no', label: 'ロット' },
        { key: 'partner', label: '取引先' },
        { key: 'note', label: '備考' },
        { key: 'act', label: '', sort: false, csv: false, cls: 'actions', fmt: (v, r) => (r.production_id ? '<span class="small muted">生産連動</span>' : `<button class="btn sm danger" data-del="${r.id}">削除</button>`) },
      ],
      rows
    );
    $('#tbl').replaceChildren(t);
  };
  ['ft', 'from', 'to'].forEach((id) => ($('#' + id).onchange = load));
  $('#csv').onclick = () => t.toCSV('入出庫履歴');
  $('#recv').onclick = () => txForm('material', 'receipt');
  $('#ship').onclick = () => txForm('product', 'shipment');
  $('#other').onclick = () => txForm('material', 'adjust', true);
  $('#tbl').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]');
    if (!b || !confirm('この入出庫データを削除しますか？')) return;
    try {
      await api('transactions/' + b.dataset.del, { method: 'DELETE' });
      toast('削除しました');
      load();
    } catch (err) {
      toast(err.message, true);
    }
  });
  await load();
};

async function txForm(itemType, type, free) {
  const [mats, prods, inv] = await Promise.all([api('materials'), api('products'), api('inventory')]);
  const stock = {};
  for (const r of [...inv.materials, ...inv.products]) stock[r.item_type + ':' + r.id] = r.stock;
  const build = (it, ty) => {
    const items = it === 'material' ? mats : prods;
    const unit = it === 'material' ? 'kg' : '個';
    const typeOpts =
      it === 'material'
        ? [{ value: 'receipt', label: '入庫（購入）' }, { value: 'issue', label: '出庫（払出・廃棄）' }, { value: 'adjust', label: '棚卸調整（±）' }]
        : [{ value: 'shipment', label: '出荷' }, { value: 'receipt', label: '入庫（返品・外注品）' }, { value: 'adjust', label: '棚卸調整（±）' }];
    const fields = [
      ...(free
        ? [{ key: 'item_type', label: '品目区分', type: 'select', options: [{ value: 'material', label: '材料' }, { value: 'product', label: '製品' }] }]
        : []),
      { key: 'type', label: '種別', type: 'select', options: typeOpts },
      { key: 'date', label: '日付', type: 'date', req: true, default: today() },
      {
        key: 'item_id', label: it === 'material' ? '材料' : '製品', type: 'select', req: true, placeholder: '選択してください',
        options: items.map((m) => ({ value: m.id, label: `${m.code || m.part_no} ${m.name}（在庫 ${fmt(stock[it + ':' + m.id] || 0, it === 'material' ? 1 : 0)}${unit}）` })),
      },
      { key: 'qty', label: `数量 (${unit})`, type: 'number', req: true, hint: ty === 'adjust' ? '増加はプラス、減少はマイナスで入力' : '' },
      ...(it === 'material' && ty === 'receipt'
        ? [{ key: 'unit_cost', label: '仕入単価 (円/kg)', type: 'number' }, { key: 'update_price', label: '材料マスタ単価を移動平均で更新する', type: 'checkbox', full: true }]
        : []),
      { key: 'lot_no', label: 'ロットNo' },
      { key: 'partner', label: it === 'material' ? '仕入先' : '出荷先' },
      { key: 'note', label: '備考', type: 'textarea', full: true },
    ];
    return fields;
  };
  let fields = build(itemType, type);
  const render = (values) => {
    const root = $('#modalContent');
    root.innerHTML = formHtml(fields, values);
    const onChange = () => {
      const vals = {};
      root.querySelectorAll('[name]').forEach((el) => (vals[el.name] = el.type === 'checkbox' ? el.checked : el.value));
      if (vals.item_type && vals.item_type !== itemType) {
        itemType = vals.item_type;
        vals.type = itemType === 'material' ? 'receipt' : 'shipment';
        vals.item_id = '';
      }
      type = vals.type;
      fields = build(itemType, type);
      render(vals);
    };
    const it = root.querySelector('[name=item_type]');
    if (it) it.onchange = onChange;
    root.querySelector('[name=type]').onchange = onChange;
  };
  const title = free ? '入出庫・棚卸調整' : itemType === 'material' ? '材料入庫' : '製品出荷';
  openModal({
    title,
    html: '',
    actions: [
      { label: 'キャンセル', onClick: () => {} },
      {
        label: '登録',
        cls: 'primary',
        onClick: async () => {
          const data = readForm($('#modalContent'), fields);
          data.item_type = itemType;
          await api('transactions', { method: 'POST', body: data });
          toast('登録しました');
          route();
        },
      },
    ],
  });
  render({ type, item_type: itemType });
}

/* ========== 在庫一覧 ========== */
views.inventory = async () => {
  const inv = await api('inventory');
  main.innerHTML =
    pageHead('在庫一覧', '現在庫・安全在庫・在庫金額', '<button class="btn" id="print">印刷</button>') +
    `<div class="tabs"><button class="active" data-tab="materials">材料在庫</button><button data-tab="products">製品在庫</button></div><div class="toolbar" style="margin-bottom:8px"><button class="btn" id="csv">CSV出力</button></div><div id="tbl"></div>`;
  let t;
  let tab = 'materials';
  const render = () => {
    const rows = inv[tab];
    const isMat = tab === 'materials';
    const d = isMat ? 1 : 0;
    t = table(
      [
        { key: 'code', label: isMat ? '材料コード' : '品番' },
        { key: 'name', label: '名称' },
        ...(isMat ? [] : [{ key: 'customer', label: '得意先' }]),
        { key: 'stock', label: `現在庫(${isMat ? 'kg' : '個'})`, num: true, d },
        { key: 'safety_stock', label: '安全在庫', num: true, d },
        { key: 'ratio', label: '充足率', num: true, value: (r) => (r.safety_stock > 0 ? (r.stock / r.safety_stock) * 100 : null), fmt: (v) => (v == null ? '-' : pct(v, 0)) },
        { key: 'status', label: '状態', value: (r) => (r.alert ? '要補充' : '適正'), fmt: (v, r) => (r.alert ? '<span class="badge bad">▼ 要補充</span>' : '<span class="badge good">● 適正</span>') },
        { key: 'unit_cost', label: isMat ? '単価(円/kg)' : '標準製造原価', num: true, fmt: (v) => yen(v) },
        { key: 'value', label: '在庫金額(円)', num: true },
        { key: 'last_date', label: '最終移動日' },
        { key: 'hist', label: '', sort: false, csv: false, cls: 'actions', fmt: (v, r) => `<button class="btn sm" data-hist="${r.id}">履歴</button>` },
      ],
      rows,
      {
        rowClass: (r) => (r.alert ? 'alert' : ''),
        footer: (data) => {
          const span = isMat ? 7 : 8;
          return `<td colspan="${span}">合計</td><td class="num">${fmt(data.reduce((a, r) => a + r.value, 0))}</td><td colspan="2"></td>`;
        },
      }
    );
    $('#tbl').replaceChildren(t);
  };
  main.querySelectorAll('.tabs button').forEach(
    (b) =>
      (b.onclick = () => {
        tab = b.dataset.tab;
        main.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
        render();
      })
  );
  $('#csv').onclick = () => t.toCSV(tab === 'materials' ? '材料在庫' : '製品在庫');
  $('#print').onclick = () => print();
  $('#tbl').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-hist]');
    if (!b) return;
    const it = tab === 'materials' ? 'material' : 'product';
    const item = inv[tab].find((r) => String(r.id) === b.dataset.hist);
    const rows = (await api(`transactions?item_type=${it}&item_id=${b.dataset.hist}`)).reverse();
    let bal = 0;
    for (const r of rows) r.balance = bal += r.qty;
    rows.reverse();
    const d = it === 'material' ? 2 : 0;
    openModal({
      title: `在庫受払履歴　${item.code} ${item.name}`,
      wide: true,
      html: '<div id="h"></div>',
      actions: [{ label: '閉じる', cls: 'primary', onClick: () => {} }],
      onOpen: (root) =>
        root.querySelector('#h').appendChild(
          table(
            [
              { key: 'date', label: '日付' },
              { key: 'type', label: '種別', fmt: (v) => `<span class="badge ${TX_BADGE[v]}">${TX_LABEL[v]}</span>` },
              { key: 'in', label: '受入', num: true, value: (r) => (r.qty > 0 ? r.qty : null), fmt: (v) => (v == null ? '' : fmt(v, d)) },
              { key: 'out', label: '払出', num: true, value: (r) => (r.qty < 0 ? -r.qty : null), fmt: (v) => (v == null ? '' : fmt(v, d)) },
              { key: 'balance', label: '残高', num: true, d },
              { key: 'lot_no', label: 'ロット' },
              { key: 'partner', label: '取引先' },
              { key: 'note', label: '備考' },
            ],
            rows
          )
        ),
    });
  });
  render();
};

/* ========== 設定 ========== */
views.settings = async () => {
  const s = await api('settings');
  const fields = [
    { key: 'company_name', label: '会社名' },
    { key: 'labor_rate', label: '労務賃率 (円/h)', type: 'number', hint: '直接作業者1人1時間あたりの労務費（法定福利費等を含む）' },
    { key: 'overhead_rate', label: '一般管理販売費率 (%)', type: 'number', hint: '製造原価に対する一般管理費・販売費の配賦率' },
  ];
  main.innerHTML =
    pageHead('設定', '原価計算に使用する共通パラメータ') +
    `<div class="card" style="max-width:720px">${formHtml(fields, s)}<p class="form-error" id="err"></p><div class="toolbar"><button class="btn primary" id="save">保存</button></div></div>
     <div class="card" style="max-width:720px"><h2>データについて</h2><p class="small muted">データはサーバーの SQLite ファイル（data/app.db）に保存されます。バックアップは同ファイルをコピーしてください。</p></div>`;
  $('#save').onclick = async () => {
    try {
      $('#err').textContent = '';
      await api('settings', { method: 'PUT', body: readForm(main, fields) });
      toast('保存しました');
      loadCompany();
    } catch (e) {
      $('#err').textContent = e.message;
    }
  };
};

async function loadCompany() {
  try {
    const s = await api('settings');
    if (s.company_name) {
      $('#companyName').textContent = s.company_name;
      document.title = `成形原価・在庫管理 | ${s.company_name}`;
    }
  } catch {
    /* ignore */
  }
}

loadCompany();
route();
