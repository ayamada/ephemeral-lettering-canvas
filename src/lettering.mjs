// 文字列を canvas へ描画するレンダラ。
//
// - 公開 API は `createRenderer()` / `waitForFonts()` / `renderText()`
// - `renderText()` は canvas を直接返す。出力 canvas 省略時は renderer 毎に 1 個を使い回す
// - `style` 省略時は `Style.fallbackStyle`(`makeStyle()` 既定値)を適用する
// - 出力 canvas とは別に、renderer 毎に 1 個の examCanvas を `measureMetrics()` で使い回す
// - モジュール読み込み時には DOM / OffscreenCanvas へ触らない

import * as IsDev from "@tir.jp/is-dev";
import * as Style from "./lettering-style.mjs";

// 62 = 64 - 2、2046 = 2048 - 2。上下左右 1px の padding 付きで texture atlas へ入れやすいよう、2 の冪から 2 引いたサイズを既定にする
const defaultFontResolution = 62;
const defaultSizeLimit = 2046;
// 既定描画高さとは無関係な、メトリクス計測専用のサイズ(数値が defaultFontResolution と同じなのは偶然か、由来は未確認)
const metricsCanvasSize = 62;
const metricsFontSize = metricsCanvasSize - 2;

const renderOptionKeys = new Set(["canvas", "fontResolution", "sizeLimit"]);
const rendererOptionKeys = new Set(["examCharacter", "fallbackCanvasHeight"]);

export const roundEven = (value) => Math.round(value / 2) * 2;

export const normalizeRenderOptions = (options, defaults) => {
  const height = options.fontResolution ?? defaults.fontResolution;
  const limit = options.sizeLimit ?? defaults.sizeLimit;
  if (!Number.isFinite(height) || height <= 0) {
    throw new Error(`${Style.errorPrefix} fontResolution must be a finite number > 0`);
  }
  if (!Number.isInteger(limit) || limit < 2 || limit % 2 !== 0) {
    throw new Error(`${Style.errorPrefix} sizeLimit must be an even integer >= 2`);
  }
  return {
    fontResolution: Math.max(2, roundEven(height)),
    sizeLimit: limit,
  };
};

// {size} は makeStyle() で高々 1 個に制限済み。無い場合は先頭へサイズを付与する
const buildCssFont = (fontWithoutSize, fontSizePx) => {
  const size = `${fontSizePx}px`;
  return fontWithoutSize.includes("{size}")
    ? fontWithoutSize.split("{size}").join(size)
    : `${size} ${fontWithoutSize}`;
};

// Canvas 2D は不正な CSS font の代入を黙って無視する為、prod でも読み戻して確認する。
// 先に sentinel フォントを代入しておく事で、不正な代入が無視された場合に「前回のフォント」と一致して
// 検出をすり抜ける事態(例: fontSize が 10 で前回フォントも 10px)を防ぐ。
// 正常時はサイズトークン(シリアライズ順でファミリ名より前に出る最初の px 数値)も照合する
const invalidFontSentinel = "10px ephemeral-lettering-canvas-invalid-font";
const setFont = (ctx, style, fontSize) => {
  const font = buildCssFont(style.fontWithoutSize, fontSize);
  ctx.font = invalidFontSentinel;
  ctx.font = font;
  const readBack = String(ctx.font);
  const sizeMatch = /(\d+)px/.exec(readBack);
  if (readBack.includes("ephemeral-lettering-canvas-invalid-font") || !sizeMatch || Number(sizeMatch[1]) !== fontSize) {
    throw new Error(`${Style.errorPrefix} fontWithoutSize produced an invalid CSS font (${font})`);
  }
};

const applyPropertiesToCtx = (ctx, properties) => {
  for (const [key, value] of Style.safeEntries(properties, "properties")) {
    if (value !== undefined) { ctx[key] = value }
  }
};

const resetContext = (ctx) => {
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "low";
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 1;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.miterLimit = 10;
  ctx.lineDashOffset = 0;
  ctx.shadowColor = "rgba(0, 0, 0, 0)";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.font = "10px sans-serif";
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
  ctx.direction = "inherit";
  ctx.fontKerning = "auto";
  ctx.fontStretch = "normal";
  ctx.fontVariantCaps = "normal";
  ctx.textRendering = "auto";
  ctx.letterSpacing = "0px";
  ctx.wordSpacing = "0px";
  if (typeof ctx.setLineDash === "function") { ctx.setLineDash([]) }
};

