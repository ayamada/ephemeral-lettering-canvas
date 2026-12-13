// 文字描画 style の正規化。
//
// - `makeStyle()` の戻り値だけを renderer へ渡す
// - `style` 省略時用に `makeStyle()` 由来の固定 `fallbackStyle` を 1 個だけ保持する
// - CanvasGradient 等の非 plain オブジェクトは参照のまま保持する
// - 詳細な入力検証は `@tir.jp/is-dev` の `IsDev.assert()` / `IsDev.assertOnlyValidParams2()` へ寄せる(dev 専用)
// - 破壊的なキーだけは prod にも残す通常チェックで拒否する

import * as IsDev from "@tir.jp/is-dev";

export const errorPrefix = "ephemeral-lettering-canvas:";

const STYLE_KEYS = new Set([
  "fontWithoutSize",
  "properties",
  "fillProperties",
  "strokeProperties",
  "padding",
  "useMaxWidth",
  "trimOutermostPixels",
  "valign",
  "drawMode",
  "lineWidthRatio",
  "shadowOffsetXRatio",
  "shadowOffsetYRatio",
  "shadowBlurRatio",
  "offsetXRatio",
  "offsetYRatio",
]);

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const PROPERTY_RESERVED_KEYS = new Set(["font", "textBaseline", "valign"]);
const SUB_PROPERTY_RESERVED_KEYS = new Set(["font", "textBaseline", "textAlign", "valign"]);
const PADDING_KEYS = new Set(["left", "top", "right", "bottom"]);
const TEXT_ALIGNS = new Set(["left", "center", "right"]);
const VALIGNS = new Set(["top", "middle", "bottom"]);
const DRAW_MODES = new Set(["both", "fill", "stroke"]);
const RATIO_KEYS = [
  "lineWidthRatio",
  "shadowOffsetXRatio",
  "shadowOffsetYRatio",
  "shadowBlurRatio",
  "offsetXRatio",
  "offsetYRatio",
];
const FONT_SIZE_TOKEN = /\d+(?:\.\d+)?(?:px|pt|pc|em|rem|ex|ch|in|cm|mm|q|vw|vh|vmin|vmax|%)/i;

const defaultStyle = {
  fontWithoutSize: "serif",
  properties: {
    textAlign: "center",
    fillStyle: "rgb(255 255 255 / 1)",
    strokeStyle: "rgb(0 0 0 / 0.2)",
    miterLimit: 2,
    shadowColor: "rgb(0 0 0 / 0.8)",
  },
  fillProperties: {},
  strokeProperties: {},
  padding: 2 / 16,
  useMaxWidth: true,
  trimOutermostPixels: false,
  valign: "middle",
  drawMode: "both",
  lineWidthRatio: 2 / 16,
  shadowOffsetXRatio: 3 / 32,
  shadowOffsetYRatio: 3 / 32,
  shadowBlurRatio: 1 / 32,
  offsetXRatio: 0,
  offsetYRatio: -1 / 32,
};

const styleRegistry = new WeakSet();

// plain object の判定は style / renderer / options で共通化する(lettering.mjs からも使う)
export const isPlainObject = (value) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) { return false }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// 未知キー検査の共通ヘルパー(lettering.mjs からも使う)
export const devCheckParams = (params, knownKeys) => {
  IsDev.assertOnlyValidParams2(params, [...knownKeys]);
};

const fail = (message) => {
  throw new Error(`${errorPrefix} ${message}`);
};

// `to[key] = ...` で __proto__ を踏ませない為、prod でも必ず通す
export const safeEntries = (value, label) => {
  if (value === undefined) { return [] }
  if (!isPlainObject(value)) { fail(`${label} must be a plain object`) }
  const entries = Object.entries(value);
  for (const [key] of entries) {
    if (DANGEROUS_KEYS.has(key)) { fail(`${label}.${key} is not allowed`) }
  }
  return entries;
};

// `seen` は再帰中の経路だけを保持する。完了した枝は外す為、DAG な共有参照は循環と誤認しない
const copyValue = (value, label, seen = new Set()) => {
  if (Array.isArray(value)) {
    if (seen.has(value)) { fail(`${label} must not contain cyclic references`) }
    seen.add(value);
    const copy = Object.freeze(value.map((child) => copyValue(child, label, seen)));
    seen.delete(value);
    return copy;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) { fail(`${label} must not contain cyclic references`) }
    seen.add(value);
    const copy = {};
    for (const [key, child] of safeEntries(value, label)) {
      copy[key] = copyValue(child, label, seen);
    }
    seen.delete(value);
    return Object.freeze(copy);
  }
  return value;
};

