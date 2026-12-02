const { Modal, Setting, Notice, setIcon } = require('obsidian');
const { fieldById, optionById, displayValue, uid } = require('./model');
const { dayString, isDateField } = require('./conditions');

const PALETTE = ['#2b8cff', '#27c26c', '#9b6bff', '#38bdf8', '#f59e0b', '#f43f5e'];
const SVG_NS = 'http://www.w3.org/2000/svg';

const COLS = 12;
const GAP = 16;
const ROW_UNIT = 24;
const ROW_STEP = ROW_UNIT + GAP;
const MIN_W = 3;
const MAX_W = 12;
const MIN_H = 6;
const MAX_H = 24;

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  if (text !== null) el.textContent = String(text);
  return el;
}

/* ---------- 12-Column Grid Layout Engine ---------- */

function collides(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function clampItem(item, cols = COLS) {
  const minW = Math.min(MIN_W, cols);
  const w = clamp(Math.round(Number(item.w) || 4), minW, cols);
  const h = clamp(Math.round(Number(item.h) || 8), MIN_H, MAX_H);
  const x = clamp(Math.round(Number(item.x) || 0), 0, cols - w);
  const y = Math.max(0, Math.round(Number(item.y) || 0));
  return { id: item.id, x, y, w, h };
}

function resolveLayout(items, activeId = null, cols = COLS, compactActive = false) {
  const list = items.map(it => clampItem(it, cols));
  const byId = new Map(list.map(it => [it.id, it]));
  const active = activeId ? byId.get(activeId) : null;

  // Resolve collisions iteratively while keeping active item at its target position
  const others = list.filter(it => it !== active).sort((a, b) => a.y - b.y || a.x - b.x);
  const settled = active ? [active] : [];

  for (const item of others) {
    let moved = true;
    while (moved) {
      moved = false;
      for (const fixed of settled) {
        if (collides(item, fixed)) {
          item.y = fixed.y + fixed.h;
          moved = true;
        }
      }
    }
    settled.push(item);
  }

  // Compact items upward without creating collisions (only when requested)
  const sorted = settled.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  if (compactActive || active) {
    for (const item of sorted) {
      if (item === active && !compactActive) continue;
      while (item.y > 0) {
        const candidate = { ...item, y: item.y - 1 };
        const blocked = sorted.some(other => other !== item && collides(candidate, other));
        if (blocked) break;
        item.y -= 1;
      }
    }
  }

  // Final pass to guarantee 0 collisions even if active was kept in place
  if (active && !compactActive) {
    for (const item of sorted) {
      if (item === active) continue;
      while (collides(item, active)) item.y = active.y + active.h;
    }
    let changed = true;
    while (changed) {
      changed = false;
      const ordered = sorted.filter(i => i !== active).sort((a, b) => a.y - b.y || a.x - b.x);
      for (let i = 0; i < ordered.length; i++) {
        for (let j = i + 1; j < ordered.length; j++) {
          if (collides(ordered[i], ordered[j])) {
            ordered[j].y = ordered[i].y + ordered[i].h;
            changed = true;
          }
        }
      }
    }
  }

  return list;
}

function normalizeDashboardLayout(charts) {
  const hasAny = charts.some(c => c.layout && Number.isFinite(c.layout.w));
  const raw = [];
  if (!hasAny && charts.length === 5) {
    // Default 3 + 2 arrangement matching the Feishu overview layout
    const presets = [
      { x: 0, y: 0, w: 4, h: 8 },
      { x: 4, y: 0, w: 4, h: 8 },
      { x: 8, y: 0, w: 4, h: 8 },
      { x: 0, y: 8, w: 6, h: 8 },
      { x: 6, y: 8, w: 6, h: 8 },
    ];
    charts.forEach((c, i) => raw.push({ id: c.id, ...presets[i] }));
  } else {
    let cursorX = 0, cursorY = 0, rowMaxH = 0;
    for (const c of charts) {
      if (c.layout && Number.isFinite(c.layout.w) && Number.isFinite(c.layout.h)) {
        raw.push({ id: c.id, x: c.layout.x ?? 0, y: c.layout.y ?? 0, w: c.layout.w, h: c.layout.h });
      } else {
        const w = 6, h = 8;
        if (cursorX + w > COLS) { cursorX = 0; cursorY += rowMaxH || h; rowMaxH = 0; }
        raw.push({ id: c.id, x: cursorX, y: cursorY, w, h });
        cursorX += w;
        rowMaxH = Math.max(rowMaxH, h);
      }
    }
  }
  return resolveLayout(raw, null, COLS, !hasAny);
}

function effectiveLayout(baseItems, containerWidth) {
  if (containerWidth >= 840) {
    return { cols: 12, interactive: true, items: resolveLayout(baseItems, null, 12, false) };
  }
  if (containerWidth >= 560) {
    const mapped = baseItems.map(it => {
      const w = clamp(Math.round(it.w / 2), 3, 6);
      const x = clamp(Math.floor(it.x / 2), 0, 6 - w);
      return { id: it.id, x, y: it.y, w, h: it.h };
    });
    return { cols: 6, interactive: false, items: resolveLayout(mapped, null, 6, true) };
  }
  const ordered = baseItems.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  let y = 0;
  const stacked = ordered.map(it => {
    const out = { id: it.id, x: 0, y, w: 1, h: it.h };
    y += it.h;
    return out;
  });
  return { cols: 1, interactive: false, items: stacked };
}

function itemRectPx(item, cols, containerWidth) {
  const colW = (containerWidth - GAP * (cols - 1)) / cols;
  const left = item.x * (colW + GAP);
  const top = item.y * ROW_STEP;
  const width = item.w * colW + (item.w - 1) * GAP;
  const height = item.h * ROW_UNIT + (item.h - 1) * GAP;
  return { left, top, width, height, colW };
}

/* ---------- Data Aggregation ---------- */

function isChildRow(table, row) {
  if (row.parentId) return true;
  const linkField = table.fields.find(f => f.type === 'link');
  if (!linkField) return false;
  const val = row.values?.[linkField.id];
  return Array.isArray(val) ? val.length > 0 : Boolean(val);
}

function matchFilter(table, row, filter) {
  if (!filter || !filter.field) return true;
  const field = fieldById(table, filter.field);
  if (!field) return false;
  const raw = row.values?.[field.id];
  const expected = String(filter.value ?? '').trim();
  if (!expected) return true;
  if (field.type === 'singleSelect') {
    const opt = optionById(field, raw);
    return raw === expected || opt?.name === expected;
  }
  if (field.type === 'multiSelect') {
    const arr = Array.isArray(raw) ? raw : [];
    return arr.some(id => id === expected || optionById(field, id)?.name === expected);
  }
  return String(raw ?? '').trim() === expected;
}

function filterRows(table, chart) {
  return (table.rows || []).filter(row => {
    const child = isChildRow(table, row);
    if (chart.rowScope === 'parent' && child) return false;
    if (chart.rowScope === 'child' && !child) return false;
    for (const f of chart.filters || []) {
      if (!matchFilter(table, row, f)) return false;
    }
    return true;
  });
}

function numericValue(table, row, chart) {
  const raw = row.values?.[chart.valueField];
  if (raw !== '' && raw !== null && raw !== undefined) {
    const n = Number(String(raw).replace(/%$/, ''));
    if (Number.isFinite(n)) return String(raw).endsWith('%') ? n / 100 : n;
  }
  if (chart.fallbackRatio?.numerator && chart.fallbackRatio?.denominator) {
    const num = Number(row.values?.[chart.fallbackRatio.numerator]);
    const den = Number(row.values?.[chart.fallbackRatio.denominator]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
  }
  return null;
}

function formatMetric(value, format = 'number', precision = 2) {
  if (!Number.isFinite(value)) return '';
  if (format === 'percent') return `${(value * 100).toFixed(precision)}%`;
  return Number.isInteger(value) ? String(value) : value.toFixed(Math.min(precision, 2)).replace(/\.?0+$/, '');
}

function computeLineChart(table, chart) {
  const xField = fieldById(table, chart.xField);
  const seriesField = chart.seriesField ? fieldById(table, chart.seriesField) : null;
  if (!xField) return { xLabels: [], series: [], yMin: 0, yMax: 1 };

  const rows = filterRows(table, chart);
  const xSet = new Set();
  const buckets = new Map();

  for (const row of rows) {
    const rawX = row.values?.[xField.id];
    const xLabel = isDateField(xField) ? dayString(rawX, xField.timezone || 'Asia/Shanghai') : displayValue(xField, rawX).trim();
    if (!xLabel) continue;
    const val = numericValue(table, row, chart);
    if (val === null) continue;
    const seriesName = seriesField ? (displayValue(seriesField, row.values?.[seriesField.id]).trim() || '未分类') : (chart.seriesLabel || chart.title || '数值');
    if (chart.seriesAllow?.length && !chart.seriesAllow.includes(seriesName)) continue;

    xSet.add(xLabel);
    if (!buckets.has(seriesName)) buckets.set(seriesName, new Map());
    const sMap = buckets.get(seriesName);
    const cell = sMap.get(xLabel) || { sum: 0, count: 0 };
    cell.sum += val;
    cell.count += 1;
    sMap.set(xLabel, cell);
  }

  const xLabels = [...xSet].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  const order = chart.seriesOrder || [];
  const seriesNames = [...buckets.keys()].sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    return a.localeCompare(b, 'zh-CN', { numeric: true });
  });

  let dataMin = Infinity, dataMax = -Infinity;
  const series = seriesNames.map((name, idx) => {
    const sMap = buckets.get(name);
    const points = [];
    xLabels.forEach((xLabel, xIndex) => {
      const cell = sMap.get(xLabel);
      if (!cell) return;
      const value = cell.sum / cell.count;
      if (value < dataMin) dataMin = value;
      if (value > dataMax) dataMax = value;
      points.push({ xIndex, xLabel, value, count: cell.count });
    });
    return { name, color: PALETTE[idx % PALETTE.length], points };
  });

  let yMin = chart.yMin ?? (chart.format === 'percent' ? 0 : Math.floor(Math.min(dataMin, 0)));
  let yMax = chart.yMax ?? (chart.format === 'percent' ? 1 : Math.ceil(Math.max(dataMax, 1)));
  if (yMin >= yMax) { yMin = 0; yMax = chart.format === 'percent' ? 1 : 10; }

  return { xLabels, series, yMin, yMax };
}

