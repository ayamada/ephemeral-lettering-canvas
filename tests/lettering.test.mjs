// renderer の unit テスト。DOM / OffscreenCanvas が無い Node でも動くよう、
// 関数ベースの偽 canvas を globalThis へ注入する。
import { test } from "node:test";
import assert from "node:assert/strict";

import { createRenderer, makeStyle, waitForFonts } from "../src/index.mjs";
import { makeFakeCanvasEnv, withFakeCanvas, withGlobals, drawCalls } from "./fake-canvas.mjs";

test("renderText: サイズ・フォント・描画順・maxWidth", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const style = makeStyle({
      fontWithoutSize: "italic bold {size} sans-serif",
      offsetYRatio: 0,
      offsetXRatio: 0,
    });
    env.clearLogs();
    const canvas = renderer.renderText("abc", style, { fontResolution: 100 });
    assert.equal(canvas.height, 100);
    assert.equal(canvas.width, 138);
    const calls = drawCalls(canvas);
    assert.deepEqual(calls.map((call) => call.op), ["stroke", "fill"]);
    for (const call of calls) {
      assert.equal(call.font, "italic bold 75px sans-serif");
      assert.equal(call.textBaseline, "middle");
      assert.equal(call.textAlign, "center");
      assert.equal(call.maxWidth, 113);
      assert.equal(call.text, "abc");
    }
    assert.equal(calls[0].x, 69);
    assert.equal(calls[0].y, 56);
    assert.ok(Math.abs(calls[0].lineWidth - (2 / 16) * 75) < 1e-9);
    assert.ok(Math.abs(calls[0].shadowOffsetX - (3 / 32) * 75) < 1e-9);
  });
});

test("renderText: useMaxWidth=false / drawMode / textAlign", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const noMax = makeStyle({ useMaxWidth: false, offsetYRatio: 0 });
    env.clearLogs();
    assert.equal(drawCalls(renderer.renderText("abc", noMax, { fontResolution: 100 }))[0].maxWidth, undefined);

    const fill = makeStyle({ drawMode: "fill" });
    env.clearLogs();
    assert.deepEqual(drawCalls(renderer.renderText("abc", fill, { fontResolution: 100 })).map((call) => call.op), ["fill"]);
    const stroke = makeStyle({ drawMode: "stroke" });
    env.clearLogs();
    assert.deepEqual(drawCalls(renderer.renderText("abc", stroke, { fontResolution: 100 })).map((call) => call.op), ["stroke"]);

    const left = makeStyle({ properties: { textAlign: "left" }, offsetYRatio: 0 });
    env.clearLogs();
    assert.equal(drawCalls(renderer.renderText("abc", left, { fontResolution: 100 }))[0].x, 13);
    const right = makeStyle({ properties: { textAlign: "right" }, offsetYRatio: 0 });
    env.clearLogs();
    assert.equal(drawCalls(renderer.renderText("abc", right, { fontResolution: 100 }))[0].x, 126);
  });
});

test("renderText: fontResolution / padding / 既定値 / sizeLimit", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const style = makeStyle({ offsetYRatio: 0 });
    env.clearLogs();
    const tall = renderer.renderText("x", style, { fontResolution: 200 });
    assert.equal(tall.height, 200);
    assert.match(drawCalls(tall)[0].font, /150px/);
    env.clearLogs();
    const padded = renderer.renderText("x", makeStyle({ padding: 0, offsetYRatio: 0 }), { fontResolution: 100 });
    assert.equal(padded.height, 100);
    assert.match(drawCalls(padded)[0].font, /100px/);
    env.clearLogs();
    const fallback = renderer.renderText("x", makeStyle({ offsetYRatio: 0 }));
    assert.equal(fallback.height, 62);
    assert.match(drawCalls(fallback)[0].font, /47px/);
    env.clearLogs();
    const limited = renderer.renderText("abcdefghij", makeStyle({ offsetYRatio: 0 }), {
      fontResolution: 200,
      sizeLimit: 100,
    });
    assert.equal(limited.width, 100);
    assert.equal(limited.width % 2, 0);
    assert.equal(limited.height % 2, 0);
    assert.ok(Math.abs((limited.width / limited.height) - (800 / 200)) < 0.3);
  });
});

