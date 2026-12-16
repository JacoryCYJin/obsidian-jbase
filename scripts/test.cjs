const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { JSDOM } = require("jsdom");

const rootDir = path.resolve(__dirname, "..");
require('./verify-sort-scope.cjs');

function walkJs(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkJs(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) results.push(full);
  }
  return results;
}

// 1. Manifest & versions.json checks
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(rootDir, "versions.json"), "utf8"));
assert.strictEqual(manifest.id, "jbase");
assert.strictEqual(manifest.author, "JacoryCYJin");
assert.strictEqual(versions[manifest.version], manifest.minAppVersion);

// 2. Static compliance checks
const forbidden = [/innerHTML|outerHTML/, /localStorage\.(getItem|setItem|removeItem)/, /\belectron\b/];
for (const file of walkJs(path.join(rootDir, "src"))) {
  const content = fs.readFileSync(file, "utf8");
  for (const pattern of forbidden) {
    assert.ok(!pattern.test(content), `Forbidden pattern ${pattern} in ${file}`);
  }
}

// 3. Functional & i18n/export unit tests
let mockLang = "en";
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === "obsidian") {
    return {
      Notice: class {},
      normalizePath: p => p,
      getLanguage: () => mockLang,
      setIcon: () => {},
      TextFileView: class {},
      Modal: class {},
      Scope: class { register() {} },
    };
  }
  return origLoad.apply(this, arguments);
};

const { createEmptyBase, createDemoDocument, createView, kanbanGroupRule, normalizeBaseDocument } = require(path.join(rootDir, "src/base/model.js"));
const { tableToCsv, tableToMarkdown } = require(path.join(rootDir, "src/base/export.js"));
const { t, isZh } = require(path.join(rootDir, "src/base/i18n.js"));
const { toEpochDay, fromEpochDay, countDurationDays } = require(path.join(rootDir, "src/base/gantt.js"));

mockLang = "zh-CN";
assert.strictEqual(isZh(), true);
assert.strictEqual(t("导出", "Export"), "导出");
mockLang = "en";
assert.strictEqual(isZh(), false);
assert.strictEqual(t("导出", "Export"), "Export");

const emptyBase = createEmptyBase();
assert.ok(Array.isArray(emptyBase.tables) && emptyBase.tables.length >= 1);

const demo = createDemoDocument();
demo.fields.push({ id: "pipe", name: "Col|A", type: "text", width: 120, options: [] });
demo.rows[0].values.pipe = 'a, "b" | c';

const csv = tableToCsv(demo);
assert.ok(csv.startsWith("\uFEFF"));
assert.ok(csv.includes('"a, ""b"" | c"'));

const md = tableToMarkdown(demo);
assert.ok(md.includes("Col\\|A"));
assert.ok(md.includes('a, "b" \\| c'));

assert.strictEqual(createView("calendar").type, "calendar");
assert.strictEqual(createView("gantt").type, "gantt");
const kanbanRule = kanbanGroupRule(demo, { type: "kanban", groupBy: "", groups: [{ field: "category", direction: "desc" }] });
assert.strictEqual(kanbanRule.field.id, "category");
assert.strictEqual(kanbanRule.direction, "desc");
assert.strictEqual(fromEpochDay(toEpochDay("2026-12-02")), "2026-12-02");
assert.strictEqual(countDurationDays(toEpochDay("2026-12-04"), toEpochDay("2026-12-07"), false), 4);
assert.strictEqual(countDurationDays(toEpochDay("2026-12-04"), toEpochDay("2026-12-07"), true), 2);

const { updateBaseDocument } = require(path.join(rootDir, "src/base/writer.js"));
const { JDocBaseView, pushHistory, MAX_UNDO_STEPS } = require(path.join(rootDir, "src/base/view.js"));

