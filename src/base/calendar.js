const { setIcon } = require('obsidian');
const { primaryField, fieldById, optionById } = require('./model');
const { dayString, isDateField } = require('./conditions');
const { isSystemTimeField } = require('./modified-time');

function monthLabel(ym) {
  const [year, month] = ym.split('-').map(Number);
  return `${year} 年 ${month} 月`;
}

function shiftMonth(ym, delta) {
  const [year, month] = ym.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

function renderCalendar(surface, host, records) {
  const { doc, view } = surface;
  const dateFields = doc.fields.filter(isDateField);
  const dateField = (view.dateFieldId && fieldById(doc, view.dateFieldId))
    || dateFields.find(item => item.type === 'date')
    || dateFields[0]
    || null;
  if (!dateField) {
    host.createDiv({ cls: 'fe-base-empty', text: '当前数据表还没有日期字段，请先添加日期字段以使用日历视图。' });
    return;
  }

  const tz = dateField.timezone || 'Asia/Shanghai';
  const todayIso = dayString(new Date(), tz);
  if (!surface.calendarMonth || !/^\d{4}-\d{2}$/.test(surface.calendarMonth)) {
    surface.calendarMonth = todayIso.slice(0, 7);
  }
  const activeMonth = surface.calendarMonth;
  const [year, month] = activeMonth.split('-').map(Number);

  const primary = primaryField(doc);
  const colorField = (view.colorFieldId && fieldById(doc, view.colorFieldId))
    || doc.fields.find(item => item.id === 'status')
    || doc.fields.find(item => item.type === 'singleSelect')
    || null;

  const byDay = new Map();
  const undated = [];
  for (const row of records) {
    const iso = dayString(row.values[dateField.id], tz);
    if (!iso) {
      undated.push(row);
      continue;
    }
    if (!byDay.has(iso)) byDay.set(iso, []);
    byDay.get(iso).push(row);
  }

  const wrap = host.createDiv({ cls: 'fe-base-calendar' });
  const bar = wrap.createDiv({ cls: 'fe-base-cal-header' });
  const nav = bar.createDiv({ cls: 'fe-base-cal-nav' });
  const prevBtn = nav.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '上一月', title: '上一月' } });
  setIcon(prevBtn, 'chevron-left');
  prevBtn.addEventListener('click', () => { surface.calendarMonth = shiftMonth(activeMonth, -1); surface.renderBody(); });

  nav.createSpan({ cls: 'fe-base-cal-month-label', text: monthLabel(activeMonth) });

  const nextBtn = nav.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '下一月', title: '下一月' } });
  setIcon(nextBtn, 'chevron-right');
  nextBtn.addEventListener('click', () => { surface.calendarMonth = shiftMonth(activeMonth, 1); surface.renderBody(); });

  const todayBtn = nav.createEl('button', { cls: 'fe-base-tool-button clickable-icon', text: '今天', attr: { type: 'button' } });
  todayBtn.addEventListener('click', () => { surface.calendarMonth = todayIso.slice(0, 7); surface.renderBody(); });

  bar.createSpan({ cls: 'fe-base-cal-field-hint', text: `依据：${dateField.name}` });

  const grid = wrap.createDiv({ cls: 'fe-base-cal-grid' });
  for (const dayName of ['周一', '周二', '周三', '周四', '周五', '周六', '周日']) {
    grid.createDiv({ cls: 'fe-base-cal-weekday', text: dayName });
  }

  const firstUtc = Date.UTC(year, month - 1, 1);
  const startOffset = (new Date(firstUtc).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const startUtc = firstUtc - startOffset * 86400000;
  const canAdd = dateField.type === 'date' && !isSystemTimeField(dateField);

  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(startUtc + i * 86400000);
    const iso = cellDate.toISOString().slice(0, 10);
    const inMonth = cellDate.getUTCMonth() === month - 1;
    const isToday = iso === todayIso;
    const cell = grid.createDiv({
      cls: `fe-base-cal-cell${inMonth ? '' : ' is-outside'}${isToday ? ' is-today' : ''}`,
    });
    const top = cell.createDiv({ cls: 'fe-base-cal-day-top' });
    const dayNum = cellDate.getUTCDate();
    const labelText = dayNum === 1 ? `${cellDate.getUTCMonth() + 1}/${dayNum}` : String(dayNum);
    top.createSpan({ cls: `fe-base-cal-day-num${isToday ? ' is-today' : ''}`, text: labelText });
    if (canAdd) {
      const add = top.createEl('button', {
        cls: 'fe-base-cal-day-add clickable-icon',
        attr: { type: 'button', 'aria-label': `在 ${iso} 添加记录`, title: `在 ${iso} 添加记录` },
      });
      setIcon(add, 'plus');
      add.addEventListener('click', event => {
        event.stopPropagation();
        surface.addRow({ values: { [dateField.id]: iso } });
      });
    }

    const events = cell.createDiv({ cls: 'fe-base-cal-events' });
    for (const row of byDay.get(iso) || []) {
      const titleText = primary ? (row.values[primary.id] || '未命名记录') : '未命名记录';
      const opt = colorField ? optionById(colorField, row.values[colorField.id]) : null;
      const cls = opt?.color
        ? `fe-base-cal-event fe-base-cal-event-${opt.color}`
        : 'fe-base-cal-event';
      const item = events.createEl('button', {
        cls,
        text: titleText,
        attr: { type: 'button', title: titleText },
      });
      item.addEventListener('click', () => surface.openRecord(row));
    }
  }

  if (undated.length) {
    const footer = wrap.createDiv({ cls: 'fe-base-cal-undated' });
    footer.createSpan({ cls: 'fe-base-cal-undated-label', text: `未设置日期 (${undated.length})` });
    const list = footer.createDiv({ cls: 'fe-base-cal-undated-list' });
    for (const row of undated) {
      const titleText = primary ? (row.values[primary.id] || '未命名记录') : '未命名记录';
      const pill = list.createEl('button', { cls: 'fe-base-cal-undated-pill', text: titleText, attr: { type: 'button' } });
      pill.addEventListener('click', () => surface.openRecord(row));
    }
  }
}

module.exports = { renderCalendar };
