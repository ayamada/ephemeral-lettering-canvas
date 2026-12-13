// playwright 実機での renderText() スループット計測(手動実行用)。
//
// - npm test / test:browser には含めない。最適化の前後比較用に手動で実行する
// - 計測は browser 側の performance.now() で行い、結果だけを標準出力へ出す
// - 実行: npm run benchmark (初回は npm run install:browsers が必要)
import { openTestPage } from "./browser-harness.mjs";

const { page, close } = await openTestPage({ path: "/tests/fixtures/page.html" });

try {
  const results = await page.evaluate(() => {
    const measure = (label, fn) => {
      fn(); // warmup
      const started = performance.now();
      const count = fn();
      const elapsed = performance.now() - started;
      return { label, count, ms: Math.round(elapsed * 10) / 10, perOp: Math.round((elapsed / count) * 1000) / 1000 };
    };
    const renderer = e2e.createRenderer({ examCharacter: "H" });
    const style = e2e.makeStyle({ fontWithoutSize: "sans-serif" });
    const canvas = new OffscreenCanvas(2, 2);
    return [
      measure("cached style, explicit canvas", () => {
        for (let i = 0; i < 500; i += 1) { renderer.renderText("Hello", style, { canvas, fontResolution: 64 }) }
        return 500;
      }),
      measure("omitted style, ephemeral canvas", () => {
        for (let i = 0; i < 500; i += 1) { renderer.renderText("Hello", undefined, { fontResolution: 64 }) }
        return 500;
      }),
      measure("fresh style each time (metrics uncached)", () => {
        for (let i = 0; i < 200; i += 1) {
          renderer.renderText("Hello", e2e.makeStyle({ fontWithoutSize: "sans-serif" }), { canvas, fontResolution: 64 });
        }
        return 200;
      }),
    ];
  });
  for (const result of results) {
    console.log(`${result.label}: ${result.count} ops / ${result.ms} ms (${result.perOp} ms/op)`);
  }
} finally {
  await close();
}
