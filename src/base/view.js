const { TextFileView, Notice, normalizePath, setIcon } = require('obsidian');
const { createDemoDocument, createEmptyDocument, createField, createRow, createView, normalizeDocument, normalizeBaseDocument, duplicateTableDocument, activeTable, fieldById, optionById, filtersForView, isPrimaryView, globalFiltersForView, effectiveSortsForView, effectiveGroupsForView, effectiveRowHeightForView, kanbanGroupRule, primaryField, gridFields, orderedFields, orderedRows, sortsForView, groupsForView, parentIdFor, displayValue, urlParts, progressPercent, PROGRESS_COLORS, TYPE_ICONS, emptyValue, visibleRows, removeFieldFromGroup, uid } = require('./model');
const { openFilterPanel, openSortPanel, openGroupPanel, openRowHeightPanel, openColorPanel, colorRuleCount, openKanbanGroupMenu, openCalendarDateMenu, openGanttSettingsPanel } = require('./config-panels');
const { TextPrompt, RecordModal, ConfirmModal, FieldGroupModal } = require('./modals');
const { renderGrid } = require('./grid');
const { renderKanban } = require('./kanban');
const { renderCalendar } = require('./calendar');
const { renderGantt } = require('./gantt');
const { renderDashboard } = require('./dashboard');
const { parseCell } = require('./clipboard');
const { openFieldPanel, openViewPanel, openKanbanCardConfigPanel } = require('./field-settings');
const { openFieldEditor, renderRatingStars } = require('./field-editor');
const { openActionMenu } = require('./panel');
const { MODIFIED_TIME, CREATED_TIME, isSystemTimeField, modifiedTimeValue, updateModifiedTimes } = require('./modified-time');