test("renderText: 最小サイズ / 空文字列 / clearRect / trim", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    env.clearLogs();
    const tiny = renderer.renderText("", makeStyle({ offsetYRatio: 0 }), { fontResolution: 2, sizeLimit: 2 });
    assert.equal(tiny.width, 2);
    assert.equal(tiny.height, 2);

    env.clearLogs();
    const normal = renderer.renderText("abc", makeStyle({ offsetYRatio: 0 }), { fontResolution: 100 });
    const calls = normal.__calls;
    const clearIndex = calls.findIndex((call) => call.op === "clearRect");
    const drawIndex = calls.findIndex((call) => call.op === "fill" || call.op === "stroke");
    assert.ok(clearIndex >= 0 && drawIndex >= 0 && clearIndex < drawIndex);
    assert.equal(calls.filter((call) => call.op === "clearRect").length, 1);

    env.clearLogs();
    const trimmed = renderer.renderText("abc", makeStyle({ offsetYRatio: 0, trimOutermostPixels: true }), { fontResolution: 100 });
    assert.equal(trimmed, normal, "既定 canvas は使い回される");
    assert.equal(trimmed.__calls.filter((call) => call.op === "clearRect").length, 5);
  });
});

test("renderText: valign / metrics cache / getImageData 失敗", async () => {
  await withFakeCanvas({ inkTop: 10, inkBottom: 20 }, (env) => {
    const renderer = createRenderer();
    const make = (valign) => makeStyle({ valign, offsetYRatio: 0, offsetXRatio: 0, drawMode: "fill" });
    const top = env.create(2, 2);
    env.clearLogs();
    assert.equal(drawCalls(renderer.renderText("abc", make("top"), { canvas: top, fontResolution: 100 }))[0].y, 38);
    const middle = env.create(2, 2);
    env.clearLogs();
    assert.equal(drawCalls(renderer.renderText("abc", make("middle"), { canvas: middle, fontResolution: 100 }))[0].y, 56);
    const bottom = env.create(2, 2);
    env.clearLogs();
    assert.equal(drawCalls(renderer.renderText("abc", make("bottom"), { canvas: bottom, fontResolution: 100 }))[0].y, 75);

    const style = makeStyle({ offsetYRatio: 0 });
    env.clearLogs();
    env.resetImageDataCalls();
    renderer.renderText("a", style);
    renderer.renderText("b", style);
    assert.equal(env.getImageDataCalls(), 1);
    renderer.clearMetricsCache();
    renderer.renderText("c", style);
    assert.equal(env.getImageDataCalls(), 2);
  });

  await withFakeCanvas({ failImageData: true }, (env) => {
    const renderer = createRenderer();
    const style = makeStyle({ offsetYRatio: 0 });
    env.clearLogs();
    renderer.renderText("a", style);
    renderer.renderText("b", style);
    assert.equal(env.getImageDataCalls(), 2);
  });
});

test("renderText: examCanvas の context のみ willReadFrequently を付ける", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    // 異なる style を 2 回描画すると examCanvas への getImageData が 2 回になる
    renderer.renderText("a", makeStyle({ fontWithoutSize: "sans-serif" }));
    renderer.renderText("b", makeStyle({ fontWithoutSize: "serif" }));
    const examCanvas = env.canvases[0];
    const resultCanvas = env.canvases[1];
    assert.ok(examCanvas.__getContextCalls.length >= 2, "examCanvas の context を複数回取得する");
    assert.ok(
      examCanvas.__getContextCalls.every((call) => call.attributes?.willReadFrequently === true),
      "examCanvas には willReadFrequently: true を付ける",
    );
    assert.ok(
      resultCanvas.__getContextCalls.every((call) => call.attributes?.willReadFrequently !== true),
      "描画用 canvas には willReadFrequently を付けない",
    );

    // 明示 canvas でも同様(描画用には付けない)
    const explicitCanvas = env.create(2, 2);
    renderer.renderText("c", makeStyle({ fontWithoutSize: "monospace" }), { canvas: explicitCanvas });
    assert.ok(
      explicitCanvas.__getContextCalls.every((call) => call.attributes?.willReadFrequently !== true),
      "明示 canvas には willReadFrequently を付けない",
    );
  });
});

