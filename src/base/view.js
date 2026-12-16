const { TextFileView, Notice, normalizePath, setIcon } = require('obsidian');
const { createEmptyDocument, createField, createRow, createView, normalizeDocument, normalizeBaseDocument, duplicateTableDocument, activeTable, fieldById, optionById, filtersForView, globalFiltersForView, effectiveSortsForView, effectiveGroupsForView, effectiveRowHeightForView, kanbanGroupRule, primaryField, gridFields, orderedFields, orderedRows, groupsForView, parentIdFor, displayValue, urlParts, progressPercent, PROGRESS_COLORS, visibleRows, removeFieldFromGroup, uid, applyOptionTagStyle, isUniversalOption, toggleMultiSelectValue } = require('./model');
const { openFilterPanel, openSortPanel, openGroupPanel, openRowHeightPanel, openColorPanel, colorRuleCount, openKanbanGroupMenu, openCalendarDateMenu, openGanttSettingsPanel } = require('./config-panels');
const { TextPrompt, RecordModal, ConfirmModal, FieldGroupModal } = require('./modals');
const { renderGrid } = require('./grid');
const { renderKanban } = require('./kanban');
const { renderCalendar } = require('./calendar');
const { renderGantt } = require('./gantt');
const { renderDashboard } = require('./dashboard');
const { parseCell } = require('./clipboard');
const { openFieldPanel, openViewPanel, openKanbanCardConfigPanel } = require('./field-settings');
const { renderRatingStars } = require('./field-editor');
const { openActionMenu } = require('./panel');
const { openDatePicker, closeDatePickers } = require('./date-picker');
const { openAddRecordDrawer } = require('./record-drawer');
const { dashboardMenu, sourceGroupMenu, tableMenu, fieldMenu, viewMenu, addRecordMenu, recordMenu, openCreateMenu, openSearchPanel, groupMenu } = require('./menus');
const { MODIFIED_TIME, CREATED_TIME, isSystemTimeField, modifiedTimeValue, updateModifiedTimes } = require('./modified-time');
const { attachmentValues } = require('./attachment-values');
const { renderAttachmentControl } = require('./attachments');
const { openPanel } = require('./panel');

