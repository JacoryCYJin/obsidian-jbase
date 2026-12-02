const { Notice, Scope } = require('obsidian');
const { fieldById, emptyValue, createRow, visibleRows } = require('./model');
const { decodeCells, parseCell, copyCells } = require('./clipboard');
const { isSystemTimeField } = require('./modified-time');

class GridInteraction {
  constructor(surface, table, fields, rows) {
    this.surface = surface;
    this.table = table;
    this.fields = fields;
    this.rows = rows;
    this.anchor = null;
    this.end = null;
    this.dragging = false;
    this.abort = new AbortController();
    this.scope = new Scope(surface.app.scope);
    this.scopeActive = false;
    for (const key of ['a', 'd', 'e', 'f', 's', 'z', 'y']) {
      this.scope.register(['Mod'], key, event => {
        if (this.editing(event.target)) return;
        this.keydown(event); return false;
      });
    }
    this.scope.register(['Mod', 'Shift'], 'z', event => {
      if (this.editing(event.target)) return;
      this.keydown(event); return false;
    });
    table.addEventListener('focusin', () => this.activateScope());
    table.addEventListener('focusout', () => queueMicrotask(() => {
      if (!table.contains(document.activeElement)) this.releaseScope();
    }));
    table.tabIndex = 0;
    table.setAttribute('role', 'grid');
    table.addEventListener('pointerdown', event => this.pointerDown(event));
    table.addEventListener('pointermove', event => {
      if (!this.dragging || event.buttons !== 1) return;
      const position = this.position(event.target);
      if (position) { this.end = position; this.paint(); }
    });
    document.addEventListener('pointerup', () => { this.dragging = false; }, { signal: this.abort.signal });
    document.addEventListener('click', event => this.dismissSelections(event), { signal: this.abort.signal });
    table.addEventListener('keydown', event => this.keydown(event));
    table.addEventListener('copy', event => this.copy(event));
    table.addEventListener('cut', event => this.copy(event, true));
    table.addEventListener('paste', event => this.paste(event));
    const selectedColumn = fields.findIndex(field => field.id === surface.selectedColumn);
    if (surface.selectedColumn && selectedColumn < 0) surface.selectedColumn = null;
    if (selectedColumn >= 0 && this.rows.length) {
      this.anchor = { row: 0, column: selectedColumn }; this.end = { row: this.rows.length - 1, column: selectedColumn }; this.paint();
    } else {
      const active = surface.activeCell;
      const cell = active && [...table.querySelectorAll('td[data-field-id]')].find(cell => cell.dataset.rowId === active.rowId && cell.dataset.fieldId === active.fieldId);
      if (cell) { this.anchor = this.position(cell); this.end = this.anchor; this.paint(); }
      this.paintColumnSelection();
    }
  }
  updateRows(rows, appended = false) {
    const { anchor, end } = this;
    const previousRows = this.rows;
    this.rows = rows;
    if (appended && !this.surface.selectedColumn) return;
    const selectedColumn = this.fields.findIndex(field => field.id === this.surface.selectedColumn);
    if (selectedColumn >= 0 && rows.length) {
      this.anchor = { row: 0, column: selectedColumn };
      this.end = { row: rows.length - 1, column: selectedColumn };
    } else {
      const position = previous => {
        const node = previous && previousRows[previous.row];
        if (!node) return null;
        let row = rows.indexOf(node);
        if (row < 0) row = rows.findIndex(candidate => candidate.dataset.rowId === node.dataset.rowId);
        return row >= 0 ? { row, column: previous.column } : null;
      };
      this.anchor = position(anchor) || position(end);
      this.end = position(end) || this.anchor;
    }
    if (this.end) {
      if (appended && end) this.cell(end)?.classList.remove('is-current-cell');
      this.paint(appended ? previousRows.length : 0);
    } else if (end) this.clearColumnSelection();
  }
  releaseScope() {
    if (this.scopeActive) { this.surface.app.keymap.popScope(this.scope); this.scopeActive = false; }
  }
  activateScope() {
    if (!this.scopeActive && document.activeElement === this.table) {
      this.surface.app.keymap.pushScope(this.scope); this.scopeActive = true;
    }
  }
  destroy() { this.releaseScope(); this.abort.abort(); }
  dismissSelections(event) {
    if (!this.table.isConnected) return;
    const target = event.target;
    if (target.closest('.fe-base-search-popover')) return;
    if (this.surface.selectedColumn && !target.closest('th[data-field-id]')) this.clearColumnSelection();
    const checkbox = target.closest('.fe-base-row-gutter input[type="checkbox"]');
    if (checkbox) return;
    if (this.surface.selected.size || this.surface.activeRowId && !target.closest('tr[data-row-id]')) {
      this.surface.selected.clear(); this.surface.activeRowId = null;
      this.surface.renderToolbar(); this.surface.renderBody();
    }
  }
  clearColumnSelection() {
    this.surface.selectedColumn = null; this.surface.activeCell = null; this.anchor = null; this.end = null;
    for (const cell of this.table.querySelectorAll('td[data-field-id]')) {
      cell.classList.remove('is-cell-selected', 'is-current-cell'); cell.setAttribute('aria-selected', 'false');
    }
    this.table.classList.remove('has-current-cell');
    this.paintColumnSelection();
  }
  position(target) {
    const cell = target.closest('td[data-field-id]');
    if (!cell || !this.table.contains(cell)) return null;
    return { row: this.rows.indexOf(cell.parentElement), column: this.fields.findIndex(field => field.id === cell.dataset.fieldId) };
  }
  cell(position) { return this.rows[position.row]?.querySelectorAll('td[data-field-id]')[position.column]; }
  editing(target) { return !!target.closest('input,textarea,select,[contenteditable=true]'); }
  pointerDown(event) {
    const position = this.position(event.target);
    if (!position || event.button !== 0 || this.editing(event.target)) return;
    this.surface.selectedColumn = null; this.paintColumnSelection();
    if (event.target.closest('button:not(.fe-base-single-value):not(.fe-base-multi-value)')) {
      this.anchor = position; this.end = position; this.paint(); return;
    }
    event.preventDefault();
    if (!event.shiftKey || !this.anchor) this.anchor = position;
    this.end = position;
    this.dragging = true;
    this.paint();
    this.table.focus({ preventScroll: true });
    this.activateScope();
  }
  bounds() {
    if (!this.anchor || !this.end) return null;
    return { top: Math.min(this.anchor.row, this.end.row), bottom: Math.max(this.anchor.row, this.end.row), left: Math.min(this.anchor.column, this.end.column), right: Math.max(this.anchor.column, this.end.column) };
  }
  paint(start = 0) {
    const bounds = this.bounds();
    if (!bounds) return;
    for (let row = start; row < this.rows.length; row++) {
      const cells = this.rows[row].querySelectorAll('td[data-field-id]');
      for (let column = 0; column < cells.length; column++) {
        const selected = row >= bounds.top && row <= bounds.bottom && column >= bounds.left && column <= bounds.right;
        cells[column].classList.toggle('is-cell-selected', selected);
        cells[column].classList.toggle('is-current-cell', row === this.end.row && column === this.end.column);
        cells[column].setAttribute('aria-selected', String(selected));
      }
    }
    const cell = this.cell(this.end);
    this.table.classList.toggle('has-current-cell', !!cell);
    this.surface.activeCell = { rowId: cell.dataset.rowId, fieldId: cell.dataset.fieldId };
    this.paintColumnSelection();
  }
  paintColumnSelection() {
    for (const header of this.table.querySelectorAll('th[data-field-id]')) {
      const selected = header.dataset.fieldId === this.surface.selectedColumn;
      header.classList.toggle('is-column-selected', selected);
      header.setAttribute('aria-selected', String(selected));
    }
  }
  selectColumn(fieldId) {
    const column = this.fields.findIndex(field => field.id === fieldId);
    if (column < 0) return;
    this.surface.selectedColumn = fieldId;
    if (this.rows.length) {
      this.anchor = { row: 0, column }; this.end = { row: this.rows.length - 1, column }; this.paint();
    } else { this.anchor = null; this.end = null; this.paintColumnSelection(); }
    this.table.focus({ preventScroll: true }); this.activateScope();
  }
  select(row, column, extend = false) {
    this.surface.selectedColumn = null;
    if (!this.rows.length || !this.fields.length) return;
    const next = { row: Math.max(0, Math.min(this.rows.length - 1, row)), column: Math.max(0, Math.min(this.fields.length - 1, column)) };
    if (!extend) this.anchor = next;
    this.end = next; this.paint();
    this.table.focus({ preventScroll: true });
    this.activateScope();
    this.cell(next).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  move(key, shift = false) {
    if (!this.end) return;
    let { row, column } = this.end;
    if (key === 'ArrowUp' || key === 'Enter') row += key === 'ArrowUp' || shift ? -1 : 1;
    if (key === 'ArrowDown') row++;
    if (key === 'ArrowLeft') column--;
    if (key === 'ArrowRight') column++;
    if (key === 'Tab') {
      column += shift ? -1 : 1;
      if (column >= this.fields.length) { column = 0; row++; }
      if (column < 0) { column = this.fields.length - 1; row--; }
    }
    this.select(row, column, key.startsWith('Arrow') && shift);
  }
  keydown(event) {
    if (this.editing(event.target) || event.isComposing) return;
    const command = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (command && ['z', 'y'].includes(key)) {
      event.preventDefault(); this.surface.restoreHistory(key === 'y' || event.shiftKey); return;
    }
    if (command && key === 's') { event.preventDefault(); this.surface.saveViewConfig(); this.surface.save().catch(error => new Notice(error.message)); return; }
    if (command && key === 'f') {
      event.preventDefault();
      if (this.surface.searchPanel) this.surface.searchPanel.querySelector('input')?.focus();
      else {
        const searchButton = this.surface.toolbar?.querySelector('button[aria-label="搜索记录"]');
        if (searchButton) this.surface.openSearchPanel({ currentTarget: searchButton });
      }
      return;
    }
    if (command && key === 'a') {
      event.preventDefault(); this.surface.selectedColumn = null;
      if (this.rows.length) { this.anchor = { row: 0, column: 0 }; this.end = { row: this.rows.length - 1, column: this.fields.length - 1 }; this.paint(); }
      return;
    }
    if (!this.end) return;
    if (command && key === 'd') { event.preventDefault(); this.fillDown(); return; }
    if (command && key === 'e') {
      event.preventDefault(); this.surface.openRecord(this.surface.doc.rows.find(row => row.id === this.cell(this.end).dataset.rowId)); return;
    }
    if (event.shiftKey && event.key === ' ') {
      event.preventDefault();
      this.surface.selected.add(this.cell(this.end).dataset.rowId); this.surface.renderToolbar(); this.surface.renderBody(); return;
    }
    if (event.key === 'Escape') { event.preventDefault(); this.surface.selectedColumn = null; this.anchor = this.end; this.paint(); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.clear(); return; }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(event.key)) {
      event.preventDefault(); this.move(event.key, event.shiftKey); return;
    }
    if (event.key === 'Enter' && event.shiftKey) {
      event.preventDefault();
      const current = this.surface.doc.rows.find(row => row.id === this.cell(this.end).dataset.rowId);
      const row = createRow(this.surface.doc.fields); row.parentId = current.parentId || null;
      this.surface.mutate(() => this.surface.doc.rows.splice(this.surface.doc.rows.indexOf(current) + (command ? 0 : 1), 0, row));
      return;
    }
    if (event.key === 'Enter' || event.key === 'F2' || (!command && !event.altKey && event.key.length === 1)) {
      event.preventDefault();
      const cell = this.cell(this.end), editor = cell.querySelector('.fe-base-cell-display');
      if (editor) this.surface.startCellEdit(cell, event.key.length === 1 ? event.key : undefined);
      else {
        const trigger = cell.querySelector('button,input');
        if (trigger?.feBaseEdit) { if (event.key === 'Enter' || event.key === 'F2') trigger.feBaseEdit(); }
        else trigger?.click();
      }
    }
  }
  selectedRows() {
    if (this.surface.selectedColumn) return visibleRows(this.surface.doc, this.surface.view, this.surface.primaryView);
    const bounds = this.bounds();
    return bounds ? this.rows.slice(bounds.top, bounds.bottom + 1).map(element => this.surface.doc.rows.find(row => row.id === element.dataset.rowId)) : [];
  }
  copy(event, cut = false) {
    if (this.editing(event.target) || !this.bounds()) return;
    const bounds = this.bounds(), fields = this.fields.slice(bounds.left, bounds.right + 1), rows = this.selectedRows();
    event.preventDefault();
    event.clipboardData.setData('text/plain', copyCells(rows, fields));
    event.clipboardData.setData('application/x-jdoc-base-cells', JSON.stringify({
      fields: fields.map(field => ({ id: field.id, type: field.type, options: field.options })),
      values: rows.map(row => fields.map(field => row.values[field.id] ?? emptyValue(field))),
    }));
    if (cut) this.clear();
  }
  paste(event) {
    if (this.editing(event.target) || !this.bounds()) return;
    event.preventDefault();
    try {
      const matrix = decodeCells(event.clipboardData.getData('text/plain'));
      const encoded = event.clipboardData.getData('application/x-jdoc-base-cells');
      const typed = encoded ? JSON.parse(encoded) : null;
      const bounds = this.bounds(), changes = [];
      const height = matrix.length === 1 && matrix[0].length === 1 ? bounds.bottom - bounds.top + 1 : matrix.length;
      const width = matrix.length === 1 && matrix[0].length === 1 ? bounds.right - bounds.left + 1 : matrix[0].length;
      if (bounds.top + height > this.rows.length || bounds.left + width > this.fields.length) throw new Error('粘贴范围超出当前表格，请先增加记录或字段。');
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const field = this.fields[bounds.left + x], sy = y % matrix.length, sx = x % matrix[0].length;
        if (isSystemTimeField(field)) continue;
        const sameType = typed?.fields?.[sx]?.type === field.type;
        const sameOptions = JSON.stringify(typed?.fields?.[sx]?.options) === JSON.stringify(field.options);
        const value = sameType && (sameOptions || !['singleSelect', 'multiSelect'].includes(field.type))
          ? typed.values[sy][sx] : parseCell(field, matrix[sy][sx]);
        changes.push({ row: this.surface.doc.rows.find(row => row.id === this.rows[bounds.top + y].dataset.rowId), field, value });
      }
      this.apply(changes);
    } catch (error) { new Notice(error.message); }
  }
  apply(changes) {
    const anchor = this.anchor, end = this.end;
    this.surface.mutate(() => {
      for (const { row, field, value } of changes) {
        if (!isSystemTimeField(field)) row.values[field.id] = JSON.parse(JSON.stringify(value));
      }
    });
    const grid = this.surface.grid;
    if (grid) { grid.anchor = anchor; grid.end = end; grid.paint(); grid.table.focus({ preventScroll: true }); grid.activateScope(); }
  }
  clear() {
    const bounds = this.bounds();
    if (!bounds) return;
    this.apply(this.selectedRows().flatMap(row => this.fields.slice(bounds.left, bounds.right + 1).map(field => ({ row, field, value: emptyValue(field) }))));
  }
  fillDown() {
    const bounds = this.bounds(), rows = this.selectedRows();
    if (!bounds || rows.length < 2) return;
    this.apply(rows.slice(1).flatMap(row => this.fields.slice(bounds.left, bounds.right + 1).map(field => ({ row, field, value: rows[0].values[field.id] ?? emptyValue(field) }))));
  }
}
module.exports = { GridInteraction };
