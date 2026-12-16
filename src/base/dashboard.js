const { Modal, Setting, Notice, setIcon } = require('obsidian');
const { fieldById, optionById, displayValue, uid } = require('./model');
const { dayString, isDateField } = require('./conditions');

const PALETTE = [
  '#3B72B0',
  '#D97724',
  '#2E8B7D',
  '#C94A4A',
  '#7C5CB8',
  '#B5891C',
  '#5B9A4A',
  '#C86B98',
  '#8D6249',
  '#6B7280',
];
const SVG_NS = 'http://www.w3.org/2000/svg';

const COLS = 12;
const MIN_BIN_FILL = 0.5;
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

function bucketLabel(rawX, xField, bucket) {
  const day = dayString(rawX, xField.timezone || 'Asia/Shanghai');
  if (bucket !== 'week' && bucket !== 'month') return day;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  if (bucket === 'month') return `${m[1]}-${m[2]}`;
  const start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const end = new Date(start.getTime());
  end.setUTCDate(end.getUTCDate() + 6);
  const fmt = d => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${fmt(start)}–${fmt(end)}`;
}

function shouldSplitSeries(chart, seriesName) {
  const spec = chart.seriesParent;
  if (!spec) return false;
  if (spec === true || spec === '*') return true;
  const list = Array.isArray(spec) ? spec : String(spec).split(',').map(s => s.trim()).filter(Boolean);
  return list.includes(seriesName);
}

function parentRow(table, row) {
  const linkField = table.fields.find(f => f.type === 'link');
  if (!linkField) return null;
  const parentId = Array.isArray(row.values?.[linkField.id]) ? row.values[linkField.id][0] : row.values?.[linkField.id];
  if (!parentId) return null;
  return (table.rows || []).find(r => r.id === parentId) || null;
}

function isGrandchildRow(table, row) {
  const linkField = table.fields.find(f => f.type === 'link');
  if (!linkField) return false;
  const parentId = Array.isArray(row.values?.[linkField.id]) ? row.values[linkField.id][0] : row.values?.[linkField.id];
  if (!parentId) return false;
  const parent = (table.rows || []).find(r => r.id === parentId);
  if (!parent) return false;
  const grandParentId = Array.isArray(parent.values?.[linkField.id]) ? parent.values[linkField.id][0] : parent.values?.[linkField.id];
  return Boolean(grandParentId);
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
    if (chart.rowScope === 'grandchild' && !isGrandchildRow(table, row)) return false;
    for (const f of chart.filters || []) {
      if (!matchFilter(table, row, f)) return false;
    }
    return true;
  });
}

function parseFieldNumericValue(row, fieldId) {
  if (!fieldId) return null;
  const raw = row.values?.[fieldId];
  if (raw !== '' && raw !== null && raw !== undefined) {
    const n = Number(String(raw).replace(/%$/, ''));
    if (Number.isFinite(n)) return String(raw).endsWith('%') ? n / 100 : n;
  }
  return null;
}

function normalizeValueFields(table, chart) {
  if (!Array.isArray(chart.valueFields) || !chart.valueFields.length) return [];
  const out = [];
  for (const entry of chart.valueFields) {
    const fieldId = typeof entry === 'string' ? entry : entry?.field;
    if (!fieldId) continue;
    const field = fieldById(table, fieldId);
    if (!field) continue;
    const label = (typeof entry === 'object' && entry?.label ? String(entry.label).trim() : '') || field.name || fieldId;
    out.push({ field: fieldId, label });
  }
  return out;
}

function numericValue(table, row, chart) {
  const direct = parseFieldNumericValue(row, chart.valueField);
  if (direct !== null) return direct;
  if (chart.fallbackRatio?.numerator && chart.fallbackRatio?.denominator) {
    const num = Number(row.values?.[chart.fallbackRatio.numerator]);
    const den = Number(row.values?.[chart.fallbackRatio.denominator]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
  }
  return null;
}

function ratioParts(row, chart) {
  const fr = chart.fallbackRatio;
  if (!fr?.numerator || !fr?.denominator) return null;
  const num = Number(row.values?.[fr.numerator]);
  const den = Number(row.values?.[fr.denominator]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  return { num, den };
}

function formatMetric(value, format = 'number', precision = 2) {
  if (!Number.isFinite(value)) return '';
  if (format === 'percent') return `${(value * 100).toFixed(precision)}%`;
  return Number.isInteger(value) ? String(value) : value.toFixed(Math.min(precision, 2)).replace(/\.?0+$/, '');
}

function collectLinePoints(srcTable, srcSpec, defaultBucket, bySeries) {
  const xField = fieldById(srcTable, srcSpec.xField);
  if (!xField) return;
  const valueFields = normalizeValueFields(srcTable, srcSpec);
  const seriesField = !valueFields.length && srcSpec.seriesField ? fieldById(srcTable, srcSpec.seriesField) : null;
  const rows = filterRows(srcTable, srcSpec);
  const weighted = !valueFields.length && !!srcSpec.ratioWeighted;
  const bucket = srcSpec.bucket ?? defaultBucket;

  for (const row of rows) {
    const rawX = row.values?.[xField.id];
    const xLabel = isDateField(xField) ? bucketLabel(rawX, xField, bucket) : displayValue(xField, rawX).trim();
    if (!xLabel) continue;
    if (valueFields.length) {
      for (const vf of valueFields) {
        if (srcSpec.seriesAllow?.length && !srcSpec.seriesAllow.includes(vf.label)) continue;
        const val = parseFieldNumericValue(row, vf.field);
        if (val === null) continue;
        if (!bySeries.has(vf.label)) bySeries.set(vf.label, []);
        bySeries.get(vf.label).push({ xLabel, val, num: 0, den: 0 });
      }
      continue;
    }
    const parts = ratioParts(row, srcSpec);
    const val = weighted ? (parts ? parts.num / parts.den : null) : numericValue(srcTable, row, srcSpec);
    if (val === null) continue;
    let seriesName = seriesField ? (displayValue(seriesField, row.values?.[seriesField.id]).trim() || '未分类') : (srcSpec.seriesLabel || srcSpec.title || '数值');
    if (shouldSplitSeries(srcSpec, seriesName)) {
      const parent = parentRow(srcTable, row);
      const labelField = fieldById(srcTable, srcSpec.seriesParentField || srcTable.primaryFieldId);
      const parentLabel = parent ? String(labelField ? displayValue(labelField, parent.values?.[labelField.id]) : '').trim() : '';
      if (parentLabel) seriesName = `${parentLabel} · ${seriesName}`;
    }
    if (srcSpec.seriesAllow?.length && !srcSpec.seriesAllow.includes(seriesName)) continue;

    if (!bySeries.has(seriesName)) bySeries.set(seriesName, []);
    bySeries.get(seriesName).push({ xLabel, val, num: parts ? parts.num : 0, den: parts ? parts.den : 0 });
  }
}

function computeLineChart(table, chart, base = null) {
  const xField = fieldById(table, chart.xField);
  if (!xField) return { xLabels: [], series: [], yMin: 0, yMax: 1 };

  const valueFields = normalizeValueFields(table, chart);
  const weighted = !valueFields.length && !!chart.ratioWeighted;
  const binSize = Number(chart.questionBins) > 0 ? Math.floor(Number(chart.questionBins)) : 0;
  const minQuestions = Number(chart.minBucketQuestions) > 0 ? Math.floor(Number(chart.minBucketQuestions)) : 0;
  const bySeries = new Map();

  collectLinePoints(table, chart, chart.bucket, bySeries);
  if (Array.isArray(chart.extraSources) && chart.extraSources.length && base?.tables) {
    for (const extra of chart.extraSources) {
      const extraTable = base.tables.find(t => t.id === extra.tableId);
      if (extraTable) collectLinePoints(extraTable, extra, chart.bucket, bySeries);
    }
  }

  const xSet = new Set();
  const buckets = new Map();
  for (const [seriesName, list] of bySeries) {
    list.sort((a, b) => a.xLabel.localeCompare(b.xLabel, 'zh-CN', { numeric: true }));
    const sMap = new Map();
    const binEnds = new Map();
    let cumulative = 0;
    for (const item of list) {
      let label = item.xLabel;
      if (binSize) {
        cumulative += item.den > 0 ? item.den : 1;
        const bin = Math.floor((cumulative - 1) / binSize);
        label = `${bin * binSize + 1}–${(bin + 1) * binSize}`;
        binEnds.set(label, (bin + 1) * binSize);
      }
      const cell = sMap.get(label) || { sum: 0, count: 0, num: 0, den: 0 };
      if (weighted) { cell.num += item.num; cell.den += item.den; }
      else { cell.sum += item.val; }
      cell.count += 1;
      sMap.set(label, cell);
    }
    if (binSize) {
      const keys = [...sMap.keys()];
      if (keys.length > 1) {
        const lastKey = keys[keys.length - 1];
        const last = sMap.get(lastKey);
        const lastSize = weighted ? last.den : last.count;
        if (lastSize < binSize * MIN_BIN_FILL) sMap.delete(lastKey);
      }
    }
    if (minQuestions) {
      for (const [key, cell] of [...sMap]) {
        const size = weighted ? cell.den : cell.count;
        if (size < minQuestions) sMap.delete(key);
      }
    }
    for (const key of sMap.keys()) xSet.add(key);
    buckets.set(seriesName, sMap);
  }

  const xLabels = [...xSet].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  const order = chart.seriesOrder?.length ? chart.seriesOrder : valueFields.map(v => v.label);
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
      const value = cell.den > 0 ? cell.num / cell.den : (cell.count ? cell.sum / cell.count : NaN);
      if (!Number.isFinite(value)) return;
      if (value < dataMin) dataMin = value;
      if (value > dataMax) dataMax = value;
      points.push({ xIndex, xLabel, value, count: cell.count });
    });
    return { name, color: PALETTE[idx % PALETTE.length], points };
  });

  let yMin = chart.yMin ?? (chart.format === 'percent' ? 0 : Math.floor(Math.min(dataMin, 0)));
  let yMax = chart.yMax ?? (chart.format === 'percent' ? 1 : Math.ceil(Math.max(dataMax, 1)));
  let yTicks = 0;
  const fitStep = Number(chart.yFitStep) > 0 ? Number(chart.yFitStep) : 0;
  if (fitStep && Number.isFinite(dataMin) && Number.isFinite(dataMax)) {
    const step = chart.format === 'percent' ? fitStep / 100 : fitStep;
    yMin = Math.floor(dataMin / step) * step;
    yMax = Math.ceil(dataMax / step) * step;
    yTicks = Math.max(1, Math.round((yMax - yMin) / step));
  }
  if (yMin >= yMax) { yMin = 0; yMax = chart.format === 'percent' ? 1 : 10; yTicks = 0; }

  return { xLabels, series, yMin, yMax, yTicks };
}

function computeBarChart(table, chart) {
  const valueFields = normalizeValueFields(table, chart);
  const rows = filterRows(table, chart);
  let items = [];

  if (valueFields.length) {
    items = valueFields.map(vf => {
      let sum = 0, count = 0;
      for (const row of rows) {
        const val = parseFieldNumericValue(row, vf.field);
        if (val === null) continue;
        sum += val;
        count += 1;
      }
      return count ? { label: vf.label, value: sum / count, count } : null;
    }).filter(Boolean);
  } else {
    const catField = fieldById(table, chart.categoryField);
    if (!catField) return { items: [] };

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

    items = [...buckets.entries()].map(([label, cell]) => ({
      label,
      value: cell.sum / cell.count,
      count: cell.count,
    }));
  }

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

    const ticks = Math.max(2, Math.min(data.yTicks || chart.yTicks || 5, Math.floor(plotH / 30)));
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

    const segmentsByKey = new Map();
    const pointsByKey = new Map();
    for (const s of visibleSeries) {
      if (!s.points.length) continue;
      for (let i = 0; i < s.points.length; i++) {
        const p = s.points[i];
        const ptKey = `${p.xIndex}:${p.value.toFixed(6)}`;
        if (!pointsByKey.has(ptKey)) pointsByKey.set(ptKey, []);
        pointsByKey.get(ptKey).push({
          series: s,
          point: p,
          prev: i > 0 ? s.points[i - 1] : null,
          next: i + 1 < s.points.length ? s.points[i + 1] : null,
        });
        if (i + 1 < s.points.length) {
          const p2 = s.points[i + 1];
          const segKey = `${p.xIndex}:${p.value.toFixed(6)}->${p2.xIndex}:${p2.value.toFixed(6)}`;
          if (!segmentsByKey.has(segKey)) segmentsByKey.set(segKey, []);
          segmentsByKey.get(segKey).push({ series: s, p1: p, p2 });
        }
      }
    }

    for (const group of segmentsByKey.values()) {
      const k = group.length;
      const { p1, p2 } = group[0];
      const x1 = xPos(p1.xIndex), y1 = yPos(p1.value);
      const x2 = xPos(p2.xIndex), y2 = yPos(p2.value);
      if (k === 1) {
        svg.appendChild(svgEl('path', {
          d: `M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}`,
          fill: 'none',
          stroke: group[0].series.color,
          'stroke-width': 2,
          'stroke-linecap': 'round',
          class: 'fe-base-chart-seg',
        }));
      } else {
        const dx = x2 - x1, dy = y2 - y1;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const subW = k === 2 ? 1.4 : Math.max(1.0, 2.8 / k);
        group.forEach((item, idx) => {
          const offset = (idx - (k - 1) / 2) * subW;
          const ox = nx * offset, oy = ny * offset;
          svg.appendChild(svgEl('path', {
            d: `M${(x1 + ox).toFixed(2)},${(y1 + oy).toFixed(2)} L${(x2 + ox).toFixed(2)},${(y2 + oy).toFixed(2)}`,
            fill: 'none',
            stroke: item.series.color,
            'stroke-width': subW,
            'stroke-linecap': 'butt',
            class: 'fe-base-chart-seg is-split',
          }));
        });
      }
    }

    for (const group of pointsByKey.values()) {
      const k = group.length;
      const { point: p, series: s } = group[0];
      const cx = xPos(p.xIndex), cy = yPos(p.value);
      const tip = [p.xLabel, ...group.map(g => `${g.series.name}：${formatMetric(g.point.value, chart.format, chart.format === 'percent' ? 2 : 1)}`)];
      if (k === 1) {
        const dot = svgEl('circle', { cx, cy, r: 3.5, fill: s.color, class: 'fe-base-chart-point' });
        dot.addEventListener('pointerenter', event => showTooltip(tooltip, card, event, tip));
        dot.addEventListener('pointermove', event => showTooltip(tooltip, card, event, tip));
        dot.addEventListener('pointerleave', () => { tooltip.hidden = true; });
        svg.appendChild(dot);
      } else {
        let angle = 0;
        const ref = group.find(g => g.prev || g.next);
        if (ref) {
          let vx = 0, vy = 0;
          if (ref.prev) {
            const px = xPos(ref.prev.xIndex), py = yPos(ref.prev.value);
            const l = Math.hypot(cx - px, cy - py) || 1;
            vx += (cx - px) / l; vy += (cy - py) / l;
          }
          if (ref.next) {
            const nx = xPos(ref.next.xIndex), ny = yPos(ref.next.value);
            const l = Math.hypot(nx - cx, ny - cy) || 1;
            vx += (nx - cx) / l; vy += (ny - cy) / l;
          }
          if (Math.hypot(vx, vy) > 1e-4) angle = Math.atan2(vy, vx);
          else if (ref.next) angle = Math.atan2(yPos(ref.next.value) - cy, xPos(ref.next.xIndex) - cx);
          else if (ref.prev) angle = Math.atan2(cy - yPos(ref.prev.value), cx - xPos(ref.prev.xIndex));
        }
        const r = 4;
        const stepAngle = (2 * Math.PI) / k;
        const largeArc = stepAngle > Math.PI ? 1 : 0;
        group.forEach((item, idx) => {
          const a0 = angle + Math.PI + idx * stepAngle;
          const a1 = a0 + stepAngle;
          const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
          const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
          const d = `M${cx.toFixed(2)},${cy.toFixed(2)} L${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${largeArc} 1 ${x1.toFixed(2)},${y1.toFixed(2)} Z`;
          svg.appendChild(svgEl('path', { d, fill: item.series.color, class: 'fe-base-chart-point-slice' }));
        });
        const hit = svgEl('circle', { cx, cy, r: 5.5, fill: 'transparent', class: 'fe-base-chart-point is-split' });
        hit.addEventListener('pointerenter', event => showTooltip(tooltip, card, event, tip));
        hit.addEventListener('pointermove', event => showTooltip(tooltip, card, event, tip));
        hit.addEventListener('pointerleave', () => { tooltip.hidden = true; });
        svg.appendChild(hit);
      }
      if (showPointLabels) {
        svg.appendChild(svgEl('text', {
          x: cx, y: cy - 7, 'text-anchor': 'middle', fill: s.color, class: 'fe-base-chart-label',
        }, formatMetric(p.value, chart.format, chart.format === 'percent' ? 0 : 1)));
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
    const explicitMax = Number(chart.yMax);
    const maxVal = chart.format === 'percent' ? 1 : (Number.isFinite(explicitMax) && explicitMax > 0 ? explicitMax : Math.max(1, ...data.items.map(i => i.value)));
    const svg = svgEl('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'fe-base-chart-svg' });

    const ticks = Math.max(2, Math.min(chart.yTicks || 5, Math.floor(plotW / 60)));
    for (let i = 0; i <= ticks; i++) {
      const ratio = i / ticks;
      const x = padL + plotW * ratio;
      svg.appendChild(svgEl('line', { x1: x, y1: padT, x2: x, y2: padT + plotH, class: 'fe-base-chart-gridline' }));
      svg.appendChild(svgEl('text', { x, y: padT + plotH + 16, 'text-anchor': 'middle', class: 'fe-base-chart-axis' }, formatMetric(maxVal * ratio, chart.format, chart.format === 'percent' ? 0 : 1)));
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
        dd.addOption('all', '全部记录').addOption('parent', '仅父记录').addOption('child', '仅子记录').addOption('grandchild', '仅孙记录')
          .setValue(v.rowScope || 'all').onChange(next => { v.rowScope = next; });
      });
      if (v.type === 'line') {
        addFieldSelect('X 轴字段', 'xField');
        addFieldSelect('系列分组字段', 'seriesField', true);
        new Setting(details).setName('Y 轴自适应步长').setDesc('设置后 Y 轴按数据范围自动取整到该步长的倍数（百分比格式按百分点计），不再从 0 开始。留空或 0 表示沿用固定范围。').addText(text => {
          text.setPlaceholder('例如 20').setValue(v.yFitStep ? String(v.yFitStep) : '')
            .onChange(next => { const n = Number(next); v.yFitStep = Number.isFinite(n) && n > 0 ? n : 0; });
        });
        new Setting(details).setName('日期分箱').setDesc('X 轴为日期字段时生效。按题量分箱非空时本项无效。').addDropdown(dd => {
          dd.addOption('day', '按日').addOption('week', '按周（周一起）').addOption('month', '按月')
            .setValue(v.bucket || 'day').onChange(next => { v.bucket = next; });
        });
        new Setting(details).setName('最小题量').setDesc('一个数据点的题量低于该值时不绘制，留空或 0 表示不过滤。').addText(text => {
          text.setPlaceholder('例如 10').setValue(v.minBucketQuestions ? String(v.minBucketQuestions) : '')
            .onChange(next => { const n = Math.floor(Number(next)); v.minBucketQuestions = Number.isFinite(n) && n > 0 ? n : 0; });
        });
        new Setting(details).setName('系列按父记录拆分').setDesc('留空不拆分；填 * 拆分全部；填逗号分隔的系列值（如 填空）只拆分这些，系列名变为「父记录名称 · 系列值」。').addText(text => {
          const cur = v.seriesParent;
          text.setPlaceholder('例如 填空').setValue(cur === true || cur === '*' ? '*' : (Array.isArray(cur) ? cur.join(',') : (cur || '')))
            .onChange(next => {
              const t = next.trim();
              v.seriesParent = !t ? '' : (t === '*' ? '*' : t.split(',').map(s => s.trim()).filter(Boolean));
            });
        });
        new Setting(details).setName('比率加权').setDesc('开启后按 分子合计 ÷ 分母合计 计算，未开启时对每条记录的比率取平均。').addToggle(tg => {
          tg.setValue(!!v.ratioWeighted).onChange(next => { v.ratioWeighted = next; });
        });
        new Setting(details).setName('按题量分箱').setDesc('每 N 题为一个数据点，X 轴改为题量区间。留空或 0 表示按 X 轴字段分箱。').addText(text => {
          text.setPlaceholder('例如 50').setValue(v.questionBins ? String(v.questionBins) : '')
            .onChange(next => { const n = Math.floor(Number(next)); v.questionBins = Number.isFinite(n) && n > 0 ? n : 0; });
        });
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
      renderLineChart(card, chart, computeLineChart(table, chart, surface.base));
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
  renderLineChart,
  computeLineChart,
  computeBarChart,
  formatMetric,
  normalizeDashboardLayout,
  resolveLayout,
  effectiveLayout,
  itemRectPx,
  collides,
};