test("renderText: style を書き換えない / 入力検証", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const style = makeStyle({ properties: { fillStyle: "red" }, offsetYRatio: 0 });
    env.clearLogs();
    renderer.renderText("abc", style, { fontResolution: 100 });
    assert.equal(style.properties.font, undefined);
    assert.equal(style.properties.textBaseline, undefined);
    assert.equal(style.properties.fillStyle, "red");

    assert.throws(() => renderer.renderText("abc", {}), /dev: style/);
    assert.throws(() => renderer.renderText(123, style), /dev: text/);
    assert.throws(() => renderer.renderText("abc", style, { fontResolution: 0 }), /fontResolution/);
    assert.throws(() => renderer.renderText("abc", style, { sizeLimit: 1 }), /even integer >= 2/);
    assert.throws(() => renderer.renderText("abc", style, { unknown: 1 }), /found invalid parameters/);
  });
});

test("renderText: style 省略 / undefined は makeStyle() 既定値と等価", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    env.clearLogs();
    const omittedCanvas = renderer.renderText("abc");
    const omittedDraws = drawCalls(omittedCanvas).map((call) => ({ ...call }));
    const explicitCanvas = env.create(2, 2);
    renderer.renderText("abc", makeStyle(), { canvas: explicitCanvas });
    assert.deepEqual(omittedDraws, drawCalls(explicitCanvas));

    const undefinedCanvas = env.create(2, 2);
    renderer.renderText("abc", undefined, { canvas: undefinedCanvas, fontResolution: 100 });
    const optionsCanvas = env.create(2, 2);
    renderer.renderText("abc", makeStyle(), { canvas: optionsCanvas, fontResolution: 100 });
    assert.deepEqual(drawCalls(undefinedCanvas), drawCalls(optionsCanvas));

    assert.throws(() => renderer.renderText("abc", null), /dev: style/);
    assert.throws(() => renderer.renderText("abc", {}), /dev: style/);
  });
});

test("renderText: 省略 style は固定 fallbackStyle を metrics cache のキーにする", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    env.clearLogs();
    env.resetImageDataCalls();
    renderer.renderText("a");
    renderer.renderText("b", undefined, { fontResolution: 100 });
    assert.equal(env.getImageDataCalls(), 1, "省略 / undefined / 異なる解像度で cache を共有する");
    renderer.clearMetricsCache();
    renderer.renderText("c");
    assert.equal(env.getImageDataCalls(), 2, "clearMetricsCache() で fallback も再計測する");
    renderer.renderText("d", makeStyle());
    assert.equal(env.getImageDataCalls(), 3, "makeStyle() の明示 style は別キー");
  });

  await withFakeCanvas({}, (env) => {
    const first = createRenderer({ examCharacter: "鷹" });
    const second = createRenderer({ examCharacter: "H" });
    env.clearLogs();
    env.resetImageDataCalls();
    first.renderText("a");
    second.renderText("a");
    assert.equal(env.getImageDataCalls(), 2, "renderer 毎の WeakMap は共有されない");
  });
});

test("canvas 検出: OffscreenCanvas / HTMLCanvasElement / 実装なし", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    env.clearLogs();
    const canvas = renderer.renderText("x", makeStyle());
    assert.equal(canvas, env.canvases[1]);
    assert.notEqual(canvas, env.canvases[0]);
  });

  await withFakeCanvas({}, (env) => withGlobals(
    { OffscreenCanvas: undefined, document: env.FakeDocument },
    () => {
      const renderer = createRenderer();
      env.clearLogs();
      const canvas = renderer.renderText("x", makeStyle());
      assert.equal(canvas.getContext("2d") instanceof Object, true);
    },
  ));

  await withGlobals({ OffscreenCanvas: undefined, document: undefined }, () => {
    const renderer = createRenderer();
    assert.equal(typeof renderer.renderText, "function");
    assert.throws(() => renderer.renderText("x", makeStyle()), /no 2D canvas implementation/);
  });
});