function computeBarChart(table, chart) {
  const catField = fieldById(table, chart.categoryField);
  if (!catField) return { items: [] };

  const rows = filterRows(table, chart);
  const buckets = new Map();

  for (const row of rows) {
    const val = numericValue(table, row, chart);
    if (val === null) continue;
    const rawCat = row.values?.[catField.id];
    let labels = [];
    if (catField.type === 'multiSelect') {
      const arr = Array.isArray(rawCat) ? rawCat : [];
      labels = arr.map(id => optionById(catField, id)?.name || String(id)).filter(Boolean);
    } else if (catField.type === 'singleSelect') {
      const name = optionById(catField, rawCat)?.name || String(rawCat || '');
      if (name) labels = [name];
    } else {
      const txt = displayValue(catField, rawCat).trim();
      if (txt) labels = [txt];
    }
    for (const label of new Set(labels)) {
      const cell = buckets.get(label) || { sum: 0, count: 0 };
      cell.sum += val;
      cell.count += 1;
      buckets.set(label, cell);
    }
  }

  const items = [...buckets.entries()].map(([label, cell]) => ({
    label,
    value: cell.sum / cell.count,
    count: cell.count,
  }));

  if (chart.sortBy === 'valueDesc') items.sort((a, b) => b.value - a.value);
  else if (chart.sortBy === 'labelAsc') items.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  else items.sort((a, b) => a.value - b.value);

  return { items };
}