const VIEW_TYPE = 'jbase';
const MAX_UNDO_STEPS = 50;
const MAX_UNDO_BYTES = 20 * 1024 * 1024;
function pushHistory(stack, snapshot, maxSteps = MAX_UNDO_STEPS, maxBytes = MAX_UNDO_BYTES) {
  stack.push(snapshot);
  let total = stack.reduce((sum, item) => sum + item.length, 0);
  while (stack.length > 1 && (stack.length > maxSteps || total > maxBytes)) {
    total -= stack.shift().length;
  }
  return stack;
}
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
    pushHistory(this.undoStack, before); this.redoStack = [];
    this.visibleRecords = null;
    if (render) this.render();
    this.scheduleSave();
  }
  restoreHistory(redo = false) {
    const from = redo ? this.redoStack : this.undoStack, to = redo ? this.undoStack : this.redoStack;
    if (!from.length) return;
    this.closeConfigPanel?.(); this.viewDrafts.clear();
    const before = this.getViewData();
    pushHistory(to, before); this.loadDocument(from.pop(), this.base?.activeTableId);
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
  dashboardMenu(dashboard, event) { dashboardMenu(this, dashboard, event); }
  findSourceGroup(itemId) {
    return (this.base?.sourceGroups || []).find(group => (group.itemIds || []).includes(itemId)) || null;
  }
  createSourceGroup() {
    new TextPrompt(this.app, '新建分类', '新分类', name => {
      const trimmed = String(name || '').trim();
      if (!trimmed) return;
      this.mutate(() => {
        if (!this.base) this.base = { version: 2, id: uid('base'), name: this.doc.name, activeTableId: this.doc.id, tables: [this.doc], dashboards: [], sourceGroups: [] };
        this.base.sourceGroups ||= [];
        this.base.sourceGroups.push({ id: uid('grp'), name: trimmed, collapsed: false, itemIds: [] });
      });
    }).open();
  }
  renameSourceGroup(group) {
    new TextPrompt(this.app, '重命名分类', group.name, name => {
      const trimmed = String(name || '').trim();
      if (!trimmed || trimmed === group.name) return;
      this.mutate(() => { group.name = trimmed; });
    }).open();
  }
  toggleSourceGroup(group) {
    if (!this.base) return;
    this.mutate(() => { group.collapsed = !group.collapsed; });
  }
  deleteSourceGroup(group) {
    if (!this.base) return;
    new ConfirmModal(
      this.app,
      '删除分类',
      `确定删除分类「${group.name}」吗？分类内的数据表和仪表盘不会被删除，将回到未分类区域。`,
      () => this.mutate(() => {
        this.base.sourceGroups = (this.base.sourceGroups || []).filter(item => item.id !== group.id);
      }),
    ).open();
  }
  moveSourceGroup(sourceGroupId, targetGroupId) {
    if (!this.base || !sourceGroupId || sourceGroupId === targetGroupId) return;
    const groups = this.base.sourceGroups || [];
    const from = groups.findIndex(item => item.id === sourceGroupId);
    const to = groups.findIndex(item => item.id === targetGroupId);
    if (from < 0 || to < 0) return;
    this.mutate(() => {
      const [moved] = groups.splice(from, 1);
      groups.splice(to, 0, moved);
    });
  }
  moveSourceGroupBy(groupId, delta) {
    if (!this.base) return;
    const groups = this.base.sourceGroups || [];
    const index = groups.findIndex(item => item.id === groupId);
    const next = index + delta;
    if (index < 0 || next < 0 || next >= groups.length) return;
    this.mutate(() => {
      const [moved] = groups.splice(index, 1);
      groups.splice(next, 0, moved);
    });
  }
  assignSourceToGroup(itemId, targetGroupId, beforeItemId = null) {
    if (!this.base || !itemId) return;
    const valid = this.base.tables.some(t => t.id === itemId) || (this.base.dashboards || []).some(d => d.id === itemId);
    if (!valid) return;
    this.mutate(() => {
      this.base.sourceGroups ||= [];
      for (const group of this.base.sourceGroups) {
        group.itemIds = (group.itemIds || []).filter(id => id !== itemId);
      }
      if (targetGroupId) {
        const targetGroup = this.base.sourceGroups.find(group => group.id === targetGroupId);
        if (!targetGroup) return;
        targetGroup.itemIds ||= [];
        const beforeIndex = beforeItemId ? targetGroup.itemIds.indexOf(beforeItemId) : -1;
        if (beforeIndex >= 0) targetGroup.itemIds.splice(beforeIndex, 0, itemId);
        else targetGroup.itemIds.push(itemId);
        targetGroup.collapsed = false;
      } else if (beforeItemId && beforeItemId !== itemId) {
        const tableFrom = this.base.tables.findIndex(t => t.id === itemId);
        const tableTo = this.base.tables.findIndex(t => t.id === beforeItemId);
        if (tableFrom >= 0 && tableTo >= 0) {
          const [moved] = this.base.tables.splice(tableFrom, 1);
          this.base.tables.splice(tableTo, 0, moved);
          return;
        }
        const dashFrom = (this.base.dashboards || []).findIndex(d => d.id === itemId);
        const dashTo = (this.base.dashboards || []).findIndex(d => d.id === beforeItemId);
        if (dashFrom >= 0 && dashTo >= 0) {
          const [moved] = this.base.dashboards.splice(dashFrom, 1);
          this.base.dashboards.splice(dashTo, 0, moved);
        }
      }
    });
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
      const group = this.findSourceGroup(table.id);
      if (group) {
        const idx = group.itemIds.indexOf(table.id);
        group.itemIds.splice(idx >= 0 ? idx + 1 : group.itemIds.length, 0, copy.id);
      }
      this.base.activeTableId = copy.id; this.doc = copy; this.resetTableState();
    });
  }
  deleteTable(table) {
    if (!this.base || this.base.tables.length <= 1) { new Notice('至少保留一个数据表。'); return; }
    const target = this.base.tables.find(item => item.id === table.id);
    if (!target) return;
    const baseId = this.base.id, sourceFile = this.file;
    new ConfirmModal(this.app, '删除数据表', `确定删除数据表「${target.name}」吗？该表的字段、记录和视图将一并删除。删除后可通过“撤销”恢复。`, () => {
      // Recheck after confirmation: the table or container may have changed meanwhile.
      if (this.file !== sourceFile || this.base?.id !== baseId) return;
      if (!this.base || this.base.tables.length <= 1) { new Notice('至少保留一个数据表。'); return; }
      const index = this.base.tables.findIndex(item => item.id === target.id);
      if (index < 0) return;
      const current = this.base.tables[index];
      if (this.doc.id === current.id) this.resetTableState();
      this.mutate(() => {
        this.base.tables.splice(index, 1);
        for (const group of this.base.sourceGroups || []) {
          group.itemIds = (group.itemIds || []).filter(id => id !== current.id);
        }
        if (this.base.activeTableId === current.id || this.doc.id === current.id) {
          const next = this.base.tables[Math.min(index, this.base.tables.length - 1)];
          this.base.activeTableId = next.id;
          this.doc = next;
        }
        for (const view of current.views) {
          const key = this.viewKey(view, current);
          this.viewDrafts.delete(key);
          this.viewManualSave.delete(key);
        }
      });
    }).open();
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
  tableMenu(table, event) { tableMenu(this, table, event); }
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
    const dashboards = this.base?.dashboards || [];
    const sourceGroups = this.base?.sourceGroups || [];
    const currentDashboard = this.activeDashboard;
    const tableMap = new Map(tables.map(table => [table.id, table]));
    const dashboardMap = new Map(dashboards.map(dashboard => [dashboard.id, dashboard]));
    const groupedIds = new Set();
    for (const group of sourceGroups) {
      for (const id of group.itemIds || []) groupedIds.add(id);
    }
    const clearSidebarDragStates = () => {
      for (const element of sidebar.querySelectorAll('.is-drag-over, .is-group-drag-over')) {
        element.classList.remove('is-drag-over', 'is-group-drag-over');
      }
    };
    const renderSourceItem = (parent, kind, obj, groupId) => {
      const isTable = kind === 'table';
      const active = isTable ? (!currentDashboard && obj.id === this.doc.id) : (currentDashboard?.id === obj.id);
      const item = parent.createDiv({ cls: `fe-base-sidebar-item ${active ? 'is-active' : ''}`, attr: { tabindex: '0', role: 'button' } });
      if (isTable) item.dataset.tableId = obj.id;
      else item.dataset.dashboardId = obj.id;
      item.draggable = !!this.base;
      setIcon(item, isTable ? 'table-2' : 'layout-dashboard');
      item.createSpan({ cls: 'fe-base-table-name', text: obj.name });
      const open = () => (isTable ? this.switchTable(obj.id) : this.switchDashboard(obj.id));
      item.addEventListener('click', open);
      item.addEventListener('keydown', event => { if (event.key === 'Enter') open(); });
      if (this.base) {
        item.addEventListener('contextmenu', event => {
          event.preventDefault();
          event.stopPropagation();
          if (isTable) this.tableMenu(obj, event);
          else this.dashboardMenu(obj, event);
        });
      }
      if (active && this.base) {
        const more = item.createEl('button', { cls: 'fe-base-table-more fe-base-icon-button clickable-icon', attr: { type: 'button', 'aria-label': `${obj.name}更多操作`, title: '更多操作' } });
        setIcon(more, 'ellipsis');
        more.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          if (isTable) this.tableMenu(obj, event);
          else this.dashboardMenu(obj, event);
        });
      }
      if (this.base) {
        item.addEventListener('dragstart', event => {
          event.stopPropagation();
          event.dataTransfer.setData('text/jdoc-base-source', obj.id);
          if (isTable) event.dataTransfer.setData('text/jdoc-base-table', obj.id);
          event.dataTransfer.effectAllowed = 'move';
        });
        item.addEventListener('dragover', event => {
          if (event.dataTransfer.types.includes('text/jdoc-base-source')) {
            event.preventDefault(); event.stopPropagation();
            item.classList.add('is-drag-over');
          }
        });
        item.addEventListener('dragleave', () => item.classList.remove('is-drag-over'));
        item.addEventListener('drop', event => {
          if (!event.dataTransfer.types.includes('text/jdoc-base-source')) return;
          event.preventDefault(); event.stopPropagation();
          item.classList.remove('is-drag-over');
          const sourceId = event.dataTransfer.getData('text/jdoc-base-source');
          if (sourceId && sourceId !== obj.id) this.assignSourceToGroup(sourceId, groupId, obj.id);
        });
        item.addEventListener('dragend', clearSidebarDragStates);
      }
    };
    const ungroupedTables = tables.filter(table => !groupedIds.has(table.id));
    const ungroupedDashboards = dashboards.filter(dashboard => !groupedIds.has(dashboard.id));
    const hasUngrouped = ungroupedTables.length > 0 || ungroupedDashboards.length > 0;
    if (hasUngrouped || sourceGroups.length > 0) {
      const ungroupedBox = sidebar.createDiv({ cls: `fe-base-sidebar-ungrouped${hasUngrouped ? '' : ' is-empty'}` });
      for (const table of ungroupedTables) renderSourceItem(ungroupedBox, 'table', table, null);
      for (const dashboard of ungroupedDashboards) renderSourceItem(ungroupedBox, 'dashboard', dashboard, null);
      if (this.base) {
        ungroupedBox.addEventListener('dragover', event => {
          if (event.dataTransfer.types.includes('text/jdoc-base-source')) {
            event.preventDefault();
            ungroupedBox.classList.add('is-drag-over');
          }
        });
        ungroupedBox.addEventListener('dragleave', event => {
          if (!ungroupedBox.contains(event.relatedTarget)) ungroupedBox.classList.remove('is-drag-over');
        });
        ungroupedBox.addEventListener('drop', event => {
          if (!event.dataTransfer.types.includes('text/jdoc-base-source')) return;
          event.preventDefault(); event.stopPropagation();
          ungroupedBox.classList.remove('is-drag-over');
          const sourceId = event.dataTransfer.getData('text/jdoc-base-source');
          if (sourceId) this.assignSourceToGroup(sourceId, null);
        });
      }
    }
    sourceGroups.forEach((group, groupIndex) => {
      const groupEl = sidebar.createDiv({
        cls: `fe-base-sidebar-group${group.collapsed ? ' is-collapsed' : ''}${!hasUngrouped && groupIndex === 0 ? ' is-first-no-ungrouped' : ''}`,
      });
      groupEl.dataset.groupId = group.id;
      const header = groupEl.createDiv({ cls: 'fe-base-sidebar-group-header', attr: { tabindex: '0', role: 'button', 'aria-expanded': String(!group.collapsed) } });
      header.draggable = true;
      const chevron = header.createSpan({ cls: 'fe-base-sidebar-group-chevron' });
      setIcon(chevron, group.collapsed ? 'chevron-right' : 'chevron-down');
      header.createSpan({ cls: 'fe-base-sidebar-group-name', text: group.name });
      const more = header.createEl('button', {
        cls: 'fe-base-sidebar-group-more fe-base-icon-button clickable-icon',
        attr: { type: 'button', 'aria-label': `${group.name}分类操作`, title: '分类操作' },
      });
      setIcon(more, 'ellipsis');
      more.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); sourceGroupMenu(this, group, event); });
      header.addEventListener('click', () => this.toggleSourceGroup(group));
      header.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.toggleSourceGroup(group); }
      });
      header.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); sourceGroupMenu(this, group, event); });
      header.addEventListener('dragstart', event => {
        event.stopPropagation();
        event.dataTransfer.setData('text/jdoc-base-group', group.id);
        event.dataTransfer.effectAllowed = 'move';
      });
      header.addEventListener('dragover', event => {
        if (event.dataTransfer.types.includes('text/jdoc-base-group')) {
          event.preventDefault(); event.stopPropagation();
          header.classList.add('is-group-drag-over');
        } else if (event.dataTransfer.types.includes('text/jdoc-base-source')) {
          event.preventDefault(); event.stopPropagation();
          header.classList.add('is-drag-over');
        }
      });
      header.addEventListener('dragleave', () => header.classList.remove('is-drag-over', 'is-group-drag-over'));
      header.addEventListener('drop', event => {
        if (event.dataTransfer.types.includes('text/jdoc-base-group')) {
          event.preventDefault(); event.stopPropagation();
          header.classList.remove('is-group-drag-over');
          const dragGroupId = event.dataTransfer.getData('text/jdoc-base-group');
          if (dragGroupId && dragGroupId !== group.id) this.moveSourceGroup(dragGroupId, group.id);
          return;
        }
        if (event.dataTransfer.types.includes('text/jdoc-base-source')) {
          event.preventDefault(); event.stopPropagation();
          header.classList.remove('is-drag-over');
          const sourceId = event.dataTransfer.getData('text/jdoc-base-source');
          if (sourceId) this.assignSourceToGroup(sourceId, group.id);
        }
      });
      header.addEventListener('dragend', clearSidebarDragStates);
      if (!group.collapsed) {
        const itemsWrap = groupEl.createDiv({ cls: 'fe-base-sidebar-group-items' });
        let renderedCount = 0;
        for (const itemId of group.itemIds || []) {
          if (tableMap.has(itemId)) {
            renderSourceItem(itemsWrap, 'table', tableMap.get(itemId), group.id);
            renderedCount++;
          } else if (dashboardMap.has(itemId)) {
            renderSourceItem(itemsWrap, 'dashboard', dashboardMap.get(itemId), group.id);
            renderedCount++;
          }
        }
        if (renderedCount === 0) {
          const emptyHint = itemsWrap.createDiv({ cls: 'fe-base-sidebar-group-empty', text: '拖动数据表到此处' });
          emptyHint.addEventListener('dragover', event => {
            if (event.dataTransfer.types.includes('text/jdoc-base-source')) {
              event.preventDefault(); event.stopPropagation();
              emptyHint.classList.add('is-drag-over');
            }
          });
          emptyHint.addEventListener('dragleave', () => emptyHint.classList.remove('is-drag-over'));
          emptyHint.addEventListener('drop', event => {
            if (!event.dataTransfer.types.includes('text/jdoc-base-source')) return;
            event.preventDefault(); event.stopPropagation();
            emptyHint.classList.remove('is-drag-over');
            const sourceId = event.dataTransfer.getData('text/jdoc-base-source');
            if (sourceId) this.assignSourceToGroup(sourceId, group.id);
          });
        }
      }
      groupEl.addEventListener('dragover', event => {
        if (event.dataTransfer.types.includes('text/jdoc-base-source')) {
          event.preventDefault();
          groupEl.classList.add('is-drag-over');
        }
      });
      groupEl.addEventListener('dragleave', event => {
        if (!groupEl.contains(event.relatedTarget)) groupEl.classList.remove('is-drag-over');
      });
      groupEl.addEventListener('drop', event => {
        if (!event.dataTransfer.types.includes('text/jdoc-base-source')) return;
        event.preventDefault(); event.stopPropagation();
        groupEl.classList.remove('is-drag-over');
        const sourceId = event.dataTransfer.getData('text/jdoc-base-source');
        if (sourceId) this.assignSourceToGroup(sourceId, group.id);
      });
    });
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
      this.grid?.syncViewport?.();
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
    this.editingRowId = null;
    this.tagResizeObserver.disconnect(); this.body.empty();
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
    this.grid?.syncViewport?.();
  }
  syncRowSelection(changedIds = null) {
    this.renderToolbar();
    this.grid?.syncRowSelection?.(changedIds);
  }
  display(field, value) { return displayValue(field, value); }
  optionTag(field, id) {
    const option = optionById(field, id), tag = document.createElement('span');
    tag.className = 'fe-base-tag'; tag.textContent = option?.name || id || '未填写'; applyOptionTagStyle(tag, option?.color, { isUniversal: isUniversalOption(field, option) }); return tag;
  }
  cellEditor(row, field) {
    const value = row.values[field.id];
    if (field.type === 'attachment') {
      const host = document.createElement('div');
      const options = this.attachmentOptions(row, field);
      let compactControl;
      const inlineOptions = { ...options, setValues: values => {
        if (!options.alive()) throw new Error('记录或附件字段已变化，请重新打开。');
        this.mutate(() => { row.values[field.id] = attachmentValues(values); }, false);
        compactControl?.refresh();
        host.querySelector('.fe-base-attachment-manage')?.setAttribute('aria-expanded', String(this.activeConfigPanel?.anchor === host));
      } };
      const manage = () => {
        const result = openPanel(this, host, field.name, content => renderAttachmentControl(content, inlineOptions), false, {
          className: 'fe-base-attachment-panel', hideTitle: true,
          save: () => { void this.save().catch(error => new Notice(error.message)); },
          onClose: () => {
            host.querySelector('.fe-base-attachment-manage')?.setAttribute('aria-expanded', 'false');
            queueMicrotask(() => { if (options.alive() && !this.activeConfigPanel) this.render(); });
          },
        });
        host.querySelector('.fe-base-attachment-manage')?.setAttribute('aria-expanded', String(!!result.panel));
      };
      compactControl = renderAttachmentControl(host, { ...inlineOptions, compact: true, onManage: manage });
      return host;
    }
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
  attachmentOptions(row, field) {
    const table = this.doc, file = this.file;
    const alive = () => this.doc === table && this.file === file && table.rows.includes(row)
      && table.fields.some(item => item.id === field.id && item.type === 'attachment');
    return { app: this.app, baseId: this.base?.id || table.id, rowId: row.id, alive,
      getValues: () => row.values[field.id],
      setValues: values => {
        if (!alive()) throw new Error('记录或附件字段已变化，请重新打开。');
        const next = attachmentValues(values);
        this.mutate(() => { row.values[field.id] = next; });
      },
    };
  }
  async addAttachmentFiles(row, field, files) {
    const options = this.attachmentOptions(row, field);
    const { importAttachments, discardImports } = require('./attachments');
    const imported = await importAttachments(this.app, options.baseId, files, options.rowId);
    if (!options.alive()) { await discardImports(this.app, imported); return; }
    options.setValues([...attachmentValues(options.getValues()), ...imported]);
  }
  startCellEdit(cell, initial) {
    this.finishCellEdit?.();
    const row = this.doc.rows.find(row => row.id === cell.dataset.rowId), field = fieldById(this.doc, cell.dataset.fieldId);
    if (!row || !field || isSystemTimeField(field)) return;
    const display = cell.querySelector('.fe-base-cell-display');
    if (!display) return;
    const input = document.createElement(field.type === 'text' ? 'textarea' : 'input');
    input.className = 'fe-base-cell-input'; input.setAttribute('aria-label', field.name);
    if (field.type === 'text') input.wrap = 'soft';
    if (field.type === 'date') { input.type = 'text'; input.placeholder = 'YYYY-MM-DD'; }
    if (['number', 'currency', 'progress'].includes(field.type)) { input.type = 'number'; input.step = 'any'; }
    const original = row.values[field.id] ?? '';
    const originalText = field.type === 'url' ? urlParts(original).url : String(original);
    input.value = initial ?? originalText;
    display.replaceWith(input); cell.classList.add('is-editing');
    this.editingRowId = row.id;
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
      finished = true; this.finishCellEdit = null; this.editingRowId = null; cell.classList.remove('is-editing');
      if (field.type === 'date') closeDatePickers();
      input.replaceWith(display);
      if (!cancel && JSON.stringify(value) !== JSON.stringify(original)) this.mutate(() => { row.values[field.id] = value; });
      else { this.grid?.table.focus({ preventScroll: true }); }
      return true;
    };
    this.finishCellEdit = () => finish();
    if (field.type === 'date') {
      openDatePicker(cell, input.value, {
        onSelect: iso => { input.value = iso; finish(); },
      });
    }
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
    const existing = document.querySelector('.fe-base-multiselect');
    if (existing) {
      const same = existing.feBaseAnchor === button;
      if (existing.feBaseClose) existing.feBaseClose(); else existing.remove();
      if (same) return;
    }
    const panel = document.body.createDiv({ cls: 'fe-base-multiselect fe-base-single-select', attr: { role: 'dialog', 'aria-label': `编辑${field.name}` } });
    const close = () => { panel.remove(); document.removeEventListener('pointerdown', dismiss, true); };
    panel.feBaseAnchor = button; panel.feBaseClose = close;
    const choose = value => { close(); this.mutate(() => { row.values[field.id] = value; }); };
    const empty = panel.createEl('button', { cls: 'fe-base-select-empty clickable-icon', attr: { type: 'button' }, text: '未填写' }); empty.addEventListener('click', () => choose(''));
    for (const option of field.options) {
      const optionButton = panel.createEl('button', { cls: 'fe-base-select-option clickable-icon', attr: { type: 'button' } }); optionButton.appendChild(this.optionTag(field, option.id)); optionButton.addEventListener('click', () => choose(option.id));
    }
    const rect = button.getBoundingClientRect(), box = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`; panel.style.top = `${Math.min(window.innerHeight - box.height - 8, rect.bottom + 4)}px`;
    const dismiss = event => { if (!panel.contains(event.target) && !button.contains(event.target)) close(); };
    document.addEventListener('pointerdown', dismiss, true);
  }
  editMultiSelect(button, row, field, paint) {
    const existing = document.querySelector('.fe-base-multiselect');
    if (existing) {
      const same = existing.feBaseAnchor === button;
      if (existing.feBaseClose) existing.feBaseClose(); else existing.remove();
      if (same) return;
    }
    const panel = document.body.createDiv({ cls: 'fe-base-multiselect', attr: { role: 'dialog', 'aria-label': `编辑${field.name}` } });
    const close = () => { panel.remove(); document.removeEventListener('pointerdown', dismiss, true); this.renderBody(); };
    panel.feBaseAnchor = button; panel.feBaseClose = close;
    const checkMap = new Map();
    for (const option of field.options) {
      const label = panel.createEl('label'); const input = label.createEl('input', { attr: { type: 'checkbox' } }); input.checked = (row.values[field.id] || []).includes(option.id);
      checkMap.set(option.id, input);
      label.appendChild(this.optionTag(field, option.id));
      input.addEventListener('change', () => this.mutate(() => {
        const next = toggleMultiSelectValue(field, row.values[field.id], option.id, input.checked);
        row.values[field.id] = next;
        for (const [optId, cb] of checkMap) cb.checked = next.includes(optId);
        paint();
      }, false));
    }
    const rect = button.getBoundingClientRect(), box = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8))}px`; panel.style.top = `${Math.min(window.innerHeight - box.height - 8, rect.bottom + 4)}px`;
    const dismiss = event => { if (!panel.contains(event.target) && !button.contains(event.target)) close(); };
    document.addEventListener('pointerdown', dismiss, true);
  }
  fieldMenu(field, event) { fieldMenu(this, field, event); }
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
        let next = old ?? (['multiSelect', 'link', 'attachment'].includes(field.type) ? [] : field.type === 'checkbox' ? false : '');
        if (previous?.type === 'attachment' && field.type !== 'attachment' && attachmentValues(old).length) {
          throw new Error('附件字段仍有文件关联，请保留字段或先移除关联。');
        }
        if (field.type === 'attachment') next = attachmentValues(old);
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
  viewMenu(view, event) { viewMenu(this, view, event); }
  addRecordMenu(event) { addRecordMenu(this, event); }
  recordMenu(row, event) { recordMenu(this, row, event); }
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
  openCreateMenu(event) { openCreateMenu(this, event); }
  openSearchPanel(event) { openSearchPanel(this, event); }
  createSource() {
    new TextPrompt(this.app, '新建数据表', '未命名数据表', name => {
      try { this.addTable(createEmptyDocument(name)); }
      catch (error) { console.error('JDoc Base create table:', error); new Notice('新建数据表失败：' + error.message); }
    }).open();
  }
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
  openAddRecordDrawer() { openAddRecordDrawer(this); }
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
  groupMenu(key, event) { groupMenu(this, key, event); }
  duplicateRow(row) {
    this.mutate(() => {
      const now = new Date().toISOString();
      const values = JSON.parse(JSON.stringify(row.values));
      for (const field of this.doc.fields) {
        if (field.type === CREATED_TIME) values[field.id] = now;
      }
      const copy = { id: uid('row'), parentId: row.parentId || null, values };
      this.doc.rows.splice(this.doc.rows.indexOf(row) + 1, 0, copy);
    });
  }
  activateRow(id) {
    const previous = this.activeRowId;
    this.activeRowId = id;
    if (this.grid?.syncRowSelection) {
      this.grid.syncRowSelection([previous, id].filter(Boolean));
      return;
    }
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
  openRecord(row) {
    const table = this.doc, file = this.file;
    const fields = table.fields.map(field => field.type === 'link' ? { ...field, recordOptions: table.rows.filter(item => item.id !== row.id).map(item => ({ id: item.id, name: this.display(primaryField(table), item.values[primaryField(table).id]) })) } : field);
    const alive = () => this.doc === table && this.file === file && table.rows.includes(row);
    const modal = new RecordModal(this.app, fields, row.values, values => {
      if (!alive()) { new Notice('记录已变化，请重新打开。'); return; }
      this.mutate(() => { row.values = values; });
    }, { baseId: this.base?.id || table.id, alive });
    modal.open(); return modal;
  }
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
module.exports = { JDocBaseView, VIEW_TYPE, pushHistory, MAX_UNDO_STEPS, MAX_UNDO_BYTES };