test("waitForFonts: 3 分岐", async () => {
  await waitForFonts();
  await waitForFonts({});
  await waitForFonts({ ready: Promise.resolve() });
  const loaded = await Promise.race([
    waitForFonts({ status: "loaded", ready: new Promise(() => {}) }).then(() => "resolved"),
    new Promise((resolve) => setTimeout(() => resolve("timeout"), 50)),
  ]);
  assert.equal(loaded, "resolved");
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve });
  const pending = waitForFonts({ status: "loading", ready }).then(() => "resolved");
  resolveReady();
  assert.equal(await pending, "resolved");
});

test("renderText: 奇数 fontResolution / fallbackCanvasHeight / sizeLimit", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const style = makeStyle({ offsetYRatio: 0 });
    env.clearLogs();
    const canvas = renderer.renderText("abc", style, { fontResolution: 101 });
    assert.equal(canvas.height, 102);
    const state = canvas.__state;
    const drawn = state.calls.find((call) => call.op === "fill");
    assert.equal(state.measureFonts.length, 1);
    assert.equal(state.measureFonts[0], drawn.font);
    assert.match(drawn.font, /77px/);
  });

  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer({ fallbackCanvasHeight: 101 });
    env.clearLogs();
    assert.equal(renderer.renderText("x", makeStyle({ offsetYRatio: 0 })).height, 102);
  });

  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    assert.throws(() => renderer.renderText("x", makeStyle(), { sizeLimit: 99 }), /even integer >= 2/);
    assert.throws(() => renderer.renderText("x", makeStyle(), { sizeLimit: 1.5 }), /even integer >= 2/);
    env.clearLogs();
    assert.doesNotThrow(() => renderer.renderText("x", makeStyle(), { sizeLimit: 100 }));
  });
});

test("renderText: 不正な CSS font は例外", async () => {
  await withFakeCanvas({ strictFont: true }, (env) => {
    const renderer = createRenderer();
    const style = makeStyle({ fontWithoutSize: "{size}px serif" });
    env.clearLogs();
    assert.throws(() => renderer.renderText("abc", style, { fontResolution: 100 }), /invalid CSS font/);
  });
});

test("createRenderer: examCharacter の既定と差し替え", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    env.clearLogs();
    renderer.renderText("x", makeStyle());
    const examTexts = env.canvases[0].__calls
      .filter((call) => call.op === "fill")
      .map((call) => call.text);
    assert.ok(examTexts.includes("鷹"));
  });

  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer({ examCharacter: "H" });
    env.clearLogs();
    renderer.renderText("x", makeStyle());
    const examTexts = env.canvases[0].__calls
      .filter((call) => call.op === "fill")
      .map((call) => call.text);
    assert.ok(examTexts.includes("H"));
    assert.ok(!examTexts.includes("鷹"));
  });

  await withFakeCanvas({}, () => {
    assert.throws(() => createRenderer({ examCharacter: " " }), /single non-whitespace character/);
    assert.throws(() => createRenderer({ examCharacter: "ab" }), /single non-whitespace character/);
    assert.doesNotThrow(() => createRenderer({ examCharacter: "H" }));
  });
});

test("canvas 使い回し: 省略時は同一 / 明示時は引数を返す / exam は別", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const style = makeStyle();
    env.clearLogs();
    const first = renderer.renderText("a", style);
    const second = renderer.renderText("b", style);
    assert.equal(first, second);
    assert.equal(env.getCreateCount(), 2);
    assert.notEqual(first, env.canvases[0]);

    const own = env.create(2, 2);
    const explicit = renderer.renderText("c", style, { canvas: own });
    assert.equal(explicit, own);
    assert.notEqual(explicit, first);
    assert.equal(env.getCreateCount(), 2, "明示 canvas では resultCanvas を増やさない");
  });

  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const own = env.create(2, 2);
    const result = renderer.renderText("x", makeStyle(), { canvas: own });
    assert.equal(result, own);
    assert.equal(env.getCreateCount(), 1, "examCanvas だけ生成する");
    assert.notEqual(result, env.canvases[1], "examCanvas は別に生成される");
  });
});