/* ---------- 1:1 Responsive SVG Chart Renderers ---------- */

function showTooltip(tooltip, card, event, htmlLines) {
  if (card.classList.contains('is-dragging') || card.classList.contains('is-resizing')) return;
  tooltip.empty();
  for (const line of htmlLines) tooltip.createDiv({ text: line });
  tooltip.hidden = false;
  const rect = card.getBoundingClientRect();
  const x = Math.min(rect.width - tooltip.offsetWidth - 8, Math.max(8, event.clientX - rect.left + 12));
  const y = Math.max(8, event.clientY - rect.top - tooltip.offsetHeight - 8);
  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${y}px`;
}

function attachResponsiveDraw(canvas, draw) {
  let timer = 0;
  let lastW = 0, lastH = 0;
  const run = (force = false) => {
    timer = 0;
    if (!canvas.isConnected) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(180, Math.round(rect.width || 360));
    const h = Math.max(120, Math.round(rect.height || 200));
    if (!force && w === lastW && h === lastH) return;
    lastW = w; lastH = h;
    draw(w, h);
  };
  const schedule = () => {
    if (timer) return;
    timer = window.setTimeout(() => run(false), 16);
  };
  const ro = new ResizeObserver(() => {
    if (!canvas.isConnected) { ro.disconnect(); return; }
    schedule();
  });
  ro.observe(canvas);
  schedule();
  return () => run(true);
}

function renderLineChart(card, chart, data) {
  if (!data.xLabels.length || !data.series.length) {
    card.createDiv({ cls: 'fe-base-chart-empty', text: '暂无可统计数据' });
    return;
  }
  const hidden = new Set();
  const legend = card.createDiv({ cls: 'fe-base-chart-legend' });
  const body = card.createDiv({ cls: 'fe-base-chart-canvas' });
  const tooltip = card.createDiv({ cls: 'fe-base-chart-tooltip' });
  tooltip.hidden = true;

  const paint = (W, H) => {
    body.empty();
    const padL = chart.format === 'percent' ? 46 : 32, padR = 14, padT = 16, padB = H < 180 ? 40 : 52;
    const plotW = Math.max(80, W - padL - padR), plotH = Math.max(60, H - padT - padB);
    const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'fe-base-chart-svg' });

    const ticks = Math.max(2, Math.min(chart.yTicks || 5, Math.floor(plotH / 30)));
    for (let i = 0; i <= ticks; i++) {
      const ratio = i / ticks;
      const val = data.yMin + (data.yMax - data.yMin) * ratio;
      const y = padT + plotH * (1 - ratio);
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: 'fe-base-chart-gridline' }));
      svg.appendChild(svgEl('text', { x: padL - 6, y: y + 3, 'text-anchor': 'end', class: 'fe-base-chart-axis' }, formatMetric(val, chart.format, chart.format === 'percent' ? 0 : 1)));
    }

    const xCount = data.xLabels.length;
    const xPos = i => xCount <= 1 ? padL + plotW / 2 : padL + (i / (xCount - 1)) * plotW;
    const yPos = v => {
      const clamped = Math.max(data.yMin, Math.min(data.yMax, v));
      return padT + plotH * (1 - (clamped - data.yMin) / (data.yMax - data.yMin));
    };

    const maxXLabels = Math.max(3, Math.floor(plotW / 46));
    const step = Math.max(1, Math.ceil(xCount / maxXLabels));
    data.xLabels.forEach((label, i) => {
      if (i % step !== 0 && i !== xCount - 1) return;
      const x = xPos(i);
      const shortLabel = plotW < 280 ? label.slice(5) : label;
      svg.appendChild(svgEl('text', {
        x, y: padT + plotH + 12,
        'text-anchor': 'end',
        transform: `rotate(-36 ${x} ${padT + plotH + 12})`,
        class: 'fe-base-chart-axis',
      }, shortLabel));
    });

    const visibleSeries = data.series.filter(s => !hidden.has(s.name));
    const showPointLabels = visibleSeries.length <= 2 && (plotW / Math.max(1, xCount)) >= 22;

    for (const s of visibleSeries) {
      if (!s.points.length) continue;
      const d = s.points.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xPos(p.xIndex).toFixed(1)},${yPos(p.value).toFixed(1)}`).join(' ');
      svg.appendChild(svgEl('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      for (const p of s.points) {
        const cx = xPos(p.xIndex), cy = yPos(p.value);
        const dot = svgEl('circle', { cx, cy, r: 3.5, fill: s.color, class: 'fe-base-chart-point' });
        const tip = [p.xLabel, `${s.name}：${formatMetric(p.value, chart.format, chart.format === 'percent' ? 2 : 1)}（${p.count} 条）`];
        dot.addEventListener('pointerenter', event => showTooltip(tooltip, card, event, tip));
        dot.addEventListener('pointermove', event => showTooltip(tooltip, card, event, tip));
        dot.addEventListener('pointerleave', () => { tooltip.hidden = true; });
        svg.appendChild(dot);
        if (showPointLabels) {
          svg.appendChild(svgEl('text', {
            x: cx, y: cy - 7, 'text-anchor': 'middle', fill: s.color, class: 'fe-base-chart-label',
          }, formatMetric(p.value, chart.format, chart.format === 'percent' ? 0 : 1)));
        }
      }
    }
    body.appendChild(svg);
  };

  const redraw = attachResponsiveDraw(body, paint);

  for (const s of data.series) {
    const pill = legend.createEl('button', { cls: 'fe-base-chart-legend-item clickable-icon', attr: { type: 'button' } });
    const dot = pill.createSpan({ cls: 'fe-base-chart-legend-dot' });
    dot.style.backgroundColor = s.color;
    pill.createSpan({ text: s.name });
    pill.addEventListener('click', () => {
      if (hidden.has(s.name)) hidden.delete(s.name); else hidden.add(s.name);
      pill.classList.toggle('is-muted', hidden.has(s.name));
      redraw();
    });
  }
}

