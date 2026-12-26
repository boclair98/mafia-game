/** Pair fresh-context landing loads against two loopback static exports. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const dir = path.join(tmpdir(), "midnight-play", "paint");
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ args: ["--mute-audio"] });
const samples = [];
try {
  for (const width of [1440, 390]) {
    for (let pair = 0; pair < 4; pair++) {
      for (const port of pair % 2 ? [3125, 3124] : [3124, 3125]) {
        const context = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          serviceWorkers: "block", reducedMotion: "reduce",
        });
        const page = await context.newPage();
        const label = port === 3124 ? "before" : "after";
        let sockets = 0;
        page.on("websocket", () => sockets++);
        await page.goto("http://127.0.0.1:" + port);
        await page.getByRole("button", { name: /첫 사건 시작/ }).first().waitFor();
        await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length);
        const row = await page.evaluate(async () => {
          await document.fonts.ready;
          const files = performance.getEntriesByType("resource");
          const bytes = regex => files.filter(r => regex.test(r.name))
            .reduce((sum, r) => sum + r.transferSize, 0);
          return {
            fcp: performance.getEntriesByName("first-contentful-paint")[0].startTime,
            images: bytes(/\.webp/), fonts: bytes(/\.woff2/), css: bytes(/\.css/), js: bytes(/\.js/),
            pretendard: document.fonts.check('15px "Pretendard"'),
            running: document.getAnimations().filter(a => a.playState === "running").length,
            overflow: document.documentElement.scrollWidth - innerWidth,
          };
        });
        const sample = { label, pair, width, sockets, ...row };
        console.log(sample);
        samples.push(sample);
        if (!pair) await page.screenshot({ path: path.join(dir, label + width + ".jpg"), quality: 85 });
        await context.close();
      }
    }
  }
  await writeFile(path.join(dir, "samples.json"), JSON.stringify(samples, null, 2));
  assert(samples.every(row => row.pretendard && !row.sockets && row.fcp > 0));
} finally {
  await browser.close();
}
