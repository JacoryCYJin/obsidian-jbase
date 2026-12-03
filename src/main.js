const { Plugin, PluginSettingTab, Setting } = require("obsidian");
const { registerJBase } = require("./base");
const { t } = require("./base/i18n");

const ACCENT_OPTIONS = [
  ["obsidian", "跟随 Obsidian", "Follow Obsidian"],
  ["blue", "克莱因蓝", "Klein Blue"],
  ["red", "朱砂红", "Cinnabar Red"],
  ["orange", "落日橙", "Sunset Orange"],
  ["yellow", "赭石黄", "Ochre Yellow"],
  ["green", "松石绿", "Turquoise Green"],
  ["purple", "鸢尾紫", "Iris Purple"],
  ["gray", "石墨灰", "Graphite Gray"],
];
const ACCENT_KEYS = new Set(ACCENT_OPTIONS.slice(1).map(([key]) => key));

/** Apply the configured plugin accent key to document.body for scoped CSS variables. */
function applyAccent(color) {
  if (typeof document === "undefined" || !document.body) return;
  if (ACCENT_KEYS.has(color)) document.body.dataset.jbaseAccent = color;
  else delete document.body.dataset.jbaseAccent;
}

class JBase extends Plugin {
  async onload() {
    const stored = (await this.loadData()) || {};
    this.data = { accentColor: "obsidian", ...stored };
    applyAccent(this.data.accentColor);
    this.addSettingTab(new JBaseSettings(this.app, this));
    registerJBase(this);
  }

  onunload() {
    if (typeof document !== "undefined" && document.body) {
      delete document.body.dataset.jbaseAccent;
    }
  }
}

class JBaseSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName(t("主题色", "Accent color"))
      .setDesc(t("设置 JBase 视图、左侧选中栏与浮层控件的主题强调色。", "Set the accent color for JBase views, sidebar selection, and popovers."))
      .addDropdown(dropdown => {
        for (const [key, zh, en] of ACCENT_OPTIONS) dropdown.addOption(key, t(zh, en));
        const current = ACCENT_KEYS.has(this.plugin.data.accentColor) ? this.plugin.data.accentColor : "obsidian";
        dropdown.setValue(current).onChange(async value => {
          this.plugin.data.accentColor = value;
          applyAccent(value);
          await this.plugin.saveData(this.plugin.data);
        });
      });
  }
}

module.exports = JBase;
