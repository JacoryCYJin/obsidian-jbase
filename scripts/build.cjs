const esbuild = require("esbuild");
const fs = require("node:fs");

const dev = process.argv.includes("--dev");

esbuild.buildSync({
  entryPoints: ["src/main.js"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "es2021",
  external: ["obsidian"],
  minify: !dev,
  treeShaking: true,
  legalComments: "none",
  outfile: "dist/main.js",
});
fs.copyFileSync("manifest.json", "dist/manifest.json");
fs.copyFileSync("src/base/styles.css", "dist/styles.css");