test("canvas 使い回し: 前回の pixels / context state が残らない", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const firstStyle = makeStyle({
      drawMode: "fill",
      properties: { fillStyle: "red", globalAlpha: 0.5, shadowBlur: 9 },
    });
    const secondStyle = makeStyle({
      drawMode: "fill",
      properties: { fillStyle: "blue" },
    });
    env.clearLogs();
    const first = renderer.renderText("x", firstStyle);
    const firstCall = drawCalls(first)[0];
    assert.equal(firstCall.fillStyle, "red");
    assert.equal(firstCall.globalAlpha, 0.5);
    assert.equal(firstCall.shadowBlur, 9);

    env.clearLogs();
    const second = renderer.renderText("x", secondStyle);
    assert.equal(second, first);
    const secondCall = drawCalls(second)[0];
    assert.equal(secondCall.fillStyle, "blue");
    assert.equal(secondCall.globalAlpha, 1);
    assert.notEqual(secondCall.shadowBlur, 9);
  });
});

test("canvas 使い回し: シングルトン生成は例外", async () => {
  await withFakeCanvas({ singleton: true }, (env) => {
    const renderer = createRenderer();
    env.clearLogs();
    assert.throws(() => renderer.renderText("x", makeStyle()), /shared canvas|exam canvas/);
  });
});

test("入力セマンティクス: トップレベル null は省略扱い / plain object 前提は strict", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer({ examCharacter: null, fallbackCanvasHeight: null });
    env.clearLogs();
    const canvas = renderer.renderText("x", makeStyle(), { canvas: null, fontResolution: null, sizeLimit: null });
    assert.equal(canvas.height, 62, "null は既定値として扱われる(canvas も ephemeral)");

    const Params = function Params() { this.examCharacter = "H" };
    assert.throws(() => createRenderer(new Params()), /renderer params must be a plain object/);
    assert.throws(() => renderer.renderText("x", makeStyle(), new Params()), /render options must be a plain object/);

    const nullProtoOptions = Object.create(null);
    assert.doesNotThrow(() => renderer.renderText("x", makeStyle(), nullProtoOptions));
  });
});

test("renderText: 不正な CSS font は fontSize 10 でも例外(sentinel)", async () => {
  await withFakeCanvas({ strictFont: true }, (env) => {
    const renderer = createRenderer();
    // fontResolution 14(padding 0.15 で fontSize 10)でも、metrics(60px) の検出に頼らず例外になる
    const style = makeStyle({ fontWithoutSize: "{size}px serif", padding: 0.15 });
    env.clearLogs();
    assert.throws(
      () => renderer.renderText("abc", style, { fontResolution: 14 }),
      /invalid CSS font \(10pxpx serif\)/,
    );
  });
});

test("renderText: ink が無いゴミ測定は cache しない", async () => {
  await withFakeCanvas({ inkTop: 1000 }, (env) => {
    const renderer = createRenderer();
    const style = makeStyle({ offsetYRatio: 0 });
    env.clearLogs();
    env.resetImageDataCalls();
    renderer.renderText("a", style);
    renderer.renderText("b", style);
    assert.equal(env.getImageDataCalls(), 2);
  });
});

test("renderText: metrics 計測の失敗時は出力 canvas を resize しない", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const style = makeStyle();
    // 先に描画して examCanvas(canvases[0])を生成してから own を作る
    renderer.renderText("x", style, { fontResolution: 100 });
    const own = env.create(2, 2);
    own.width = 138;
    renderer.clearMetricsCache();
    env.setFailExamFill(true);
    assert.throws(() => renderer.renderText("x", style, { canvas: own, fontResolution: 200 }), /exam fillText/);
    assert.equal(own.width, 138, "metrics 失敗時は resize 前に例外になる");
  });
});

test("canvas 生成: OffscreenCanvas コンストラクタ例外時は document 側へフォールバック", async () => {
  const env = makeFakeCanvasEnv({});
  const ThrowingOffscreenCanvas = function ThrowingOffscreenCanvas() { throw new Error("constructor unavailable") };
  await withGlobals({ OffscreenCanvas: ThrowingOffscreenCanvas, document: env.FakeDocument }, () => {
    const renderer = createRenderer();
    const canvas = renderer.renderText("x", makeStyle());
    assert.ok(drawCalls(canvas).length > 0);
  });
});