function renderBarChart(card, chart, data) {
  if (!data.items.length) {
    card.createDiv({ cls: 'fe-base-chart-empty', text: '暂无可统计数据' });
    return;
  }
  const legend = card.createDiv({ cls: 'fe-base-chart-legend' });
  const pill = legend.createSpan({ cls: 'fe-base-chart-legend-item' });
  const dot = pill.createSpan({ cls: 'fe-base-chart-legend-dot' });
  dot.style.backgroundColor = PALETTE[0];
  pill.createSpan({ text: chart.seriesLabel || '平均正确率' });

  const body = card.createDiv({ cls: 'fe-base-chart-canvas' });
  const tooltip = card.createDiv({ cls: 'fe-base-chart-tooltip' });
  tooltip.hidden = true;

  const paint = (W, H) => {
    body.empty();
    const padL = 52, padR = 20, padT = 8, padB = 26;
    const plotW = Math.max(80, W - padL - padR);
    const plotH = Math.max(80, H - padT - padB);
    const maxVal = chart.format === 'percent' ? 1 : Math.max(1, ...data.items.map(i => i.value));
    const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'fe-base-chart-svg' });

    const ticks = Math.max(2, Math.min(5, Math.floor(plotW / 60)));
    for (let i = 0; i <= ticks; i++) {
      const ratio = i / ticks;
      const x = padL + plotW * ratio;
      svg.appendChild(svgEl('line', { x1: x, y1: padT, x2: x, y2: padT + plotH, class: 'fe-base-chart-gridline' }));
      svg.appendChild(svgEl('text', { x, y: padT + plotH + 16, 'text-anchor': 'middle', class: 'fe-base-chart-axis' }, formatMetric(maxVal * ratio, chart.format, 0)));
    }

    const slotH = plotH / data.items.length;
    const barH = clamp(Math.round(slotH * 0.58), 12, 28);
    data.items.forEach((item, idx) => {
      const cy = padT + idx * slotH + slotH / 2;
      const barW = Math.max(2, (Math.min(item.value, maxVal) / maxVal) * plotW);
      svg.appendChild(svgEl('text', { x: padL - 8, y: cy + 4, 'text-anchor': 'end', class: 'fe-base-chart-axis' }, item.label));
      const rect = svgEl('rect', { x: padL, y: cy - barH / 2, width: barW, height: barH, rx: 3, fill: PALETTE[0], class: 'fe-base-chart-bar' });
      const lines = [item.label, `${chart.seriesLabel || '均值'}：${formatMetric(item.value, chart.format, 2)}（${item.count} 条）`];
      rect.addEventListener('pointerenter', event => showTooltip(tooltip, card, event, lines));
      rect.addEventListener('pointermove', event => showTooltip(tooltip, card, event, lines));
      rect.addEventListener('pointerleave', () => { tooltip.hidden = true; });
      svg.appendChild(rect);

      const valText = formatMetric(item.value, chart.format, 2);
      const inside = barW >= 54;
      svg.appendChild(svgEl('text', {
        x: inside ? padL + barW - 6 : padL + barW + 6,
        y: cy + 4,
        'text-anchor': inside ? 'end' : 'start',
        class: inside ? 'fe-base-chart-bar-label is-inside' : 'fe-base-chart-bar-label',
      }, valText));
    });

    body.appendChild(svg);
  };

  attachResponsiveDraw(body, paint);
}

