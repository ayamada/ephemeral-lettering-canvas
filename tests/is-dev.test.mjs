// @tir.jp/is-dev の dev / prod 挙動と rolldown bundle の確認。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { rolldown } from "rolldown";
import * as Api from "../src/index.mjs";

const rootPath = fileURLToPath(new URL("../", import.meta.url));
const srcEntryUrl = new URL("../src/index.mjs", import.meta.url).href;

const virtualEntryId = "virtual:entry";

// rolldown には stdin 入力が無い為、仮想モジュールとして入口を供給する。
// entry 内の import は、仮想モジュールからの相対解決基準に依存しないよう file URL にする。
const virtualEntry = (contents) => ({
  name: "virtual-entry",
  resolveId: (source) => (source === virtualEntryId ? source : null),
  load: (id) => (id === virtualEntryId ? contents : null),
});

test("dev: 未知キーは例外", () => {
  assert.throws(() => Api.makeStyle({ unknown: 1 }), /found invalid parameters/);
  assert.throws(() => Api.createRenderer({ unknown: 1 }), /found invalid parameters/);
  const renderer = Api.createRenderer();
  assert.throws(
    () => renderer.renderText("x", Api.makeStyle(), { unknown: 1 }),
    /found invalid parameters/,
  );
});

test("prod bundle: dev 専用検証は runtime で no-op / style 省略も動く", async () => {
  const entry = [
    "const makeCtx = () => ({",
    '  font: "10px sans-serif",',
    "  measureText: (text) => ({ width: text.length * 10 }),",
    "  fillText() {},",
    "  strokeText() {},",
    "  clearRect() {},",
    "  save() {},",
    "  restore() {},",
    "  setLineDash() {},",
    "  getImageData: (x, y, width, height) => ({",
    "    width,",
    "    height,",
    "    data: new Uint8ClampedArray(width * height * 4),",
    "  }),",
    "});",
    "globalThis.OffscreenCanvas = function OffscreenCanvas(width, height) {",
    "  this.width = width;",
    "  this.height = height;",
    "  const ctx = makeCtx();",
    "  this.getContext = () => ctx;",
    "};",
    `import { makeStyle, createRenderer } from ${JSON.stringify(srcEntryUrl)};`,
    "const style = makeStyle({ unknown: 1 });",
    "const renderer = createRenderer({ unknown: 1 });",
    'const canvas = renderer.renderText("x");',
    "const alignThrows = (align) => { try { renderer.renderText('x', makeStyle({ properties: { textAlign: align } })); return false } catch { return true } };",
    "const protoAlignThrows = alignThrows('__proto__');",
    "const ctorAlignThrows = alignThrows('constructor');",
    'globalThis.__dceOk = typeof style === "object" && typeof renderer.renderText === "function" && canvas.width >= 2 && protoAlignThrows && ctorAlignThrows;',
  ].join("\n");

  const bundle = await rolldown({
    input: { entry: virtualEntryId },
    platform: "node",
    transform: { define: { IS_DEV: "false", IS_PROD: "true" } },
    plugins: [virtualEntry(entry)],
    logLevel: "silent",
  });
  let code;
  try {
    const generated = await bundle.generate({ format: "esm", minify: true });
    code = generated.output[0].code;
  } finally {
    await bundle.close();
  }

  // rolldown は 1 パスで dev 専用 assert / assertOnlyValidParams2 を除去する
  assert.ok(!code.includes("found invalid parameters"));

  const dataUrl = `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
  const savedOffscreenCanvas = globalThis.OffscreenCanvas;
  try {
    await import(dataUrl);
    assert.equal(globalThis.__dceOk, true);
  } finally {
    delete globalThis.__dceOk;
    if (savedOffscreenCanvas === undefined) { delete globalThis.OffscreenCanvas }
    else { globalThis.OffscreenCanvas = savedOffscreenCanvas }
  }
});

test("src/index.mjs は DOM 無しで import できる", () => {
  const script = [
    "delete globalThis.OffscreenCanvas;",
    "delete globalThis.document;",
    "await import('./src/index.mjs');",
    "console.log('ok');",
  ].join("\n");
  const output = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    { cwd: rootPath, encoding: "utf8" },
  );
  assert.equal(output.trim(), "ok");
});
