# @tir.jp/ephemeral-lettering-canvas

文字列を Canvas 2D で描画し、**canvas そのもの**を返す小さなライブラリです。WebGL / WebGPU には依存しません。

- 公開 API は `createRenderer()` / `makeStyle()` / `waitForFonts()` の 3 関数だけ
- 描画先は `OffscreenCanvas` を優先し、無ければ `HTMLCanvasElement`
- モジュール読み込み時に DOM へ触らない(worker / Node.js から import できる)
- 出力 canvas は省略時 renderer 単位で 1 個を使い回す。保持したい時は明示 canvas を渡す
- 縦位置補正用の `examCanvas` は出力 canvas とは別に 1 個だけ保持する
- 暗黙の利用前提は **CJK 向け**

## インストール

```bash
npm install @tir.jp/ephemeral-lettering-canvas
```

## 使い方

```js
import {
    createRenderer,
    makeStyle,
    waitForFonts,
} from "@tir.jp/ephemeral-lettering-canvas";

await waitForFonts();

const renderer = createRenderer();
const style = makeStyle({ fontWithoutSize: "bold {size} sans-serif" });

// 省略時: renderer 内で 1 個だけ作った canvas を使い回し、それを返す
const ephemeralCanvas = renderer.renderText("こんにちは", style, { fontResolution: 64 });

// 明示時: 渡した canvas を偶数寸法へリサイズして描画し、同じオブジェクトを返す
const ownCanvas = renderer.renderText("Hello", style, {
    canvas: new OffscreenCanvas(2, 2),
    fontResolution: 64,
});

// 最短: 組み込みのstyleとデフォルトのオプションを使用し、使い回し canvas で返す
const ephemeralCanvas2 = renderer.renderText("さようなら");
// ephemeralCanvas === ephemeralCanvas2
```

`ephemeralCanvas` は **同じ renderer の次の `renderText()` まで**有効です。
(すぐにglコンテキスト等にアップロードして捨てるような用途を想定しています。)
内容を保持したい場合は `options.canvas` に個別の canvas を渡してください。
明示 canvas も呼び出し毎に寸法と内容が上書きされます。

## 公開 API

### `createRenderer(options?)`

| オプション | 既定値 | 説明 |
| --- | --- | --- |
| `examCharacter` | `"鷹"` | 縦位置補正に使う単一の非空白グリフ。CJK 向けの既定 |
| `fallbackCanvasHeight` | `62` | `fontResolution` 省略時の設計高さ px(偶数へ正規化)。`62 = 64 - 2` は上下左右 1px の padding 付きで texture atlas へ入れやすいサイズ |

戻り値は `{ renderText, clearMetricsCache }` です。
フォントは最初の `renderText()` 前に読み込ませ、後からフォントが変わった場合は `clearMetricsCache()` を呼んでください(style 単位のメトリクス cache を捨てます)。

### `renderer.renderText(text, style?, options?) -> canvas`

**結果オブジェクトではなく canvas を直接返します。** `options` の許可キーは次の 3 個だけです。

| オプション | 既定値 | 説明 |
| --- | --- | --- |
| `canvas` | 省略時は renderer 内部の 1 個 | 描画対象。渡すとその canvas をリサイズ・クリアして返す |
| `fontResolution` | `fallbackCanvasHeight` | 設計時のキャンバス高さ px(偶数へ正規化)。`sizeLimit` 縮小が無ければ最終高さと一致 |
| `sizeLimit` | `2046` | 1 辺の上限 px(**偶数かつ 2 以上の整数**)。`2046 = 2048 - 2` は padding 1px 付きで texture atlas へ入れやすいサイズ。超える場合は幅・高さに同じ縮小率を掛ける |

幅・高さは常に偶数です。`canvas` を省略した場合、renderer は出力用 canvas を 1 個だけ遅延生成して使い回します。どちらの場合も計測用 `examCanvas` は別に 1 個だけ生成され、`measureMetrics()` で使い回されます。

`style` を省略、または `undefined` を渡すと、`makeStyle()` と同じ既定値を持つ固定 `fallbackStyle` を適用します。
`options` は第三引数のままなので、`renderText(text, undefined, { fontResolution: 64 })` のように渡してください。
`null` も含め、`makeStyle()` 由来でないオブジェクトは dev で拒否されます。prod では入力検証を行わないため、通常は固定値の `style` / `options` を渡す前提です。外部入力など動的な値を渡す場合は呼び出し元で検証してください。なお `createRenderer()` / `makeStyle()` / `renderText()` の各オプションにおけるトップレベルの `null` は省略(既定値)とみなされ、`properties` 等ネスト側の `undefined` は既定値を維持します。
`style` は可能な限り使い回すようにしてください(内部でメトリクス情報のキャッシュ判定に用いられます)。

