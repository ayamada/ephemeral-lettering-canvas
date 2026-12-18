# CHANGELOG

## 1.0.2 (2026-12-18)

- メトリクス計測用 canvas(`examCanvas`)の 2D context へ `willReadFrequently: true` を付けるよう変更した。`examCanvas` は renderer 毎に使い回され、異なる `style` を使うたびに `getImageData` による読み戻しが 1 回ずつ増える為、属性なしでは 2 回目以降で Chromium が `Canvas2D: Multiple readback operations using getImageData are faster with the willReadFrequently attribute set to true` の警告を出す問題を修正した。描画用 canvas は `getImageData` で読み戻さない為、属性は付けていない(CPU-backed 化の無駄を避ける)。公開 API は不変。

## 1.0.1 (2026-12-13)

- dependencies のバージョン上げ。`@tir.jp/is-dev` v2 の `assertOnlyValidParams2` へ移行し、詳細な入力検証を prod 側の例外検査から裸の `IsDev.assert()`(dev 専用)へ寄せた。prod でも残るのは危険キー拒否、`getContext` / `ctx.font` 読み戻し / `measureText()` 有限性、`fontResolution` / `sizeLimit` の有限・偶数チェックのみ。公開 API は不変。
- テスト用 bundler を `rolldown` へ移行した(`tests/is-dev.test.mjs` / `tests/browser-harness.mjs`)。prod bundle の DCE 確認は rolldown の 1 パスで足りる為、2 パス目の `transform()` と文字列 assertion のスキップを削除した。公開 API の変更は無い。
- リリース前リファクタリング。循環参照の明示エラー化、`determineX` の継承参照対策、`setFont` 読み戻し判定の sentinel 化、ink 無し metrics を cache しない処理、`OffscreenCanvas` コンストラクタ例外時の `document` フォールバック、トップレベル `null` の省略扱いとネスト側 `undefined` の既定値維持、plain 判定と未知キー検査の共通化、metrics 取得の resize 前倒し、`resetContext()` への `fillStyle` / `strokeStyle` / `imageSmoothingQuality` 追加。あわせて unit テストを拡充し、benchmark と coverage 計測を追加した。公開 API は不変(端の挙動のみ)。

## 1.0.0 (2026-11-26)

- 初回リリース。version を `1.0.0` へ確定し、`package.json` へ公開リポジトリ / homepage / Issues のメタデータを追加。README のステータスをリリース済みへ更新。
- `@tir.jp/lettering-texture` パッケージの `Lettering` 相当を最小 API で移植。
    - `TextTexture` / 参照カウント / `waitUntilReady` / host 契約は非移植。
    - 公開面を `createRenderer()` / `makeStyle()` / `waitForFonts()` の名前付き export へ整理。
    - `renderText()` は結果オブジェクトではなく canvas を直接返すよう変更。
    - `renderText(text, style, { canvas?, fontResolution?, sizeLimit? })` に明示 canvas を追加。省略時は renderer 単位の出力 canvas を 1 個使い回し、計測用 `examCanvas` は常に別に 1 個保持。
    - 既定 `examCharacter` は CJK 向けの `"鷹"` を維持。実機テストでは `"H"` を明示して差し替え。
    - 独自 `src/assert.mjs` を廃し、`@tir.jp/is-dev` の dev 専用検証と prod 必須ガードへ分離。
    - `esbuild@0.28.2` を devDependency に追加。実機テストの bundle と prod DCE 確認に利用。
    - `tests/package.test.mjs` / `tests/docs.test.mjs` は過剰な為移植しない。
    - unit / playwright 実機テストを新 API と canvas 使い回し契約へ合わせて移植。
- `renderText()` の第 2 引数 `style` を省略可能にした。省略 / `undefined` 時は `src/lettering-style.mjs` の固定 `fallbackStyle`(`makeStyle()` 由来)を適用し、metrics cache のキーを安定化。
- unit / browser / prod DCE に style 省略のテストを追加し、README / FOR_AGENTS を更新。
