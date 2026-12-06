const { setIcon } = require('obsidian');

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIsoDate(year, month, day) {
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

function todayIso() {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

function parseIsoDate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return { year: y, month: m - 1, day: d, iso: trimmed };
}

function closeDatePickers() {
  for (const existing of document.querySelectorAll('.fe-base-date-popover')) {
    if (existing.feBaseClose) existing.feBaseClose();
    else existing.remove();
  }
}

function openDatePicker(anchor, value, { onSelect, onClose, allowClear = true } = {}) {
  const isSame = !!anchor && [...document.querySelectorAll('.fe-base-date-popover')]
    .some(existing => existing.feBaseAnchor === anchor);
  closeDatePickers();
  if (isSame) return { popover: null, close() {} };
  const parsed = parseIsoDate(value);
  const today = todayIso();
  const now = new Date();
  let viewYear = parsed ? parsed.year : now.getFullYear();
  let viewMonth = parsed ? parsed.month : now.getMonth();
  let selectedIso = parsed ? parsed.iso : '';

  const popover = document.body.createDiv({
    cls: 'fe-base-date-popover',
    attr: { role: 'dialog', 'aria-label': '选择日期' },
  });
  popover.addEventListener('mousedown', event => event.preventDefault());

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    popover.remove();
    document.removeEventListener('pointerdown', dismiss, true);
    document.removeEventListener('keydown', keydown, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', close);
    onClose?.();
  };
  popover.feBaseAnchor = anchor;
  popover.feBaseClose = close;

  const header = popover.createDiv({ cls: 'fe-base-date-header' });
  const prevBtn = header.createEl('button', {
    cls: 'fe-base-date-nav clickable-icon',
    attr: { type: 'button', 'aria-label': '上个月' },
  });
  setIcon(prevBtn, 'chevron-left');
  const monthLabel = header.createDiv({ cls: 'fe-base-date-month' });
  const nextBtn = header.createEl('button', {
    cls: 'fe-base-date-nav clickable-icon',
    attr: { type: 'button', 'aria-label': '下个月' },
  });
  setIcon(nextBtn, 'chevron-right');

  const weekdays = popover.createDiv({ cls: 'fe-base-date-weekdays' });
  for (const name of ['一', '二', '三', '四', '五', '六', '日']) {
    weekdays.createSpan({ text: name });
  }
  const grid = popover.createDiv({ cls: 'fe-base-date-grid' });

  const footer = popover.createDiv({ cls: 'fe-base-date-footer' });
  const todayBtn = footer.createEl('button', {
    cls: 'fe-base-date-action',
    text: '今天',
    attr: { type: 'button' },
  });
  todayBtn.addEventListener('click', () => {
    selectedIso = today;
    close();
    onSelect?.(today);
  });
  if (allowClear) {
    const clearBtn = footer.createEl('button', {
      cls: 'fe-base-date-action is-muted',
      text: '清除',
      attr: { type: 'button' },
    });
    clearBtn.addEventListener('click', () => {
      selectedIso = '';
      close();
      onSelect?.('');
    });
  }

  const renderDays = () => {
    monthLabel.textContent = `${viewYear} 年 ${viewMonth + 1} 月`;
    grid.replaceChildren();
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    for (let i = 0; i < 42; i++) {
      let y = viewYear;
      let m = viewMonth;
      let day;
      let outside = false;
      if (i < startOffset) {
        outside = true;
        m = viewMonth - 1;
        if (m < 0) { m = 11; y--; }
        day = prevMonthDays - startOffset + i + 1;
      } else if (i >= startOffset + daysInMonth) {
        outside = true;
        m = viewMonth + 1;
        if (m > 11) { m = 0; y++; }
        day = i - startOffset - daysInMonth + 1;
      } else {
        day = i - startOffset + 1;
      }
      const iso = toIsoDate(y, m, day);
      const cell = grid.createEl('button', {
        cls: [
          'fe-base-date-day',
          outside ? 'is-outside' : '',
          iso === today ? 'is-today' : '',
          iso === selectedIso ? 'is-selected' : '',
        ].filter(Boolean).join(' '),
        text: String(day),
        attr: { type: 'button', 'aria-label': iso },
      });
      cell.addEventListener('click', () => {
        selectedIso = iso;
        close();
        onSelect?.(iso);
      });
    }
  };

  prevBtn.addEventListener('click', () => {
    viewMonth--;
    if (viewMonth < 0) { viewMonth = 11; viewYear--; }
    renderDays();
  });
  nextBtn.addEventListener('click', () => {
    viewMonth++;
    if (viewMonth > 11) { viewMonth = 0; viewYear++; }
    renderDays();
  });

  renderDays();

  const position = () => {
    if (!anchor?.getBoundingClientRect) return;
    const rect = anchor.getBoundingClientRect();
    const box = popover.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8));
    const top = rect.bottom + box.height + 6 > window.innerHeight
      ? Math.max(8, rect.top - box.height - 6)
      : Math.max(8, rect.bottom + 6);
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  };
  position();

  const dismiss = event => {
    if (!popover.contains(event.target) && !anchor?.contains?.(event.target)) close();
  };
  const keydown = event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  const onScroll = event => {
    if (!popover.contains(event.target)) close();
  };
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('keydown', keydown, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', close);
  return { popover, close };
}

function createDateInput(parent, { value = '', label = '日期', className = '', inputClass = '', placeholder = 'YYYY-MM-DD', onChange } = {}) {
  const wrap = parent.createDiv({ cls: ['fe-base-date-field', className].filter(Boolean).join(' ') });
  const input = wrap.createEl('input', {
    cls: ['fe-base-date-text', inputClass].filter(Boolean).join(' '),
    attr: { type: 'text', placeholder, 'aria-label': label },
  });
  input.value = value ?? '';

  const btn = wrap.createEl('button', {
    cls: 'fe-base-date-trigger clickable-icon',
    attr: { type: 'button', 'aria-label': `选择${label}` },
  });
  setIcon(btn, 'calendar');

  const openPicker = () => {
    openDatePicker(wrap, input.value, {
      onSelect: iso => {
        if (input.value === iso) return;
        input.value = iso;
        onChange?.(iso);
      },
    });
  };

  btn.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    openPicker();
  });
  input.addEventListener('click', openPicker);
  input.addEventListener('change', () => {
    const trimmed = input.value.trim();
    if (!trimmed) {
      input.value = '';
      onChange?.('');
      return;
    }
    const parsed = parseIsoDate(trimmed);
    if (parsed) {
      input.value = parsed.iso;
      onChange?.(parsed.iso);
    }
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      input.dispatchEvent(new Event('change'));
    }
  });

  return { wrap, input, btn };
}

module.exports = { openDatePicker, createDateInput, closeDatePickers, parseIsoDate, todayIso };