### `makeStyle(params?)`

`params` は既定値へ merge され、freeze 済みの style を返します。描画側が管理する予約キーと未知キーは dev で拒否されます。`__proto__` / `constructor` / `prototype` は prod でも拒否されます。`CanvasGradient` 等非 plain オブジェクトは参照のまま保持します。

| キー | 既定値 | 説明 |
| --- | --- | --- |
| `fontWithoutSize` | `"serif"` | CSS font のサイズ以外。`{size}` で `NNpx` を埋める。サイズトークンは禁止 |
| `properties` | 下記 | 2D context へ代入する共通プロパティ |
| `fillProperties` | `{}` | fill の時だけ上書き |
| `strokeProperties` | `{}` | stroke の時だけ上書き |
| `padding` | `2 / 16` | 最終高さに対する割合。数値か `{ left, top, right, bottom }` |
| `useMaxWidth` | `true` | 内側幅を `fillText` / `strokeText` の maxWidth に渡す |
| `trimOutermostPixels` | `false` | 外周 1px をクリアする |
| `valign` | `"middle"` | `"top"` / `"middle"` / `"bottom"` |
| `drawMode` | `"both"` | `"both"` / `"fill"` / `"stroke"` |
| `lineWidthRatio` | `2 / 16` | `lineWidth = ratio * fontSize` |
| `shadowOffsetXRatio` | `3 / 32` | `shadowOffsetX = ratio * fontSize` |
| `shadowOffsetYRatio` | `3 / 32` | `shadowOffsetY = ratio * fontSize` |
| `shadowBlurRatio` | `1 / 32` | `shadowBlur = ratio * fontSize` |
| `offsetXRatio` | `0` | 横方向の微調整(× `fontSize`) |
| `offsetYRatio` | `-1 / 32` | 縦方向の微調整(× `fontSize`) |

`properties` の既定値は `textAlign: "center"` / `fillStyle: "rgb(255 255 255 / 1)"` / `strokeStyle: "rgb(0 0 0 / 0.2)"` / `miterLimit: 2` / `shadowColor: "rgb(0 0 0 / 0.8)"` です。`font` / `textBaseline` / `valign`、および mode 側の `textAlign` は予約です。`properties` 等には標準の `CanvasRenderingContext2D` プロパティだけを指定してください(非標準のキーは context 上に残る場合があります)。

不正な CSS font は Canvas 2D が代入を黙って無視する為、`ctx.font` を読み戻して例外にします。

### `waitForFonts(fonts?)`

`document.fonts` / worker の `self.fonts` の `ready` を待ちます。`fonts.status === "loaded"` の場合は待たずに返ります(Chromium worker で `ready` が解決しない事への回避策)。フォントが無い環境では何もしません。

## 制約

- 複数行は非対応です。改行は空白として扱われます。
- `renderText()` は呼び出したスレッドで同期的に Canvas 2D へ描画します。
- `sizeLimit` は偶数整数のみです。奇数を渡すと例外になります。
- 既定の `examCharacter` は `"鷹"` 、 CJK 向けです。実機テストでは `createRenderer({ examCharacter: "H" })` で差し替えてフォント依存を避けています。
- `style` を省略して `options` を渡す場合は第 2 引数に `undefined` を置いてください。`renderText(text, options)` 形式はサポートしません。
- ビルド無し。`src/` をそのまま配布し、`dist/` は作りません。

## リポジトリ / バグ報告

- 公開リポジトリ: <https://github.com/ayamada/ephemeral-lettering-canvas>
- Issues: <https://github.com/ayamada/ephemeral-lettering-canvas/issues>

## テスト

- テスト実行には Node.js `^20.19 || >=22.12` が必要です(`rolldown` の native binding の制約。`dependencies` の実行時要件ではありません)。
- 実機テストは Chromium のみで検証しています。

```bash
npm test
npm run lint
npm run install:browsers # 初回のみ
npm run test:browser
npm run test:coverage # カバレッジ表示(任意)
npm run benchmark # 描画スループット計測(任意、手動)
npm pack --dry-run
```

## ライセンス

Zlib