const mergeProperties = (base, params, label) => {
  const result = {};
  for (const [key, value] of Object.entries(base)) {
    result[key] = copyValue(value, label);
  }
  // 明示的な undefined は欠落と同義とし、既定値を維持する
  for (const [key, value] of safeEntries(params, label)) {
    if (value !== undefined) { result[key] = copyValue(value, label) }
  }
  return Object.freeze(result);
};

const normalizePadding = (padding) => {
  if (typeof padding === "number") {
    IsDev.assert(Number.isFinite(padding) && padding >= 0 && padding < 0.5, "dev: padding must be a finite number >= 0 and < 0.5");
    return Object.freeze({ left: padding, top: padding, right: padding, bottom: padding });
  }
  IsDev.assert(isPlainObject(padding), "dev: padding must be a number or a plain object");
  const result = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const [key, value] of safeEntries(padding, "padding")) {
    if (value === undefined) { continue }
    IsDev.assert(PADDING_KEYS.has(key), `dev: padding.${key} is not allowed`);
    IsDev.assert(Number.isFinite(value) && value >= 0 && value < 0.5, `dev: padding.${key} must be a finite number >= 0 and < 0.5`);
    if (PADDING_KEYS.has(key)) { result[key] = value }
  }
  return Object.freeze(result);
};

const devCheckStyleParams = (params) => {
  devCheckParams(params, STYLE_KEYS);
  // トップレベルの null は undefined と同じ「省略」として扱い、?? による既定値化と揃える
  IsDev.assert(params.fontWithoutSize == null || (typeof params.fontWithoutSize === "string" && !!params.fontWithoutSize.trim()), "dev: fontWithoutSize must be a non-empty string");
  IsDev.assert(params.useMaxWidth == null || typeof params.useMaxWidth === "boolean", "dev: useMaxWidth must be a boolean");
  IsDev.assert(params.trimOutermostPixels == null || typeof params.trimOutermostPixels === "boolean", "dev: trimOutermostPixels must be a boolean");
};

const checkReserved = (properties, reserved, label) => {
  for (const [key] of safeEntries(properties, label)) {
    IsDev.assert(!reserved.has(key), `dev: ${label}.${key} is managed by the renderer`);
  }
};

export const makeStyle = (params = {}) => {
  IsDev.assert(isPlainObject(params), "dev: style params must be a plain object");
  devCheckStyleParams(params);

  const merged = {};
  for (const key of STYLE_KEYS) {
    merged[key] = params[key] ?? defaultStyle[key];
  }
  merged.properties = mergeProperties(defaultStyle.properties, params.properties, "properties");
  merged.fillProperties = mergeProperties({}, params.fillProperties, "fillProperties");
  merged.strokeProperties = mergeProperties({}, params.strokeProperties, "strokeProperties");

  IsDev.assert(typeof merged.fontWithoutSize !== "string" || !FONT_SIZE_TOKEN.test(merged.fontWithoutSize.replaceAll("{size}", "")), "dev: fontWithoutSize must not contain a font size; use {size}");
  IsDev.assert(typeof merged.fontWithoutSize !== "string" || (merged.fontWithoutSize.match(/\{size\}/g) ?? []).length <= 1, "dev: fontWithoutSize must contain at most one {size}");

  checkReserved(merged.properties, PROPERTY_RESERVED_KEYS, "properties");
  checkReserved(merged.fillProperties, SUB_PROPERTY_RESERVED_KEYS, "fillProperties");
  checkReserved(merged.strokeProperties, SUB_PROPERTY_RESERVED_KEYS, "strokeProperties");
  IsDev.assert(merged.properties.textAlign === undefined || TEXT_ALIGNS.has(merged.properties.textAlign), "dev: properties.textAlign must be left, center, or right");
  IsDev.assert(VALIGNS.has(merged.valign), "dev: valign must be top, middle, or bottom");
  IsDev.assert(DRAW_MODES.has(merged.drawMode), "dev: drawMode must be both, fill, or stroke");
  for (const key of RATIO_KEYS) {
    IsDev.assert(Number.isFinite(merged[key]), `dev: ${key} must be a finite number`);
  }
  IsDev.assert(merged.lineWidthRatio >= 0, "dev: lineWidthRatio must be >= 0");
  IsDev.assert(merged.shadowBlurRatio >= 0, "dev: shadowBlurRatio must be >= 0");

  const style = Object.freeze({ ...merged, padding: normalizePadding(merged.padding) });
  styleRegistry.add(style);
  return style;
};

// renderText() で style が省略された時の固定キー。registry 登録と freeze は makeStyle() に任せる
export const fallbackStyle = makeStyle();

export const isStyle = (value) => styleRegistry.has(value);

// padding の割合を最終キャンバス高さ基準の px へ変換する
export const paddingPxAt = (padding, height) => ({
  left: padding.left * height,
  top: padding.top * height,
  right: padding.right * height,
  bottom: padding.bottom * height,
});
