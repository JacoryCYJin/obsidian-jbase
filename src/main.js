const { Plugin } = require("obsidian");
const { registerJBase } = require("./base");

class JBase extends Plugin {
  async onload() {
    const stored = (await this.loadData()) || {};
    this.data = { ...stored };
    registerJBase(this);
  }
}

module.exports = JBase;
