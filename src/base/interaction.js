const { Notice, Scope } = require('obsidian');
const { emptyValue, createRow, visibleRows } = require('./model');
const { decodeCells, parseCell, copyCells } = require('./clipboard');
const { isSystemTimeField } = require('./modified-time');

class GridInteraction {
  constructor(surface, table, fields, adapter) {
    this.surface = surface;
    this.table = table;
    this.fields = fields;
    this.adapter = adapter;
    this.groupKeys = adapter.groupKeys || [];
    this.fieldIndexById = new Map(fields.map((field, index) => [field.id, index]));
    this.anchor = null;
    this.end = null;
    this.dragging = false;
    this.paintedBounds = null;
    this.paintedCurrentCell = null;
    this.dragFrame = 0;
    this.pendingDragEnd = null;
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
      if (!position) return;
      const latest = this.pendingDragEnd || this.end;
      if (latest && latest.row === position.row && latest.column === position.column) return;
      this.pendingDragEnd = position;
      if (!this.dragFrame) {
        this.dragFrame = window.requestAnimationFrame(() => this.flushDragPaint());
      }
    });
    const finishDrag = () => {
      if (this.dragFrame) { window.cancelAnimationFrame(this.dragFrame); this.dragFrame = 0; }
      if (this.pendingDragEnd) {
        this.end = this.pendingDragEnd;
        this.pendingDragEnd = null;
        this.paint();
      }
      this.dragging = false;
    };
    document.addEventListener('pointerup', finishDrag, { signal: this.abort.signal });
    document.addEventListener('pointercancel', finishDrag, { signal: this.abort.signal });
    document.addEventListener('click', event => this.dismissSelections(event), { signal: this.abort.signal });
    table.addEventListener('keydown', event => this.keydown(event));
    table.addEventListener('copy', event => this.copy(event));
    table.addEventListener('cut', event => this.copy(event, true));
    table.addEventListener('paste', event => this.paste(event));

    const rowCount = this.adapter.rowCount();
    const selectedColumn = fields.findIndex(field => field.id === surface.selectedColumn);
    if (surface.selectedColumn && selectedColumn < 0) surface.selectedColumn = null;
    if (selectedColumn >= 0 && rowCount) {
      this.anchor = { row: 0, column: selectedColumn };
      this.end = { row: rowCount - 1, column: selectedColumn };
      this.paint();
    } else {
      const active = surface.activeCell;
      const rowIndex = active ? this.adapter.getRecordIndexById(active.rowId) : undefined;
      const columnIndex = active ? this.fieldIndexById.get(active.fieldId) : undefined;
      if (rowIndex !== undefined && columnIndex !== undefined) {
        this.anchor = { row: rowIndex, column: columnIndex };
        this.end = this.anchor;
        this.paint();
      }
      this.paintColumnSelection();
    }
  }
  revealRow(id) { return this.adapter.revealRow(id); }
  syncRowSelection(changedIds = null) { this.adapter.syncRowSelection(changedIds); }
  syncViewport() { this.adapter.syncViewport(); }
  flushDragPaint() {
    this.dragFrame = 0;
    if (!this.pendingDragEnd) return;
    this.end = this.pendingDragEnd;
    this.pendingDragEnd = null;
    this.paint();
  }
  releaseScope() {
    if (this.scopeActive) { this.surface.app.keymap.popScope(this.scope); this.scopeActive = false; }
  }
  activateScope() {
    if (!this.scopeActive && document.activeElement === this.table) {
      this.surface.app.keymap.pushScope(this.scope); this.scopeActive = true;
    }
  }
  destroy() {
    if (this.dragFrame) { window.cancelAnimationFrame(this.dragFrame); this.dragFrame = 0; }
    this.pendingDragEnd = null;
    this.adapter.destroy?.();
    this.releaseScope();
    this.abort.abort();
  }
  dismissSelections(event) {
    if (!this.table.isConnected) return;
    const target = event.target;
    if (target.closest('.fe-base-search-popover,.fe-base-config-popover,.fe-base-date-popover,.fe-base-action-menu,.fe-base-multiselect,.fe-base-field-default-list,.fe-base-record-drawer,.modal-container,.menu')) return;
    if (this.surface.selectedColumn && !target.closest('th[data-field-id]')) this.clearColumnSelection();
    const checkbox = target.closest('.fe-base-row-gutter input[type="checkbox"]');
    if (checkbox) return;
    const columnHeader = this.table.contains(target) && target.closest('th[data-field-id]');
    if (!this.position(target) && !columnHeader && (this.anchor || this.end || this.surface.activeCell)) {
      if (this.surface.finishCellEdit?.() === false) return;
      (this.surface.grid || this).clearColumnSelection();
    }
    const ownRow = this.table.contains(target) && target.closest('tr[data-row-id]');
    if (this.surface.selected.size || (this.surface.activeRowId && !ownRow)) {
      const changed = [...this.surface.selected];
      if (this.surface.activeRowId) changed.push(this.surface.activeRowId);
      this.surface.selected.clear();
      this.surface.activeRowId = null;
      this.surface.syncRowSelection(changed);
    }
  }
  clearColumnSelection() {
    if (this.dragFrame) { window.cancelAnimationFrame(this.dragFrame); this.dragFrame = 0; }
    this.pendingDragEnd = null;
    this.dragging = false;
    this.surface.selectedColumn = null;
    this.surface.activeCell = null;
    this.anchor = null;
    this.end = null;
    this.paint();
  }
  position(target) {
    const cell = target.closest('td[data-field-id]');
    if (!cell || !this.table.contains(cell)) return null;
    const rawRow = cell.parentElement?.dataset.recordIndex;
    if (rawRow === undefined) return null;
    const row = Number(rawRow);
    const column = this.fieldIndexById.get(cell.dataset.fieldId);
    if (!Number.isInteger(row) || row < 0 || column === undefined) return null;
    return { row, column };
  }
  cell(position) {
    if (!position) return null;
    return this.adapter.getMountedEntry(position.row)?.cells[position.column] || null;
  }
  editing(target) { return !!target.closest('input,textarea,select,[contenteditable=true]'); }
  pointerDown(event) {
    const position = this.position(event.target);
    if (!position || event.button !== 0 || this.editing(event.target)) return;
    if (this.dragFrame) { window.cancelAnimationFrame(this.dragFrame); this.dragFrame = 0; }
    this.pendingDragEnd = null;
    this.surface.selectedColumn = null;
    this.paintColumnSelection();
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
    return {
      top: Math.min(this.anchor.row, this.end.row),
      bottom: Math.max(this.anchor.row, this.end.row),
      left: Math.min(this.anchor.column, this.end.column),
      right: Math.max(this.anchor.column, this.end.column),
    };
  }
  applySelectionToEntry(entry) {
    const bounds = this.bounds();
    if (!bounds) return;
    const row = entry.recordIndex;
    if (row >= bounds.top && row <= bounds.bottom) {
      for (let column = bounds.left; column <= bounds.right && column < entry.cells.length; column++) {
        entry.cells[column].classList.add('is-cell-selected');
        entry.cells[column].setAttribute('aria-selected', 'true');
      }
    }
    if (this.end && row === this.end.row) {
      const currentCell = entry.cells[this.end.column] || null;
      if (this.paintedCurrentCell && this.paintedCurrentCell !== currentCell) {
        this.paintedCurrentCell.classList.remove('is-current-cell');
        this.paintedCurrentCell.parentElement?.classList.remove('has-current-title-cell');
      }
      if (currentCell) {
        currentCell.classList.add('is-current-cell');
        currentCell.parentElement.classList.toggle('has-current-title-cell', currentCell.classList.contains('fe-base-title-cell'));
      }
      this.paintedCurrentCell = currentCell;
    }
  }
  paint() {
    const prev = this.paintedBounds;
    const next = this.bounds();
    for (const entry of this.adapter.getMountedEntries()) {
      const row = entry.recordIndex;
      const wasInRow = !!(prev && row >= prev.top && row <= prev.bottom);
      const isInRow = !!(next && row >= next.top && row <= next.bottom);
      if (!wasInRow && !isInRow) continue;
      for (let column = 0; column < entry.cells.length; column++) {
        const wasSelected = wasInRow && column >= prev.left && column <= prev.right;
        const isSelected = isInRow && column >= next.left && column <= next.right;
        if (wasSelected !== isSelected) {
          entry.cells[column].classList.toggle('is-cell-selected', isSelected);
          entry.cells[column].setAttribute('aria-selected', String(isSelected));
        }
      }
    }
    const nextCurrent = this.end ? this.cell(this.end) : null;
    if (this.paintedCurrentCell && this.paintedCurrentCell !== nextCurrent) {
      this.paintedCurrentCell.classList.remove('is-current-cell');
      this.paintedCurrentCell.parentElement?.classList.remove('has-current-title-cell');
    }
    if (nextCurrent) {
      nextCurrent.classList.add('is-current-cell');
      nextCurrent.parentElement.classList.toggle('has-current-title-cell', nextCurrent.classList.contains('fe-base-title-cell'));
    }
    this.paintedCurrentCell = nextCurrent;
    this.paintedBounds = next ? { ...next } : null;

    const endRow = this.end ? this.adapter.getRowData(this.end.row) : null;
    const endField = this.end ? this.fields[this.end.column] : null;
    this.table.classList.toggle('has-current-cell', !!endRow);
    this.surface.activeCell = endRow && endField ? { rowId: endRow.id, fieldId: endField.id } : null;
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
    const rowCount = this.adapter.rowCount();
    this.surface.selectedColumn = fieldId;
    if (rowCount) {
      this.anchor = { row: 0, column };
      this.end = { row: rowCount - 1, column };
      this.paint();
    } else {
      this.anchor = null;
      this.end = null;
      this.paint();
    }
    this.table.focus({ preventScroll: true });
    this.activateScope();
  }
  select(row, column, extend = false) {
    this.surface.selectedColumn = null;
    const rowCount = this.adapter.rowCount();
    if (!rowCount || !this.fields.length) return;
    const next = {
      row: Math.max(0, Math.min(rowCount - 1, row)),
      column: Math.max(0, Math.min(this.fields.length - 1, column)),
    };
    this.adapter.ensureRecordMounted(next.row, 'nearest');
    if (!extend) this.anchor = next;
    this.end = next;
    this.paint();
    this.table.focus({ preventScroll: true });
    this.activateScope();
    this.cell(next)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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
      event.preventDefault();
      this.surface.selectedColumn = null;
      const rowCount = this.adapter.rowCount();
      if (rowCount) {
        this.anchor = { row: 0, column: 0 };
        this.end = { row: rowCount - 1, column: this.fields.length - 1 };
        this.paint();
      }
      return;
    }
    if (!this.end) return;
    if (command && key === 'd') { event.preventDefault(); this.fillDown(); return; }
    if (command && key === 'e') {
      event.preventDefault();
      const row = this.adapter.getRowData(this.end.row);
      if (row) this.surface.openRecord(row);
      return;
    }
    if (event.shiftKey && event.key === ' ') {
      event.preventDefault();
      const row = this.adapter.getRowData(this.end.row);
      if (row) {
        this.surface.selected.add(row.id);
        this.surface.syncRowSelection([row.id]);
      }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); this.surface.selectedColumn = null; this.anchor = this.end; this.paint(); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.clear(); return; }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(event.key)) {
      event.preventDefault(); this.move(event.key, event.shiftKey); return;
    }
    if (event.key === 'Enter' && event.shiftKey) {
      event.preventDefault();
      const current = this.adapter.getRowData(this.end.row);
      if (!current) return;
      const row = createRow(this.surface.doc.fields);
      row.parentId = current.parentId || null;
      this.surface.mutate(() => this.surface.doc.rows.splice(this.surface.doc.rows.indexOf(current) + (command ? 0 : 1), 0, row));
      return;
    }
    if (event.key === 'Enter' || event.key === 'F2' || (!command && !event.altKey && event.key.length === 1)) {
      event.preventDefault();
      this.adapter.ensureRecordMounted(this.end.row, 'nearest');
      const cell = this.cell(this.end);
      if (!cell) return;
      const editor = cell.querySelector('.fe-base-cell-display');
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
    if (!bounds) return [];
    const rows = [];
    for (let row = bounds.top; row <= bounds.bottom; row++) {
      const record = this.adapter.getRowData(row);
      if (record) rows.push(record);
    }
    return rows;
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
    const files = [...(event.clipboardData?.files || [])];
    if (files.length) {
      const bounds = this.bounds(), field = this.fields[bounds.left], row = this.adapter.getRowData(bounds.top);
      if (bounds.left !== bounds.right || bounds.top !== bounds.bottom || field?.type !== 'attachment' || !row) {
        new Notice('请先选择一个附件单元格，再粘贴文件。'); return;
      }
      void this.surface.addAttachmentFiles(row, field, files).catch(error => new Notice(error.message)); return;
    }
    try {
      const matrix = decodeCells(event.clipboardData.getData('text/plain'));
      const encoded = event.clipboardData.getData('application/x-jdoc-base-cells');
      const typed = encoded ? JSON.parse(encoded) : null;
      const bounds = this.bounds(), changes = [];
      const height = matrix.length === 1 && matrix[0].length === 1 ? bounds.bottom - bounds.top + 1 : matrix.length;
      const width = matrix.length === 1 && matrix[0].length === 1 ? bounds.right - bounds.left + 1 : matrix[0].length;
      if (bounds.top + height > this.adapter.rowCount() || bounds.left + width > this.fields.length) throw new Error('粘贴范围超出当前表格，请先增加记录或字段。');
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const field = this.fields[bounds.left + x], sy = y % matrix.length, sx = x % matrix[0].length;
        if (isSystemTimeField(field)) continue;
        const sameType = typed?.fields?.[sx]?.type === field.type;
        const sameOptions = JSON.stringify(typed?.fields?.[sx]?.options) === JSON.stringify(field.options);
        let value = sameType && (sameOptions || !['singleSelect', 'multiSelect'].includes(field.type))
          ? typed.values[sy][sx] : parseCell(field, matrix[sy][sx]);
        if (field.type === 'attachment') value = require('./attachment-values').attachmentValues(value);
        const row = this.adapter.getRowData(bounds.top + y);
        if (row) changes.push({ row, field, value });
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