const get2dContext = (canvas, attributes) => {
  if (typeof canvas?.getContext !== "function") {
    throw new Error(`${Style.errorPrefix} canvas.getContext must be a function`);
  }
  const ctx = attributes === undefined ? canvas.getContext("2d") : canvas.getContext("2d", attributes);
  if (!ctx) { throw new Error(`${Style.errorPrefix} failed to get a 2D canvas context`) }
  return ctx;
};

// DOM へ触るのは実際に canvas が必要になった時だけ
const createCanvas = (width, height) => {
  if (typeof OffscreenCanvas === "function") {
    try {
      return new OffscreenCanvas(width, height);
    } catch {
      // OffscreenCanvas が使えない環境では document 側へフォールバックする
    }
  }
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new Error(`${Style.errorPrefix} no 2D canvas implementation available`);
};

// 通常オブジェクトだと align が "constructor" 等の継承キーで Object.prototype を引いてしまう為、prototype 無しの辞書にする
const determineX = Object.assign(Object.create(null), {
  left: (leftX) => leftX,
  center: (leftX, rightX) => (leftX + rightX) / 2,
  right: (leftX, rightX) => rightX,
});

// 指定高さに対するフォントサイズ。測定と描画で必ず同じ式を使う
const fontSizeAt = (height, padding) => Math.max(1, Math.round(height - padding.top - padding.bottom));

// 指定高さでのレイアウト。測定と描画を必ず同じ fontSize で行う
const computeLayout = (ctx, text, style, height) => {
  const padding = Style.paddingPxAt(style.padding, height);
  const fontSize = fontSizeAt(height, padding);
  setFont(ctx, style, fontSize);
  const measuredWidth = ctx.measureText(text).width;
  if (!Number.isFinite(measuredWidth) || measuredWidth < 0) {
    throw new Error(`${Style.errorPrefix} measureText returned an invalid width`);
  }
  return {
    height,
    width: padding.left + measuredWidth + padding.right,
    fontSize,
    padding,
  };
};

// 導出: 描画は textBaseline "middle" で行う。metrics は 60px フォントの中央を基準に、
// インク上端の「フォントボックス上端からの余白」を topRatio、インク下端の「同下端からの余白」を bottomRatio、
// その平均を middleRatio として符号付きで表す(-upper / font、lower / font、(lower - upper) / 2font)。
// valign はそのインク境界を padding の内側(上端 / 中央 / 下端)に揃えるよう、基準線 middle の位置をずらす。
// 例: top では「インク上端 = y - (0.5 + topRatio) * fontSize」を padding.top に一致させる。
const resolveY = (style, metrics, fontSize, padding, height) => {
  const top = padding.top;
  const bottom = height - padding.bottom;
  if (style.valign === "top") {
    return Math.round(style.offsetYRatio * fontSize + top + (0.5 + metrics.topRatio) * fontSize);
  }
  if (style.valign === "bottom") {
    return Math.round(style.offsetYRatio * fontSize + bottom + (metrics.bottomRatio - 0.5) * fontSize);
  }
  return Math.round(style.offsetYRatio * fontSize + (top + bottom) / 2 + metrics.middleRatio * fontSize);
};

const shadowKeys = [
  { key: "shadowOffsetX", ratio: (style) => style.shadowOffsetXRatio },
  { key: "shadowOffsetY", ratio: (style) => style.shadowOffsetYRatio },
  { key: "shadowBlur", ratio: (style) => style.shadowBlurRatio },
];

const applyModeShadow = (ctx, modeProperties, style, fontSize) => {
  for (const entry of shadowKeys) {
    ctx[entry.key] = modeProperties[entry.key]
      ?? style.properties[entry.key]
      ?? entry.ratio(style) * fontSize;
  }
};

