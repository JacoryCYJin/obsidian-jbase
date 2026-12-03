const { Notice, setIcon } = require('obsidian');
const {
  FIELD_TYPES, FIELD_TYPE_GROUPS, TYPE_ICONS, CURRENCIES, RATING_ICONS, PROGRESS_COLORS, DATE_FORMATS,
  currencySymbol, ratingRange, urlParts, uid, isHexColor, isDarkHexColor, applyOptionTagStyle,
  universalOptionIdFor, isUniversalOption, toggleMultiSelectValue,
} = require('./model');
const { MODIFIED_TIME, CREATED_TIME } = require('./modified-time');
const { openPanel, input, select, reorder, iconButton } = require('./panel');
const { renderColorPicker } = require('./color-picker');
const { createDateInput, closeDatePickers } = require('./date-picker');

const COLOR_FAMILIES = [
  ['blue', '克莱因蓝'],
  ['red', '朱砂红'],
  ['orange', '落日橙'],
  ['yellow', '赭石黄'],
  ['green', '松石绿'],
  ['purple', '鸢尾紫'],
  ['gray', '石墨灰'],
];
const COLOR_SHADES = [['deep', '深色'], ['base', '淡色']];
const COLORS = COLOR_SHADES.flatMap(([shade, shadeName]) =>
  COLOR_FAMILIES.map(([family, familyName]) => [shade === 'base' ? family : `${family}-${shade}`, `${familyName} · ${shadeName}`])
);

