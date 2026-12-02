const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const rootDir = path.resolve(__dirname, "..");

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

console.log("JBASE_ALL_TESTS_OK");