const VIEW_TYPE = 'jbase';
function resetMultiTags(button) {
  button.querySelector('.fe-base-overflow-count')?.remove();
  for (const tag of button.querySelectorAll('.fe-base-tag')) {
    tag.style.display = '';
    tag.style.flexShrink = '';
  }
  delete button.dataset.feFitDirty;
}
function fitOverflowingMultiTags(button, tags) {
  for (const tag of tags) { tag.style.display = ''; tag.style.flexShrink = '0'; }
  if (button.scrollWidth <= button.clientWidth + 1) {
    for (const tag of tags) tag.style.flexShrink = '';
    delete button.dataset.feFitDirty;
    return;
  }
  const badge = document.createElement('span'); badge.className = 'fe-base-overflow-count'; button.appendChild(badge);
  for (let index = tags.length - 1; index > 0; index--) {
    tags[index].style.display = 'none'; badge.textContent = `+${tags.length - index}`;
    if (button.scrollWidth <= button.clientWidth + 1) break;
  }
  for (const tag of tags) if (tag.style.display !== 'none') tag.style.flexShrink = '1';
  button.dataset.feFitDirty = '1';
}
function fitMultiTagsBatch(buttons) {
  const unique = [];
  const seen = new Set();
  for (const button of buttons) {
    if (!button || !button.isConnected || seen.has(button)) continue;
    seen.add(button);
    unique.push(button);
  }
  if (!unique.length) return;
  for (const button of unique) {
    if (button.dataset.feFitDirty) resetMultiTags(button);
  }
  const overflowing = [];
  for (const button of unique) {
    const clientWidth = button.clientWidth;
    if (!clientWidth) continue;
    const tags = [...button.querySelectorAll('.fe-base-tag')];
    if (tags.length <= 1) continue;
    let needsFit = button.scrollWidth > clientWidth + 1;
    if (!needsFit) {
      for (const tag of tags) {
        if (tag.scrollWidth > tag.clientWidth + 1) { needsFit = true; break; }
      }
    }
    if (needsFit) overflowing.push([button, tags]);
  }
  for (const [button, tags] of overflowing) fitOverflowingMultiTags(button, tags);
}
function fitMultiTags(button) {
  fitMultiTagsBatch([button]);
}
class JDocBaseView extends TextFileView {
  constructor(leaf) {
    super(leaf); this.base = null; this.doc = null; this.loadedSource = ''; this.savedSerialized = ''; this.selected = new Set(); this.collapsed = new Set(); this.collapsedRows = new Set(); this.pendingSave = null;
    this.undoStack = []; this.redoStack = []; this.saveQueue = Promise.resolve(); this.writingSources = new Set();
    this.documentGeneration = 0; this.viewDrafts = new Map(); this.viewManualSave = new Set();
    this.tagResizeObserver = new ResizeObserver(entries => { fitMultiTagsBatch(entries.map(entry => entry.target)); }); this.visibleLimit = 100;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return this.file?.basename || '多维表格'; }
  getIcon() { return 'table-2'; }
  get savedView() { return this.doc?.views.find(view => view.id === this.doc.activeViewId) || this.doc?.views[0]; }
  viewKey(view = this.savedView, table = this.doc) { return view && table ? `${table.id}:${view.id}` : ''; }
  rowCollapseKey(id) { return JSON.stringify([this.doc.id, this.view.id, id]); }
  loadCollapseState() {
    const suffix = this.file ? JSON.stringify([this.app.vault.getName(), this.file.path]) : '';
    const key = suffix ? 'jbase:collapse:' + suffix : '';
    if (key === this.collapseStorageKey) return;
    this.collapseStorageKey = key;
    this.collapsed.clear();
    this.collapsedRows.clear();
    if (!key) return;
    try {
      let stored = this.app?.loadLocalStorage?.(key);
      if (!stored) {
        const legacyKey = 'jdocbase:collapse:' + suffix;
        stored = this.app?.loadLocalStorage?.(legacyKey);
        if (stored) this.app?.saveLocalStorage?.(key, stored);
      }
      if (typeof stored === 'string') stored = JSON.parse(stored);
      if (Array.isArray(stored?.groups)) for (const id of stored.groups) if (typeof id === 'string') this.collapsed.add(id);
      if (Array.isArray(stored?.rows)) for (const id of stored.rows) if (typeof id === 'string') this.collapsedRows.add(id);
    } catch {} // An inaccessible setting should not prevent the table from opening.
  }
  saveCollapseState() {
    if (!this.collapseStorageKey) return;
    try {
      const value = (this.collapsed.size || this.collapsedRows.size)
        ? { groups: [...this.collapsed], rows: [...this.collapsedRows] }
        : null;
      this.app?.saveLocalStorage?.(this.collapseStorageKey, value);
    } catch {} // Folding still works for the current session.
  }
  renderAfterCollapse() {
    this.saveCollapseState();
    this.renderBody();
  }
  currentViewDrafts() { return this.doc.views.map(view => this.viewDrafts.get(this.viewKey(view))).filter(Boolean); }
  get view() { return this.viewDrafts.get(this.viewKey()) || this.savedView; }
  get primaryView() { const first = this.doc?.views?.[0]; return first ? (this.viewDrafts.get(this.viewKey(first)) || first) : null; }
  beginViewEdit(manual = false) {
    const view = this.savedView, key = this.viewKey(view);
    if (!this.viewDrafts.has(key)) this.viewDrafts.set(key, JSON.parse(JSON.stringify(view)));
    if (manual) this.viewManualSave.add(key);
    return this.view;
  }
  get hasViewChanges() { return !!this.savedView && this.viewManualSave.has(this.viewKey()) && JSON.stringify(this.view) !== JSON.stringify(this.savedView); }
  configurationChanged() {
    this.visibleLimit = 100;
    const key = this.viewKey();
    if (this.savedView && !this.viewManualSave.has(key) && this.viewDrafts.has(key)) {
      const draft = JSON.parse(JSON.stringify(this.view)), index = this.doc.views.findIndex(view => view.id === draft.id);
      this.doc.views[index] = draft; this.viewDrafts.delete(key); this.scheduleSave();
    }
    this.renderToolbar(); this.renderBody();
  }
  mutateView(change) { this.beginViewEdit(); change(); this.configurationChanged(); }
  saveViewConfig() {
    this.closeConfigPanel?.();
    const draft = JSON.parse(JSON.stringify(this.view)), key = this.viewKey();
    this.mutate(() => { this.doc.views[this.doc.views.findIndex(view => view.id === draft.id)] = draft; this.viewDrafts.delete(key); this.viewManualSave.delete(key); });
  }
  discardViewConfig() { const key = this.viewKey(); this.closeConfigPanel?.(); this.viewDrafts.delete(key); this.viewManualSave.delete(key); this.render(); }
  stripGlobalFlags(viewCopy) {
    for (const key of ['filters', 'sorts', 'groups', 'colorRules']) {
      for (const rule of viewCopy[key] || []) delete rule.global;
    }
    if (viewCopy.filter) delete viewCopy.filter.global;
    delete viewCopy.globalRowHeight;
    return viewCopy;
  }
  saveAsView() {
    const source = this.stripGlobalFlags(JSON.parse(JSON.stringify(this.view)));
    new TextPrompt(this.app, '另存为新视图', source.name + ' 副本', name => {
      this.mutate(() => { this.doc.views.push({ ...source, id: uid('view'), name }); this.doc.activeViewId = this.doc.views.at(-1).id; });
    }).open();
  }
  getViewData() { return this.doc ? JSON.stringify(this.base || this.doc, null, 2) + '\n' : this.data || ''; }
  get isDirty() { return !!this.doc && this.getViewData() !== this.savedSerialized; }
  onOpen() { this.contentEl.classList.add('fe-base-view'); }
  loadDocument(source, preferredTableId = null) {
    const value = JSON.parse(source);
    if (Array.isArray(value.tables)) {
      this.base = normalizeBaseDocument(value);
      if (preferredTableId && this.base.tables.some(table => table.id === preferredTableId)) this.base.activeTableId = preferredTableId;
      this.doc = activeTable(this.base);
    } else { this.base = null; this.doc = normalizeDocument(value); }
  }
  setViewData(source, clear) {
    if (this.writingSources.has(source)) return;
    if (this.doc && !clear && source === this.loadedSource) return;
    if (this.doc && !clear && source !== this.loadedSource) {
      if (source === this.getViewData()) { this.loadedSource = source; this.savedSerialized = source; this.setStatus('已保存'); return; }
      if (this.isDirty) { this.setStatus('文件已在别处修改，自动保存已暂停', true); new Notice('多维表格在别处被修改，当前编辑未覆盖。'); return; }
    }
    try {
      this.closeConfigPanel?.(); this.searchPanel?.remove(); this.searchPanel = null; this.viewDrafts.clear(); this.viewManualSave.clear(); this.visibleLimit = 100;
      this.loadDocument(source); this.loadCollapseState(); this.documentGeneration++;
      this.loadedSource = source; this.savedSerialized = this.getViewData(); this.data = source; this.selected.clear(); this.activeRowId = null; this.activeCell = null; this.undoStack = []; this.redoStack = []; this.render();
    } catch (error) {
      this.doc = null; this.base = null; this.contentEl.empty(); this.contentEl.createEl('p', { text: '无法打开多维表格，原文件未被修改。' }); this.contentEl.createEl('p', { text: error.message });
    }
  }
  save() {
    const file = this.file, generation = this.documentGeneration;
    const save = async () => {
      if (!file || !this.doc || this.documentGeneration !== generation || this.file !== file) return;
      const source = this.getViewData();
      if (source === this.savedSerialized) { this.setStatus('已保存'); return; }
      const expected = this.loadedSource;
      this.writingSources.add(source);
      try {
        await this.app.vault.process(file, current => {
          if (current !== expected && current !== source) throw new Error('多维表格存在外部修改，当前编辑已保留，请先处理冲突。');
          return source;
        });
        if (this.documentGeneration !== generation || this.file !== file) return;
        this.loadedSource = source; this.savedSerialized = source; this.data = source;
        this.setStatus(this.isDirty ? '保存中…' : '已保存');
        if (this.isDirty) this.scheduleSave();
      } catch (error) {
        this.setStatus(error.message, true); throw error;
      } finally { this.writingSources.delete(source); }
    };
    const pending = this.saveQueue.catch(() => {}).then(save);
    this.saveQueue = pending;
    return pending;
  }
  scheduleSave() {
    this.setStatus('保存中…'); window.clearTimeout(this.pendingSave);
    this.pendingSave = window.setTimeout(() => { this.pendingSave = null; this.save().catch(error => { console.error('JDoc Base save:', error); new Notice(error.message); }); }, 450);
  }
  async onClose() {
    this.closeConfigPanel?.(); this.closeRecordDrawer?.(); this.finishCellEdit?.(); this.searchPanel?.remove(); this.searchPanel = null; this.tagResizeObserver.disconnect(); this.loadObserver?.disconnect();
    window.clearTimeout(this.pendingSave);
    try { await this.save(); }
    catch (error) {
      const folder = normalizePath(this.app.vault.configDir + '/plugins/jbase/recovery');
      if (!await this.app.vault.adapter.exists(folder)) await this.app.vault.adapter.mkdir(folder);
      await this.app.vault.adapter.write(folder + '/' + uid('base') + '.j-base', this.getViewData());
      new Notice(error.message + ' 未保存内容已放入插件 recovery 文件夹。');
    }
    this.grid?.destroy();
  }
  setStatus(text, error = false) { if (this.status) { this.status.textContent = text; this.status.classList.toggle('is-error', error); } }
  mutate(change, render = true) {
    const before = this.getViewData();
    change();
    updateModifiedTimes(before, this.doc);
    if (this.getViewData() === before) return;
    this.undoStack.push(before); this.redoStack = [];
    this.visibleRecords = null;
    if (render) this.render();
    this.scheduleSave();
  }
  restoreHistory(redo = false) {
    const from = redo ? this.redoStack : this.undoStack, to = redo ? this.undoStack : this.redoStack;
    if (!from.length) return;
    this.closeConfigPanel?.(); this.viewDrafts.clear();
    const before = this.getViewData();
    to.push(before); this.loadDocument(from.pop(), this.base?.activeTableId);
    updateModifiedTimes(before, this.base || this.doc);
    this.render(); this.scheduleSave(); this.grid?.table.focus(); this.grid?.activateScope();
  }
  resetTableState() {
    this.closeConfigPanel?.(); this.closeRecordDrawer?.(); this.finishCellEdit?.(); this.searchPanel?.remove(); this.searchPanel = null;
    this.selected.clear(); this.activeRowId = null; this.activeCell = null; this.selectedColumn = null;
    this.visibleLimit = 100;
    this.resetScrollOnNextRender = true;
  }
  get activeDashboard() {
    return this.base?.dashboards?.find(item => item.id === this.base.activeDashboardId) || null;
  }
  switchTable(id) {
    if (!this.base || (!this.base.activeDashboardId && this.doc.id === id) || !this.base.tables.some(table => table.id === id)) return;
    this.resetTableState(); this.base.activeDashboardId = null; this.base.activeTableId = id; this.doc = activeTable(this.base);
    this.render(); this.scheduleSave();
  }
  switchDashboard(id) {
    if (!this.base || this.base.activeDashboardId === id || !this.base.dashboards?.some(item => item.id === id)) return;
    this.resetTableState(); this.base.activeDashboardId = id;
    this.render(); this.scheduleSave();
  }
  createDashboard() {
    new TextPrompt(this.app, '新建仪表盘', '成绩总览', name => {
      this.mutate(() => {
        if (!this.base) this.base = { version: 2, id: uid('base'), name: this.doc.name, activeTableId: this.doc.id, tables: [this.doc], dashboards: [] };
        this.base.dashboards ||= [];
        const dashboard = { id: uid('dash'), name, charts: [] };
        this.base.dashboards.push(dashboard);
        this.base.activeDashboardId = dashboard.id;
        this.resetTableState();
      });
    }).open();
  }
  dashboardMenu(dashboard, event) {
    openActionMenu(event, [
      { title: '重命名', icon: 'pencil', onClick: () => new TextPrompt(this.app, '重命名仪表盘', dashboard.name, name => this.mutate(() => { dashboard.name = name; })).open() },
      { separator: true },
      { title: '删除仪表盘', icon: 'trash-2', danger: true, onClick: () => new ConfirmModal(this.app, '删除仪表盘', `确定删除仪表盘「${dashboard.name}」吗？`, () => this.mutate(() => {
        this.base.dashboards = (this.base.dashboards || []).filter(item => item.id !== dashboard.id);
        if (this.base.activeDashboardId === dashboard.id) this.base.activeDashboardId = null;
      })).open() },
    ], { label: '仪表盘操作' });
  }
  addTable(document) {
    const table = normalizeDocument(JSON.parse(JSON.stringify(document)));
    if (this.base?.tables.some(item => item.id === table.id)) throw new Error('数据表 ID 已存在，请重新导入。');
    this.mutate(() => {
      if (!this.base) this.base = { version: 2, id: uid('base'), name: this.doc.name, activeTableId: this.doc.id, tables: [this.doc] };
      this.base.tables.push(table); this.base.activeTableId = table.id; this.doc = table; this.resetTableState();
    });
  }
  moveTable(sourceId, targetId) {
    if (!this.base || sourceId === targetId) return;
    const tables = this.base.tables, source = tables.findIndex(table => table.id === sourceId), target = tables.findIndex(table => table.id === targetId);
    if (source < 0 || target < 0) return;
    this.mutate(() => { const [table] = tables.splice(source, 1); tables.splice(target, 0, table); });
  }
  duplicateTable(table) {
    if (!this.base) return;
    const copy = duplicateTableDocument(table);
    this.mutate(() => {
      this.base.tables.splice(this.base.tables.indexOf(table) + 1, 0, copy);
      this.base.activeTableId = copy.id; this.doc = copy; this.resetTableState();
    });
  }
  renameTable(table, item) {
    const label = item.querySelector('.fe-base-table-name');
    if (!label) return;
    item.draggable = false; item.classList.add('is-renaming');
    item.querySelector('.fe-base-table-more')?.hide();
    const input = document.createElement('input'); input.className = 'fe-base-table-rename'; input.value = table.name;
    input.setAttribute('aria-label', '数据表名称'); label.replaceWith(input);
    input.addEventListener('click', event => event.stopPropagation());
    let done = false;
    const finish = save => {
      if (done) return; done = true;
      const name = input.value.trim();
      if (save && name && name !== table.name) this.mutate(() => { table.name = name; });
      else this.render();
    };
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.focus(); input.select();
  }
  tableMenu(table, event) {
    const anchor = event.currentTarget;
    for (const previous of document.querySelectorAll('.fe-base-table-menu')) previous.feBaseClose ? previous.feBaseClose() : previous.remove();
    const menu = document.body.createDiv({ cls: 'fe-base-table-menu', attr: { role: 'menu', 'aria-label': `${table.name}操作` } });
    let closed = false;
    const close = () => {
      if (closed) return; closed = true; menu.remove();
      document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', keydown, true);
    };
    menu.feBaseClose = close;
    for (const [label, icon, run] of [
      ['重命名', 'pencil', () => this.renameTable(table, anchor.closest('.fe-base-sidebar-item'))],
      ['复制数据表', 'copy', () => this.duplicateTable(table)],
    ]) {
      const item = menu.createEl('button', { cls: 'fe-base-table-menu-item clickable-icon', attr: { type: 'button', role: 'menuitem' } });
      setIcon(item, icon); item.appendText(label); item.addEventListener('click', () => { close(); run(); });
    }
    const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
    const left = rect.right + 6 + box.width + 8 <= window.innerWidth ? rect.right + 6 : rect.left - box.width - 6;
    menu.style.left = `${Math.max(8, left)}px`; menu.style.top = `${Math.max(8, Math.min(rect.top - 4, window.innerHeight - box.height - 8))}px`;
    const dismiss = event => { if (!menu.contains(event.target) && !anchor.contains(event.target)) close(); };
    const keydown = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); anchor.focus(); } };
    document.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', keydown, true);
  }
  render() {
    if (!this.doc) return;
    const prevWrap = this.body?.querySelector('.fe-base-grid-wrap');
    const prevScroll = !this.resetScrollOnNextRender && this.body ? {
      bodyLeft: this.body.scrollLeft,
      bodyTop: this.body.scrollTop,
      left: prevWrap?.scrollLeft || 0,
      top: prevWrap?.scrollTop || 0,
    } : null;
    this.resetScrollOnNextRender = false;
    const activeDrawer = this.recordDrawer?.isConnected ? this.recordDrawer : null;
    this.grid?.destroy(); this.grid = null; this.loadObserver?.disconnect();
    this.contentEl.empty(); this.status = null;
    const layout = this.contentEl.createDiv({ cls: 'fe-base-layout' });
    const sidebar = layout.createDiv({ cls: 'fe-base-sidebar' });
    const plugin = this.app.plugins.plugins['jbase'];
    let sidebarWidth = Math.max(140, Math.min(360, Number(plugin?.data?.baseSidebarWidth) || 184));
    const paintSidebar = width => { sidebar.style.flexBasis = `${width}px`; sidebar.style.width = `${width}px`; };
    paintSidebar(sidebarWidth);
    const sidebarResize = sidebar.createDiv({ cls: 'fe-base-sidebar-resizer', attr: { role: 'separator', 'aria-label': '调整数据表区域宽度', 'aria-orientation': 'vertical', tabindex: '0' } });
    const saveSidebar = () => { if (plugin) { plugin.data.baseSidebarWidth = sidebarWidth; void plugin.saveData(plugin.data); } };
    sidebarResize.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      const startX = event.clientX, original = sidebarWidth;
      sidebarResize.setPointerCapture(event.pointerId); sidebarResize.classList.add('is-resizing');
      const move = event => { sidebarWidth = Math.max(140, Math.min(360, Math.round(original + event.clientX - startX))); paintSidebar(sidebarWidth); };
      const finish = event => {
        sidebarResize.classList.remove('is-resizing'); sidebarResize.removeEventListener('pointermove', move); sidebarResize.removeEventListener('pointerup', finish); sidebarResize.removeEventListener('pointercancel', cancel);
        if (sidebarResize.hasPointerCapture(event.pointerId)) sidebarResize.releasePointerCapture(event.pointerId);
        if (sidebarWidth !== original) saveSidebar();
      };
      const cancel = () => { sidebarWidth = original; paintSidebar(original); finish({ pointerId: event.pointerId }); };
      sidebarResize.addEventListener('pointermove', move); sidebarResize.addEventListener('pointerup', finish); sidebarResize.addEventListener('pointercancel', cancel);
    });
    sidebarResize.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault(); sidebarWidth = Math.max(140, Math.min(360, sidebarWidth + (event.key === 'ArrowLeft' ? -8 : 8))); paintSidebar(sidebarWidth); saveSidebar();
    });
    const sidebarHeader = sidebar.createDiv({ cls: 'fe-base-sidebar-header' }); sidebarHeader.createSpan({ cls: 'fe-base-sidebar-label', text: '数据表' });
    const addSource = sidebarHeader.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '新建数据表', title: '新建数据表' } }); setIcon(addSource, 'plus'); addSource.addEventListener('click', event => this.openCreateMenu(event));
    const tables = this.base?.tables || [this.doc];
    const currentDashboard = this.activeDashboard;
    for (const table of tables) {
      const active = !currentDashboard && table.id === this.doc.id;
      const item = sidebar.createDiv({ cls: `fe-base-sidebar-item ${active ? 'is-active' : ''}`, attr: { tabindex: '0', role: 'button' } });
      item.dataset.tableId = table.id; item.draggable = !!this.base;
      setIcon(item, 'table-2'); const name = item.createSpan({ cls: 'fe-base-table-name', text: table.name });
      const open = () => this.switchTable(table.id);
      item.addEventListener('click', open); item.addEventListener('keydown', event => { if (event.key === 'Enter') open(); });
      if (active && this.base) {
        const more = item.createEl('button', { cls: 'fe-base-table-more fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': `${table.name}更多操作`, title: '更多操作' } });
        setIcon(more, 'ellipsis'); more.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); this.tableMenu(table, event); });
      }
      if (this.base) {
        item.addEventListener('dragstart', event => { event.dataTransfer.setData('text/jdoc-base-table', table.id); event.dataTransfer.effectAllowed = 'move'; });
        item.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('text/jdoc-base-table')) { event.preventDefault(); item.classList.add('is-drag-over'); } });
        item.addEventListener('dragleave', () => item.classList.remove('is-drag-over'));
        item.addEventListener('drop', event => {
          event.preventDefault(); event.stopPropagation(); item.classList.remove('is-drag-over');
          this.moveTable(event.dataTransfer.getData('text/jdoc-base-table'), table.id);
        });
        item.addEventListener('dragend', () => { for (const element of sidebar.querySelectorAll('.is-drag-over')) element.classList.remove('is-drag-over'); });
      }
    }
    if (this.base?.dashboards?.length) {
      for (const dashboard of this.base.dashboards) {
        const active = currentDashboard?.id === dashboard.id;
        const item = sidebar.createDiv({ cls: `fe-base-sidebar-item ${active ? 'is-active' : ''}`, attr: { tabindex: '0', role: 'button' } });
        item.dataset.dashboardId = dashboard.id;
        setIcon(item, 'layout-dashboard'); item.createSpan({ cls: 'fe-base-table-name', text: dashboard.name });
        const open = () => this.switchDashboard(dashboard.id);
        item.addEventListener('click', open);
        item.addEventListener('keydown', event => { if (event.key === 'Enter') open(); });
        item.addEventListener('contextmenu', event => { event.preventDefault(); this.dashboardMenu(dashboard, event); });
        if (active) {
          const more = item.createEl('button', { cls: 'fe-base-table-more fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': `${dashboard.name}更多操作`, title: '更多操作' } });
          setIcon(more, 'ellipsis'); more.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); this.dashboardMenu(dashboard, event); });
        }
      }
    }
    const main = layout.createDiv({ cls: 'fe-base-main' });
    if (currentDashboard) {
      this.toolbar = null; this.body = null;
      renderDashboard(this, main, currentDashboard);
      return;
    }
    const tabs = main.createDiv({ cls: 'fe-base-tabs', attr: { role: 'tablist', 'aria-label': '多维表格视图' } });
    let draggedViewId = null;
    const clearDragIndicators = () => {
      for (const el of tabs.querySelectorAll('.fe-base-tab')) el.classList.remove('is-dragging', 'is-drag-over-left', 'is-drag-over-right');
    };
    this.doc.views.forEach((view, viewIndex) => {
      const primary = viewIndex === 0;
      const tab = tabs.createEl('button', { cls: `fe-base-tab clickable-icon ${view.id === this.view.id ? 'is-active' : ''}${primary ? ' is-primary-view' : ''}`, attr: { type: 'button', role: 'tab', 'aria-selected': String(view.id === this.view.id) } });
      const viewIcon = primary
        ? 'database'
        : view.type === 'kanban'
          ? 'square-kanban'
          : view.type === 'calendar'
            ? 'calendar'
            : view.type === 'gantt'
              ? 'bar-chart-horizontal'
              : 'table-2';
      setIcon(tab, viewIcon); tab.appendText(view.name);
      tab.draggable = !primary;
      tab.dataset.viewId = view.id;
      tab.addEventListener('click', () => { this.closeConfigPanel?.(); this.visibleLimit = 100; this.resetScrollOnNextRender = true; this.mutate(() => { this.doc.activeViewId = view.id; }); });
      tab.addEventListener('contextmenu', event => { event.preventDefault(); this.viewMenu(view, event); });
      tab.addEventListener('dblclick', () => this.renameView(view));
      if (!primary) {
        tab.addEventListener('dragstart', event => {
          draggedViewId = view.id;
          tab.classList.add('is-dragging');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/jdoc-view', view.id);
            event.dataTransfer.setData('text/plain', view.id);
          }
        });
        tab.addEventListener('dragover', event => {
          const hasType = draggedViewId || event.dataTransfer?.types?.includes('text/jdoc-view');
          if (!hasType || draggedViewId === view.id) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          for (const el of tabs.querySelectorAll('.fe-base-tab')) if (el !== tab) el.classList.remove('is-drag-over-left', 'is-drag-over-right');
          const rect = tab.getBoundingClientRect();
          const placeAfter = event.clientX >= rect.left + rect.width / 2;
          tab.classList.toggle('is-drag-over-left', !placeAfter);
          tab.classList.toggle('is-drag-over-right', placeAfter);
        });
        tab.addEventListener('dragleave', () => {
          tab.classList.remove('is-drag-over-left', 'is-drag-over-right');
        });
        tab.addEventListener('drop', event => {
          const sourceId = draggedViewId || event.dataTransfer?.getData('text/jdoc-view');
          clearDragIndicators();
          draggedViewId = null;
          if (!sourceId || sourceId === view.id) return;
          const sourceIndex = this.doc.views.findIndex(item => item.id === sourceId);
          const targetIndex = this.doc.views.findIndex(item => item.id === view.id);
          if (sourceIndex < 1 || targetIndex < 1 || sourceIndex === targetIndex) return;
          event.preventDefault();
          const rect = tab.getBoundingClientRect();
          const placeAfter = this.doc.views.length === 3 ? sourceIndex < targetIndex : event.clientX >= rect.left + rect.width / 2;
          const next = this.doc.views.slice();
          const [moved] = next.splice(sourceIndex, 1);
          const adjustedTarget = next.findIndex(item => item.id === view.id);
          const insertAt = Math.max(1, placeAfter ? adjustedTarget + 1 : adjustedTarget);
          next.splice(insertAt, 0, moved);
          this.mutate(() => { this.doc.views = next; });
        });
        tab.addEventListener('dragend', () => {
          draggedViewId = null;
          clearDragIndicators();
        });
      }
    });
    const addView = tabs.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '添加视图', title: '添加视图' } }); setIcon(addView, 'plus');
    addView.addEventListener('click', event => {
      openActionMenu(event, [
        { title: '表格视图', icon: 'table-2', iconClass: 'is-view-grid', onClick: () => this.addView('grid') },
        { title: '看板视图', icon: 'square-kanban', iconClass: 'is-view-kanban', onClick: () => this.addView('kanban') },
        { title: '日历视图', icon: 'calendar', iconClass: 'is-view-calendar', onClick: () => this.addView('calendar') },
        { title: '甘特视图', icon: 'bar-chart-horizontal', iconClass: 'is-view-gantt', onClick: () => this.addView('gantt') },
      ], { label: '添加视图' });
    });
    this.toolbar = main.createDiv({ cls: 'fe-base-toolbar' }); this.renderToolbar();
    this.body = main.createDiv({ cls: 'fe-base-body' }); this.renderBody();
    if (prevScroll) {
      this.body.scrollLeft = prevScroll.bodyLeft;
      this.body.scrollTop = prevScroll.bodyTop;
      const nextWrap = this.body.querySelector('.fe-base-grid-wrap');
      if (nextWrap) { nextWrap.scrollLeft = prevScroll.left; nextWrap.scrollTop = prevScroll.top; }
    }
    if (activeDrawer) this.contentEl.appendChild(activeDrawer);
  }
  renderToolbar() {
    if (!this.toolbar) return;
    this.toolbar.empty(); const view = this.view;
    const button = (label, icon, run, active = false, iconOnly = false, extraClass = '') => {
      const cls = ['fe-base-tool-button', 'clickable-icon', active ? 'is-active' : '', iconOnly ? 'is-icon-only' : '', extraClass].filter(Boolean).join(' ');
      const element = this.toolbar.createEl('button', { cls, attr: { type: 'button', 'aria-label': label, title: label } });
      setIcon(element, icon); if (!iconOnly) element.appendText(label); element.addEventListener('click', run); return element;
    };
    const divider = () => this.toolbar.createDiv({ cls: 'fe-base-toolbar-divider', attr: { 'aria-hidden': 'true' } });
    button('添加记录', 'plus', () => this.openAddRecordDrawer(), false, false, 'is-primary-action');
    divider();
    const filterCount = filtersForView(view).length + globalFiltersForView(this.doc, view, this.primaryView).length;
    const groupCount = effectiveGroupsForView(this.doc, view, this.primaryView).length;
    const sortCount = effectiveSortsForView(this.doc, view, this.primaryView).length;
    const colorCount = colorRuleCount(view, this.doc, this.primaryView);
    const activeRowHeight = effectiveRowHeightForView(this.doc, view, this.primaryView);
    if (view.type === 'kanban') {
      const activeGroup = kanbanGroupRule(this.doc, view, this.primaryView);
      const label = activeGroup.field ? `分组依据 ${activeGroup.field.name}` : '分组依据';
      button(label, 'chevron-down-square', event => openKanbanGroupMenu(this, event.currentTarget), !!activeGroup.field);
      button('卡片配置', 'columns-2', event => openKanbanCardConfigPanel(this, event.currentTarget), !!view.hiddenFields?.length || !!view.showCardFieldNames || view.cardDensity === 'compact');
      button(filterCount ? `${filterCount} 筛选` : '筛选', 'filter', event => openFilterPanel(this, event.currentTarget), filterCount > 0);
      button(sortCount ? sortCount + ' 排序' : '排序', 'arrow-up-down', event => openSortPanel(this, event.currentTarget), sortCount > 0);
    } else if (view.type === 'gantt') {
      button('字段配置', 'columns-2', event => openFieldPanel(this, event.currentTarget), !!view.hiddenFields?.length);
      button('甘特图配置', 'sliders-horizontal', event => openGanttSettingsPanel(this, event.currentTarget));
      button(filterCount ? `${filterCount} 筛选` : '筛选', 'filter', event => openFilterPanel(this, event.currentTarget), filterCount > 0);
      button(groupCount ? groupCount + ' 分组' : '分组', 'layers-2', event => openGroupPanel(this, event.currentTarget), groupCount > 0);
      button(sortCount ? sortCount + ' 排序' : '排序', 'arrow-up-down', event => openSortPanel(this, event.currentTarget), sortCount > 0);
    } else if (view.type === 'calendar') {
      button('字段配置', 'columns-2', event => openFieldPanel(this, event.currentTarget), !!view.hiddenFields?.length);
      const dateFields = this.doc.fields.filter(item => item.type === 'date' || isSystemTimeField(item));
      const activeDateField = (view.dateFieldId && fieldById(this.doc, view.dateFieldId))
        || dateFields.find(item => item.type === 'date') || dateFields[0] || null;
      button(activeDateField ? `日期依据 ${activeDateField.name}` : '选择日期字段', 'calendar', event => openCalendarDateMenu(this, event.currentTarget), !!activeDateField);
      button(filterCount ? `${filterCount} 筛选` : '筛选', 'filter', event => openFilterPanel(this, event.currentTarget), filterCount > 0);
      button(sortCount ? sortCount + ' 排序' : '排序', 'arrow-up-down', event => openSortPanel(this, event.currentTarget), sortCount > 0);
    } else {
      button('字段配置', 'columns-2', event => openFieldPanel(this, event.currentTarget), !!view.hiddenFields?.length);
      button('视图配置', 'settings-2', event => openViewPanel(this, event.currentTarget));
      button(filterCount ? `${filterCount} 筛选` : '筛选', 'filter', event => openFilterPanel(this, event.currentTarget), filterCount > 0);
      button(groupCount ? groupCount + ' 分组' : '分组', 'layers-2', event => openGroupPanel(this, event.currentTarget), groupCount > 0);
      button(sortCount ? sortCount + ' 排序' : '排序', 'arrow-up-down', event => openSortPanel(this, event.currentTarget), sortCount > 0);
      button('行高', 'rows-3', event => openRowHeightPanel(this, event.currentTarget), activeRowHeight !== 'low');
      button(colorCount ? colorCount + ' 填色' : '填色', 'paint-bucket', event => openColorPanel(this, event.currentTarget), colorCount > 0, false, colorCount > 0 ? 'is-color-active' : '');
    }
    if (this.hasViewChanges) {
      button('清除', 'rotate-ccw', () => this.discardViewConfig());
      button('保存', 'save', () => this.saveViewConfig(), true);
    }
    if (this.selected.size) button(`删除 ${this.selected.size} 条`, 'trash-2', () => this.deleteRows([...this.selected]), false, false, 'is-danger');
    this.toolbar.createDiv({ cls: 'fe-base-toolbar-spacer' });
    const shown = this.visibleRecords?.doc === this.doc && this.visibleRecords.view === view ? this.visibleRecords.rows.length : this.doc.rows.length;
    this.resultCount = this.toolbar.createSpan({ cls: 'fe-base-result-count', text: `${shown} 条记录` });
    divider();
    button('撤销', 'undo-2', () => this.restoreHistory(), false, true).disabled = !this.undoStack.length;
    button('重做', 'redo-2', () => this.restoreHistory(true), false, true).disabled = !this.redoStack.length;
    divider();
    button('搜索记录', 'search', event => this.openSearchPanel(event), !!view.search, true);
  }
  renderBody() {
    if (!this.body) return;
    const wrapper = this.body.querySelector('.fe-base-grid-wrap');
    const scroll = { bodyLeft: this.body.scrollLeft, bodyTop: this.body.scrollTop, left: wrapper?.scrollLeft || 0, top: wrapper?.scrollTop || 0 };
    this.grid?.destroy(); this.grid = null;
    this.tagResizeObserver.disconnect(); this.loadObserver?.disconnect(); this.body.empty();
    const view = this.view, rows = visibleRows(this.doc, view, this.primaryView);
    this.visibleRecords = { doc: this.doc, view, rows };
    if (this.resultCount) this.resultCount.textContent = `${rows.length} 条记录`;
    this.body.classList.toggle('is-grid-view', view.type === 'grid');
    if (view.type === 'kanban') renderKanban(this, this.body, rows);
    else if (view.type === 'calendar') renderCalendar(this, this.body, rows);
    else if (view.type === 'gantt') renderGantt(this, this.body, rows);
    else renderGrid(this, this.body, rows);
    this.body.scrollLeft = scroll.bodyLeft; this.body.scrollTop = scroll.bodyTop;
    const nextWrapper = this.body.querySelector('.fe-base-grid-wrap');
    if (nextWrapper) { nextWrapper.scrollLeft = scroll.left; nextWrapper.scrollTop = scroll.top; }
  }
  display(field, value) { return displayValue(field, value); }
  optionTag(field, id) {
    const option = optionById(field, id), tag = document.createElement('span');
    tag.className = `fe-base-tag fe-base-tag-${option?.color || 'gray'}`; tag.textContent = option?.name || id || '未填写'; return tag;
  }
  cellEditor(row, field) {
    const value = row.values[field.id];
    if (field.type === 'link') {
      const button = document.createElement('button'); button.className = 'fe-base-single-value clickable-icon'; button.type = 'button';
      const ids = row.values[field.id] || [];
      button.textContent = ids.map(id => { const target = this.doc.rows.find(row => row.id === id); return target ? this.display(primaryField(this.doc), target.values[primaryField(this.doc).id]) : id; }).join('、');
      const open = () => this.editLink(button, row, field);
      button.feBaseEdit = open;
      button.addEventListener('dblclick', open); return button;
    }
    if (field.type === 'singleSelect') {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'fe-base-single-value clickable-icon';
      button.createSpan({ cls: 'fe-base-sr-only', text: `编辑${field.name}` });
      if (value) button.appendChild(this.optionTag(field, value));
      const open = () => this.editSingleSelect(button, row, field);
      button.feBaseEdit = open;
      button.addEventListener('dblclick', open); return button;
    }
    if (field.type === 'multiSelect') {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'fe-base-multi-value clickable-icon';
      let observed = false;
      const syncObserve = count => {
        if (count > 1 && !observed) { this.tagResizeObserver.observe(button); observed = true; }
        else if (count <= 1 && observed) { this.tagResizeObserver.unobserve(button); observed = false; }
      };
      const paint = (fitNow = false) => {
        button.replaceChildren();
        button.createSpan({ cls: 'fe-base-sr-only', text: `编辑${field.name}` });
        const values = row.values[field.id] || [];
        for (const id of values) button.appendChild(this.optionTag(field, id));
        delete button.dataset.feFitDirty;
        syncObserve(values.length);
        if (fitNow && values.length > 1) fitMultiTags(button);
      };
      button.feBaseFit = () => fitMultiTags(button);
      paint(false);
      const open = () => this.editMultiSelect(button, row, field, () => paint(true));
      button.feBaseEdit = open;
      button.addEventListener('dblclick', open); return button;
    }
    if (field.type === 'checkbox') {
      const input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!value; input.setAttribute('aria-label', field.name);
      input.addEventListener('change', () => this.mutate(() => { row.values[field.id] = input.checked; })); return input;
    }
    if (field.type === 'rating') {
      const wrap = document.createElement('div'); wrap.className = 'fe-base-rating-cell';
      renderRatingStars(wrap, field, value, next => this.mutate(() => { row.values[field.id] = next; }));
      return wrap;
    }
    if (field.type === 'progress') {
      const display = document.createElement('div'); display.className = 'fe-base-cell-display fe-base-progress-cell';
      const pct = progressPercent(field, value);
      const colorDef = PROGRESS_COLORS.find(([id]) => id === field.progressColor) || PROGRESS_COLORS[0];
      const track = display.createDiv({ cls: 'fe-base-progress-track' });
      const fill = track.createDiv({ cls: 'fe-base-progress-fill' });
      fill.style.width = `${pct}%`;
      fill.style.background = colorDef[2];
      const text = display.createSpan({ cls: 'fe-base-progress-text', text: this.display(field, value) });
      display.title = text.textContent;
      display.addEventListener('dblclick', () => this.startCellEdit(display.closest('td')));
      return display;
    }
    if (field.type === 'url') {
      const display = document.createElement('div'); display.className = 'fe-base-cell-display fe-base-url-cell';
      const { url, text } = urlParts(value);
      const label = text || url;
      if (url) {
        const safe = /^(https?:|mailto:|obsidian:)/i.test(url.trim());
        const link = display.createEl('a', { cls: 'fe-base-url-link', text: label, attr: { href: safe ? url.trim() : `https://${url.trim()}`, target: '_blank', rel: 'noopener noreferrer', title: url } });
        link.addEventListener('click', event => event.stopPropagation());
      } else if (label) {
        display.textContent = label;
      }
      display.title = url || label;
      display.addEventListener('dblclick', () => this.startCellEdit(display.closest('td')));
      return display;
    }
    const display = document.createElement('div'); display.className = 'fe-base-cell-display';
    display.textContent = this.display(field, value); display.title = display.textContent;
    if (!isSystemTimeField(field)) display.addEventListener('dblclick', () => this.startCellEdit(display.closest('td')));
    return display;
  }
  startCellEdit(cell, initial) {
    this.finishCellEdit?.();
    const row = this.doc.rows.find(row => row.id === cell.dataset.rowId), field = fieldById(this.doc, cell.dataset.fieldId);
    if (!row || !field || isSystemTimeField(field)) return;
    const display = cell.querySelector('.fe-base-cell-display');
    if (!display) return;
    const input = document.createElement(field.type === 'text' ? 'textarea' : 'input');
    input.className = 'fe-base-cell-input'; input.setAttribute('aria-label', field.name);
    if (field.type === 'date') input.type = 'date';
    if (['number', 'currency', 'progress'].includes(field.type)) { input.type = 'number'; input.step = 'any'; }
    const original = row.values[field.id] ?? '';
    const originalText = field.type === 'url' ? urlParts(original).url : String(original);
    input.value = initial ?? originalText;
    display.replaceWith(input); cell.classList.add('is-editing');
    let finished = false;
    const finish = (cancel = false) => {
      if (finished) return true;
      let value = original;
      try {
        if (!cancel && input.value !== originalText) {
          if (field.type === 'url' && original && typeof original === 'object' && original.text) {
            value = input.value.trim() ? { url: input.value.trim(), text: original.text } : '';
          } else {
            value = parseCell(field, input.value);
          }
        }
      }
      catch (error) { new Notice(error.message); input.focus(); return false; }
      finished = true; this.finishCellEdit = null; cell.classList.remove('is-editing');
      input.replaceWith(display);
      if (!cancel && JSON.stringify(value) !== JSON.stringify(original)) this.mutate(() => { row.values[field.id] = value; });
      else { this.grid?.table.focus({ preventScroll: true }); }
      return true;
    };
    this.finishCellEdit = () => finish();
    input.addEventListener('blur', () => finish());
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(true); }
      else if (event.key === 'Tab' || event.key === 'Enter' && !event.altKey && !event.shiftKey) {
        event.preventDefault(); event.stopPropagation();
        const position = this.grid.end, key = event.key, shift = event.shiftKey;
        if (finish()) { this.grid.select(position.row, position.column); this.grid.move(key, shift); }
      }
    });
    input.focus(); if (initial === undefined) input.select();
  }
  editSingleSelect(button, row, field) {
    document.querySelector('.fe-base-multiselect')?.remove();
    const panel = document.body.createDiv({ cls: 'fe-base-multiselect fe-base-single-select', attr: { role: 'dialog', 'aria-label': `编辑${field.name}` } });
    const close = () => { panel.remove(); document.removeEventListener('pointerdown', dismiss, true); };
    const choose = value => { close(); this.mutate(() => { row.values[field.id] = value; }); };
    const empty = panel.createEl('button', { cls: 'fe-base-select-empty clickable-icon', attr: { type: 'button' }, text: '未填写' }); empty.addEventListener('click', () => choose(''));
    for (const option of field.options) {
      const optionButton = panel.createEl('button', { cls: 'fe-base-select-option clickable-icon', attr: { type: 'button' } }); optionButton.appendChild(this.optionTag(field, option.id)); optionButton.addEventListener('click', () => choose(option.id));
    }
    const rect = button.getBoundingClientRect(), box = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`; panel.style.top = `${Math.min(window.innerHeight - box.height - 8, rect.bottom + 4)}px`;
    const dismiss = event => { if (!panel.contains(event.target) && event.target !== button) close(); };
    document.addEventListener('pointerdown', dismiss, true);
  }
  editMultiSelect(button, row, field, paint) {
    document.querySelector('.fe-base-multiselect')?.remove();
    const panel = document.body.createDiv({ cls: 'fe-base-multiselect', attr: { role: 'dialog', 'aria-label': `编辑${field.name}` } });
    for (const option of field.options) {
      const label = panel.createEl('label'); const input = label.createEl('input', { attr: { type: 'checkbox' } }); input.checked = (row.values[field.id] || []).includes(option.id);
      label.appendChild(this.optionTag(field, option.id));
      input.addEventListener('change', () => this.mutate(() => { row.values[field.id] = input.checked ? [...new Set([...(row.values[field.id] || []), option.id])] : (row.values[field.id] || []).filter(id => id !== option.id); paint(); }, false));
    }
    const rect = button.getBoundingClientRect(), box = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`; panel.style.top = `${Math.min(window.innerHeight - box.height - 8, rect.bottom + 4)}px`;
    const dismiss = event => { if (!panel.contains(event.target) && event.target !== button) { panel.remove(); document.removeEventListener('pointerdown', dismiss, true); this.renderBody(); } };
    document.addEventListener('pointerdown', dismiss, true);
  }
  fieldMenu(field, event) {
    this.beginViewEdit();
    const anchor = event.currentTarget?.closest?.('th,button') || event.target?.closest?.('th,button') || this.root;
    const fields = gridFields(this.doc, this.view), index = fields.indexOf(field);
    const items = [
      { title: '编辑字段', icon: 'pencil', onClick: () => openFieldEditor(this, anchor, field, value => this.saveField(value, field.id)) },
      { title: '重命名字段', icon: 'type', onClick: () => new TextPrompt(this.app, '重命名字段', field.name, name => this.mutate(() => { field.name = name; })).open() },
      { title: '新增字段', icon: 'plus', onClick: () => openFieldEditor(this, anchor, null, value => this.addField(value)) },
      { separator: true },
    ];
    if (field.id !== primaryField(this.doc).id) {
      items.push({ title: '隐藏字段', icon: 'eye-off', onClick: () => this.mutateView(() => {
        this.view.hiddenFields = [...new Set([...(this.view.hiddenFields || []), field.id])];
      }) });
      if (index > 1) items.push({ title: '向左移动', icon: 'arrow-left', onClick: () => this.moveColumn(field, -1) });
      if (index < fields.length - 1) items.push({ title: '向右移动', icon: 'arrow-right', onClick: () => this.moveColumn(field, 1) });
    }
    items.push({ title: '冻结至此列', icon: 'pin', onClick: () => this.mutateView(() => { this.view.frozenFieldId = field.id; }) });
    if (this.view.frozenFieldId) items.push({ title: '取消冻结', icon: 'pin-off', onClick: () => this.mutateView(() => { delete this.view.frozenFieldId; }) });
    for (const hidden of this.doc.fields.filter(item => this.view.hiddenFields?.includes(item.id))) {
      items.push({ title: '显示字段：' + hidden.name, icon: 'eye', onClick: () => this.mutateView(() => {
        this.view.hiddenFields = this.view.hiddenFields.filter(id => id !== hidden.id);
      }) });
    }
    items.push(
      { separator: true },
      { title: '升序', icon: 'arrow-up', onClick: () => this.mutateView(() => { this.view.sort = null; this.view.sorts = [{ field: field.id, direction: 'asc' }]; this.view.autoSort = true; }) },
      { title: '降序', icon: 'arrow-down', onClick: () => this.mutateView(() => { this.view.sort = null; this.view.sorts = [{ field: field.id, direction: 'desc' }]; this.view.autoSort = true; }) },
      { title: '整列填色', icon: 'paint-bucket', onClick: () => this.mutateView(() => {
        this.view.colorRules = [...(this.view.colorRules || []), { field: field.id, target: 'column', color: 'yellow' }];
      }) },
    );
    if (field.id !== primaryField(this.doc).id) {
      items.push({ separator: true }, { title: '删除字段', icon: 'trash-2', danger: true, onClick: () => this.deleteField(field) });
    }
    openActionMenu(event, items, { label: '字段菜单' });
  }
  moveColumn(field, direction) {
    const fields = gridFields(this.doc, this.view), index = fields.indexOf(field), next = index + direction;
    if (index < 1 || next < 1 || next >= fields.length) return;
    const group = this.doc.fieldGroups?.find(group => group.fields.includes(field.id));
    if (group && !group.fields.includes(fields[next].id)) this.mutate(() => removeFieldFromGroup(this.doc, field.id), false);
    this.mutateView(() => {
      [fields[index], fields[next]] = [fields[next], fields[index]];
      this.view.fieldOrder = fields.map(field => field.id);
    });
  }
  saveField(value, id = null, refresh) {
    const field = JSON.parse(JSON.stringify(value));
    field.id = id || field.id || uid('field'); field.width ||= 180;
    field.options = Array.isArray(field.options) ? field.options : createField(field.name, field.type, (field.options || '').split(/[，,]/)).options;
    if (field.type === 'link') { field.tableId = this.doc.id; field.multiple = false; }
    if (isSystemTimeField(field)) {
      delete field.defaultValue;
      field.timezone ||= this.doc.timezone || 'Asia/Shanghai';
    }
    const previous = id && fieldById(this.doc, id), values = new Map();
    let removed = 0;
    try {
      for (const row of this.doc.rows) {
        const old = previous ? row.values[id] : undefined;
        let next = old ?? (field.type === 'multiSelect' || field.type === 'link' ? [] : field.type === 'checkbox' ? false : '');
        if (field.type === MODIFIED_TIME) {
          next = modifiedTimeValue(old);
        } else if (field.type === CREATED_TIME) {
          next = old ? modifiedTimeValue(old) : new Date().toISOString();
        } else if (previous && previous.type !== field.type) {
          if (previous.type === 'singleSelect' && field.type === 'multiSelect') next = old ? [old] : [];
          else if (previous.type === 'multiSelect' && field.type === 'singleSelect') {
            if (old?.length > 1) throw new Error('多选包含多个值，无法直接转换为单选。');
            next = old?.[0] || '';
          } else if (old !== '' && old != null) next = parseCell(field, displayValue(previous, old));
        }
        if (field.type === 'singleSelect' && next && !field.options.some(option => option.id === next)) { next = ''; removed++; }
        if (field.type === 'multiSelect') {
          const valid = (Array.isArray(next) ? next : []).filter(id => field.options.some(option => option.id === id));
          if (valid.length !== next.length) removed++;
          next = valid;
        }
        values.set(row.id, next);
      }
    } catch (error) { new Notice(error.message + ' 原字段已保留。'); return false; }
    const document = this.doc;
    const apply = () => {
      if (this.doc !== document) { new Notice('文档已刷新，请重新打开字段设置。'); return; }
      this.mutate(() => {
        if (id) this.doc.fields[this.doc.fields.findIndex(item => item.id === id)] = field;
        else this.doc.fields.push(field);
        for (const row of this.doc.rows) row.values[field.id] = values.get(row.id);
      }, false);
      this.configurationChanged(); refresh?.();
    };
    if (removed) new ConfirmModal(this.app, '确认删除选项', `将清除 ${removed} 条记录中已删除的选项。`, apply).open();
    else apply();
    return true;
  }
  deleteField(field, refresh) {
    new ConfirmModal(this.app, '删除字段', `删除“${field.name}”及其单元格内容，并移除引用该字段的视图条件。`, () => {
      this.mutate(() => {
        this.doc.fields = this.doc.fields.filter(item => item.id !== field.id);
        for (const row of this.doc.rows) delete row.values[field.id];
        const clean = rules => (rules || []).filter(rule => rule.field !== field.id).map(rule => rule.conditions ? { ...rule, conditions: clean(rule.conditions) } : rule);
        const views = [...this.doc.views, ...this.currentViewDrafts()];
        for (const view of views) {
          if (view.groupBy === field.id) view.groupBy = '';
          if (view.sort?.field === field.id) view.sort = null;
          if (view.filter?.field === field.id) view.filter = null;
          for (const key of ['filters', 'sorts', 'groups', 'colorRules']) if (view[key]) view[key] = clean(view[key]);
          if (view.parentFieldId === field.id) view.parentFieldId = '';
          if (view.frozenFieldId === field.id) delete view.frozenFieldId;
          for (const key of ['dateFieldId', 'startFieldId', 'endFieldId', 'colorFieldId', 'titleFieldId']) if (view[key] === field.id) delete view[key];
          if (view.fieldOrder) view.fieldOrder = view.fieldOrder.filter(id => id !== field.id);
          if (view.hiddenFields) view.hiddenFields = view.hiddenFields.filter(id => id !== field.id);
          if (view.columnWidths) delete view.columnWidths[field.id];
          if (view.summaries) delete view.summaries[field.id];
        }
        for (const group of this.doc.fieldGroups || []) group.fields = group.fields.filter(id => id !== field.id);
        this.doc.fieldGroups = (this.doc.fieldGroups || []).filter(group => group.fields.length);
      }, false);
      this.configurationChanged(); refresh?.();
    }).open();
  }
  editFieldGroup(group, refresh) {
    new FieldGroupModal(this.app, this.doc.fields, group, value => this.saveFieldGroup(value, refresh)).open();
  }
  saveFieldGroup(group, refresh) {
    this.mutate(() => {
      this.doc.fieldGroups ||= [];
      for (const other of this.doc.fieldGroups) if (other.id !== group.id) other.fields = other.fields.filter(id => !group.fields.includes(id));
      this.doc.fieldGroups = this.doc.fieldGroups.filter(item => item.id !== group.id && item.fields.length);
      this.doc.fieldGroups.push(group);
      for (const view of [...this.doc.views, ...this.currentViewDrafts()]) {
        const fields = orderedFields(this.doc, view).map(field => field.id), first = fields.findIndex(id => group.fields.includes(id));
        const rest = fields.filter(id => !group.fields.includes(id));
        rest.splice(Math.max(0, first), 0, ...fields.filter(id => group.fields.includes(id)));
        view.fieldOrder = rest;
      }
    }, false);
    this.configurationChanged(); refresh?.();
  }
  renameView(view) {
    new TextPrompt(this.app, '重命名视图', view.name, name => this.mutate(() => {
      view.name = name; const key = this.viewKey(view); if (this.viewDrafts.has(key)) this.viewDrafts.get(key).name = name;
    })).open();
  }
  viewMenu(view, event) {
    const items = [
      { title: '重命名', icon: 'pencil', onClick: () => this.renameView(view) },
      { title: '复制视图', icon: 'copy', onClick: () => this.mutate(() => {
        const copy = this.stripGlobalFlags({ ...JSON.parse(JSON.stringify(this.viewDrafts.get(this.viewKey(view)) || view)), id: uid('view'), name: view.name + ' 副本' });
        this.doc.views.splice(this.doc.views.indexOf(view) + 1, 0, copy); this.doc.activeViewId = copy.id;
      }) },
    ];
    if (this.doc.views.length > 1 && !isPrimaryView(this.doc, view)) {
      items.push({ separator: true }, { title: '删除视图', icon: 'trash-2', danger: true, onClick: () => new ConfirmModal(this.app, '删除视图', `删除“${view.name}”的配置，保留数据表内记录。`, () => this.mutate(() => {
        this.doc.views = this.doc.views.filter(item => item.id !== view.id); this.viewDrafts.delete(this.viewKey(view));
        if (this.doc.activeViewId === view.id) this.doc.activeViewId = this.doc.views[0].id;
      })).open() });
    }
    openActionMenu(event, items, { label: '视图菜单' });
  }
  addRecordMenu(event) {
    const items = [{ title: '添加记录', icon: 'plus', onClick: () => this.addRow() }];
    const row = this.doc.rows.find(row => row.id === this.activeRowId);
    if (row) items.push({ title: '添加子记录', icon: 'corner-down-right', onClick: () => this.addSubRow(row) });
    openActionMenu(event, items, { label: '添加记录' });
  }
  recordMenu(row, event) {
    event.preventDefault();
    openActionMenu(event, [
      { title: '展开记录详情', icon: 'maximize-2', onClick: () => this.openRecord(row) },
      { separator: true },
      { title: '在上方插入记录', icon: 'arrow-up-to-line', onClick: () => this.insertRowRelative(row, 0) },
      { title: '在下方插入记录', icon: 'arrow-down-to-line', onClick: () => this.insertRowRelative(row, 1) },
      { title: '添加子记录', icon: 'corner-down-right', onClick: () => this.addSubRow(row) },
      { separator: true },
      { title: '复制记录', icon: 'copy', onClick: () => this.duplicateRow(row) },
      { title: '删除记录', icon: 'trash-2', danger: true, onClick: () => this.deleteRows(this.selected.has(row.id) ? [...this.selected] : [row.id]) },
    ], { label: '记录操作' });
  }
  insertRowRelative(target, offset = 1) {
    const inherited = {};
    for (const group of groupsForView(this.view)) {
      const field = fieldById(this.doc, group.field);
      if (field && !isSystemTimeField(field) && Object.hasOwn(target.values, field.id)) {
        inherited[field.id] = JSON.parse(JSON.stringify(target.values[field.id]));
      }
    }
    const created = createRow(this.doc.fields, inherited);
    const parentId = parentIdFor(target, this.view);
    if (parentId) {
      created.parentId = parentId;
      if (this.view.parentFieldId) created.values[this.view.parentFieldId] = [parentId];
    }
    this.mutate(() => {
      const idx = this.doc.rows.indexOf(target);
      this.doc.rows.splice(idx < 0 ? this.doc.rows.length : idx + offset, 0, created);
    });
  }
  editLink(button, row, field) {
    const current = Array.isArray(row.values[field.id]) ? row.values[field.id][0] : null;
    const items = [
      { title: '未填写', checked: !current, onClick: () => this.mutate(() => { row.values[field.id] = []; if (this.view.parentFieldId === field.id) row.parentId = null; }) },
    ];
    for (const candidate of this.doc.rows) {
      const visited = new Set([row.id]); let parent = candidate;
      while (parent && !visited.has(parent.id)) { visited.add(parent.id); parent = this.doc.rows.find(item => item.id === parentIdFor(parent, { parentFieldId: field.id })); }
      if (parent) continue;
      const label = displayValue(primaryField(this.doc), candidate.values[primaryField(this.doc).id]) || '未命名记录';
      items.push({ title: label, checked: current === candidate.id, onClick: () => this.mutate(() => { row.values[field.id] = [candidate.id]; if (this.view.parentFieldId === field.id) row.parentId = candidate.id; }) });
    }
    openActionMenu(button, items, { label: '关联记录' });
  }
  openCreateMenu(event) {
    this.closeConfigPanel?.();
    const anchor = event.currentTarget, menu = document.body.createDiv({ cls: 'fe-base-create-menu', attr: { role: 'dialog', 'aria-label': '新建与导入' } });
    for (const [section, label, icon, run] of [
      ['新建', '数据表', 'table-2', () => this.createSource()],
      ['', '仪表盘', 'layout-dashboard', () => this.createDashboard()],
    ]) {
      if (section) menu.createDiv({ cls: 'fe-base-create-label', text: section });
      const item = menu.createEl('button', { cls: 'fe-base-create-item clickable-icon', attr: { type: 'button' } }); setIcon(item, icon); item.appendText(label);
      const arrow = item.createSpan({ cls: 'fe-base-create-arrow' }); setIcon(arrow, 'chevron-right');
      item.addEventListener('click', () => { close(); run(); });
    }
    const close = () => { menu.remove(); document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', keydown, true); };
    const dismiss = event => { if (!menu.contains(event.target) && !anchor.contains(event.target)) close(); };
    const keydown = event => { if (event.key === 'Escape') close(); };
    const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
    const position = () => {
      if (!menu.isConnected) return;
      const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`; menu.style.top = `${Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - box.height - 8))}px`;
    };
    position(); requestAnimationFrame(position); window.setTimeout(position, 50);
    document.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', keydown, true);
  }
  openSearchPanel(event) {
    if (this.searchPanel?.isConnected) {
      this.searchPanel.feBaseClose ? this.searchPanel.feBaseClose() : this.searchPanel.remove();
      return;
    }
    if (this.searchPanel) this.searchPanel.remove();
    const anchor = event.currentTarget;
    const panel = document.body.createDiv({ cls: 'fe-base-search-popover', attr: { role: 'dialog', 'aria-label': '搜索记录' } }); this.searchPanel = panel;
    const box = panel.createDiv({ cls: 'fe-base-search-box' });
    const icon = box.createSpan({ cls: 'fe-base-search-icon' });
    setIcon(icon, 'search');
    const input = box.createEl('input', { attr: { type: 'search', placeholder: '在数据表中查找', 'aria-label': '搜索记录' } }); input.value = this.view.search || '';
    let current = 0;
    const nav = box.createDiv({ cls: 'fe-base-search-nav' });
    const prevBtn = nav.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '上一个匹配项', title: '上一个匹配项' } }); setIcon(prevBtn, 'chevron-left');
    const counter = nav.createSpan({ cls: 'fe-base-search-counter' });
    const nextBtn = nav.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '下一个匹配项', title: '下一个匹配项' } }); setIcon(nextBtn, 'chevron-right');
    const go = direction => {
      const result = this.visibleRecords;
      if (result?.doc !== this.doc || result?.view !== this.view) this.renderBody();
      const rows = this.visibleRecords.rows;
      if (!rows.length) { counter.textContent = '0/0'; return; }
      current = (current + direction + rows.length) % rows.length;
      const row = rows[current];
      const element = this.grid?.revealRow(row.id, current);
      element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      this.activateRow(row.id);
      counter.textContent = `${current + 1}/${rows.length}`;
    };
    const update = () => {
      this.view.search = input.value;
      this.visibleLimit = 100;
      this.renderBody();
      const count = this.visibleRecords.rows.length;
      current = 0;
      counter.textContent = `${count ? 1 : 0}/${count}`;
    };
    input.addEventListener('input', update);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); go(1); }
    });
    prevBtn.addEventListener('click', () => go(-1));
    nextBtn.addEventListener('click', () => go(1));
    const closeButton = panel.createEl('button', { cls: 'fe-base-icon-button clickable-icon fe-base-search-close', attr: { type: 'button', 'aria-label': '关闭搜索', title: '关闭搜索' } }); setIcon(closeButton, 'x');
    const close = () => { panel.remove(); if (this.searchPanel === panel) this.searchPanel = null; document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', keydown, true); };
    panel.feBaseClose = close;
    closeButton.addEventListener('click', close);
    const dismiss = event => { if (!panel.contains(event.target) && !anchor.contains(event.target)) close(); };
    const keydown = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); anchor.focus(); } };
    const rect = anchor.getBoundingClientRect(), boxRect = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.right - boxRect.width, window.innerWidth - boxRect.width - 8))}px`; panel.style.top = `${rect.bottom + 6}px`;
    document.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', keydown, true);
    update(); input.focus();
  }
  createSource() {
    new TextPrompt(this.app, '新建数据表', '未命名数据表', name => {
      try { this.addTable(createEmptyDocument(name)); }
      catch (error) { console.error('JDoc Base create table:', error); new Notice('新建数据表失败：' + error.message); }
    }).open();
  }
  addImportedTable(document) { this.addTable(document); }
  addField(value) { return this.saveField(value); }
  addView(type) {
    this.mutate(() => {
      const view = createView(type);
      if (type === 'kanban') {
        const groupField = fieldById(this.doc, 'status')
          || this.doc.fields.find(item => item.type === 'singleSelect' || item.type === 'multiSelect')
          || this.doc.fields[0];
        if (groupField) view.groupBy = groupField.id;
      } else if (type === 'calendar') {
        const dateField = this.doc.fields.find(item => item.type === 'date')
          || this.doc.fields.find(isSystemTimeField);
        if (dateField) view.dateFieldId = dateField.id;
      } else if (type === 'gantt') {
        const dates = this.doc.fields.filter(item => item.type === 'date');
        const start = dates[0] || this.doc.fields.find(isSystemTimeField);
        if (start) {
          view.startFieldId = start.id;
          view.endFieldId = (dates[1] || start).id;
        }
        const color = fieldById(this.doc, 'status') || this.doc.fields.find(item => item.type === 'singleSelect');
        if (color) view.colorFieldId = color.id;
        view.ganttScale = 'day';
      }
      this.doc.views.push(view);
      this.doc.activeViewId = view.id;
    });
  }
  addRow(group = null) {
    const values = { ...(group?.values || {}) };
    const activeField = kanbanGroupRule(this.doc, this.view, this.primaryView)?.field;
    if (group && !group.values && activeField) values[activeField.id] = activeField.type === 'multiSelect' ? (group.id ? [group.id] : []) : group.id;
    if (this.visibleLimit >= this.doc.rows.length) this.visibleLimit = this.doc.rows.length + 1;
    this.mutate(() => { this.doc.rows.push(createRow(this.doc.fields, values)); });
  }
  openAddRecordDrawer() {
    this.closeConfigPanel?.();
    if (this.recordDrawer?.isConnected) {
      this.closeRecordDrawer?.();
      return;
    }
    this.closeRecordDrawer?.();
    if (!this.doc) return;
    const fields = orderedFields(this.doc, this.view);
    const primary = primaryField(this.doc);
    let draft = createRow(this.doc.fields).values;
    let keepOpen = false;

    const drawer = this.contentEl.createDiv({ cls: 'fe-base-record-drawer', attr: { role: 'dialog', 'aria-label': '添加记录' } });
    this.recordDrawer = drawer;
    const close = () => {
      document.querySelector('.fe-base-multiselect')?.remove();
      drawer.remove();
      if (this.recordDrawer === drawer) this.recordDrawer = null;
      this.closeRecordDrawer = null;
      document.removeEventListener('keydown', onKeydown, true);
    };
    const onKeydown = event => {
      if (event.key === 'Escape' && !document.querySelector('.fe-base-multiselect')) {
        event.stopPropagation(); close();
      }
    };
    this.closeRecordDrawer = close;
    document.addEventListener('keydown', onKeydown, true);

    const topBar = drawer.createDiv({ cls: 'fe-base-drawer-topbar' });
    const closeBtn = topBar.createEl('button', { cls: 'fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': '关闭' } });
    setIcon(closeBtn, 'x');
    closeBtn.addEventListener('click', close);

    const body = drawer.createDiv({ cls: 'fe-base-drawer-body' });
    const titleEl = body.createDiv({ cls: 'fe-base-drawer-title', text: '未命名记录' });
    const list = body.createDiv({ cls: 'fe-base-drawer-fields' });

    const syncTitle = () => {
      const text = this.display(primary, draft[primary.id]).trim();
      titleEl.textContent = text || '未命名记录';
      titleEl.classList.toggle('is-placeholder', !text);
    };

    const openOptionPicker = (anchor, field, multi, onChange) => {
      document.querySelector('.fe-base-multiselect')?.remove();
      const panel = document.body.createDiv({ cls: `fe-base-multiselect ${multi ? '' : 'fe-base-single-select'}`, attr: { role: 'dialog', 'aria-label': `选择${field.name}` } });
      const closePicker = () => { panel.remove(); document.removeEventListener('pointerdown', dismiss, true); };
      if (!multi) {
        const emptyBtn = panel.createEl('button', { cls: 'fe-base-select-empty clickable-icon', attr: { type: 'button' }, text: '未填写' });
        emptyBtn.addEventListener('click', () => { draft[field.id] = ''; closePicker(); onChange(); });
        for (const option of field.options || []) {
          const btn = panel.createEl('button', { cls: 'fe-base-select-option clickable-icon', attr: { type: 'button' } });
          btn.appendChild(this.optionTag(field, option.id));
          btn.addEventListener('click', () => { draft[field.id] = option.id; closePicker(); onChange(); });
        }
      } else {
        for (const option of field.options || []) {
          const label = panel.createEl('label');
          const check = label.createEl('input', { attr: { type: 'checkbox' } });
          check.checked = (draft[field.id] || []).includes(option.id);
          label.appendChild(this.optionTag(field, option.id));
          check.addEventListener('change', () => {
            const cur = Array.isArray(draft[field.id]) ? draft[field.id] : [];
            draft[field.id] = check.checked ? [...new Set([...cur, option.id])] : cur.filter(id => id !== option.id);
            onChange();
          });
        }
      }
      const rect = anchor.getBoundingClientRect(), box = panel.getBoundingClientRect();
      panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`;
      panel.style.top = `${Math.min(window.innerHeight - box.height - 8, rect.bottom + 4)}px`;
      const dismiss = event => { if (!panel.contains(event.target) && !anchor.contains(event.target)) closePicker(); };
      document.addEventListener('pointerdown', dismiss, true);
    };

    const renderFields = () => {
      list.replaceChildren();
      syncTitle();
      let firstInput = null;
      for (const field of fields) {
        const rowEl = list.createDiv({ cls: 'fe-base-drawer-row' });
        const label = rowEl.createDiv({ cls: 'fe-base-drawer-label' });
        setIcon(label, TYPE_ICONS[field.type] || 'type');
        label.createSpan({ text: field.name });
        const control = rowEl.createDiv({ cls: 'fe-base-drawer-control' });

        if (isSystemTimeField(field)) {
          control.createSpan({ cls: 'fe-base-drawer-readonly', text: '提交后自动生成' });
        } else if (field.type === 'singleSelect' || field.type === 'multiSelect') {
          const isMulti = field.type === 'multiSelect';
          const trigger = control.createEl('button', { cls: 'fe-base-drawer-select clickable-icon', attr: { type: 'button' } });
          const paintSelect = () => {
            trigger.replaceChildren();
            const vals = isMulti ? (Array.isArray(draft[field.id]) ? draft[field.id] : []) : (draft[field.id] ? [draft[field.id]] : []);
            if (!vals.length) {
              trigger.createSpan({ cls: 'fe-base-drawer-placeholder', text: '请选择选项' });
            } else {
              for (const id of vals) {
                const tag = this.optionTag(field, id);
                const clear = tag.createEl('span', { cls: 'fe-base-drawer-tag-x', text: '×' });
                clear.addEventListener('click', event => {
                  event.stopPropagation();
                  draft[field.id] = isMulti ? vals.filter(item => item !== id) : '';
                  paintSelect();
                });
                trigger.appendChild(tag);
              }
            }
          };
          paintSelect();
          trigger.addEventListener('click', () => openOptionPicker(trigger, field, isMulti, paintSelect));
        } else if (field.type === 'checkbox') {
          const input = control.createEl('input', { attr: { type: 'checkbox', 'aria-label': field.name } });
          input.checked = !!draft[field.id];
          input.addEventListener('change', () => { draft[field.id] = input.checked; });
        } else if (field.type === 'rating') {
          const paintRating = () => {
            control.replaceChildren();
            renderRatingStars(control, field, draft[field.id], next => { draft[field.id] = next; paintRating(); });
          };
          paintRating();
        } else if (field.type === 'link') {
          const sel = control.createEl('select', { cls: 'fe-base-drawer-input', attr: { 'aria-label': field.name } });
          sel.createEl('option', { value: '', text: '请选择记录' });
          for (const candidate of this.doc.rows) {
            const labelText = this.display(primary, candidate.values[primary.id]) || candidate.id;
            sel.createEl('option', { value: candidate.id, text: labelText });
          }
          sel.value = draft[field.id]?.[0] || '';
          sel.addEventListener('change', () => { draft[field.id] = sel.value ? [sel.value] : []; });
        } else if (field.type === 'date') {
          const input = control.createEl('input', { cls: 'fe-base-drawer-input', attr: { type: 'date', 'aria-label': field.name } });
          input.value = draft[field.id] || '';
          input.addEventListener('input', () => { draft[field.id] = input.value; });
        } else if (['number', 'currency', 'progress'].includes(field.type)) {
          const input = control.createEl('input', { cls: 'fe-base-drawer-input', attr: { type: 'number', step: 'any', placeholder: '请输入数值', 'aria-label': field.name } });
          input.value = draft[field.id] === '' || draft[field.id] == null ? '' : String(draft[field.id]);
          input.addEventListener('input', () => { draft[field.id] = input.value === '' ? '' : Number(input.value); });
        } else if (field.type === 'url') {
          const input = control.createEl('input', { cls: 'fe-base-drawer-input', attr: { type: 'url', placeholder: '请输入超链接', 'aria-label': field.name } });
          input.value = urlParts(draft[field.id]).url;
          input.addEventListener('input', () => { draft[field.id] = input.value.trim(); });
        } else {
          const input = control.createEl('textarea', { cls: 'fe-base-drawer-textarea', attr: { rows: '1', placeholder: '请输入内容', 'aria-label': field.name } });
          input.value = draft[field.id] || '';
          input.addEventListener('input', () => {
            draft[field.id] = input.value;
            if (field === primary) syncTitle();
          });
          if (!firstInput) firstInput = input;
        }
      }
      if (firstInput) queueMicrotask(() => firstInput.focus());
    };

    const footer = drawer.createDiv({ cls: 'fe-base-drawer-footer' });
    const submitBtn = footer.createEl('button', { cls: 'fe-base-drawer-submit', attr: { type: 'button' }, text: '提交' });
    const contLabel = footer.createEl('label', { cls: 'fe-base-drawer-continue' });
    const contCheck = contLabel.createEl('input', { attr: { type: 'checkbox' } });
    contLabel.appendText('提交后继续添加记录');
    contCheck.addEventListener('change', () => { keepOpen = contCheck.checked; });

    submitBtn.addEventListener('click', () => {
      const payload = JSON.parse(JSON.stringify(draft));
      if (this.visibleLimit >= this.doc.rows.length) this.visibleLimit = this.doc.rows.length + 1;
      this.mutate(() => { this.doc.rows.push(createRow(this.doc.fields, payload)); });
      new Notice('已添加记录');
      if (keepOpen) {
        draft = createRow(this.doc.fields).values;
        renderFields();
      } else {
        close();
      }
    });

    renderFields();
  }
  addSubRow(parent) {
    let depth = 0, current = parent;
    const visited = new Set();
    while (current) {
      if (visited.has(current.id) || depth++ >= 5) { new Notice('最多支持四级子记录。'); return; }
      visited.add(current.id); current = this.doc.rows.find(row => row.id === parentIdFor(current, this.view));
    }
    let field = fieldById(this.doc, this.view.parentFieldId);
    if (!field) {
      field = { id: uid('field'), name: '父记录', type: 'link', tableId: this.doc.id, multiple: false, options: [], width: 180 };
      this.mutate(() => { this.doc.fields.push(field); for (const row of this.doc.rows) row.values[field.id] = row.parentId ? [row.parentId] : []; });
      this.mutateView(() => { this.view.parentFieldId = field.id; });
    }
    const child = createRow(this.doc.fields); child.parentId = parent.id;
    if (field) child.values[field.id] = [parent.id];
    this.collapsedRows.delete(this.rowCollapseKey(parent.id)); this.saveCollapseState();
    this.mutate(() => { this.doc.rows.splice(this.doc.rows.indexOf(parent) + 1, 0, child); });
  }
  groupMenu(key, event) {
    const prefix = JSON.parse(key), descendant = value => { const path = JSON.parse(value); return path.length > prefix.length && prefix.every((part, index) => path[index] === part); };
    openActionMenu(event, [
      { title: '展开该分组的子分组', icon: 'chevrons-down', onClick: () => { for (const value of this.collapsed) if (descendant(value)) this.collapsed.delete(value); this.collapsed.delete(key); this.renderAfterCollapse(); } },
      { title: '收起该分组的子分组', icon: 'chevrons-up', onClick: () => { for (const row of this.grid.table.querySelectorAll('[data-group-key]')) if (descendant(row.dataset.groupKey)) this.collapsed.add(row.dataset.groupKey); this.renderAfterCollapse(); } },
      { title: '收起该分组', icon: 'chevron-up', onClick: () => { this.collapsed.add(key); this.renderAfterCollapse(); } },
    ], { label: '分组操作' });
  }
  duplicateRow(row) { this.mutate(() => { const copy = { id: uid('row'), parentId: row.parentId || null, values: JSON.parse(JSON.stringify(row.values)) }; this.doc.rows.splice(this.doc.rows.indexOf(row) + 1, 0, copy); }); }
  activateRow(id) {
    this.activeRowId = id;
    if (!this.body) return;
    for (const row of this.body.querySelectorAll('tr[data-row-id]')) row.classList.toggle('is-active', row.dataset.rowId === id);
  }
  deleteRows(ids) {
    const removing = new Set(ids);
    this.mutate(() => {
      this.doc.rows = this.doc.rows.filter(row => !removing.has(row.id));
      for (const row of this.doc.rows) {
        if (removing.has(row.parentId)) row.parentId = null;
        for (const field of this.doc.fields.filter(field => field.type === 'link')) row.values[field.id] = (row.values[field.id] || []).filter(id => !removing.has(id));
      }
      for (const id of removing) this.selected.delete(id);
      if (removing.has(this.activeRowId)) this.activeRowId = null;
    });
  }
  openRecord(row) { const fields = this.doc.fields.map(field => field.type === 'link' ? { ...field, recordOptions: this.doc.rows.filter(item => item.id !== row.id).map(item => ({ id: item.id, name: this.display(primaryField(this.doc), item.values[primaryField(this.doc).id]) })) } : field); new RecordModal(this.app, fields, row.values, values => this.mutate(() => { row.values = values; })).open(); }
  moveRowToGroup(row, field, group) {
    if (isSystemTimeField(field)) return;
    this.mutate(() => { row.values[field.id] = field.type === 'multiSelect' ? (group.id ? [group.id] : []) : group.id; });
  }
  reorderRow(sourceId, targetId, position = 'after') {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const source = this.doc.rows.find(row => row.id === sourceId);
    const target = this.doc.rows.find(row => row.id === targetId);
    if (!source || !target) return;

    // Prevent moving a parent into its own descendant
    let ancestor = target;
    const seen = new Set([source.id]);
    while (ancestor) {
      const pid = parentIdFor(ancestor, this.view);
      if (!pid) break;
      if (seen.has(pid)) { new Notice('不能将父记录拖入自己的子记录中。'); return; }
      seen.add(pid);
      ancestor = this.doc.rows.find(row => row.id === pid);
    }

    const activeSorts = effectiveSortsForView(this.doc, this.view, this.primaryView).filter(sort => fieldById(this.doc, sort.field));
    const targetParentId = parentIdFor(target, this.view) || null;
    const sourceParentId = parentIdFor(source, this.view) || null;
    const groupChanged = effectiveGroupsForView(this.doc, this.view, this.primaryView).some(group => {
      const field = fieldById(this.doc, group.field);
      return field && !isSystemTimeField(field) && Object.hasOwn(target.values, field.id) && JSON.stringify(source.values[field.id]) !== JSON.stringify(target.values[field.id]);
    });
    if (activeSorts.length > 0 && !groupChanged && targetParentId === sourceParentId) {
      new Notice('当前视图已按条件自动排序，清除排序后可手动调整行顺序。');
      return;
    }

    this.mutate(() => {
      // Sync group field values when dragging across groups
      for (const group of effectiveGroupsForView(this.doc, this.view, this.primaryView)) {
        const field = fieldById(this.doc, group.field);
        if (field && !isSystemTimeField(field) && Object.hasOwn(target.values, field.id)) {
          source.values[field.id] = JSON.parse(JSON.stringify(target.values[field.id]));
        }
      }
      // Sync parentId to match target's parent level
      source.parentId = targetParentId;
      if (this.view.parentFieldId) {
        source.values[this.view.parentFieldId] = targetParentId ? [targetParentId] : [];
      }

      if (!activeSorts.length) {
        const baseOrder = orderedRows(this.doc, this.view, this.primaryView).map(row => row.id).filter(id => id !== source.id);
        const targetIdx = baseOrder.indexOf(target.id);
        const insertIdx = targetIdx < 0 ? baseOrder.length : position === 'before' ? targetIdx : targetIdx + 1;
        baseOrder.splice(insertIdx, 0, source.id);
        const savedView = this.savedView;
        if (savedView) savedView.rowOrder = baseOrder;
        const currentView = this.view;
        if (currentView && currentView !== savedView) currentView.rowOrder = [...baseOrder];
      }
    });
  }
}
module.exports = { JDocBaseView, VIEW_TYPE };