function section(parent, label) {
  const host = parent.createDiv({ cls: 'fe-base-field-section' });
  host.createDiv({ cls: 'fe-base-field-label', text: label });
  return host;
}
function colorDot(parent, color) {
  const custom = isHexColor(color);
  const dot = parent.createSpan({ cls: 'fe-base-field-color-dot', attr: { 'data-color': custom ? 'custom' : (color || 'gray') } });
  if (custom) dot.style.backgroundColor = color.trim();
  return dot;
}
function optionChip(parent, option, remove, isUniversal = false) {
  const chip = applyOptionTagStyle(parent.createSpan({ cls: 'fe-base-tag', text: option.name }), option.color, { isUniversal });
  if (remove) {
    const clear = chip.createEl('span', {
      cls: 'fe-base-drawer-tag-x',
      text: '×',
      attr: { role: 'button', tabindex: '0', 'aria-label': `清除默认值 ${option.name}` },
    });
    clear.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); remove(); });
    clear.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); remove(); }
    });
  }
  return chip;
}
function renderRatingStars(container, field, current, onPick) {
  const [min, max] = ratingRange(field);
  const iconDef = RATING_ICONS.find(([id]) => id === field.ratingIcon) || RATING_ICONS[0];
  const activeColor = iconDef[3];
  const row = container.createDiv({ cls: 'fe-base-rating-row' });
  for (let score = min; score <= max; score++) {
    const filled = current !== '' && current != null && Number(current) >= score;
    const btn = row.createEl('button', {
      cls: `fe-base-rating-item ${filled ? 'is-filled' : ''}`,
      attr: { type: 'button', 'aria-label': `评分 ${score}`, title: String(score) },
    });
    if (filled) btn.style.color = activeColor;
    if (iconDef[0] === 'nps') btn.textContent = String(score);
    else setIcon(btn, iconDef[2]);
    btn.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      onPick(Number(current) === score ? '' : score);
    });
  }
  return row;
}
function openFieldEditor(surface, anchor, field, onSave) {
  const value = JSON.parse(JSON.stringify(field || { id: uid('field'), name: '', type: 'text', width: 180, options: [] }));
  let focusTitle = true;
  let dialog;
  let closeDefaultList = null;
  const cleanupDefaultList = () => {
    closeDatePickers();
    closeDefaultList?.();
    closeDefaultList = null;
    for (const stale of document.querySelectorAll('.fe-base-field-default-list')) stale.remove();
  };
  const submit = close => {
    if (!value.name.trim()) { new Notice('请输入字段标题。'); return; }
    if (['singleSelect', 'multiSelect'].includes(value.type) && value.options.some(option => !option.name.trim())) { new Notice('请填写所有选项名称。'); return; }
    value.name = value.name.trim();
    if (onSave(value) !== false) close();
  };
  dialog = openPanel(surface, anchor, '字段设置', (content, close, refresh) => {
    cleanupDefaultList();
    const titleSection = section(content, '标题');
    const title = titleSection.createEl('input', { cls: 'fe-base-field-title-input', attr: { type: 'text', 'aria-label': '字段标题', placeholder: '请输入字段标题' } });
    title.value = value.name;
    title.addEventListener('input', () => { value.name = title.value; });

    const typeSection = section(content, '字段类型');
    const typeBox = typeSection.createDiv({ cls: 'fe-base-field-type-box' });
    const typeTrigger = typeBox.createEl('button', { cls: 'fe-base-field-type-trigger', attr: { type: 'button', 'aria-label': '选择字段类型', 'aria-expanded': 'false' } });
    setIcon(typeTrigger, TYPE_ICONS[value.type] || 'link');
    typeTrigger.createSpan({ text: FIELD_TYPES.find(([id]) => id === value.type)?.[1] || value.type });
    const typeArrow = typeTrigger.createSpan({ cls: 'fe-base-field-type-arrow' }); setIcon(typeArrow, 'chevron-right');
    const typeList = typeBox.createDiv({ cls: 'fe-base-field-type-list', attr: { hidden: '', role: 'menu' } });
    const typeSearchWrap = typeList.createDiv({ cls: 'fe-base-field-type-search' });
    setIcon(typeSearchWrap, 'search');
    const typeSearch = typeSearchWrap.createEl('input', { attr: { type: 'search', placeholder: '搜索', 'aria-label': '搜索字段类型' } });
    const typeItemsHost = typeList.createDiv({ cls: 'fe-base-field-type-items' });
    const renderTypeItems = (query = '') => {
      typeItemsHost.replaceChildren();
      const q = query.trim().toLowerCase();
      for (const [groupName, items] of FIELD_TYPE_GROUPS) {
        const matched = q ? items.filter(([id, name]) => name.toLowerCase().includes(q) || id.toLowerCase().includes(q)) : items;
        if (!matched.length) continue;
        typeItemsHost.createDiv({ cls: 'fe-base-field-type-group-label', text: groupName });
        for (const [id, name] of matched) {
          const item = typeItemsHost.createEl('button', { cls: `fe-base-field-type-option ${id === value.type ? 'is-active' : ''}`, attr: { type: 'button', role: 'menuitemradio', 'aria-checked': String(id === value.type) } });
          setIcon(item, TYPE_ICONS[id] || 'link'); item.createSpan({ text: name });
          if (id === value.type) setIcon(item.createSpan({ cls: 'fe-base-field-type-check' }), 'check');
          item.addEventListener('click', () => {
            value.type = id;
            delete value.defaultValue;
            if (id !== 'multiSelect') delete value.universalOptionId;
            value.options ||= [];
            if (id === 'currency') { value.currency ||= 'CNY'; if (value.precision == null) value.precision = 2; }
            if (id === 'progress') { value.progressFormat ||= 'percent'; value.progressColor ||= 'blue'; if (value.precision == null) value.precision = 0; }
            if (id === 'rating') { value.ratingIcon ||= 'star'; value.ratingMin ??= 1; value.ratingMax ??= 5; }
            if (id === 'date' || id === CREATED_TIME || id === MODIFIED_TIME) { value.dateFormat ||= 'slash'; }
            refresh();
          });
        }
      }
    };
    renderTypeItems();
    typeSearch.addEventListener('input', () => renderTypeItems(typeSearch.value));

    const positionTypeList = () => {
      const triggerRect = typeTrigger.getBoundingClientRect(), listRect = typeList.getBoundingClientRect();
      const left = triggerRect.left - listRect.width - 6 >= 8 ? triggerRect.left - listRect.width - 6 : Math.min(triggerRect.right + 6, window.innerWidth - listRect.width - 8);
      typeList.style.left = `${Math.max(8, left)}px`;
      typeList.style.top = `${Math.max(8, Math.min(triggerRect.top - 4, window.innerHeight - listRect.height - 8))}px`;
    };
    typeTrigger.addEventListener('click', () => {
      const open = typeList.hasAttribute('hidden');
      typeList.toggleAttribute('hidden', !open); typeTrigger.setAttribute('aria-expanded', String(open));
      if (open) { positionTypeList(); typeSearch.focus(); }
    });
    typeTrigger.addEventListener('keydown', event => {
      if (!['ArrowRight', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); if (typeList.hasAttribute('hidden')) typeTrigger.click(); typeItemsHost.querySelector('button')?.focus();
    });
    typeList.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); typeList.setAttribute('hidden', ''); typeTrigger.setAttribute('aria-expanded', 'false'); typeTrigger.focus();
    });
    content.addEventListener('pointerdown', event => {
      if (!typeBox.contains(event.target)) { typeList.setAttribute('hidden', ''); typeTrigger.setAttribute('aria-expanded', 'false'); }
    });

    if (['singleSelect', 'multiSelect'].includes(value.type)) {
      const pinUniversal = () => {
        if (value.type !== 'multiSelect' || !value.universalOptionId) return;
        const idx = value.options.findIndex(item => item.id === value.universalOptionId);
        if (idx < 0) delete value.universalOptionId;
        else if (idx > 0) value.options.unshift(value.options.splice(idx, 1)[0]);
      };
      pinUniversal();
      const optionsSection = section(content, '选项内容');
      const optionsBox = optionsSection.createDiv({ cls: 'fe-base-field-options-box' });
      const optionsHead = optionsBox.createDiv({ cls: 'fe-base-field-options-head' });
      const add = optionsHead.createEl('button', { cls: 'fe-base-field-add-option', attr: { type: 'button' } });
      setIcon(add, 'plus'); add.appendText('添加选项');
      add.addEventListener('click', () => { value.options.push({ id: uid('option'), name: '', color: 'blue' }); refresh(); });
      if (value.type === 'multiSelect') {
        const univLabel = optionsHead.createEl('label', { cls: 'fe-base-field-universal-toggle' });
        const univCheck = univLabel.createEl('input', { attr: { type: 'checkbox', 'aria-label': '启用通用选项' } });
        univCheck.checked = !!universalOptionIdFor(value);
        univLabel.createSpan({ text: '启用通用选项' });
        univCheck.addEventListener('change', () => {
          if (univCheck.checked) {
            let idx = value.options.findIndex(item => item.id === value.universalOptionId || item.name.trim() === '通用');
            if (idx < 0) {
              value.options.unshift({ id: uid('option'), name: '通用', color: 'yellow' });
              idx = 0;
            } else if (idx > 0) {
              value.options.unshift(value.options.splice(idx, 1)[0]);
            }
            value.universalOptionId = value.options[0].id;
          } else {
            delete value.universalOptionId;
          }
          refresh();
        });
      }
      const rows = optionsBox.createDiv({ cls: 'fe-base-field-options' });
      value.options.forEach((option, index) => {
        const isUniv = value.type === 'multiSelect' && option.id === value.universalOptionId;
        const row = rows.createDiv({ cls: `fe-base-field-option-row${isUniv ? ' is-universal-option' : ''}` });
        if (isUniv) {
          const pin = row.createSpan({
            cls: 'fe-base-field-universal-pin',
            attr: { 'aria-label': '通用选项固定置顶，不可拖动', title: '通用选项固定置顶，不可拖动' },
          });
          setIcon(pin, 'crown');
        } else {
          reorder(rows, row, value.options, index, () => { pinUniversal(); refresh(); });
        }
        const colorHost = row.createDiv({ cls: 'fe-base-field-color-picker' });
        const isDarkColor = isHexColor(option.color) ? isDarkHexColor(option.color) : /-(deep|dark|bright)$/.test(option.color || '');
        const color = colorHost.createEl('button', { cls: isDarkColor ? 'fe-base-field-color-button' : 'fe-base-field-color-button is-light-color', attr: { type: 'button', 'aria-label': `选项颜色 ${option.name || index + 1}` } });
        setIcon(color, 'chevron-down');
        const dot = colorDot(color, option.color);
        const colors = colorHost.createDiv({ cls: 'fe-base-field-color-list', attr: { hidden: '' } });
        const repositionPalette = () => {
          const triggerRect = color.getBoundingClientRect(), paletteRect = colors.getBoundingClientRect();
          colors.style.left = `${Math.max(8, Math.min(triggerRect.left - 112, window.innerWidth - paletteRect.width - 8))}px`;
          colors.style.top = `${triggerRect.bottom + paletteRect.height + 6 > window.innerHeight ? Math.max(8, triggerRect.top - paletteRect.height - 6) : triggerRect.bottom + 6}px`;
        };
        color.addEventListener('click', () => {
          const open = colors.hasAttribute('hidden');
          for (const other of rows.querySelectorAll('.fe-base-field-color-list:not([hidden])')) {
            if (other !== colors) other.setAttribute('hidden', '');
          }
          colors.toggleAttribute('hidden', !open);
          if (!open) return;
          repositionPalette();
        });
        for (const [id, name] of COLORS) {
          const choice = colors.createEl('button', { cls: `fe-base-field-color-choice ${id === option.color ? 'is-active' : ''}`, attr: { type: 'button', 'aria-label': name, title: name, 'aria-pressed': String(id === option.color) } });
          colorDot(choice, id);
          choice.addEventListener('click', () => { option.color = id; refresh(); });
        }
        const customActive = isHexColor(option.color);
        const customToggle = colors.createEl('button', {
          cls: `fe-base-field-color-custom ${customActive ? 'is-active' : ''}`,
          attr: { type: 'button', 'aria-expanded': 'false' },
        });
        customToggle.createSpan({ cls: 'fe-base-field-color-wheel' });
        customToggle.createSpan({ cls: 'fe-base-field-color-custom-label', text: '自定义颜色' });
        const customArrow = customToggle.createSpan({ cls: 'fe-base-field-color-custom-arrow' });
        setIcon(customArrow, 'chevron-down');
        const customBody = colors.createDiv({ cls: 'fe-base-field-color-custom-body', attr: { hidden: '' } });
        customToggle.addEventListener('click', () => {
          const expanding = customBody.hasAttribute('hidden');
          customBody.toggleAttribute('hidden', !expanding);
          customToggle.setAttribute('aria-expanded', String(expanding));
          if (expanding) {
            customBody.replaceChildren();
            renderColorPicker(customBody, isHexColor(option.color) ? option.color : '#3370ff', {
              label: option.name || '预览',
              onInput: hex => {
                option.color = hex;
                dot.dataset.color = 'custom';
                dot.style.backgroundColor = hex;
                color.classList.toggle('is-light-color', !isDarkHexColor(hex));
                customToggle.classList.add('is-active');
                for (const el of colors.querySelectorAll('.fe-base-field-color-choice.is-active')) el.classList.remove('is-active');
              },
              onApply: hex => {
                option.color = hex;
                refresh();
              },
            });
          }
          repositionPalette();
        });
        const nameInput = row.createEl('input', { cls: 'fe-base-field-option-input', attr: { type: 'text', 'aria-label': `选项名称 ${index + 1}`, placeholder: '请输入选项' } });
        nameInput.value = option.name;
        nameInput.addEventListener('input', () => { option.name = nameInput.value; });
        nameInput.addEventListener('change', refresh);
        iconButton(row, '删除选项', 'x', () => {
          value.options.splice(index, 1);
          if (option.id === value.universalOptionId) delete value.universalOptionId;
          if (value.type === 'singleSelect' && value.defaultValue === option.id) value.defaultValue = '';
          if (value.type === 'multiSelect' && Array.isArray(value.defaultValue)) value.defaultValue = value.defaultValue.filter(id => id !== option.id);
          refresh();
        });
      });
      const defaults = section(content, '默认值');
      const defaultHost = defaults.createDiv({ cls: 'fe-base-field-default-select' });
      const defaultTrigger = defaultHost.createDiv({ cls: 'fe-base-field-default-trigger', attr: { role: 'button', tabindex: '0', 'aria-label': '设置默认值', 'aria-expanded': 'false' } });
      const selected = defaultTrigger.createSpan({ cls: 'fe-base-field-default-values' });
      const ids = value.type === 'singleSelect' ? [value.defaultValue] : Array.isArray(value.defaultValue) ? value.defaultValue : [];
      const selectedOptions = ids.map(id => value.options.find(option => option.id === id)).filter(Boolean);
      if (!selectedOptions.length) selected.createSpan({ cls: 'fe-base-field-default-placeholder', text: '请选择选项' });
      for (const option of selectedOptions) optionChip(selected, option, () => {
        if (value.type === 'singleSelect') value.defaultValue = '';
        else value.defaultValue = (value.defaultValue || []).filter(id => id !== option.id);
        refresh();
      }, isUniversalOption(value, option));
      const defaultArrow = defaultTrigger.createSpan({ cls: 'fe-base-field-default-arrow' }); setIcon(defaultArrow, 'chevron-down');
      const openDefaultList = () => {
        if (closeDefaultList) { cleanupDefaultList(); return; }
        const defaultList = document.body.createDiv({ cls: 'fe-base-field-default-list', attr: { role: 'listbox', 'aria-label': '选择默认值' } });
        const optSearch = defaultList.createEl('input', { cls: 'fe-base-field-option-search', attr: { type: 'search', placeholder: '查找选项', 'aria-label': '查找选项' } });
        const optItemsHost = defaultList.createDiv({ cls: 'fe-base-field-default-items' });
        const positionList = () => {
          const rect = defaultTrigger.getBoundingClientRect();
          defaultList.style.width = `${rect.width}px`;
          const left = Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8));
          const listHeight = defaultList.getBoundingClientRect().height;
          const top = rect.bottom + 4 + listHeight <= window.innerHeight - 8
            ? rect.bottom + 4
            : Math.max(8, rect.top - listHeight - 4);
          defaultList.style.left = `${left}px`;
          defaultList.style.top = `${top}px`;
        };
        const renderDefaultOptions = (q = '') => {
          optItemsHost.replaceChildren();
          const term = q.trim().toLowerCase();
          for (const option of value.options) {
            if (term && !option.name.toLowerCase().includes(term)) continue;
            const isSelected = ids.includes(option.id);
            const item = optItemsHost.createEl('button', { cls: 'fe-base-field-default-option', attr: { type: 'button', 'aria-pressed': String(isSelected) } });
            if (value.type === 'multiSelect') {
              const check = item.createEl('input', { attr: { type: 'checkbox', tabindex: '-1' } }); check.checked = isSelected;
            }
            optionChip(item, option, null, isUniversalOption(value, option));
            if (value.type === 'singleSelect' && isSelected) {
              const check = item.createSpan({ cls: 'fe-base-field-default-check' });
              setIcon(check, 'check');
            }
            item.addEventListener('click', () => {
              if (value.type === 'singleSelect') value.defaultValue = option.id;
              else value.defaultValue = toggleMultiSelectValue(value, value.defaultValue, option.id, !isSelected);
              cleanupDefaultList();
              refresh();
            });
          }
        };
        const onPointerDown = event => {
          if (!defaultList.contains(event.target) && !defaultTrigger.contains(event.target)) cleanupDefaultList();
        };
        const onKeyDown = event => {
          if (event.key === 'Escape') { event.stopPropagation(); cleanupDefaultList(); defaultTrigger.focus(); }
        };
        const onScroll = event => {
          if (!defaultList.contains(event.target)) cleanupDefaultList();
        };
        closeDefaultList = () => {
          defaultList.remove();
          if (defaultTrigger.isConnected) defaultTrigger.setAttribute('aria-expanded', 'false');
          document.removeEventListener('pointerdown', onPointerDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
          document.removeEventListener('scroll', onScroll, true);
          window.removeEventListener('resize', cleanupDefaultList);
        };
        renderDefaultOptions();
        optSearch.addEventListener('input', () => { renderDefaultOptions(optSearch.value); positionList(); });
        defaultTrigger.setAttribute('aria-expanded', 'true');
        positionList();
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        document.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', cleanupDefaultList);
        optSearch.focus();
      };
      defaultTrigger.addEventListener('click', openDefaultList);
      defaultTrigger.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key)) return;
        event.preventDefault(); defaultTrigger.click();
      });
    } else if (value.type === 'number') {
      const format = section(content, '数字格式');
      const currentFmt = value.numberFormat === 'percentDecimal' ? 'percentDecimal'
        : value.numberFormat === 'percent' ? 'percent'
        : value.numberFormat === 'thousandsDecimal' ? 'thousandsDecimal'
        : value.numberFormat === 'thousands' ? 'thousands'
        : value.precision === 0 ? 'integer'
        : value.precision != null ? `decimal-${value.precision}` : 'plain';
      select(format, '数字格式', currentFmt, [
        ['plain', '常规'],
        ['integer', '整数'],
        ['thousands', '千分位'],
        ['thousandsDecimal', '千分位（小数点）'],
        ['decimal-1', '保留 1 位小数'],
        ['decimal-2', '保留 2 位小数'],
        ['decimal-3', '保留 3 位小数'],
        ['decimal-4', '保留 4 位小数'],
        ['percent', '百分比'],
        ['percentDecimal', '百分比（小数点）'],
      ], next => {
        if (next === 'plain') { value.numberFormat = 'plain'; delete value.precision; }
        else if (next === 'integer') { value.numberFormat = 'integer'; value.precision = 0; }
        else if (next === 'thousands') { value.numberFormat = 'thousands'; value.precision = 0; }
        else if (next === 'thousandsDecimal') { value.numberFormat = 'thousandsDecimal'; value.precision = 2; }
        else if (next.startsWith('decimal-')) { value.numberFormat = 'plain'; value.precision = Number(next.split('-')[1]); }
        else if (next === 'percent') { value.numberFormat = 'percent'; value.precision = 0; }
        else if (next === 'percentDecimal') { value.numberFormat = 'percentDecimal'; value.precision = 2; }
        refresh();
      });
      const defaults = section(content, '默认值');
      const number = input(defaults, '默认数值', value.defaultValue, next => { value.defaultValue = next === '' ? '' : Number(next); }, 'number');
      number.placeholder = '请输入数值';
    } else if (value.type === 'date' || value.type === MODIFIED_TIME || value.type === CREATED_TIME) {
      const format = section(content, '日期格式');
      select(format, '日期格式', value.dateFormat || 'slash', DATE_FORMATS, next => { value.dateFormat = next; });
      if (value.type === 'date') {
        const defaults = section(content, '默认值');
        const mode = value.defaultValue === 'now' ? 'now' : value.defaultValue ? 'fixed' : '';
        select(defaults, '默认日期模式', mode, [['', '无'], ['now', '添加新记录的创建时间'], ['fixed', '选择具体日期']], next => {
          value.defaultValue = next === 'now' ? 'now' : next === 'fixed' ? (value.defaultValue && value.defaultValue !== 'now' ? value.defaultValue : new Date().toISOString().slice(0, 10)) : '';
          refresh();
        });
        if (mode === 'fixed') {
          createDateInput(defaults, { value: value.defaultValue, label: '默认日期', inputClass: 'fe-base-config-input', onChange: next => { value.defaultValue = next; } });
        }
      }
    } else if (value.type === 'text') {
      const defaults = section(content, '默认值');
      const text = defaults.createEl('textarea', { cls: 'fe-base-field-default-text', attr: { 'aria-label': '默认值', placeholder: '请输入默认值', rows: '3' } });
      text.value = value.defaultValue || '';
      text.addEventListener('input', () => { value.defaultValue = text.value; });
    } else if (value.type === 'url') {
      const defaults = section(content, '默认值');
      const parts = urlParts(value.defaultValue);
      const sync = (url, text) => {
        if (!url && !text) value.defaultValue = '';
        else if (text) value.defaultValue = { url, text };
        else value.defaultValue = url;
      };
      const urlInput = input(defaults, '默认超链接', parts.url, next => { parts.url = next; sync(parts.url, parts.text); });
      urlInput.placeholder = '请输入超链接';
      const textInput = input(defaults, '默认文本', parts.text, next => { parts.text = next; sync(parts.url, parts.text); });
      textInput.placeholder = '请输入文本';
    } else if (value.type === 'currency') {
      const curSection = section(content, '货币');
      select(curSection, '货币', value.currency || 'CNY', CURRENCIES.map(([code, sym, name]) => [code, `${code} - ${sym} ${name}`]), next => {
        value.currency = next; refresh();
      });
      const sym = currencySymbol(value.currency || 'CNY');
      const precSection = section(content, '小数位数');
      const precOptions = [
        ['0', `整数（${sym}1,000）`],
        ['1', `1 位（${sym}1,000.0）`],
        ['2', `2 位（${sym}1,000.00）`],
        ['3', `3 位（${sym}1,000.000）`],
        ['4', `4 位（${sym}1,000.0000）`],
      ];
      select(precSection, '小数位数', String(value.precision ?? 2), precOptions, next => { value.precision = Number(next); });
      const defaults = section(content, '默认值');
      const num = input(defaults, '默认数值', value.defaultValue, next => { value.defaultValue = next === '' ? '' : Number(next); }, 'number');
      num.placeholder = '请输入数值';
    } else if (value.type === 'progress') {
      const formatRow = content.createDiv({ cls: 'fe-base-field-inline-row' });
      const fmtSec = section(formatRow, '数字格式');
      select(fmtSec, '数字格式', value.progressFormat || 'percent', [['percent', '百分比'], ['number', '数值']], next => { value.progressFormat = next; refresh(); });
      const precSec = section(formatRow, '小数位数');
      select(precSec, '小数位数', String(value.precision ?? 0), [['0', '整数'], ['1', '1 位'], ['2', '2 位']], next => { value.precision = Number(next); });

      const colorSec = section(content, '进度条颜色');
      const swatches = colorSec.createDiv({ cls: 'fe-base-progress-swatches' });
      for (const [id, name, bg] of PROGRESS_COLORS) {
        const swatch = swatches.createEl('button', {
          cls: `fe-base-progress-swatch ${(value.progressColor || 'blue') === id ? 'is-active' : ''}`,
          attr: { type: 'button', 'aria-label': name, title: name },
        });
        swatch.style.background = bg;
        swatch.addEventListener('click', () => { value.progressColor = id; refresh(); });
      }

      const customSec = content.createDiv({ cls: 'fe-base-field-toggle-row' });
      customSec.createSpan({ text: '自定义进度条值' });
      const toggle = customSec.createEl('input', { attr: { type: 'checkbox', 'aria-label': '自定义进度条值' } });
      toggle.checked = !!value.customProgress;
      toggle.addEventListener('change', () => {
        value.customProgress = toggle.checked;
        if (toggle.checked) { value.progressStart ??= 0; value.progressTarget ??= 100; }
        refresh();
      });
      if (value.customProgress) {
        const rangeRow = content.createDiv({ cls: 'fe-base-field-inline-row' });
        const startSec = section(rangeRow, '起始值');
        input(startSec, '起始值', value.progressStart ?? 0, next => { value.progressStart = next === '' ? 0 : Number(next); }, 'number');
        const targetSec = section(rangeRow, '目标值');
        input(targetSec, '目标值', value.progressTarget ?? 100, next => { value.progressTarget = next === '' ? 100 : Number(next); }, 'number');
      }

      const defaults = section(content, '默认值');
      const num = input(defaults, '默认进度', value.defaultValue, next => { value.defaultValue = next === '' ? '' : Number(next); }, 'number');
      num.placeholder = value.progressFormat === 'number' ? '请输入数值' : '0 ~ 100';
    } else if (value.type === 'rating') {
      const iconSec = section(content, '图形');
      const iconRow = iconSec.createDiv({ cls: 'fe-base-rating-icon-picker' });
      for (const [id, name, iconName, color] of RATING_ICONS) {
        const btn = iconRow.createEl('button', {
          cls: `fe-base-rating-icon-choice ${(value.ratingIcon || 'star') === id ? 'is-active' : ''}`,
          attr: { type: 'button', 'aria-label': name, title: name },
        });
        btn.style.color = color;
        if (id === 'nps') btn.textContent = '123';
        else setIcon(btn, iconName);
        btn.addEventListener('click', () => { value.ratingIcon = id; refresh(); });
      }
      const rangeSec = section(content, '分值');
      const rangeRow = rangeSec.createDiv({ cls: 'fe-base-field-range-row' });
      select(rangeRow, '起始分值', String(value.ratingMin === 0 ? 0 : 1), [['0', '0'], ['1', '1']], next => { value.ratingMin = Number(next); refresh(); });
      rangeRow.createSpan({ text: '~' });
      select(rangeRow, '最高分值', String(value.ratingMax || 5), Array.from({ length: 10 }, (_, i) => [String(i + 1), String(i + 1)]), next => {
        value.ratingMax = Number(next);
        if (value.defaultValue && Number(value.defaultValue) > value.ratingMax) value.defaultValue = value.ratingMax;
        refresh();
      });
      const defaults = section(content, '默认值');
      renderRatingStars(defaults, value, value.defaultValue, next => { value.defaultValue = next; refresh(); });
    }

    const footer = content.createDiv({ cls: 'fe-base-field-footer' });
    const cancel = footer.createEl('button', { cls: 'fe-base-field-cancel', text: '取消', attr: { type: 'button' } });
    cancel.addEventListener('click', close);
    const confirm = footer.createEl('button', { cls: 'fe-base-field-confirm', text: '确定', attr: { type: 'button' } });
    confirm.addEventListener('click', () => submit(close));
    if (focusTitle) {
      focusTitle = false;
      queueMicrotask(() => { title.focus(); title.select(); });
    }
  }, false, { className: 'fe-base-field-editor', hideTitle: true, save: () => submit(dialog.close), onClose: cleanupDefaultList });
  return dialog;
}
module.exports = { openFieldEditor, renderRatingStars };