const drawTextMode = (ctx, { op, text, x, y, maxWidth, style, props, align, fontSize }) => {
  ctx.save();
  try {
    applyPropertiesToCtx(ctx, props);
    if (op === "stroke") {
      ctx.lineWidth = style.strokeProperties.lineWidth ?? style.properties.lineWidth ?? style.lineWidthRatio * fontSize;
    }
    ctx.textAlign = align;
    applyModeShadow(ctx, props, style, fontSize);
    const method = op === "stroke" ? "strokeText" : "fillText";
    if (style.useMaxWidth) { ctx[method](text, x, y, maxWidth) }
    else { ctx[method](text, x, y) }
  } finally {
    ctx.restore();
  }
};

export const waitForFonts = async (fonts = globalThis.document?.fonts ?? globalThis.self?.fonts) => {
  // Chromium の worker では status が "loaded" でも ready が解決しない(実測)
  if (!fonts) { return }
  if (fonts.status === "loaded") { return }
  if (typeof fonts.ready?.then === "function") { await fonts.ready }
};

export const createRenderer = (params = {}) => {
  IsDev.assert(Style.isPlainObject(params), "dev: renderer params must be a plain object");
  Style.devCheckParams(params, rendererOptionKeys);
  // トップレベルの null は undefined と同じ「省略」として扱う
  IsDev.assert(params.examCharacter == null || (typeof params.examCharacter === "string" && [...params.examCharacter].length === 1 && !!params.examCharacter.trim()), "dev: examCharacter must be a single non-whitespace character");
  IsDev.assert(params.fallbackCanvasHeight == null || (Number.isFinite(params.fallbackCanvasHeight) && params.fallbackCanvasHeight > 0), "dev: fallbackCanvasHeight must be a finite number > 0");

  const examCharacter = params.examCharacter ?? "鷹";
  const fallbackCanvasHeight = params.fallbackCanvasHeight ?? defaultFontResolution;

  const rendererDefaults = Object.freeze({
    fontResolution: Math.max(2, roundEven(fallbackCanvasHeight)),
    sizeLimit: defaultSizeLimit,
  });

  let metricsCache = new WeakMap();
  let examCanvas = null;
  let resultCanvas = null;

  const getExamCanvas = () => {
    if (examCanvas === null) {
      examCanvas = createCanvas(metricsCanvasSize, metricsCanvasSize);
    }
    return examCanvas;
  };

  const getRenderCanvas = (provided) => {
    const exam = getExamCanvas();
    if (provided !== undefined && provided !== null) {
      IsDev.assert(provided !== exam, "dev: render canvas must not be the exam canvas");
      return provided;
    }
    if (resultCanvas === null) {
      resultCanvas = createCanvas(2, 2);
    }
    IsDev.assert(resultCanvas !== exam, "dev: canvas factory returned a shared canvas");
    return resultCanvas;
  };

  // 縦位置補正用のメトリクス。examCharacter のインクの上下余白を測る
  const measureMetrics = (style) => {
    const canvas = getExamCanvas();
    canvas.width = metricsCanvasSize;
    canvas.height = metricsCanvasSize;
    // examCanvas は使い回され style 毎に getImageData で読み戻す為、属性なしだと
    // Chromium が 2 回目以降で willReadFrequently の警告を出す。描画用 canvas は読み戻さない為付けない
    const ctx = get2dContext(canvas, { willReadFrequently: true });
    resetContext(ctx);
    ctx.save();
    let measurementFailed = false;
    let firstRow = -1;
    let lastRow = -1;
    try {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      applyPropertiesToCtx(ctx, style.properties);
      applyPropertiesToCtx(ctx, style.fillProperties);
      setFont(ctx, style, metricsFontSize);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "white";
      ctx.strokeStyle = "transparent";
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.filter = "none";
      ctx.fillText(examCharacter, metricsCanvasSize / 2, metricsCanvasSize / 2);

      try {
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        for (let y = 0; y < imageData.height; y += 1) {
          let hasInk = false;
          for (let x = 0; x < imageData.width; x += 1) {
            if (imageData.data[(y * imageData.width + x) * 4 + 3] !== 0) {
              hasInk = true;
              break;
            }
          }
          if (hasInk) {
            if (firstRow < 0) { firstRow = y }
            lastRow = y;
          }
        }
      } catch {
        // getImageData が使えない環境では中央揃えへ戻す。失敗を正常値として cache しない
        measurementFailed = true;
      }
    } finally {
      ctx.restore();
    }

    // ink が 1 行も無い場合は「測れた正常値」と区別し、cache しない(次回描画で再計測する)
    if (firstRow < 0) { measurementFailed = true }
    const offset = (metricsCanvasSize - metricsFontSize) / 2;
    let upperMarginPx = 0;
    let lowerMarginPx = 0;
    if (firstRow >= 0) {
      upperMarginPx = firstRow - offset;
      lowerMarginPx = (metricsCanvasSize - 1 - lastRow) - offset;
    }
    // 符号規約は resolveY() の導出コメントを参照。middleRatio は topRatio と bottomRatio の平均
    const metrics = {
      topRatio: -upperMarginPx / metricsFontSize,
      middleRatio: (lowerMarginPx - upperMarginPx) / (2 * metricsFontSize),
      bottomRatio: lowerMarginPx / metricsFontSize,
    };
    if (!measurementFailed) { metricsCache.set(style, metrics) }
    return metrics;
  };

  const getMetrics = (style) => metricsCache.get(style) ?? measureMetrics(style);

  const renderText = (text, styleArg, options = {}) => {
    // metricsCache のキーを安定させる為、undefined は検証より先に固定 style へ解決する
    const style = styleArg === undefined ? Style.fallbackStyle : styleArg;
    IsDev.assert(typeof text === "string", "dev: text must be a string");
    IsDev.assert(Style.isStyle(style), "dev: style must be created by makeStyle()");
    IsDev.assert(Style.isPlainObject(options), "dev: render options must be a plain object");
    Style.devCheckParams(options, renderOptionKeys);

    const { fontResolution, sizeLimit } = normalizeRenderOptions(options, rendererDefaults);
    const canvas = getRenderCanvas(options.canvas);
    const ctx = get2dContext(canvas);

    // 1) 指定解像度で一度だけ測り、縮小率を 1 つだけ求める
    resetContext(ctx);
    applyPropertiesToCtx(ctx, style.properties);
    ctx.textBaseline = "middle";
    const design = computeLayout(ctx, text, style, fontResolution);
    const scale = Math.min(1, sizeLimit / design.width, sizeLimit / design.height);
    const finalHeight = Math.max(2, roundEven(design.height * scale));
    const finalWidth = Math.max(2, Math.min(sizeLimit, roundEven(design.width * scale)));

    // metrics 計測の失敗で、resize 済みの出力 canvas が空のまま残らないよう先に取得しておく
    const metrics = getMetrics(style);

    // 2) 毎回 resize して bitmap / context state をリセットし、全プロパティを再適用する
    canvas.width = finalWidth;
    canvas.height = finalHeight;
    resetContext(ctx);
    ctx.clearRect(0, 0, finalWidth, finalHeight);
    applyPropertiesToCtx(ctx, style.properties);

    const padding = Style.paddingPxAt(style.padding, finalHeight);
    const fontSize = fontSizeAt(finalHeight, padding);
    const innerWidth = finalWidth - padding.left - padding.right;
    const maxWidth = Math.max(1, Math.ceil(innerWidth));
    setFont(ctx, style, fontSize);
    ctx.textBaseline = "middle";
    const align = style.properties.textAlign ?? "center";
    ctx.textAlign = align;
    const x = Math.round(
      style.offsetXRatio * fontSize + determineX[align](padding.left, finalWidth - padding.right),
    );
    const y = resolveY(style, metrics, fontSize, padding, finalHeight);

    if (style.drawMode !== "fill") {
      drawTextMode(ctx, { op: "stroke", text, x, y, maxWidth, style, props: style.strokeProperties, align, fontSize });
    }
    if (style.drawMode !== "stroke") {
      drawTextMode(ctx, { op: "fill", text, x, y, maxWidth, style, props: style.fillProperties, align, fontSize });
    }

    if (style.trimOutermostPixels) {
      ctx.clearRect(0, 0, finalWidth, 1);
      ctx.clearRect(0, finalHeight - 1, finalWidth, 1);
      ctx.clearRect(0, 0, 1, finalHeight);
      ctx.clearRect(finalWidth - 1, 0, 1, finalHeight);
    }

    return canvas;
  };

  return {
    renderText,
    clearMetricsCache: () => { metricsCache = new WeakMap() },
  };
};
