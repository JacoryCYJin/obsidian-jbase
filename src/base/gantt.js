const { setIcon } = require('obsidian');
const {
  primaryField, fieldById, gridFields, optionById, progressPercent,
  effectiveGroupsForView, effectiveColorRulesForView, groupRows, applyOptionTagStyle, isUniversalOption,
} = require('./model');
const { dayString, isDateField, matchesCondition, conditionReady, FILL_COLORS } = require('./conditions');
const { isSystemTimeField } = require('./modified-time');

const DAY_MS = 86400000;
const SCALE_WIDTHS = { day: 38, week: 22, month: 12, quarter: 6, year: 3 };
const SCALE_ITEMS = [['day', '天'], ['week', '周'], ['month', '月'], ['quarter', '季'], ['year', '年']];

function toEpochDay(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const ms = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / DAY_MS) : null;
}

function fromEpochDay(day) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function countDurationDays(startDay, endDay, workdaysOnly = false) {
  if (startDay == null || endDay == null) return 0;
  const lo = Math.min(startDay, endDay);
  const hi = Math.max(startDay, endDay);
  if (!workdaysOnly) return hi - lo + 1;
  let count = 0;
  for (let day = lo; day <= hi; day++) {
    const wd = new Date(day * DAY_MS).getUTCDay();
    if (wd !== 0 && wd !== 6) count++;
  }
  return count;
}

function monthBuckets(minDay, totalDays, scale) {
  const buckets = [];
  let index = 0;
  while (index < totalDays) {
    const date = new Date((minDay + index) * DAY_MS);
    const label = scale === 'year'
      ? `${date.getUTCFullYear()} 年`
      : scale === 'quarter'
        ? `${date.getUTCFullYear()} Q${Math.floor(date.getUTCMonth() / 3) + 1}`
        : `${date.getUTCFullYear()} 年 ${date.getUTCMonth() + 1} 月`;
    const nextBoundary = scale === 'year'
      ? Date.UTC(date.getUTCFullYear() + 1, 0, 1)
      : scale === 'quarter'
        ? Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3 + 3, 1)
        : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const nextDay = Math.floor(nextBoundary / DAY_MS);
    const span = Math.min(totalDays - index, Math.max(1, nextDay - (minDay + index)));
    buckets.push({ label, span });
    index += span;
  }
  return buckets;
}