/* ---------- Chart Editor Modal ---------- */

class ChartModal extends Modal {
  constructor(app, base, chart, onSave) {
    super(app);
    this.base = base;
    this.onSave = onSave;
    const defaultTable = base.tables[0];
    this.value = JSON.parse(JSON.stringify(chart || {
      id: uid('chart'),
      title: '新图表',
      type: 'line',
      tableId: defaultTable?.id || '',
      rowScope: 'all',
      xField: defaultTable?.fields?.[0]?.id || '',
      categoryField: defaultTable?.fields?.[0]?.id || '',
      seriesField: '',
      valueField: defaultTable?.fields?.find(f => f.type === 'number')?.id || defaultTable?.fields?.[0]?.id || '',
      format: 'number',
      filters: [],
    }));
  }
  onOpen() {
    this.setTitle('图表配置');
    const v = this.value;
    const details = this.contentEl.createDiv();
    const renderFields = () => {
      details.empty();
      const table = this.base.tables.find(t => t.id === v.tableId) || this.base.tables[0];
      if (!table) return;
      v.tableId = table.id;
      const addFieldSelect = (name, key, allowEmpty = false) => {
        new Setting(details).setName(name).addDropdown(dd => {
          if (allowEmpty) dd.addOption('', '不分组');
          for (const f of table.fields) dd.addOption(f.id, f.name);
          dd.setValue(v[key] || '').onChange(next => { v[key] = next; });
        });
      };
      new Setting(details).setName('记录范围').addDropdown(dd => {
        dd.addOption('all', '全部记录').addOption('parent', '仅父记录').addOption('child', '仅子记录')
          .setValue(v.rowScope || 'all').onChange(next => { v.rowScope = next; });
      });
      if (v.type === 'line') {
        addFieldSelect('X 轴字段', 'xField');
        addFieldSelect('系列分组字段', 'seriesField', true);
      } else {
        addFieldSelect('分类字段（Y 轴）', 'categoryField');
      }
      addFieldSelect('数值字段', 'valueField');
      new Setting(details).setName('数值格式').addDropdown(dd => {
        dd.addOption('number', '数字').addOption('percent', '百分比')
          .setValue(v.format || 'number').onChange(next => { v.format = next; });
      });
      const firstFilter = (v.filters && v.filters[0]) || { field: '', value: '' };
      new Setting(details).setName('筛选字段（可选）').addDropdown(dd => {
        dd.addOption('', '不筛选');
        for (const f of table.fields) dd.addOption(f.id, f.name);
        dd.setValue(firstFilter.field || '').onChange(next => {
          firstFilter.field = next;
          v.filters = firstFilter.field ? [firstFilter] : [];
        });
      });
      new Setting(details).setName('筛选值（可选）').addText(text => {
        text.setPlaceholder('例如：Listening').setValue(firstFilter.value || '').onChange(next => {
          firstFilter.value = next.trim();
          v.filters = firstFilter.field && firstFilter.value ? [firstFilter] : [];
        });
      });
    };

    new Setting(this.contentEl).setName('图表标题').addText(text => text.setValue(v.title || '').onChange(next => { v.title = next; }));
    new Setting(this.contentEl).setName('数据源表').addDropdown(dd => {
      for (const t of this.base.tables) dd.addOption(t.id, t.name);
      dd.setValue(v.tableId).onChange(next => { v.tableId = next; renderFields(); });
    });
    new Setting(this.contentEl).setName('图表类型').addDropdown(dd => {
      dd.addOption('line', '折线图').addOption('bar', '水平柱状图')
        .setValue(v.type || 'line').onChange(next => { v.type = next; renderFields(); });
    });
    this.contentEl.appendChild(details);
    renderFields();

    new Setting(this.contentEl)
      .addButton(btn => btn.setButtonText('取消').onClick(() => this.close()))
      .addButton(btn => btn.setButtonText('保存').setCta().onClick(() => {
        if (!v.title?.trim()) { new Notice('请输入图表标题。'); return; }
        v.title = v.title.trim();
        this.onSave(v);
        this.close();
      }));
  }
  onClose() { this.contentEl.empty(); }
}

