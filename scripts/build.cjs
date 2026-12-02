const esbuild = require("esbuild");
const fs = require("node:fs");

esbuild.buildSync({
  entryPoints: ["src/main.js"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "es2021",
  external: ["obsidian"],
  outfile: "dist/main.js",
});
fs.copyFileSync("manifest.json", "dist/manifest.json");
fs.copyFileSync("src/base/styles.css", "dist/styles.css");