test("renderText: shadow / lineWidth の優先順位チェーン", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const run = (style) => drawCalls(renderer.renderText("abc", style, { fontResolution: 100 }));

    // properties の値が使われる(mode 側が無い場合)
    let calls = run(makeStyle({ properties: { shadowBlur: 5, lineWidth: 7 } }));
    env.clearLogs();
    assert.equal(calls[0].shadowBlur, 5);
    assert.equal(calls[0].lineWidth, 7);

    // mode 側の明示 0 が ?? で正しく勝つ
    calls = run(makeStyle({
      properties: { shadowBlur: 5, lineWidth: 7 },
      fillProperties: { shadowBlur: 0 },
      strokeProperties: { lineWidth: 0, shadowBlur: 3 },
    }));
    env.clearLogs();
    const stroke = calls.find((call) => call.op === "stroke");
    const fill = calls.find((call) => call.op === "fill");
    assert.equal(stroke.lineWidth, 0);
    assert.equal(stroke.shadowBlur, 3);
    assert.equal(fill.shadowBlur, 0);

    // どちらにも無い場合は ratio * fontSize へ落ちる(B-2 以降、undefined の mode 値は次段へ落ちる)
    calls = run(makeStyle({ fillProperties: { shadowBlur: undefined } }));
    env.clearLogs();
    assert.ok(Math.abs(calls[0].shadowBlur - (1 / 32) * 75) < 1e-9);
  });
});

test("renderText: sizeLimit 高さ律速 / trim × 最小サイズ", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    env.clearLogs();
    const tall = renderer.renderText("x", makeStyle({ offsetYRatio: 0 }), { fontResolution: 200, sizeLimit: 100 });
    assert.equal(tall.height, 100, "高さが律速になる場合は高さが上限にクランプされる");
    assert.ok(tall.width < 100);
    assert.equal(tall.width % 2, 0);

    env.clearLogs();
    const tiny = renderer.renderText("x", makeStyle({ padding: 0, trimOutermostPixels: true }), { fontResolution: 2, sizeLimit: 2 });
    assert.equal(tiny.width, 2);
    assert.equal(tiny.height, 2);
    assert.equal(tiny.__calls.filter((call) => call.op === "clearRect").length, 5, "最小サイズでも trim は 4 辺をクリアする(全面消去)");
  });
});

test("renderText: getContext 不在 / measureText 非有限の prod ガード", async () => {
  await withFakeCanvas({}, () => {
    const renderer = createRenderer();
    assert.throws(() => renderer.renderText("x", makeStyle(), { canvas: {} }), /canvas\.getContext must be a function/);
  });
  await withFakeCanvas({ nanMeasure: true }, () => {
    const renderer = createRenderer();
    assert.throws(() => renderer.renderText("x", makeStyle()), /measureText returned an invalid width/);
  });
});

test("canvas 使い回し: 前回の text 系 / smoothing 系 state が残らない", async () => {
  await withFakeCanvas({}, (env) => {
    const renderer = createRenderer();
    const firstStyle = makeStyle({
      drawMode: "fill",
      properties: {
        fillStyle: "red",
        letterSpacing: "5px",
        filter: "blur(2px)",
        globalCompositeOperation: "multiply",
        imageSmoothingEnabled: false,
        imageSmoothingQuality: "high",
        lineDash: [3, 3],
      },
    });
    const secondStyle = makeStyle({ drawMode: "fill" });
    env.clearLogs();
    const first = renderer.renderText("x", firstStyle);
    const firstCall = drawCalls(first)[0];
    assert.equal(firstCall.letterSpacing, "5px");
    assert.equal(firstCall.imageSmoothingQuality, "high");
    assert.deepEqual(first.__ctx.lineDash, [3, 3]);

    env.clearLogs();
    const second = renderer.renderText("x", secondStyle);
    const secondCall = drawCalls(second)[0];
    assert.equal(secondCall.letterSpacing, "0px");
    assert.equal(secondCall.filter, "none");
    assert.equal(secondCall.globalCompositeOperation, "source-over");
    assert.equal(secondCall.imageSmoothingEnabled, true);
    assert.equal(secondCall.imageSmoothingQuality, "low");
    assert.deepEqual(second.__ctx.lineDash, []);
  });
});