/* ---------- Interactive Dashboard Surface ---------- */

function renderDashboard(surface, host, dashboard) {
  const toolbar = host.createDiv({ cls: 'fe-base-toolbar fe-base-dashboard-toolbar' });
  toolbar.createSpan({ cls: 'fe-base-dashboard-title', text: dashboard.name });
  const addBtn = toolbar.createEl('button', { cls: 'fe-base-tool-button clickable-icon', attr: { type: 'button' } });
  setIcon(addBtn, 'plus');
  addBtn.appendText('添加图表');
  addBtn.addEventListener('click', () => {
    new ChartModal(surface.app, surface.base, null, next => {
      surface.mutate(() => {
        dashboard.charts ||= [];
        const current = normalizeDashboardLayout(dashboard.charts);
        const maxBottom = current.reduce((m, it) => Math.max(m, it.y + it.h), 0);
        next.layout = { x: 0, y: maxBottom, w: 6, h: 8 };
        dashboard.charts.push(next);
      });
    }).open();
  });

  const body = host.createDiv({ cls: 'fe-base-body fe-base-dashboard-body' });
  const charts = dashboard.charts || [];
  if (!charts.length) {
    body.createDiv({ cls: 'fe-base-empty', text: '此仪表盘还没有图表，点击「添加图表」开始。' });
    return;
  }

  let baseItems = normalizeDashboardLayout(charts);
  const grid = body.createDiv({ cls: 'fe-base-dashboard-canvas' });
  const placeholder = grid.createDiv({ cls: 'fe-base-layout-placeholder' });
  placeholder.hidden = true;
  const badge = grid.createDiv({ cls: 'fe-base-layout-badge' });
  badge.hidden = true;

  const cardsById = new Map();
  let modeCols = 12;
  let interactive = true;
  let canvasWidth = Math.max(320, grid.clientWidth || body.clientWidth - 32 || 960);
  let activeInteraction = false;

  const applyPositions = (items, cols, width, skipId = null) => {
    let maxBottom = 0;
    for (const it of items) {
      const rect = itemRectPx(it, cols, width);
      maxBottom = Math.max(maxBottom, rect.top + rect.height);
      const card = cardsById.get(it.id);
      if (!card || it.id === skipId) continue;
      card.style.left = `${rect.left}px`;
      card.style.top = `${rect.top}px`;
      card.style.width = `${rect.width}px`;
      card.style.height = `${rect.height}px`;
      card.dataset.gridX = String(it.x);
      card.dataset.gridY = String(it.y);
      card.dataset.gridW = String(it.w);
      card.dataset.gridH = String(it.h);
    }
    grid.style.height = `${Math.max(260, maxBottom + GAP)}px`;
  };

  const syncResponsive = () => {
    if (!grid.isConnected || activeInteraction) return;
    const nextWidth = Math.max(280, Math.round(grid.clientWidth || body.clientWidth - 32 || 960));
    canvasWidth = nextWidth;
    const eff = effectiveLayout(baseItems, canvasWidth);
    modeCols = eff.cols;
    interactive = eff.interactive;
    grid.classList.toggle('is-interactive', interactive);
    grid.classList.toggle('is-compact-mode', !interactive);
    applyPositions(eff.items, modeCols, canvasWidth);
  };

  const commitLayout = resolved => {
    baseItems = resolved;
    const map = new Map(resolved.map(it => [it.id, { x: it.x, y: it.y, w: it.w, h: it.h }]));
    surface.mutate(() => {
      for (const c of dashboard.charts || []) {
        const next = map.get(c.id);
        if (next) c.layout = next;
      }
    }, false);
    surface.scheduleSave();
  };

  const startDrag = (chart, card, event) => {
    if (!interactive || event.button !== 0 || event.target.closest('button')) return;
    const startX = event.clientX, startY = event.clientY;
    const orig = baseItems.find(it => it.id === chart.id);
    if (!orig) return;
    const origRect = itemRectPx(orig, 12, canvasWidth);
    let dragging = false;
    let preview = baseItems;
    let targetItem = { ...orig };

    const onMove = ev => {
      const dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (!dragging) {
        if (Math.hypot(dx, dy) < 4) return;
        dragging = true;
        activeInteraction = true;
        card.classList.add('is-dragging');
        grid.classList.add('is-layout-active');
        for (const t of grid.querySelectorAll('.fe-base-chart-tooltip')) t.hidden = true;
        placeholder.hidden = false;
        badge.hidden = false;
      }
      ev.preventDefault();
      const freeLeft = clamp(origRect.left + dx, 0, Math.max(0, canvasWidth - origRect.width));
      const freeTop = Math.max(0, origRect.top + dy);
      card.style.left = `${freeLeft}px`;
      card.style.top = `${freeTop}px`;

      const stepX = origRect.colW + GAP;
      const snapX = clamp(Math.round(freeLeft / stepX), 0, COLS - orig.w);
      const maxOtherBottom = baseItems.filter(it => it.id !== chart.id).reduce((m, it) => Math.max(m, it.y + it.h), 0);
      const snapY = clamp(Math.round(freeTop / ROW_STEP), 0, maxOtherBottom);
      targetItem = { ...orig, x: snapX, y: snapY };
      const draft = baseItems.map(it => it.id === chart.id ? { ...targetItem } : { ...it });
      preview = resolveLayout(draft, chart.id, 12, false);
      const settledActive = preview.find(it => it.id === chart.id) || targetItem;
      const pRect = itemRectPx(settledActive, 12, canvasWidth);
      placeholder.style.left = `${pRect.left}px`;
      placeholder.style.top = `${pRect.top}px`;
      placeholder.style.width = `${pRect.width}px`;
      placeholder.style.height = `${pRect.height}px`;
      badge.textContent = `第 ${settledActive.x + 1} 列 · 第 ${settledActive.y + 1} 行 · ${settledActive.w}/12 列`;
      badge.style.left = `${Math.min(canvasWidth - 180, pRect.left + 8)}px`;
      badge.style.top = `${Math.max(4, pRect.top + 8)}px`;
      applyPositions(preview, 12, canvasWidth, chart.id);
    };

    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (!dragging) return;
      activeInteraction = false;
      card.classList.remove('is-dragging');
      grid.classList.remove('is-layout-active');
      placeholder.hidden = true;
      badge.hidden = true;
      const settled = resolveLayout(preview, chart.id, 12, false);
      applyPositions(settled, 12, canvasWidth);
      commitLayout(settled);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const startResize = (chart, card, dir, event) => {
    if (!interactive || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX, startY = event.clientY;
    const orig = baseItems.find(it => it.id === chart.id);
    if (!orig) return;
    const origRect = itemRectPx(orig, 12, canvasWidth);
    activeInteraction = true;
    card.classList.add('is-resizing');
    grid.classList.add('is-layout-active');
    for (const t of grid.querySelectorAll('.fe-base-chart-tooltip')) t.hidden = true;
    placeholder.hidden = false;
    badge.hidden = false;

    let preview = baseItems;
    const stepX = origRect.colW + GAP;

    const update = (dx, dy) => {
      const nextW = dir.includes('e')
        ? clamp(Math.round((origRect.width + dx + GAP) / stepX), MIN_W, COLS - orig.x)
        : orig.w;
      const nextH = dir.includes('s')
        ? clamp(Math.round((origRect.height + dy + GAP) / ROW_STEP), MIN_H, MAX_H)
        : orig.h;
      const target = { ...orig, w: nextW, h: nextH };
      const draft = baseItems.map(it => it.id === chart.id ? { ...target } : { ...it });
      preview = resolveLayout(draft, chart.id, 12, false);
      const settledActive = preview.find(it => it.id === chart.id) || target;
      const pRect = itemRectPx(settledActive, 12, canvasWidth);
      placeholder.style.left = `${pRect.left}px`;
      placeholder.style.top = `${pRect.top}px`;
      placeholder.style.width = `${pRect.width}px`;
      placeholder.style.height = `${pRect.height}px`;
      card.style.width = `${pRect.width}px`;
      card.style.height = `${pRect.height}px`;
      badge.textContent = `${settledActive.w}/12 列 × ${Math.round(pRect.height)}px`;
      badge.style.left = `${Math.min(canvasWidth - 150, pRect.left + 8)}px`;
      badge.style.top = `${Math.max(4, pRect.top + 8)}px`;
      applyPositions(preview, 12, canvasWidth, chart.id);
    };

    update(0, 0);

    const onMove = ev => {
      ev.preventDefault();
      update(ev.clientX - startX, ev.clientY - startY);
    };

    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      activeInteraction = false;
      card.classList.remove('is-resizing');
      grid.classList.remove('is-layout-active');
      placeholder.hidden = true;
      badge.hidden = true;
      const compacted = resolveLayout(preview, chart.id, 12, true);
      applyPositions(compacted, 12, canvasWidth);
      commitLayout(compacted);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  for (const chart of charts) {
    const card = grid.createDiv({ cls: `fe-base-chart-card is-${chart.type || 'line'}` });
    card.dataset.chartId = chart.id;
    cardsById.set(chart.id, card);

    const header = card.createDiv({ cls: 'fe-base-chart-header', attr: { title: '拖动标题栏调整位置' } });
    header.createDiv({ cls: 'fe-base-chart-title', text: chart.title || '未命名图表' });
    header.addEventListener('pointerdown', event => startDrag(chart, card, event));

    const actions = header.createDiv({ cls: 'fe-base-chart-actions' });
    const editBtn = actions.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '编辑图表', title: '编辑图表' } });
    setIcon(editBtn, 'pencil');
    editBtn.addEventListener('click', () => {
      new ChartModal(surface.app, surface.base, chart, next => {
        surface.mutate(() => {
          const idx = dashboard.charts.indexOf(chart);
          if (idx >= 0) dashboard.charts[idx] = next;
        });
      }).open();
    });
    const delBtn = actions.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '删除图表', title: '删除图表' } });
    setIcon(delBtn, 'trash-2');
    delBtn.addEventListener('click', () => {
      surface.mutate(() => { dashboard.charts = dashboard.charts.filter(c => c.id !== chart.id); });
    });

    const table = surface.base?.tables?.find(t => t.id === chart.tableId);
    if (!table) {
      card.createDiv({ cls: 'fe-base-chart-empty', text: '数据源表不存在' });
    } else if (chart.type === 'bar') {
      renderBarChart(card, chart, computeBarChart(table, chart));
    } else {
      renderLineChart(card, chart, computeLineChart(table, chart));
    }

    for (const [dir, label] of [['e', '调整图表宽度'], ['s', '调整图表高度'], ['se', '调整图表宽高']]) {
      const handle = card.createDiv({ cls: `fe-base-chart-resizer is-${dir}`, attr: { role: 'separator', 'aria-label': label, title: label } });
      handle.addEventListener('pointerdown', event => startResize(chart, card, dir, event));
    }
  }

  const gridObserver = new ResizeObserver(() => {
    if (!grid.isConnected) { gridObserver.disconnect(); return; }
    syncResponsive();
  });
  gridObserver.observe(grid);
  syncResponsive();
}

module.exports = {
  renderDashboard,
  computeLineChart,
  computeBarChart,
  formatMetric,
  normalizeDashboardLayout,
  resolveLayout,
  effectiveLayout,
  itemRectPx,
  collides,
};
