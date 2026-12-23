// Draw the pictures again, in Chrome: `bun run site:build && bun scripts/images.ts`. They are the
// link preview of the demo, and the logo, the two books, the ladder and the chart in the README.
import { chromium, type Browser } from "playwright-core";
import { serveSite } from "./serve.js";

const root = `${import.meta.dir}/..`;
const style = await Bun.file(`${root}/site/site.css`).text();
const embed = (type: string, data: ArrayBuffer | Buffer) =>
  `data:image/${type};base64,${Buffer.from(new Uint8Array(data)).toString("base64")}`;

const logo = embed("svg+xml", await Bun.file(`${root}/.github/assets/logo.svg`).arrayBuffer());

/** Without a background, so it fits a light and a dark page. */
async function drawLogo(browser: Browser) {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
  await page.setContent(`<!doctype html>
    <style>body { margin: 0 } img { display: block }</style>
    <img width="512" height="512" src="${logo}" />`);
  await page.screenshot({ path: `${root}/.github/assets/logo.png`, omitBackground: true });
}

async function drawPreview(browser: Browser) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html>
    <meta charset="utf-8" />
    <style>
      ${style}
      body { padding-top: 104px; text-align: center; }
      .wordmark {
        justify-content: center;
        gap: 0.25em;
        font-size: 132px;
        line-height: 1.1;
      }
      p { margin-top: 24px; color: var(--muted); font-size: 44px; line-height: 1.2; }
      .outline { position: absolute; inset: auto 0 0; width: 100%; }
      .outline path { fill: currentColor; fill-opacity: 0.14; stroke: currentColor; stroke-width: 8; }
    </style>
    <div class="wordmark"><img width="150" height="150" src="${logo}" />depthbook</div>
    <p>Order books that go blank when an update is lost</p>
    <svg class="outline" viewBox="0 0 1200 270">
      <path style="color: var(--db-bid)"
        d="M-8 280V16H74V49H112V60H181V113H249V126H281V145H366V198H436V212H470V226H527V253H574V280" />
      <path style="color: var(--db-ask)"
        d="M1208 280V8H1147V31H1114V84H1032V93H999V112H924V152H882V163H800V203H765V220H685V247H636V280" />
    </svg>`);
  await page.screenshot({ path: `${root}/site/og.png` });
}

/** The same book before and after it loses an update. */
async function drawBooks(browser: Browser, url: string, colorScheme: "light" | "dark") {
  const page = await browser.newPage({ colorScheme, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.addStyleTag({
    content: `.demo { grid-template-columns: 480px } .controls, .code, .selected { display: none }
      .db-ladder { grid-template-columns: 1fr 1fr }`,
  });
  const drop = page.locator(".controls button");
  const book = page.locator(".demo section").first();
  await page.waitForTimeout(3000);
  const complete = await book.screenshot();
  await drop.dispatchEvent("click");
  await page.locator(".empty").waitFor();
  const incomplete = await book.screenshot();

  await page.setContent(`<!doctype html>
    <style>
      ${style}
      body { width: max-content; display: flex; gap: 40px; padding: 12px 28px 28px; }
      img { display: block; width: 480px; }
    </style>
    <img src="${embed("png", complete)}" /><img src="${embed("png", incomplete)}" />`);
  const suffix = colorScheme === "dark" ? "-dark" : "";
  await page.locator("body").screenshot({
    path: `${root}/.github/assets/market-depth${suffix}.png`,
  });
}

/** A stacked ladder and a chart, each with the pointer on one of its prices. */
async function drawParts(browser: Browser, url: string, colorScheme: "light" | "dark") {
  const page = await browser.newPage({ colorScheme, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.addStyleTag({
    content: `.demo { grid-template-columns: 432px }
      .db-ladder, .db-chart { box-sizing: content-box; background: var(--paper) }
      .db-ladder { padding: 4px 24px 20px }
      .db-chart { padding: 16px 24px }`,
  });
  const suffix = colorScheme === "dark" ? "-dark" : "";
  const chart = page.locator(".db-chart").first();
  await page
    .locator(".db-plot")
    .first()
    .hover({ position: { x: 330, y: 70 } });
  await chart.screenshot({ path: `${root}/.github/assets/chart${suffix}.png` });
  await page.getByLabel("Layout").selectOption("Stacked");
  await page.locator(".db-row[data-side=bid]").nth(2).hover();
  await page
    .locator(".db-ladder")
    .first()
    .screenshot({
      path: `${root}/.github/assets/ladder${suffix}.png`,
    });
}

const site = serveSite();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await Promise.all([
    drawLogo(browser),
    drawPreview(browser),
    drawBooks(browser, site.url, "light"),
    drawBooks(browser, site.url, "dark"),
    drawParts(browser, site.url, "light"),
    drawParts(browser, site.url, "dark"),
  ]);
} finally {
  await browser.close();
  await site.stop();
}