// 4. Reliability regression checks
(async () => {
  // Pre-write validation in updateBaseDocument
  const doc = createEmptyBase("测试库");
  doc.tables[0].rows.push({ id: "row_1", parentId: null, values: { title: "A", status: "todo" } });
  let disk = JSON.stringify(doc, null, 2) + "\n";
  let writes = 0;
  const mockApp = {
    vault: {
      getFileByPath: p => ({ path: p }),
      read: async () => disk,
      process: async (_, updater) => { writes++; disk = updater(disk); },
    },
    workspace: { iterateAllLeaves: () => {} },
  };
  await assert.rejects(
    () => updateBaseDocument(mockApp, "test.j-base", doc.tables[0].id, table => {
      table.rows.push({ id: "row_1", parentId: null, values: { title: "Duplicate", status: "todo" } });
    }),
    /ID 重复/
  );
  assert.strictEqual(writes, 0, "Invalid mutation must not write to disk");

  // duplicateRow resets CREATED_TIME
  const oldIso = "2000-01-01T00:00:00.000Z";
  const fakeView = Object.create(JDocBaseView.prototype);
  fakeView.doc = {
    id: "t1",
    name: "测试表",
    fields: [
      { id: "title", name: "标题", type: "text" },
      { id: "created", name: "创建时间", type: "createdTime" },
    ],
    rows: [{ id: "r1", parentId: null, values: { title: "原记录", created: oldIso } }],
    views: [{ id: "v1", name: "表格", type: "grid" }],
    activeViewId: "v1",
  };
  fakeView.base = null;
  fakeView.undoStack = [];
  fakeView.redoStack = [];
  fakeView.getViewData = () => JSON.stringify(fakeView.doc);
  fakeView.scheduleSave = () => {};
  fakeView.render = () => {};
  fakeView.duplicateRow(fakeView.doc.rows[0]);
  assert.strictEqual(fakeView.doc.rows.length, 2);
  assert.strictEqual(fakeView.doc.rows[0].values.created, oldIso);
  assert.strictEqual(fakeView.doc.rows[1].values.title, "原记录");
  assert.notStrictEqual(fakeView.doc.rows[1].values.created, oldIso);
  assert.ok(Number.isFinite(Date.parse(fakeView.doc.rows[1].values.created)));

  // Undo history step and byte cap
  const stepStack = [];
  for (let i = 0; i < MAX_UNDO_STEPS + 10; i++) pushHistory(stepStack, `s${i}`);
  assert.strictEqual(stepStack.length, MAX_UNDO_STEPS);
  assert.strictEqual(stepStack[0], "s10");

  const byteStack = [];
  for (let i = 0; i < 5; i++) pushHistory(byteStack, "x".repeat(40), 50, 100);
  assert.strictEqual(byteStack.length, 2);
  const singleOversized = [];
  pushHistory(singleOversized, "y".repeat(200), 50, 100);
  assert.strictEqual(singleOversized.length, 1, "At least 1 snapshot should be kept");

  // Delete-table confirmation, complete undo/redo, neighbouring selection and last-table protection.
  const { ConfirmModal } = require(path.join(rootDir, 'src/base/modals.js'));
  const { createRow, normalizeBaseDocument } = require(path.join(rootDir, 'src/base/model.js'));
  const savedModalOpen = ConfirmModal.prototype.open;
  let confirmation = null;
  ConfirmModal.prototype.open = function () { confirmation = this; };
  const makeDeleteView = () => {
    const view = Object.create(JDocBaseView.prototype);
    const base = createEmptyBase('删除测试库');
    base.tables.push(createEmptyBase().tables[0], createEmptyBase().tables[0]);
    base.tables.forEach((table, index) => {
      table.name = `表 ${index}`;
      table.rows.push(createRow(table.fields, { [table.fields[0].id]: `记录 ${index}` }));
    });
    base.activeTableId = base.tables[1].id;
    base.dashboards = [{ id: 'dashboard', name: '保留仪表盘', charts: [{ id: 'chart', tableId: base.tables[1].id, type: 'bar' }] }];
    normalizeBaseDocument(base);
    Object.assign(view, {
      base, doc: base.tables[1], app: {}, selected: new Set(['old-row']),
      undoStack: [], redoStack: [], viewDrafts: new Map(), viewManualSave: new Set(),
      activeRowId: 'old-row', activeCell: { row: 0, column: 0 },
      render() {}, scheduleSave() {},
    });
    return view;
  };
  try {
    const deleting = makeDeleteView();
    const original = structuredClone(deleting.base);
    const target = deleting.doc;
    const draftKey = deleting.viewKey(target.views[0], target);
    const keptKey = deleting.viewKey(deleting.base.tables[0].views[0], deleting.base.tables[0]);
    deleting.viewDrafts.set(draftKey, {}); deleting.viewManualSave.add(draftKey);
    deleting.viewDrafts.set(keptKey, {});
    deleting.deleteTable(target);
    assert.deepStrictEqual(deleting.base, original, 'Opening confirmation must not delete anything');
    assert.ok(confirmation.message.includes('字段、记录和视图'));
    assert.strictEqual(deleting.undoStack.length, 0);
    confirmation.action();
    assert.deepStrictEqual(deleting.base.tables.map(t => t.id), [original.tables[0].id, original.tables[2].id]);
    assert.strictEqual(deleting.doc.id, original.tables[2].id, 'Deleting the active middle table selects its next neighbour');
    assert.strictEqual(deleting.base.activeTableId, deleting.doc.id);
    assert.strictEqual(deleting.selected.size, 0);
    assert.strictEqual(deleting.activeRowId, null);
    assert.strictEqual(deleting.viewDrafts.has(draftKey), false);
    assert.strictEqual(deleting.viewManualSave.has(draftKey), false);
    assert.strictEqual(deleting.viewDrafts.has(keptKey), true);
    assert.deepStrictEqual(deleting.base.dashboards, original.dashboards, 'Chart configurations and source references must remain intact');
    assert.strictEqual(deleting.undoStack.length, 1);
    confirmation.action();
    assert.strictEqual(deleting.base.tables.length, 2, 'Repeated confirmation must not delete a neighbouring table');
    assert.strictEqual(deleting.undoStack.length, 1);
    normalizeBaseDocument(structuredClone(deleting.base));
    deleting.restoreHistory();
    assert.deepStrictEqual(deleting.base.tables, original.tables, 'Undo restores complete fields, records, views and ordering');
    assert.deepStrictEqual(deleting.base.dashboards, original.dashboards);
    deleting.restoreHistory(true);
    assert.strictEqual(deleting.base.tables.some(t => t.id === target.id), false, 'Redo deletes the same table again');
    const last = deleting.doc;
    deleting.deleteTable(last); confirmation.action();
    assert.strictEqual(deleting.doc.id, original.tables[0].id, 'Deleting the last active table selects its previous neighbour');
    const sole = deleting.getViewData();
    confirmation = null;
    deleting.deleteTable(deleting.doc);
    assert.strictEqual(confirmation, null, 'The final table must not offer destructive confirmation');
    assert.strictEqual(deleting.getViewData(), sole);

    const inactive = makeDeleteView();
    const currentId = inactive.doc.id;
    inactive.base.activeDashboardId = 'dashboard';
    inactive.deleteTable(inactive.base.tables[0]); confirmation.action();
    assert.strictEqual(inactive.doc.id, currentId, 'Deleting another table must not switch the current table');
    assert.strictEqual(inactive.base.activeDashboardId, 'dashboard', 'An active dashboard must stay open');
    assert.strictEqual(inactive.selected.has('old-row'), true);
    inactive.deleteTable(inactive.doc); confirmation.action();
    assert.strictEqual(inactive.base.activeDashboardId, 'dashboard', 'Deleting a dashboard source retains the dashboard');
    assert.strictEqual(inactive.base.dashboards[0].charts.length, 1);

    const changed = makeDeleteView();
    changed.deleteTable(changed.doc);
    changed.base.tables = [changed.doc];
    const single = changed.getViewData();
    confirmation.action();
    assert.strictEqual(changed.getViewData(), single, 'Confirmation must recheck the last-table guard');
    const navigated = makeDeleteView();
    navigated.deleteTable(navigated.doc);
    const pending = confirmation;
    navigated.base.id = 'another-base';
    const another = navigated.getViewData();
    pending.action();
    assert.strictEqual(navigated.getViewData(), another, 'A stale confirmation cannot delete from another container');
    console.log('PASS table deletion confirmation, selection, full undo/redo, chart preservation and last-table protection');
  } finally {
    if (savedModalOpen) ConfirmModal.prototype.open = savedModalOpen;
    else delete ConfirmModal.prototype.open;
  }

  // 5. Grid performance optimization tests (partial refresh, incremental drag, virtual scroll)
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  global.window = dom.window;
  global.document = dom.window.document;
  global.HTMLElement = dom.window.HTMLElement;
  global.AbortController = dom.window.AbortController;
  const rafQueue = [];
  let rafSeq = 1;
  dom.window.requestAnimationFrame = cb => {
    const id = rafSeq++;
    rafQueue.push({ id, cb });
    return id;
  };
  dom.window.cancelAnimationFrame = id => {
    const index = rafQueue.findIndex(item => item.id === id);
    if (index >= 0) rafQueue.splice(index, 1);
  };
  const flushRaf = () => {
    const batch = rafQueue.splice(0);
    for (const item of batch) item.cb(Date.now());
  };

  // Minimal Obsidian DOM helper shims
  const installDomHelpers = proto => {
    proto.empty = function () { this.replaceChildren(); };
    proto.createEl = function (tag, opts = {}) {
      const el = document.createElement(tag);
      if (opts.cls) el.className = opts.cls;
      if (opts.text !== undefined) el.textContent = String(opts.text);
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) el.setAttribute(k, String(v));
      this.appendChild(el);
      return el;
    };
    proto.createDiv = function (opts) { return this.createEl("div", opts); };
    proto.createSpan = function (opts) { return this.createEl("span", opts); };
    proto.appendText = function (text) { this.appendChild(document.createTextNode(text)); };
    if (!proto.scrollIntoView) proto.scrollIntoView = () => {};
  };
  installDomHelpers(dom.window.HTMLElement.prototype);
  // Compact presets retain stored IDs, tooltip names and selection state.
  {
    const { renderColorSwatches } = require(path.join(rootDir, 'src/base/color-picker.js'));
    const { THEME_PALETTE, PROGRESS_COLORS } = require(path.join(rootDir, 'src/base/model.js'));
    const { FILL_COLORS } = require(path.join(rootDir, 'src/base/conditions.js'));
    const optionColors = ['deep', 'base'].flatMap(shade => THEME_PALETTE.map(color => [
      shade === 'base' ? color.id : `${color.id}-deep`,
      `${color.name} · ${shade === 'base' ? '淡色' : '深色'}`,
      shade === 'base' ? color.light : color.deep,
    ]));
    const ganttColors = THEME_PALETTE.map(color => [color.deep.toLowerCase(), color.name, color.deep]);
    for (const choices of [optionColors, PROGRESS_COLORS, FILL_COLORS, ganttColors]) {
      const host = document.body.createDiv();
      const selected = [];
      const picker = renderColorSwatches(host, choices, { value: choices[0][0], onSelect: id => selected.push(id) });
      const buttons = [...host.querySelectorAll('button')];
      assert.strictEqual(buttons.length, choices.length, 'Keep every existing preset');
      assert.ok(buttons.every(button => button.textContent === ''), 'Presets must render as plain swatches without visible names');
      assert.deepStrictEqual(buttons.map(button => button.title), choices.map(choice => choice[1]));
      assert.deepStrictEqual(buttons.map(button => button.getAttribute('aria-label')), choices.map(choice => choice[1]));
      assert.deepStrictEqual(selected, [], 'Opening a palette must not write a color');
      const last = buttons.length - 1;
      buttons[last].click();
      assert.deepStrictEqual(selected, [choices[last][0]], 'Choosing a swatch must retain its stored color ID');
      assert.strictEqual(buttons[0].getAttribute('aria-pressed'), 'false');
      assert.strictEqual(buttons[last].getAttribute('aria-pressed'), 'true');
      picker.setSelected(null);
      assert.strictEqual(host.querySelectorAll('[aria-pressed="true"]').length, 0, 'Custom color clears preset selection');
      host.remove();
    }
    console.log('PASS compact color swatches, tooltip/accessibility names, stored IDs, selection and custom-color reset');
  }
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

  const { tableMenu } = require(path.join(rootDir, 'src/base/menus.js'));
  const menuView = makeDeleteView();
  const menuAnchor = document.body.createEl('button');
  confirmation = null;
  ConfirmModal.prototype.open = function () { confirmation = this; };
  try {
    const beforeMenu = menuView.getViewData();
    tableMenu(menuView, menuView.doc, { currentTarget: menuAnchor });
    const menuItems = [...document.querySelectorAll('.fe-base-table-menu-item')];
    assert.deepStrictEqual(menuItems.map(item => item.textContent), ['重命名', '复制数据表', '删除数据表']);
    assert.strictEqual(menuItems[2].disabled, false);
    assert.strictEqual(menuItems[2].classList.contains('is-danger'), true);
    menuItems[2].click();
    assert.strictEqual(document.querySelector('.fe-base-table-menu'), null);
    assert.ok(confirmation, 'Delete entry must open confirmation instead of immediately deleting');
    assert.strictEqual(menuView.getViewData(), beforeMenu);
    menuView.base.tables = [menuView.doc];
    tableMenu(menuView, menuView.doc, { currentTarget: menuAnchor });
    const lastDelete = [...document.querySelectorAll('.fe-base-table-menu-item')].at(-1);
    assert.strictEqual(lastDelete.disabled, true);
    assert.strictEqual(lastDelete.title, '至少保留一个数据表');
    confirmation = null;
    lastDelete.click();
    assert.strictEqual(confirmation, null);
    document.querySelector('.fe-base-table-menu').feBaseClose();
    menuView.base = null;
    tableMenu(menuView, menuView.doc, { currentTarget: menuAnchor });
    assert.strictEqual([...document.querySelectorAll('.fe-base-table-menu-item')].at(-1).disabled, true, 'Legacy single-table documents must also protect their final table');
    document.querySelector('.fe-base-table-menu').feBaseClose();
  } finally {
    menuAnchor.remove();
    if (savedModalOpen) ConfirmModal.prototype.open = savedModalOpen;
    else delete ConfirmModal.prototype.open;
  }

  const { renderGrid } = require(path.join(rootDir, "src/base/grid.js"));

  // Build 600-row dataset with group, sub-record, frozen column, and summaries
  const perfDoc = {
    id: "tbl_perf",
    name: "性能测试表",
    fields: [
      { id: "title", name: "标题", type: "text", width: 180, options: [] },
      { id: "score", name: "分值", type: "number", width: 120, options: [] },
      { id: "cat", name: "分类", type: "singleSelect", width: 120, options: [{ id: "opt_a", name: "A类", color: "blue" }, { id: "opt_b", name: "B类", color: "green" }] },
    ],
    rows: Array.from({ length: 600 }, (_, i) => ({
      id: `r_${i}`,
      parentId: i === 1 ? "r_0" : null,
      values: { title: `Row ${i}`, score: i + 1, cat: i % 2 === 0 ? "opt_a" : "opt_b" },
    })),
    views: [{
      id: "v_grid",
      name: "表格",
      type: "grid",
      frozenFieldId: "title",
      groups: [{ field: "cat", direction: "asc" }],
      summaries: { score: "sum" },
    }],
    activeViewId: "v_grid",
  };
  const host = document.body.createDiv({ cls: "fe-base-body" });
  Object.defineProperty(host, "clientHeight", { configurable: true, value: 420 });
  let renderBodyCalls = 0;
  let toolbarCalls = 0;
  let mutatedCount = 0;
  const perfSurface = {
    doc: perfDoc,
    view: perfDoc.views[0],
    primaryView: perfDoc.views[0],
    app: { scope: {}, keymap: { pushScope() {}, popScope() {} } },
    selected: new Set(),
    collapsed: new Set(),
    collapsedRows: new Set(),
    activeRowId: null,
    activeCell: null,
    selectedColumn: null,
    editingRowId: null,
    tagResizeObserver: { observe() {}, unobserve() {}, disconnect() {} },
    rowCollapseKey: id => `${perfDoc.id}:${id}`,
    renderToolbar: () => { toolbarCalls++; },
    renderBody: () => { renderBodyCalls++; },
    syncRowSelection: changedIds => {
      perfSurface.renderToolbar();
      perfSurface.grid?.syncRowSelection?.(changedIds);
    },
    activateRow: id => {
      const prev = perfSurface.activeRowId;
      perfSurface.activeRowId = id;
      perfSurface.grid?.syncRowSelection?.([prev, id].filter(Boolean));
    },
    mutate: fn => { mutatedCount++; fn(); },
    cellEditor: (row, field) => {
      const span = document.createElement("span");
      span.className = "fe-base-cell-display";
      span.textContent = String(row.values[field.id] ?? "");
      return span;
    },
  };
  renderGrid(perfSurface, host, perfDoc.rows);

  // Resize geometry must remain local even when the Obsidian pane is offset or scaled.
  const resizeTable = host.querySelector('table');
  const resizeHeader = host.querySelector('th[data-field-id="score"]');
  const resizeHandle = resizeHeader.querySelector('.fe-base-column-resizer');
  const resizeLine = host.querySelector('.fe-base-column-resize-guide');
  for (const [key, value] of Object.entries({ clientWidth: 600, offsetWidth: 600, offsetHeight: 420 })) {
    Object.defineProperty(host, key, { configurable: true, value });
  }
  let origin = 600, scale = 1, edge = 960;
  host.getBoundingClientRect = () => ({ left: origin, top: 200, width: 600 * scale, height: 420 * scale });
  resizeTable.getBoundingClientRect = () => ({ bottom: 5000 });
  resizeHeader.getBoundingClientRect = () => ({ top: 200, right: edge });
  resizeHandle.dispatchEvent(new dom.window.Event('pointerenter'));
  assert.strictEqual(resizeLine.hidden, false);
  assert.strictEqual(resizeLine.style.left, '359px', 'Pane offset must not be added twice');
  assert.strictEqual(resizeLine.style.top, '0px');
  assert.strictEqual(resizeLine.style.height, '420px');
  origin = 1000; scale = 1.5; edge = 1540;
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  assert.strictEqual(resizeLine.style.left, '359px', 'Pane movement and scale preserve local position');
  assert.strictEqual(resizeLine.style.height, '420px', 'Scale must not enlarge the local guide height');
  host.scrollTop = 80; host.scrollLeft = 40;
  host.dispatchEvent(new dom.window.Event('scroll'));
  assert.strictEqual(resizeLine.style.left, '399px');
  assert.strictEqual(resizeLine.style.top, '80px', 'Vertical scrolling keeps the guide at the viewport top');
  edge -= 90;
  host.querySelector('.fe-base-grid-wrap').dispatchEvent(new dom.window.Event('scroll'));
  assert.strictEqual(resizeLine.style.left, '339px', 'Inner horizontal scrolling follows the column');
  edge = 2000;
  host.dispatchEvent(new dom.window.Event('scroll'));
  assert.strictEqual(resizeLine.hidden, true, 'Offscreen edges do not draw outside the table viewport');
  origin = 600; scale = 1; host.scrollTop = 0; host.scrollLeft = 0;
  const resizeColumn = host.querySelectorAll('colgroup col')[2];
  resizeHeader.getBoundingClientRect = () => ({ top: 200, right: 840 + parseFloat(resizeColumn.style.width) });
  resizeHandle.setPointerCapture = () => {};
  resizeHandle.hasPointerCapture = () => false;
  perfSurface.mutateView = fn => fn();
  resizeHandle.dispatchEvent(new dom.window.MouseEvent('pointerdown', { button: 0, clientX: 960 }));
  resizeHandle.dispatchEvent(new dom.window.Event('pointerleave'));
  assert.strictEqual(resizeLine.hidden, false, 'Dragging keeps the guide visible outside the handle');
  resizeHandle.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 1000 }));
  assert.strictEqual(resizeLine.style.left, '399px');
  resizeHandle.dispatchEvent(new dom.window.Event('pointercancel'));
  assert.strictEqual(resizeColumn.style.width, '120px');
  assert.strictEqual(perfSurface.view.columnWidths, undefined);
  assert.strictEqual(resizeLine.hidden, true);
  // Column reorder uses the target's left edge, retaining the existing insert-before rule.
  const dropLine = host.querySelector('.fe-base-column-drop-guide');
  const categoryHeader = host.querySelector('th[data-field-id="cat"]');
  const primaryHeader = host.querySelector('th[data-field-id="title"]');
  const scoreButton = resizeHeader.querySelector('.fe-base-field-button');
  const categoryButton = categoryHeader.querySelector('.fe-base-field-button');
  categoryHeader.getBoundingClientRect = () => ({ top: 200, left: origin + 480 * scale });
  resizeHeader.getBoundingClientRect = () => ({ top: 200, left: origin + 240 * scale, right: origin + 360 * scale });
  const dragData = new Map();
  const transfer = { types: ['text/jdoc-base-field'], setData: (type, value) => dragData.set(type, value), getData: type => dragData.get(type) || '' };
  const columnDrag = (target, type, relatedTarget = null) => {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { dataTransfer: { value: transfer }, relatedTarget: { value: relatedTarget } });
    target.dispatchEvent(event);
    return event;
  };
  columnDrag(scoreButton, 'dragstart');
  columnDrag(categoryHeader, 'dragover');
  assert.strictEqual(dropLine.hidden, false);
  assert.strictEqual(dropLine.style.left, '479px', 'Insert guide follows target left edge inside offset pane');
  assert.strictEqual(dropLine.style.height, '420px', 'Insert guide spans the visible table');
  origin = 1000; scale = 1.5; host.scrollTop = 80; host.scrollLeft = 40;
  host.dispatchEvent(new dom.window.Event('scroll'));
  assert.strictEqual(dropLine.style.left, '519px', 'Insert guide follows scaled and scrolled panes');
  assert.strictEqual(dropLine.style.top, '80px');
  columnDrag(categoryHeader, 'dragleave', categoryButton);
  assert.strictEqual(dropLine.hidden, false, 'Moving within a header must not hide the guide');
  columnDrag(categoryHeader, 'dragleave');
  assert.strictEqual(dropLine.hidden, true);
  columnDrag(categoryHeader, 'dragover');
  columnDrag(primaryHeader, 'dragover');
  assert.strictEqual(dropLine.hidden, true, 'Locked primary column is not an insertion target');
  columnDrag(categoryHeader, 'dragover');
  columnDrag(scoreButton, 'dragend');
  assert.strictEqual(dropLine.hidden, true, 'Cancel clears the insertion guide');
  assert.strictEqual(host.querySelector('.is-drag-over'), null);
  assert.strictEqual(perfSurface.view.fieldOrder, undefined, 'Cancel must not reorder columns');
  columnDrag(categoryButton, 'dragstart');
  columnDrag(resizeHeader, 'dragover');
  assert.strictEqual(dropLine.style.left, '279px', 'Switching targets moves to the new left edge');
  columnDrag(resizeHeader, 'drop');
  assert.deepStrictEqual(perfSurface.view.fieldOrder, ['title', 'cat', 'score']);
  assert.strictEqual(dropLine.hidden, true, 'Drop clears the insertion guide');
  delete perfSurface.view.fieldOrder;
  origin = 600; scale = 1; host.scrollTop = 0; host.scrollLeft = 0;
  delete categoryHeader.getBoundingClientRect;
  for (const key of ['clientWidth', 'offsetWidth', 'offsetHeight', 'getBoundingClientRect']) delete host[key];
  delete resizeTable.getBoundingClientRect;
  delete resizeHeader.getBoundingClientRect;

  // Virtual scrolling checks
  const initialRows = [...host.querySelectorAll("tr[data-row-id]")];
  assert.ok(initialRows.length > 0 && initialRows.length < 80, `Expected bounded virtual window, got ${initialRows.length}`);
  assert.strictEqual(host.querySelector("tfoot .fe-base-summary-button.has-value").textContent, "求和 180300", "Complete summary must sum all 600 rows");
  assert.ok(host.querySelector('td.is-frozen-column[data-field-id="title"]'), "Frozen column class must apply");

  // Scroll down near the bottom & confirm old top rows are recycled
  host.scrollTop = 18000;
  host.dispatchEvent(new dom.window.Event("scroll"));
  flushRaf();
  const scrolledRows = [...host.querySelectorAll("tr[data-row-id]")];
  assert.ok(scrolledRows.length > 0 && scrolledRows.length < 80, `Expected bounded window after scroll, got ${scrolledRows.length}`);
  assert.ok(!host.querySelector('tr[data-row-id="r_0"]'), "Top row r_0 should be recycled when scrolled down");
  const bottomSpacer = host.querySelectorAll("tr.fe-base-virtual-spacer")[1];
  const topSpacer = host.querySelectorAll("tr.fe-base-virtual-spacer")[0];
  assert.ok(!topSpacer.hidden && parseFloat(topSpacer.firstElementChild.style.height) > 0, "Top spacer should preserve scrolled offset");
  assert.ok(bottomSpacer, "Bottom spacer should exist");

  // Search reveal mounts distant row
  host.scrollTop = 0;
  host.dispatchEvent(new dom.window.Event("scroll"));
  flushRaf();
  const revealed = perfSurface.grid.revealRow("r_550");
  assert.ok(revealed && revealed.dataset.rowId === "r_550", "revealRow must mount distant row");

  // Partial refresh checks (0 renderBody calls on check/uncheck/clear)
  host.scrollTop = 0;
  host.dispatchEvent(new dom.window.Event("scroll"));
  flushRaf();
  renderBodyCalls = 0;
  toolbarCalls = 0;
  const row0El = host.querySelector('tr[data-row-id="r_0"]');
  const row0Check = row0El.querySelector('input[type="checkbox"]');
  row0Check.checked = true;
  row0Check.dispatchEvent(new dom.window.Event("change"));
  assert.strictEqual(renderBodyCalls, 0, "Checking row must NOT rebuild entire grid");
  assert.strictEqual(toolbarCalls, 1, "Toolbar should refresh once");
  assert.ok(row0El.classList.contains("is-selected"), "Row element must gain .is-selected");

  // Dismiss selection clears without renderBody
  document.body.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.strictEqual(renderBodyCalls, 0, "Clearing selection must NOT rebuild entire grid");
  assert.strictEqual(row0Check.checked, false);
  assert.ok(!row0El.classList.contains("is-selected"));

  // Incremental drag selection checks (rAF coalesced + delta + pointerup flush + sync keyboard)
  const grid = perfSurface.grid;
  const startCell = row0El.querySelector('td[data-field-id="title"]');
  const r2El = host.querySelector('tr[data-row-id="r_2"]');
  const r4El = host.querySelector('tr[data-row-id="r_4"]');
  const midCell = r2El.querySelector('td[data-field-id="score"]');
  const endCell = r4El.querySelector('td[data-field-id="cat"]');

  grid.pointerDown({ target: startCell, button: 0, shiftKey: false, preventDefault() {} });
  assert.strictEqual(startCell.getAttribute("aria-selected"), "true");

  // Queue two pointermove events in same frame -> only 1 rAF scheduled, paints latest target
  grid.dragging = true;
  midCell.dispatchEvent(new dom.window.MouseEvent("pointermove", { bubbles: true, buttons: 1 }));
  endCell.dispatchEvent(new dom.window.MouseEvent("pointermove", { bubbles: true, buttons: 1 }));
  assert.strictEqual(rafQueue.length, 1, "Multiple pointermoves in same frame must share 1 rAF");
  flushRaf();
  assert.strictEqual(endCell.getAttribute("aria-selected"), "true", "rAF flush paints final queued end cell");
  assert.ok(endCell.classList.contains("is-current-cell"));

  // Unflushed drag on pointerup flushes synchronously
  const r6El = host.querySelector('tr[data-row-id="r_6"]');
  const releaseCell = r6El.querySelector('td[data-field-id="cat"]');
  grid.dragging = true;
  releaseCell.dispatchEvent(new dom.window.MouseEvent("pointermove", { bubbles: true, buttons: 1 }));
  document.dispatchEvent(new dom.window.Event("pointerup"));
  assert.strictEqual(releaseCell.getAttribute("aria-selected"), "true", "pointerup must flush final selection synchronously");
  assert.strictEqual(grid.dragging, false);

  // Keyboard navigation responds immediately (synchronous, no rAF needed)
  grid.select(0, 0, false);
  grid.keydown({ key: "ArrowDown", shiftKey: true, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, target: grid.table, preventDefault() {} });
  assert.strictEqual(grid.end.row, 1);
  assert.strictEqual(grid.cell({ row: 1, column: 0 }).getAttribute("aria-selected"), "true", "Keyboard Shift+ArrowDown must paint immediately");

  // Cross-screen selection copy & clear operate on all logical rows including off-screen
  grid.keydown({ key: "a", shiftKey: false, metaKey: true, ctrlKey: false, altKey: false, isComposing: false, target: grid.table, preventDefault() {} });
  assert.strictEqual(grid.selectedRows().length, 600, "Cmd+A must select all 600 logical rows even when virtualized");
  let copiedPlain = "";
  grid.copy({ target: grid.table, preventDefault() {}, clipboardData: { setData: (type, val) => { if (type === "text/plain") copiedPlain = val; } } });
  assert.strictEqual(copiedPlain.split("\n").length, 600, "Cross-screen copy must include all 600 rows");
  grid.destroy();
  assert.strictEqual(host.querySelector('.fe-base-column-resize-guide'), null);

  // 6. Long-text editor wrap & vertical scroll regression tests
  const stylesCss = fs.readFileSync(path.join(rootDir, "src/base/styles.css"), "utf8");
  const extractRuleBodies = selector => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = [...stylesCss.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g"))];
    return matches.map(m => m[1]);
  };
  const cellTextareaRules = extractRuleBodies(".fe-base-grid textarea.fe-base-cell-input");
  assert.ok(cellTextareaRules.length > 0, "Expected .fe-base-grid textarea.fe-base-cell-input rule in styles.css");
  const cellTextareaCss = cellTextareaRules.join("\n");
  for (const decl of [
    /white-space\s*:\s*pre-wrap\s*;/,
    /overflow-wrap\s*:\s*anywhere\s*;/,
    /word-break\s*:\s*break-word\s*;/,
    /overflow-x\s*:\s*hidden\s*;/,
    /overflow-y\s*:\s*auto\s*;/,
  ]) {
    assert.ok(decl.test(cellTextareaCss), `Expected ${decl} in .fe-base-grid textarea.fe-base-cell-input`);
  }
  const titleTextareaRules = extractRuleBodies(".fe-base-grid .fe-base-record-title textarea.fe-base-cell-input");
  assert.ok(titleTextareaRules.length > 0 && /align-self\s*:\s*stretch\s*;/.test(titleTextareaRules.join("\n")), "Expected align-self: stretch on title textarea");

  const drawerTextareaRules = extractRuleBodies(".fe-base-drawer-textarea");
  assert.ok(drawerTextareaRules.length > 0, "Expected .fe-base-drawer-textarea rule in styles.css");
  const drawerTextareaCss = drawerTextareaRules.join("\n");
  for (const decl of [
    /white-space\s*:\s*pre-wrap\s*;/,
    /overflow-wrap\s*:\s*anywhere\s*;/,
    /word-break\s*:\s*break-word\s*;/,
    /overflow-x\s*:\s*hidden\s*;/,
    /overflow-y\s*:\s*auto\s*;/,
  ]) {
    assert.ok(decl.test(drawerTextareaCss), `Expected ${decl} in .fe-base-drawer-textarea`);
  }
  const allCellInputTextareaBlocks = [...stylesCss.matchAll(/([^{}]*textarea\.fe-base-cell-input[^{}]*)\{([^}]*)\}/g)];
  assert.ok(allCellInputTextareaBlocks.length > 0);
  for (const [, , body] of allCellInputTextareaBlocks) {
    assert.ok(!/white-space\s*:\s*pre\s*;/.test(body), "textarea.fe-base-cell-input must not use white-space: pre;");
  }

  const longUrlText = `第一行内容\nhttps://example.com/${"a".repeat(120)}\n第三行内容`;
  const editDoc = {
    id: "tbl_wrap",
    name: "换行测试表",
    fields: [{ id: "title", name: "标题", type: "text", width: 160, options: [] }],
    rows: [{ id: "r_wrap", parentId: null, values: { title: longUrlText } }],
    views: [{ id: "v_wrap", name: "表格", type: "grid" }],
    activeViewId: "v_wrap",
  };
  const editTable = document.createElement("table");
  const editRow = document.createElement("tr");
  const editCell = document.createElement("td");
  editCell.dataset.rowId = "r_wrap";
  editCell.dataset.fieldId = "title";
  const editDisplay = document.createElement("div");
  editDisplay.className = "fe-base-cell-display";
  editDisplay.textContent = longUrlText;
  editCell.appendChild(editDisplay);
  editRow.appendChild(editCell);
  editTable.appendChild(editRow);
  document.body.appendChild(editTable);
  const editView = Object.create(JDocBaseView.prototype);
  editView.doc = editDoc;
  editView.grid = { end: { row: 0, column: 0 }, table: editTable, select() {}, move() {} };
  editView.mutate = fn => fn();

  // Open + Enter commit preserves exact string and soft wrapping
  editView.startCellEdit(editCell);
  let editInput = editCell.querySelector("textarea.fe-base-cell-input");
  assert.ok(editInput, "Text field edit should mount a textarea");
  assert.strictEqual(editInput.wrap, "soft");
  assert.strictEqual(editInput.value, longUrlText);
  editInput.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  assert.strictEqual(editCell.querySelector("textarea"), null);
  assert.strictEqual(editDoc.rows[0].values.title, longUrlText);

  // Blur commit preserves exact original string (and modified multi-line URL string)
  editView.startCellEdit(editCell);
  editInput = editCell.querySelector("textarea.fe-base-cell-input");
  assert.strictEqual(editInput.wrap, "soft");
  assert.strictEqual(editInput.value, longUrlText);
  editInput.dispatchEvent(new dom.window.Event("blur"));
  assert.strictEqual(editCell.querySelector("textarea"), null);
  assert.strictEqual(editDoc.rows[0].values.title, longUrlText);

  const editedLongText = `更新后\nhttps://example.com/${"b".repeat(120)}`;
  editView.startCellEdit(editCell);
  editInput = editCell.querySelector("textarea.fe-base-cell-input");
  editInput.value = editedLongText;
  editInput.dispatchEvent(new dom.window.Event("blur"));
  assert.strictEqual(editDoc.rows[0].values.title, editedLongText);

  // Escape cancel preserves exact string before edit
  editView.startCellEdit(editCell);
  editInput = editCell.querySelector("textarea.fe-base-cell-input");
  assert.strictEqual(editInput.wrap, "soft");
  assert.strictEqual(editInput.value, editedLongText);
  editInput.value = "临时修改不应保存";
  editInput.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.strictEqual(editCell.querySelector("textarea"), null);
  assert.strictEqual(editDoc.rows[0].values.title, editedLongText);
  editTable.remove();
  console.log("PASS text editor soft wrap, CSS wrap/overflow rules, and exact string preservation");

  // Same-day date/createdTime sort tie-breaker (9->0 puts later-inserted rows first; ISO timestamps keep exact ordering)
  {
    const { orderedRows, gridFields } = require(path.join(rootDir, "src/base/model.js"));
    const tieDoc = {
      id: "t_sort",
      name: "Sort",
      fields: [
        { id: "title", name: "标题", type: "text", width: 120, options: [] },
        { id: "date", name: "创建时间", type: "createdTime", width: 120, options: [] },
      ],
      rows: [
        { id: "r1", parentId: null, values: { title: "早创建", date: "2026-12-06" } },
        { id: "r2", parentId: null, values: { title: "中创建", date: "2026-12-06" } },
        { id: "r3", parentId: null, values: { title: "晚创建", date: "2026-12-06" } },
      ],
      views: [{ id: "v1", name: "默认", type: "grid", sort: { field: "date", direction: "desc" } }],
      activeViewId: "v1",
    };
    assert.deepStrictEqual(orderedRows(tieDoc, tieDoc.views[0]).map(r => r.id), ["r3", "r2", "r1"]);
    tieDoc.views[0].sort.direction = "asc";
    assert.deepStrictEqual(orderedRows(tieDoc, tieDoc.views[0]).map(r => r.id), ["r1", "r2", "r3"]);
    const isoDoc = {
      ...tieDoc,
      rows: [
        { id: "r1", parentId: null, values: { title: "10:00", date: "2026-12-06T10:00:00+08:00" } },
        { id: "r2", parentId: null, values: { title: "18:00", date: "2026-12-06T18:00:00+08:00" } },
        { id: "r3", parentId: null, values: { title: "12:00", date: "2026-12-06T12:00:00+08:00" } },
      ],
      views: [{ id: "v1", name: "默认", type: "grid", sort: { field: "date", direction: "desc" } }],
    };
    assert.deepStrictEqual(orderedRows(isoDoc, isoDoc.views[0]).map(r => r.id), ["r2", "r3", "r1"]);
  }

  // Consecutive hide and unhide in field settings panel must keep updating live view
  {
    const { openFieldPanel } = require(path.join(rootDir, "src/base/field-settings.js"));
    const { gridFields } = require(path.join(rootDir, "src/base/model.js"));
    const fieldView = makeDeleteView();
    fieldView.app = { scope: {}, keymap: { pushScope() {}, popScope() {} } };
    fieldView.renderToolbar = () => {};
    let bodyRenders = 0;
    fieldView.renderBody = () => { bodyRenders += 1; };
    const anchor = document.body.createEl("button");
    openFieldPanel(fieldView, anchor);
    const panel = document.querySelector(".fe-base-config-popover");
    assert.ok(panel, "Field config panel should mount");
    assert.notStrictEqual(document.activeElement, panel.querySelector(".fe-base-field-search-input"), "Opening field panel must not auto-focus search input");
    const baseStyles = fs.readFileSync(path.join(rootDir, "src/base/styles.css"), "utf8");
    assert.ok(baseStyles.includes('.fe-base-field-type-list .fe-base-field-type-search input[type="search"]:focus'));
    assert.ok(baseStyles.includes("border: 0; background: transparent; box-shadow: none; outline: none;"));
    const targetFieldId = fieldView.doc.fields[1].id;
    const targetRow = panel.querySelector(`[data-field-id="${targetFieldId}"]`);
    assert.ok(targetRow, "Non-primary field row should exist in field config panel");
    targetRow.querySelector('button[aria-label="隐藏字段"]').click();
    assert.strictEqual(fieldView.doc.views[0].hiddenFields.includes(targetFieldId), true);
    assert.strictEqual(gridFields(fieldView.doc, fieldView.view).some(f => f.id === targetFieldId), false);
    const refreshedRow = panel.querySelector(`[data-field-id="${targetFieldId}"]`);
    refreshedRow.querySelector('button[aria-label="显示字段"]').click();
    assert.strictEqual(fieldView.doc.views[0].hiddenFields.includes(targetFieldId), false, "Second click on same open panel must unhide in live view");
    assert.strictEqual(gridFields(fieldView.doc, fieldView.view).some(f => f.id === targetFieldId), true);
    assert.strictEqual(bodyRenders, 2);
    fieldView.closeConfigPanel?.();
    anchor.remove();
  }
  console.log("PASS same-day date desc tie-breaker and consecutive field visibility toggles");

  // Clicking the same trigger again (including pointerdown -> click) must close open dropdowns/pickers
  {
    const { select } = require(path.join(rootDir, "src/base/panel.js"));
    const { openDatePicker } = require(path.join(rootDir, "src/base/date-picker.js"));
    const triggerHost = document.body.createDiv();
    const sel = select(triggerHost, "测试条件", "a", [["a", "选项A"], ["b", "选项B"]], () => {});
    sel.click();
    assert.ok(document.querySelector(".fe-base-select-menu"), "First click should open select menu");
    assert.strictEqual(sel.getAttribute("aria-expanded"), "true");
    sel.firstElementChild.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    assert.ok(document.querySelector(".fe-base-select-menu"), "pointerdown on trigger must not pre-dismiss menu before click");
    sel.click();
    assert.strictEqual(document.querySelector(".fe-base-select-menu"), null, "Second click on trigger must close select menu");
    assert.strictEqual(sel.getAttribute("aria-expanded"), "false");

    const cellBtn = triggerHost.createEl("button");
    const cellChild = cellBtn.createSpan({ text: "标签" });
    const fakeSurface = makeDeleteView();
    fakeSurface.renderBody = () => {};
    const sampleField = { id: "s", name: "状态", type: "singleSelect", options: [{ id: "o1", name: "待定", color: "blue" }] };
    const sampleRow = { id: "r_s", values: { s: "o1" } };
    fakeSurface.editSingleSelect(cellBtn, sampleRow, sampleField);
    assert.ok(document.querySelector(".fe-base-multiselect"));
    cellChild.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    assert.ok(document.querySelector(".fe-base-multiselect"));
    fakeSurface.editSingleSelect(cellBtn, sampleRow, sampleField);
    assert.strictEqual(document.querySelector(".fe-base-multiselect"), null);

    let multiRenders = 0;
    fakeSurface.renderBody = () => { multiRenders += 1; };
    fakeSurface.editMultiSelect(cellBtn, sampleRow, sampleField, () => {});
    assert.ok(document.querySelector(".fe-base-multiselect"));
    cellChild.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    assert.ok(document.querySelector(".fe-base-multiselect"));
    fakeSurface.editMultiSelect(cellBtn, sampleRow, sampleField, () => {});
    assert.strictEqual(document.querySelector(".fe-base-multiselect"), null);
    assert.strictEqual(multiRenders, 1);

    const dateAnchor = triggerHost.createEl("button");
    openDatePicker(dateAnchor, "2026-12-06", {});
    assert.ok(document.querySelector(".fe-base-date-popover"));
    dateAnchor.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    assert.ok(document.querySelector(".fe-base-date-popover"));
    openDatePicker(dateAnchor, "2026-12-06", {});
    assert.strictEqual(document.querySelector(".fe-base-date-popover"), null);
    triggerHost.remove();
  }
  console.log("PASS click-again toggle-close across select, cell pickers and date picker");

  // 9. Frozen column & row gutter sticky positioning must survive :focus-within
  {
    const baseStyles = fs.readFileSync(path.join(rootDir, "src/base/styles.css"), "utf8");
    const focusTdRules = [...baseStyles.matchAll(/([^{}]*td:focus-within[^{}]*)\{([^}]*)\}/g)];
    assert.ok(focusTdRules.length > 0, "Expected td:focus-within rules in styles.css");
    for (const [, selector, body] of focusTdRules) {
      if (/\bposition\s*:|\bz-index\s*:/.test(body)) {
        assert.ok(
          selector.includes(":not(.is-frozen-column)") && selector.includes(":not(.fe-base-row-gutter)"),
          `Expected td:focus-within rule setting position/z-index to exclude .is-frozen-column and .fe-base-row-gutter, got: ${selector.trim()}`
        );
      }
    }
    const nonFrozenFocusRules = extractRuleBodies(".fe-base-view .fe-base-grid tbody tr td:focus-within:not(.is-frozen-column):not(.fe-base-row-gutter)");
    assert.ok(nonFrozenFocusRules.length > 0, "Expected scoped position/z-index rule for non-frozen td:focus-within");
    assert.match(nonFrozenFocusRules.join("\n"), /position\s*:\s*relative\s*;/);
    assert.match(nonFrozenFocusRules.join("\n"), /z-index\s*:\s*2\s*;/);
  }
  console.log("PASS frozen column sticky positioning preserved under :focus-within");

  // 10. sourceGroups normalization and helper operations
  {
    const rawBase = createEmptyBase("分组测试");
    rawBase.tables.push(createDemoDocument("表二"));
    rawBase.tables[1].id = "tbl_second";
    rawBase.dashboards = [{ id: "dash_1", name: "总览", layout: [] }];
    rawBase.sourceGroups = [
      { id: "grp_1", name: "  练习记录 ", collapsed: 1, itemIds: [rawBase.tables[0].id, "missing_id", "dash_1", rawBase.tables[0].id] },
      { id: "grp_1", name: "", collapsed: false, itemIds: ["dash_1", "tbl_second"] },
    ];
    const normalized = normalizeBaseDocument(rawBase);
    assert.strictEqual(normalized.sourceGroups.length, 2);
    assert.strictEqual(normalized.sourceGroups[0].id, "grp_1");
    assert.strictEqual(normalized.sourceGroups[0].name, "练习记录");
    assert.strictEqual(normalized.sourceGroups[0].collapsed, true);
    assert.deepStrictEqual(normalized.sourceGroups[0].itemIds, [rawBase.tables[0].id, "dash_1"]);
    assert.notStrictEqual(normalized.sourceGroups[1].id, "grp_1");
    assert.strictEqual(normalized.sourceGroups[1].name, "未命名分类");
    assert.deepStrictEqual(normalized.sourceGroups[1].itemIds, ["tbl_second"]);

    const groupView = Object.create(JDocBaseView.prototype);
    groupView.base = normalized;
    groupView.doc = normalized.tables[0];
    groupView.undoStack = [];
    groupView.redoStack = [];
    let saved = 0;
    groupView.scheduleSave = () => { saved++; };
    groupView.render = () => {};

    groupView.assignSourceToGroup("tbl_second", "grp_1");
    assert.strictEqual(groupView.findSourceGroup("tbl_second").id, "grp_1");
    assert.deepStrictEqual(groupView.base.sourceGroups[1].itemIds, []);

    groupView.assignSourceToGroup("dash_1", null);
    assert.strictEqual(groupView.findSourceGroup("dash_1"), null);

    groupView.moveSourceGroupBy("grp_1", 1);
    assert.strictEqual(groupView.base.sourceGroups[1].id, "grp_1");
    assert.ok(saved >= 3);
  }
  console.log("PASS sourceGroups normalization and helper operations");

  // 11. Dashboard multi-valueFields aggregation for line and bar charts
  {
    const { computeLineChart, computeBarChart } = require(path.join(rootDir, "src/base/dashboard.js"));
    const writingTable = {
      id: "tbl_w",
      name: "写作成绩记录",
      primaryFieldId: "name",
      fields: [
        { id: "name", name: "名称", type: "text", options: [] },
        { id: "date", name: "日期", type: "date", options: [] },
        { id: "tr", name: "TA/TR", type: "number", options: [] },
        { id: "cc", name: "CC", type: "number", options: [] },
        { id: "lr", name: "LR", type: "number", options: [] },
        { id: "gra", name: "GRA", type: "number", options: [] },
      ],
      rows: [
        { id: "r1", parentId: null, values: { name: "C17", date: "2026-12-02", tr: 6, cc: 6, lr: 5, gra: 5 } },
        { id: "r2", parentId: null, values: { name: "C18", date: "2026-12-09", tr: 5.5, cc: 5.5, lr: 5, gra: 5 } },
      ],
      views: [],
    };
    const vfs = [
      { field: "tr", label: "TA/TR" },
      { field: "cc", label: "CC" },
      { field: "lr", label: "LR" },
      { field: "gra", label: "GRA" },
    ];
    const bar = computeBarChart(writingTable, { type: "bar", valueFields: vfs, sortBy: "valueAsc", filters: [] });
    assert.deepStrictEqual(bar.items.map(i => i.label), ["LR", "GRA", "TA/TR", "CC"]);
    assert.strictEqual(bar.items[0].value, 5);
    assert.strictEqual(bar.items[2].value, 5.75);

    const line = computeLineChart(writingTable, { type: "line", xField: "date", valueFields: vfs, yMin: 4.5, yMax: 8, filters: [] });
    assert.deepStrictEqual(line.xLabels, ["2026-12-02", "2026-12-09"]);
    assert.deepStrictEqual(line.series.map(s => s.name), ["TA/TR", "CC", "LR", "GRA"]);
    assert.deepStrictEqual(line.series[0].points.map(p => p.value), [6, 5.5]);
    assert.deepStrictEqual(line.series[2].points.map(p => p.value), [5, 5]);

    writingTable.fields.push({ id: "task", name: "Task", type: "singleSelect", options: [{ id: "t1", name: "Task 1" }, { id: "t2", name: "Task 2" }] });
    writingTable.fields.push({ id: "score", name: "估分", type: "number", options: [] });
    writingTable.rows[0].values.task = "t2"; writingTable.rows[0].values.score = 5.5;
    writingTable.rows[1].values.task = "t1"; writingTable.rows[1].values.score = 6.0;
    const lrTable = {
      id: "tbl_lr",
      name: "听力阅读",
      primaryFieldId: "name",
      fields: [
        { id: "name", name: "名称", type: "text", options: [] },
        { id: "d", name: "日期", type: "date", options: [] },
        { id: "subj", name: "科目", type: "singleSelect", options: [{ id: "l", name: "Listening" }, { id: "r", name: "Reading" }] },
        { id: "band", name: "分数", type: "number", options: [] },
      ],
      rows: [
        { id: "lr1", parentId: null, values: { name: "L1", d: "2026-12-01", subj: "l", band: 7.0 } },
        { id: "lr2", parentId: null, values: { name: "R1", d: "2026-12-02", subj: "r", band: 6.5 } },
      ],
      views: [],
    };
    const merged = computeLineChart(lrTable, {
      type: "line",
      xField: "d",
      seriesField: "subj",
      seriesOrder: ["Listening", "Reading", "Task 2", "Task 1"],
      valueField: "band",
      filters: [],
      extraSources: [{ tableId: "tbl_w", xField: "date", seriesField: "task", valueField: "score", filters: [] }],
    }, { tables: [lrTable, writingTable] });
    assert.deepStrictEqual(merged.xLabels, ["2026-12-01", "2026-12-02", "2026-12-09"]);
    assert.deepStrictEqual(merged.series.map(s => s.name), ["Listening", "Reading", "Task 2", "Task 1"]);
    assert.strictEqual(merged.series[2].points[0].xLabel, "2026-12-02");
    assert.strictEqual(merged.series[3].points[0].xLabel, "2026-12-09");
  }
  console.log("PASS dashboard multi-valueFields and extraSources cross-table line chart");

  // 12. Overlapping line chart segments and points split along the line direction
  {
    const { renderLineChart } = require(path.join(rootDir, "src/base/dashboard.js"));
    const prevRO = global.ResizeObserver;
    global.ResizeObserver = class { observe() {} disconnect() {} };
    try {
      const card = document.createElement("div");
      document.body.appendChild(card);
      renderLineChart(card, { format: "number", yTicks: 4 }, {
        xLabels: ["2026-12-03", "2026-12-09"],
        yMin: 4,
        yMax: 8,
        yTicks: 4,
        series: [
          { name: "TA/TR", color: "#1d4ed8", points: [{ xIndex: 0, xLabel: "2026-12-03", value: 6 }, { xIndex: 1, xLabel: "2026-12-09", value: 5.5 }] },
          { name: "CC", color: "#dc2626", points: [{ xIndex: 0, xLabel: "2026-12-03", value: 6 }, { xIndex: 1, xLabel: "2026-12-09", value: 5.5 }] },
        ],
      });
      await new Promise(r => setTimeout(r, 40));

      const splitSegs = [...card.querySelectorAll("path.fe-base-chart-seg.is-split")];
      assert.strictEqual(splitSegs.length, 2, "Expected 2 split parallel segments for overlapping pair");
      assert.notStrictEqual(splitSegs[0].getAttribute("d"), splitSegs[1].getAttribute("d"), "Split segments must be offset along the normal");

      const slices = [...card.querySelectorAll("path.fe-base-chart-point-slice")];
      assert.strictEqual(slices.length, 4, "Expected 2 semicircular slices per overlapping point");
      assert.strictEqual(card.querySelectorAll("circle.fe-base-chart-point.is-split").length, 2);

      // Hide CC via legend click -> reverts to 1 single centered segment and 2 normal circles
      card.querySelectorAll(".fe-base-chart-legend-item")[1].click();
      await new Promise(r => setTimeout(r, 40));
      assert.strictEqual(card.querySelectorAll("path.fe-base-chart-seg.is-split").length, 0);
      assert.strictEqual(card.querySelectorAll("path.fe-base-chart-seg").length, 1);
      assert.strictEqual(card.querySelectorAll("path.fe-base-chart-point-slice").length, 0);
      assert.strictEqual(card.querySelectorAll("circle.fe-base-chart-point").length, 2);
      card.remove();
    } finally {
      global.ResizeObserver = prevRO;
    }
  }
  console.log("PASS overlapping line segments and points split along line angle");

  // 11. Inline toggle chevron & depth-only outline indent alignment
  {
    const gridJs = fs.readFileSync(path.join(rootDir, "src/base/grid.js"), "utf8");
    const baseStyles = fs.readFileSync(path.join(rootDir, "src/base/styles.css"), "utf8");
    assert.match(gridJs, /setProperty\('--fe-base-outline-width', `\$\{depth \* 24\}px`\)/);
    assert.ok(!gridJs.includes("--fe-base-toggle-left"), "Expected --fe-base-toggle-left to be removed");
    assert.ok(gridJs.includes("entry.title.prepend(entry.marker)"), "Expected toggle to mount inside entry.title");
    assert.match(gridJs, /toggle\.addEventListener\('pointerdown', event => event\.stopPropagation\(\)\)/);
    assert.match(gridJs, /toggle\.addEventListener\('dblclick', event => event\.stopPropagation\(\)\)/);
    assert.match(gridJs, /const host = level === depth \? entry\.title : entry\.outlineArea;/);
    assert.match(gridJs, /guide\.style\.left = level === depth \? '12px' : `\$\{level \* 24 \+ 12\}px`/);

    const toggleRules = extractRuleBodies(".fe-base-view button.fe-base-record-toggle");
    assert.ok(toggleRules.length > 0, "Expected .fe-base-view button.fe-base-record-toggle rule");
    const toggleCss = toggleRules.join("\n");
    assert.match(toggleCss, /position\s*:\s*relative\s*;/);
    assert.match(toggleCss, /top\s*:\s*auto\s*;/);
    assert.match(toggleCss, /left\s*:\s*auto\s*;/);
    assert.match(toggleCss, /flex\s*:\s*0 0 18px\s*;/);

    const titleOutlineRules = extractRuleBodies(".fe-base-grid td.fe-base-title-cell > .fe-base-record-title");
    assert.ok(titleOutlineRules.some(body => /var\(--fe-base-outline-width,\s*0px\)/.test(body)));
    const outlineAreaRules = extractRuleBodies(".fe-base-record-outline");
    assert.ok(outlineAreaRules.some(body => /var\(--fe-base-outline-width,\s*0px\)/.test(body)));
  }
  console.log("PASS inline toggle chevron & depth-only outline indent alignment");

  // 12. CSS scanner safety: no :has() or scrollbar-width/scrollbar-color in styles.css
  {
    const baseStyles = fs.readFileSync(path.join(rootDir, "src/base/styles.css"), "utf8");
    assert.ok(!/:has\(/.test(baseStyles), "Expected src/base/styles.css not to use :has()");
    assert.ok(!/\bscrollbar-(width|color)\b/.test(baseStyles), "Expected src/base/styles.css not to use scrollbar-width/scrollbar-color");
  }
  console.log("PASS CSS scanner safety: no :has() or css-scrollbar warnings");

  dom.window.close();

  console.log("JBASE_ALL_TESTS_OK");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
