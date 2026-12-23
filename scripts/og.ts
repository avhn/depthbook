import { chromium } from "playwright-core";

// Regenerate the checked-in social preview with `bun scripts/og.ts` and local Chrome.
const site = `${import.meta.dir}/../site`;
const logo = Buffer.from(await Bun.file(`${site}/../.github/assets/logo.svg`).arrayBuffer());
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html>
    <meta charset="utf-8" />
    <style>
      ${await Bun.file(`${site}/site.css`).text()}
      body { padding-top: 104px; text-align: center; }
      .wordmark::before { display: none; }
      .wordmark {
        justify-content: center;
        gap: 0.25em;
        font-size: 132px;
        line-height: 1.1;
        letter-spacing: -0.02em;
      }
      p { margin-top: 24px; font-size: 44px; }
      .depth { position: absolute; inset: auto 0 0; width: 100%; }
      .depth path { fill: currentColor; fill-opacity: 0.14; stroke: currentColor; stroke-width: 8; }
    </style>
    <div class="wordmark">
      <img width="150" height="150" src="data:image/svg+xml;base64,${logo.toString("base64")}" />
      depthbook
    </div>
    <p>A realtime order book for TypeScript and React.</p>
    <svg class="depth" viewBox="0 0 1200 270">
      <path style="color: var(--db-bid)"
        d="M-8 280V16H74V49H112V60H181V113H249V126H281V145H366V198H436V212H470V226H527V253H574V280" />
      <path style="color: var(--db-ask)"
        d="M1208 280V8H1147V31H1114V84H1032V93H999V112H924V152H882V163H800V203H765V220H685V247H636V280" />
    </svg>`);
  await page.screenshot({ path: `${site}/og.png` });
} finally {
  await browser.close();
}