function resolveConditionColor(row, doc, view, primaryView) {
  const rules = effectiveColorRulesForView(doc, view, primaryView);
  const isDark = typeof document !== 'undefined' && document.body?.classList?.contains('theme-dark');
  for (const rule of rules) {
    if (rule.target === 'column' || !conditionReady(rule)) continue;
    if (!matchesCondition(row, doc, rule)) continue;
    const raw = typeof rule.color === 'string' ? rule.color.trim() : '';
    if (/^#[0-9a-f]{3,8}$/i.test(raw) || /^(rgb|hsl)a?\(/i.test(raw)) return raw;
    const preset = FILL_COLORS.find(item => item[0] === raw);
    if (preset) return isDark ? preset[3] : preset[2];
  }
  return null;
}

function buildDisplayGroups(doc, records, groupRule) {
  if (!groupRule) return [{ id: '', label: '', option: null, rows: records, grouped: false }];
  const field = fieldById(doc, groupRule.field);
  if (!field) return [{ id: '', label: '', option: null, rows: records, grouped: false }];
  const grouped = groupRows(doc, records, field.id);
  const nonEmpty = grouped.filter(item => item.option || item.id !== '');
  const empty = grouped.filter(item => !item.option && item.id === '');
  if (groupRule.direction === 'desc') nonEmpty.reverse();
  return [...nonEmpty, ...empty].map(item => ({ ...item, grouped: true }));
}

function renderGantt(surface, host, records) {
  const { doc, view } = surface;
  const dateFields = doc.fields.filter(isDateField);
  const pureDateFields = dateFields.filter(item => item.type === 'date');
  const startField = (view.startFieldId && fieldById(doc, view.startFieldId))
    || pureDateFields[0]
    || dateFields[0]
    || null;
  const endField = (view.endFieldId && fieldById(doc, view.endFieldId))
    || pureDateFields[1]
    || startField;

  if (!startField) {
    host.createDiv({ cls: 'fe-base-empty', text: '当前数据表还没有日期字段，请先添加日期字段以使用甘特视图。' });
    return;
  }

  const tz = startField.timezone || 'Asia/Shanghai';
  const todayIso = dayString(new Date(), tz);
  const todayDay = toEpochDay(todayIso);
  const scale = Object.hasOwn(SCALE_WIDTHS, view.ganttScale) ? view.ganttScale : 'day';
  const dayWidth = SCALE_WIDTHS[scale];

  const primary = primaryField(doc);
  const titleField = (view.titleFieldId && fieldById(doc, view.titleFieldId)) || primary;
  const colorMode = view.ganttColorMode || (view.colorFieldId ? 'field' : 'field');
  const colorField = (view.colorFieldId && fieldById(doc, view.colorFieldId))
    || doc.fields.find(item => item.id === 'status')
    || doc.fields.find(item => item.type === 'singleSelect')
    || null;
  const progressField = doc.fields.find(item => item.type === 'progress') || null;
  const workdaysOnly = !!view.ganttWorkdaysOnly;
  const canDragDates = startField.type === 'date' && !isSystemTimeField(startField)
    && (!endField || (endField.type === 'date' && !isSystemTimeField(endField)));

  const groupRule = effectiveGroupsForView(doc, view, surface.primaryView)[0] || null;
  const displayGroups = buildDisplayGroups(doc, records, groupRule);
  surface.ganttCollapsedGroups ||= new Set();

  const visibleCols = gridFields(doc, view);
  const extraCols = visibleCols.filter(item => item.id !== primary?.id).slice(0, 3);
  const leftCollapsed = !!surface.ganttLeftCollapsed;
  const leftWidth = leftCollapsed ? 42 : 40 + 164 + extraCols.length * 92;

  const rowDateSpan = row => {
    const startIso = dayString(row.values[startField.id], tz);
    const endIso = endField ? dayString(row.values[endField.id], endField.timezone || tz) : '';
    const s = toEpochDay(startIso);
    const e = toEpochDay(endIso);
    if (s !== null && e !== null) return { startDay: Math.min(s, e), endDay: Math.max(s, e) };
    if (s !== null) return { startDay: s, endDay: s };
    if (e !== null) return { startDay: e, endDay: e };
    return { startDay: null, endDay: null };
  };

  const days = [todayDay];
  for (const row of records) {
    const { startDay, endDay } = rowDateSpan(row);
    if (startDay !== null) days.push(startDay, endDay);
  }
  const padMap = { day: [7, 14, 32], week: [14, 28, 60], month: [21, 42, 100], quarter: [30, 60, 180], year: [60, 120, 365] };
  const [padBefore, padAfter, minSpan] = padMap[scale];
  const minDay = Math.min(...days) - padBefore;
  const maxDay = Math.max(Math.max(...days) + padAfter, minDay + minSpan - 1);
  const totalDays = maxDay - minDay + 1;
  const trackWidth = totalDays * dayWidth;

  const wrap = host.createDiv({ cls: `fe-base-gantt${leftCollapsed ? ' is-left-collapsed' : ''}` });
  const topbar = wrap.createDiv({ cls: 'fe-base-gantt-topbar' });
  const hintParts = [
    startField.id === endField?.id ? `日期：${startField.name}` : `时间：${startField.name} → ${endField.name}`,
  ];
  if (workdaysOnly) hintParts.push('仅工作日');
  topbar.createSpan({ cls: 'fe-base-gantt-hint', text: hintParts.join(' · ') });

  const controls = topbar.createDiv({ cls: 'fe-base-gantt-controls' });
  const scaleGroup = controls.createDiv({ cls: 'fe-base-segmented' });
  for (const [id, label] of SCALE_ITEMS) {
    const btn = scaleGroup.createEl('button', {
      cls: `fe-base-segmented-option${scale === id ? ' is-active' : ''}`,
      text: label,
      attr: { type: 'button', 'aria-pressed': String(scale === id) },
    });
    btn.addEventListener('click', () => {
      if (scale === id) return;
      surface.beginViewEdit();
      surface.view.ganttScale = id;
      surface.configurationChanged();
      surface.renderBody();
    });
  }
  const todayBtn = controls.createEl('button', { cls: 'fe-base-tool-button clickable-icon', text: '今天', attr: { type: 'button' } });
  const navPrev = controls.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '上一时间段', title: '上一时间段' } });
  setIcon(navPrev, 'chevron-left');
  const navNext = controls.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '下一时间段', title: '下一时间段' } });
  setIcon(navNext, 'chevron-right');

  const scroll = wrap.createDiv({ cls: 'fe-base-gantt-scroll' });
  const canvas = scroll.createDiv({ cls: 'fe-base-gantt-canvas' });
  canvas.style.minWidth = `${leftWidth + trackWidth}px`;

  const scrollToToday = () => {
    const targetX = (todayDay - minDay) * dayWidth - Math.max(120, (scroll.clientWidth - leftWidth) / 2);
    scroll.scrollLeft = Math.max(0, targetX);
  };
  todayBtn.addEventListener('click', scrollToToday);
  const stepPeriod = dir => {
    const step = Math.max(200, Math.round((scroll.clientWidth - leftWidth) * 0.65));
    scroll.scrollLeft = Math.max(0, scroll.scrollLeft + dir * step);
  };
  navPrev.addEventListener('click', () => stepPeriod(-1));
  navNext.addEventListener('click', () => stepPeriod(1));

  // Header row (sticky top)
  const headRow = canvas.createDiv({ cls: 'fe-base-gantt-head-row' });
  const listHead = headRow.createDiv({ cls: 'fe-base-gantt-list-head' });
  listHead.style.flex = `0 0 ${leftWidth}px`;
  listHead.style.width = `${leftWidth}px`;

  if (!leftCollapsed) {
    listHead.createSpan({ cls: 'fe-base-gantt-head-idx', text: '#' });
    const colsWrap = listHead.createDiv({ cls: 'fe-base-gantt-head-cols' });
    colsWrap.createSpan({ cls: 'fe-base-gantt-head-primary', text: primary?.name || '标题' });
    for (const col of extraCols) {
      colsWrap.createSpan({ cls: 'fe-base-gantt-head-extra', text: col.name });
    }
  }
  const collapseBtn = listHead.createEl('button', {
    cls: 'fe-base-gantt-collapse-btn clickable-icon',
    attr: { type: 'button', 'aria-label': leftCollapsed ? '展开左侧列表' : '收起左侧列表', title: leftCollapsed ? '展开左侧列表' : '收起左侧列表' },
  });
  setIcon(collapseBtn, leftCollapsed ? 'chevrons-right' : 'chevrons-left');
  collapseBtn.addEventListener('click', () => {
    surface.ganttLeftCollapsed = !surface.ganttLeftCollapsed;
    surface.renderBody();
  });

  const timeHead = headRow.createDiv({ cls: 'fe-base-gantt-time-head' });
  timeHead.style.width = `${trackWidth}px`;
  const monthRow = timeHead.createDiv({ cls: 'fe-base-gantt-months' });
  for (const bucket of monthBuckets(minDay, totalDays, scale)) {
    const cell = monthRow.createDiv({ cls: 'fe-base-gantt-month', text: bucket.label });
    cell.style.width = `${bucket.span * dayWidth}px`;
  }

  const tickRow = timeHead.createDiv({ cls: 'fe-base-gantt-ticks' });
  for (let i = 0; i < totalDays; i++) {
    const day = minDay + i;
    const date = new Date(day * DAY_MS);
    const weekday = date.getUTCDay();
    const dayOfMonth = date.getUTCDate();
    const isToday = day === todayDay;
    const isWeekend = weekday === 0 || weekday === 6;
    const showLabel = scale === 'day'
      || (scale === 'week' && weekday === 1)
      || (scale === 'month' && dayOfMonth === 1)
      || (scale === 'quarter' && dayOfMonth === 1 && date.getUTCMonth() % 3 === 0)
      || (scale === 'year' && dayOfMonth === 1 && date.getUTCMonth() === 0);
    const label = !showLabel
      ? ''
      : scale === 'day'
        ? String(dayOfMonth)
        : scale === 'week'
          ? `${date.getUTCMonth() + 1}/${dayOfMonth}`
          : `${date.getUTCMonth() + 1}月`;
    const tick = tickRow.createDiv({
      cls: `fe-base-gantt-tick${isToday ? ' is-today' : ''}${isWeekend ? ' is-weekend' : ''}`,
      text: label,
    });
    tick.style.width = `${dayWidth}px`;
  }

  // Body rows
  const body = canvas.createDiv({ cls: 'fe-base-gantt-body' });
  const bgGrid = body.createDiv({ cls: 'fe-base-gantt-grid-bg' });
  bgGrid.style.left = `${leftWidth}px`;
  bgGrid.style.width = `${trackWidth}px`;
  for (let i = 0; i < totalDays; i++) {
    const day = minDay + i;
    const date = new Date(day * DAY_MS);
    const weekday = date.getUTCDay();
    const isWeekend = weekday === 0 || weekday === 6;
    const hasLine = scale === 'day'
      || (scale === 'week' && weekday === 1)
      || (scale === 'month' && date.getUTCDate() === 1)
      || (scale === 'quarter' && date.getUTCDate() === 1 && date.getUTCMonth() % 3 === 0)
      || (scale === 'year' && date.getUTCDate() === 1 && date.getUTCMonth() === 0);
    const col = bgGrid.createDiv({
      cls: `fe-base-gantt-grid-col${isWeekend && (scale === 'day' || scale === 'week') ? ' is-weekend' : ''}${hasLine ? ' has-line' : ''}`,
    });
    col.style.width = `${dayWidth}px`;
  }
  const todayLine = bgGrid.createDiv({ cls: 'fe-base-gantt-today-line' });
  todayLine.style.left = `${(todayDay - minDay) * dayWidth + Math.floor(dayWidth / 2)}px`;

  if (!records.length) {
    canvas.createDiv({ cls: 'fe-base-empty', text: '当前视图没有可显示的记录。' });
  }

  let rowCounter = 0;
  for (const group of displayGroups) {
    const groupKey = `${groupRule?.field || ''}:${group.id}`;
    const groupCollapsed = group.grouped && surface.ganttCollapsedGroups.has(groupKey);
    if (group.grouped) {
      const gRow = body.createDiv({ cls: 'fe-base-gantt-group-row' });
      const gLeft = gRow.createEl('button', {
        cls: 'fe-base-gantt-group-left clickable-icon',
        attr: { type: 'button', 'aria-expanded': String(!groupCollapsed) },
      });
      gLeft.style.flex = `0 0 ${leftWidth}px`;
      gLeft.style.width = `${leftWidth}px`;
      const chev = gLeft.createSpan({ cls: 'fe-base-gantt-group-chev' });
      setIcon(chev, groupCollapsed ? 'chevron-right' : 'chevron-down');
      if (!leftCollapsed) {
        if (group.option) applyOptionTagStyle(gLeft.createSpan({ cls: 'fe-base-tag', text: group.label }), group.option.color, { isUniversal: isUniversalOption(fieldById(doc, groupRule?.field), group.option) });
        else gLeft.createSpan({ cls: 'fe-base-gantt-group-name', text: group.label });
      }
      gLeft.createSpan({ cls: 'fe-base-gantt-count', text: String(group.rows.length) });
      gLeft.addEventListener('click', () => {
        if (surface.ganttCollapsedGroups.has(groupKey)) surface.ganttCollapsedGroups.delete(groupKey);
        else surface.ganttCollapsedGroups.add(groupKey);
        surface.renderBody();
      });
      const gTrack = gRow.createDiv({ cls: 'fe-base-gantt-group-track' });
      gTrack.style.width = `${trackWidth}px`;
      if (groupCollapsed) continue;
    }

    for (const row of group.rows) {
      rowCounter++;
      const { startDay, endDay } = rowDateSpan(row);
      const primaryText = primary ? (row.values[primary.id] || '未命名记录') : '未命名记录';
      const barTitleText = titleField
        ? (surface.display(titleField, row.values[titleField.id]) || primaryText)
        : primaryText;
      const rowEl = body.createDiv({ cls: 'fe-base-gantt-row' });

      const leftCell = rowEl.createEl('button', {
        cls: 'fe-base-gantt-row-title',
        attr: { type: 'button', title: primaryText },
      });
      leftCell.style.flex = `0 0 ${leftWidth}px`;
      leftCell.style.width = `${leftWidth}px`;
      leftCell.createSpan({ cls: 'fe-base-gantt-row-idx', text: String(rowCounter) });
      if (!leftCollapsed) {
        leftCell.createSpan({ cls: 'fe-base-gantt-row-name', text: primaryText });
        for (const col of extraCols) {
          const cellBox = leftCell.createSpan({ cls: 'fe-base-gantt-row-extra' });
          const val = row.values[col.id];
          if (col.type === 'singleSelect' && val) cellBox.appendChild(surface.optionTag(col, val));
          else if (col.type === 'multiSelect' && Array.isArray(val) && val.length) cellBox.appendChild(surface.optionTag(col, val[0]));
          else cellBox.textContent = surface.display(col, val) || '—';
        }
      }
      leftCell.addEventListener('click', () => surface.openRecord(row));

      const trackCell = rowEl.createDiv({ cls: 'fe-base-gantt-track' });
      trackCell.style.width = `${trackWidth}px`;

      if (startDay === null) {
        const unscheduled = trackCell.createEl('button', {
          cls: 'fe-base-gantt-unscheduled',
          text: '未排期，点击设置日期',
          attr: { type: 'button' },
        });
        unscheduled.addEventListener('click', () => surface.openRecord(row));
        continue;
      }

      const barLeft = (startDay - minDay) * dayWidth + 2;
      const barWidth = Math.max(16, (endDay - startDay + 1) * dayWidth - 4);
      const durationText = `${countDurationDays(startDay, endDay, workdaysOnly)} 天`;

      let barCls = 'fe-base-gantt-task';
      let customHex = null;
      if (colorMode === 'custom') {
        customHex = view.ganttCustomColor || '#3370ff';
      } else if (colorMode === 'condition') {
        customHex = resolveConditionColor(row, doc, view, surface.primaryView);
      } else if (colorField) {
        const opt = optionById(colorField, row.values[colorField.id]);
        if (opt?.color) barCls += ` fe-base-gantt-task-${opt.color}`;
      }

      const bar = trackCell.createDiv({
        cls: barCls,
        attr: {
          role: 'button',
          tabindex: '0',
          title: `${barTitleText}（${fromEpochDay(startDay)}${endDay > startDay ? ` → ${fromEpochDay(endDay)}` : ''} · ${durationText}）`,
        },
      });
      bar.style.left = `${barLeft}px`;
      bar.style.width = `${barWidth}px`;
      if (customHex) {
        bar.style.setProperty('--fe-option-base', customHex);
        if (colorMode === 'condition') bar.style.background = customHex;
      }

      if (progressField) {
        const pct = progressPercent(progressField, row.values[progressField.id]);
        if (pct !== null && pct > 0) {
          const fill = bar.createDiv({ cls: 'fe-base-gantt-task-progress' });
          fill.style.width = `${pct}%`;
        }
      }

      let outsideLabel = null;
      if (barWidth >= 112) {
        bar.createSpan({ cls: 'fe-base-gantt-task-label', text: barTitleText });
        bar.createSpan({ cls: 'fe-base-gantt-task-days', text: durationText });
      } else {
        if (barWidth >= 30) bar.createSpan({ cls: 'fe-base-gantt-task-days is-centered', text: durationText });
        outsideLabel = trackCell.createSpan({
          cls: 'fe-base-gantt-task-outside-label',
          text: barTitleText,
          attr: { title: barTitleText },
        });
        outsideLabel.style.left = `${barLeft + barWidth + 8}px`;
        outsideLabel.addEventListener('click', () => surface.openRecord(row));
      }

      const resizeEnd = endField && endField.id !== startField.id && canDragDates
        ? bar.createDiv({ cls: 'fe-base-gantt-task-resize', attr: { 'aria-label': '调整结束日期' } })
        : null;

      bar.addEventListener('keydown', event => { if (event.key === 'Enter') surface.openRecord(row); });
      bar.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        const isResize = resizeEnd && event.target === resizeEnd;
        if (!canDragDates && isResize) return;
        const startX = event.clientX;
        let deltaDays = 0;
        let moved = false;

        const onMove = moveEvent => {
          const dx = moveEvent.clientX - startX;
          if (Math.abs(dx) > 4) moved = true;
          if (!canDragDates || !moved) return;
          deltaDays = Math.round(dx / dayWidth);
          if (isResize) {
            const nextEnd = Math.max(startDay, endDay + deltaDays);
            const nextWidth = Math.max(16, (nextEnd - startDay + 1) * dayWidth - 4);
            bar.style.width = `${nextWidth}px`;
            if (outsideLabel) outsideLabel.style.left = `${barLeft + nextWidth + 8}px`;
          } else {
            const nextLeft = (startDay + deltaDays - minDay) * dayWidth + 2;
            bar.style.left = `${nextLeft}px`;
            if (outsideLabel) outsideLabel.style.left = `${nextLeft + barWidth + 8}px`;
          }
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (!moved) {
            surface.openRecord(row);
            return;
          }
          if (!canDragDates || deltaDays === 0) {
            bar.style.left = `${barLeft}px`;
            bar.style.width = `${barWidth}px`;
            if (outsideLabel) outsideLabel.style.left = `${barLeft + barWidth + 8}px`;
            return;
          }
          surface.mutate(() => {
            if (isResize && endField) {
              const nextEnd = Math.max(startDay, endDay + deltaDays);
              row.values[endField.id] = fromEpochDay(nextEnd);
            } else {
              row.values[startField.id] = fromEpochDay(startDay + deltaDays);
              if (endField && endField.id !== startField.id && row.values[endField.id]) {
                row.values[endField.id] = fromEpochDay(endDay + deltaDays);
              }
            }
          });
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    }
  }

  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(scrollToToday);
}

module.exports = { renderGantt, toEpochDay, fromEpochDay, countDurationDays };
