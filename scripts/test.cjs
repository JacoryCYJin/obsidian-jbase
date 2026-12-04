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

const { createEmptyBase, createDemoDocument, createView, kanbanGroupRule } = require(path.join(rootDir, "src/base/model.js"));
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
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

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
  dom.window.close();

  console.log("JBASE_ALL_TESTS_OK");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
