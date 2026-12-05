const { isHexColor, isDarkHexColor } = require('./model');

// Compact presets keep names in tooltips and accessible labels.
function renderColorSwatches(parent, choices, { value, onSelect } = {}) {
  const grid = parent.createDiv({ cls: 'fe-base-color-swatch-grid' });
  const buttons = new Map();
  const setSelected = selected => {
    for (const [id, button] of buttons) {
      const active = id === selected;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  };
  for (const [id, name, background] of choices) {
    const button = grid.createEl('button', {
      cls: 'fe-base-color-swatch',
      attr: { type: 'button', 'aria-label': name, title: name },
    });
    button.style.background = background;
    buttons.set(id, button);
    button.addEventListener('click', () => { setSelected(id); onSelect?.(id); });
  }
  setSelected(value);
  return { element: grid, setSelected };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function hexToHsv(hex) {
  const clean = isHexColor(hex) ? hex.trim().slice(1) : '3370ff';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : d / max;
  const v = max;
  return { h, s, v };
}

function hsvToHex(h, s, v) {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const val = clamp(v, 0, 1);
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let r = 0, g = 0, b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = n => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function renderColorPicker(parent, initialHex, { label = '选项预览', onInput, onApply } = {}) {
  const startHex = isHexColor(initialHex) ? initialHex.trim().toLowerCase() : '#3370ff';
  let { h, s, v } = hexToHsv(startHex);
  let currentHex = startHex;

  const sv = parent.createDiv({ cls: 'fe-base-cp-sv' });
  const svThumb = sv.createSpan({ cls: 'fe-base-cp-thumb' });

  const hue = parent.createDiv({ cls: 'fe-base-cp-hue' });
  const hueThumb = hue.createSpan({ cls: 'fe-base-cp-hue-thumb' });

  const footer = parent.createDiv({ cls: 'fe-base-cp-footer' });
  const preview = footer.createSpan({ cls: 'fe-base-tag fe-base-cp-preview', text: label || '预览' });
  const hexInput = footer.createEl('input', {
    cls: 'fe-base-cp-hex',
    attr: { type: 'text', maxlength: '7', spellcheck: 'false', 'aria-label': '十六进制颜色' },
  });
  const applyBtn = footer.createEl('button', {
    cls: 'fe-base-cp-apply',
    text: '确定',
    attr: { type: 'button' },
  });

  const syncUI = (emit = false, syncHexField = true) => {
    currentHex = hsvToHex(h, s, v);
    sv.style.backgroundColor = hsvToHex(h, 1, 1);
    svThumb.style.left = `${s * 100}%`;
    svThumb.style.top = `${(1 - v) * 100}%`;
    hueThumb.style.left = `${(h / 360) * 100}%`;
    preview.style.backgroundColor = currentHex;
    preview.style.color = isDarkHexColor(currentHex) ? '#ffffff' : '#1f2329';
    if (syncHexField && document.activeElement !== hexInput) {
      hexInput.value = currentHex.toUpperCase();
    }
    if (emit) onInput?.(currentHex);
  };

  const bindDrag = (target, updateFromEvent) => {
    const move = event => {
      updateFromEvent(event);
      syncUI(true, true);
    };
    target.addEventListener('pointerdown', event => {
      event.preventDefault();
      target.setPointerCapture?.(event.pointerId);
      move(event);
      const onMove = ev => move(ev);
      const onUp = () => {
        target.releasePointerCapture?.(event.pointerId);
        target.removeEventListener('pointermove', onMove);
        target.removeEventListener('pointerup', onUp);
        target.removeEventListener('pointercancel', onUp);
      };
      target.addEventListener('pointermove', onMove);
      target.addEventListener('pointerup', onUp);
      target.addEventListener('pointercancel', onUp);
    });
  };

  bindDrag(sv, event => {
    const rect = sv.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    s = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    v = clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1);
  });

  bindDrag(hue, event => {
    const rect = hue.getBoundingClientRect();
    if (!rect.width) return;
    h = clamp((event.clientX - rect.left) / rect.width, 0, 1) * 360;
  });

  hexInput.addEventListener('input', () => {
    const raw = hexInput.value.trim();
    const candidate = raw.startsWith('#') ? raw : `#${raw}`;
    if (!isHexColor(candidate)) return;
    ({ h, s, v } = hexToHsv(candidate));
    syncUI(true, false);
  });
  hexInput.addEventListener('blur', () => {
    hexInput.value = currentHex.toUpperCase();
  });
  hexInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onApply?.(currentHex);
    }
  });
  applyBtn.addEventListener('click', () => {
    onApply?.(currentHex);
  });

  syncUI(false, true);
  hexInput.value = startHex.toUpperCase();
}

module.exports = { renderColorPicker, renderColorSwatches, hexToHsv, hsvToHex };
