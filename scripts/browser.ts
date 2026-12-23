// Open the built demo page in Chrome: `bun run site:test`. With --live it uses the real exchanges
// instead of a network that is cut off.
import { chromium, type Browser, type Page } from "playwright-core";
import { serveSite } from "./serve.js";
import { rendersMatch, type StressSample } from "./stress.js";

const isLive = Bun.argv.includes("--live");
const site = serveSite();
const errors: string[] = [];

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function openPage(browser: Browser, options: Parameters<Browser["newPage"]>[0] = {}) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(isLive ? 15000 : 5000);
  page.on("pageerror", (error) => errors.push(error.message));
  if (!isLive) {
    await page.route(/^https:/, (route) => route.abort());
    // Every exchange stays silent, except that OKX refuses.
    await page.routeWebSocket(/^wss:/, (socket) => {
      socket.onMessage(() => {
        if (!socket.url().includes("okx")) return;
        socket.send(`{"event":"error","code":"60018","msg":"NOPE-USDT doesn't exist"}`);
      });
    });
  }
  return page;
}

const status = (page: Page, text: RegExp) => page.locator(".status").filter({ hasText: text });

function cells(page: Page) {
  return page
    .locator(".db-row")
    .evaluateAll((rows) =>
      rows.map((row) =>
        Array.from(row.querySelectorAll("[role=cell]"), (cell) => cell.textContent ?? ""),
      ),
    );
}

/** Lose an update, then watch the prices go and come back. */
async function recover(page: Page) {
  await page.getByRole("button", { name: "Drop an update" }).click();
  await status(page, /does not follow \d+\.$|Checksum mismatch after update \d+\.$/).waitFor();
  // The status is there at once, and the rows are gone before the browser paints it.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  check((await cells(page)).length === 0, "A book that misses an update still shows prices");
  await status(page, /^In sync\s*In sync again after [\d.]+ s\. [\d,]+ updates since/).waitFor();
  await page.locator(".db-row").first().waitFor();
}

async function checkMarket(page: Page) {
  await status(page, /^In sync\s*[\d,]+ updates so far, none missing\.$/).waitFor();
  await page.getByLabel("Grouping").selectOption("5");
  await recover(page);
  const rows = await cells(page);
  const isGrouped = rows.every(([price]) => Number(price) % 5 === 0);
  check(isGrouped, "The prices are not grouped");
  for (const column of [0, 1, 2]) {
    const places = new Set(rows.map((row) => row[column]!.split(".")[1]?.length));
    check(places.size === 1, `The decimals of column ${column} do not line up`);
  }

  const code = page.locator("pre").last();
  check((await code.innerText()).includes('grouping: "5"'), "The code ignores the grouping");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy" }).click();
  await page.getByRole("button", { name: "Copied" }).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check(copied === (await code.textContent()), "Copy gives other code than the page shows");
}

async function checkLayout(page: Page) {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await page.waitForFunction(() => {
      const canvas = document.querySelector("canvas")!;
      return canvas.width === Math.round(canvas.clientWidth * devicePixelRatio);
    });
    const needed = await page.evaluate(() => document.documentElement.scrollWidth);
    check(needed <= width, `The page needs ${needed} px in a window of ${width} px`);
    const code = page.locator("pre").last();
    const isScrolling = await code.evaluate((pre) => pre.scrollWidth > pre.clientWidth);
    check(isScrolling === width < 400, `Unexpected width of the code in ${width} px`);
  }
  // A flex container shrinks its children to their content, here to the column titles.
  const ladder = page.locator(".db-ladder").first();
  const ladderWidth = await ladder.evaluate((element) => {
    const box = document.createElement("div");
    box.style.cssText = "display: flex; width: 600px";
    box.append(element.cloneNode(true));
    document.body.append(box);
    const { width } = box.firstElementChild!.getBoundingClientRect();
    box.remove();
    return width;
  });
  check(ladderWidth === 600, `The ladder is ${ladderWidth} px wide in 600 px of flex`);
}

async function checkRefusal(page: Page) {
  await page.getByLabel("Exchange").selectOption("OKX");
  const symbol = page.getByLabel("Symbol");
  check((await symbol.inputValue()) === "BTC-USDT", "OKX does not start with one of its markets");
  await symbol.fill("nope-usdt");
  await symbol.press("Enter");
  await status(page, /^Stopped\s*60018 NOPE-USDT doesn't exist\.$/).waitFor();
  await page.getByText("Choose another market.").waitFor();
  const code = await page.locator("pre").last().innerText();
  check(code.includes(`symbol: "NOPE-USDT"`), "The code shows another symbol");

  await page.getByLabel("Exchange").selectOption("Bybit");
  const drop = page.getByRole("button", { name: "Drop an update" });
  check(await drop.isDisabled(), "Bybit could not notice a lost update");
  await page.getByLabel("Exchange").selectOption("Simulated");
  await status(page, /^In sync/).waitFor();
}

async function checkStress(page: Page) {
  await page.getByRole("button", { name: "Measure" }).click();
  const rows = page.locator("tbody tr");
  await rows.first().waitFor({ timeout: 15000 });
  const [perFrame, perUpdate] = await rows.evaluateAll((elements) =>
    elements.map((row): StressSample => {
      const [updates = 0, renders = 0, frames = 0] = Array.from(
        row.querySelectorAll("td"),
        (cell) => Number(cell.textContent.replaceAll(",", "")),
      );
      return { updates, renders, frames };
    }),
  );
  console.log("One render per frame", perFrame);
  console.log("One render per update", perUpdate);
  check(rendersMatch("frame", perFrame!), "The renders do not follow the frames");
  check(rendersMatch("update", perUpdate!), "The renders do not follow the updates");
}

/** Somebody who only looks sees one update get lost, unless they asked for less motion. */
async function checkVisitor(browser: Browser, reducedMotion: "reduce" | "no-preference") {
  const page = await openPage(browser, { reducedMotion });
  await page.clock.install();
  await page.goto(site.url);
  await status(page, /^In sync/).waitFor();
  await page.clock.runFor(8000);
  await status(page, reducedMotion === "reduce" ? /so far/ : /In sync again/).waitFor();
  await page.close();
}

async function checkExchanges(page: Page) {
  for (const name of ["Binance", "OKX", "Coinbase", "Kraken", "Bybit"]) {
    try {
      await page.getByLabel("Exchange").selectOption(name);
      await status(page, /^In sync\s*[\d,]+ updates so far/).waitFor();
      if (name !== "Bybit") await recover(page);
      console.log(name, (await cells(page))[0]?.join(" "));
    } catch (error) {
      errors.push(`${name}: ${await page.locator(".status").innerText()}\n${String(error)}`);
    }
  }
}

try {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const viewport = { width: 390, height: 844 };
    const page = await openPage(browser, { viewport, deviceScaleFactor: 2 });
    await page.goto(site.url);
    if (isLive) await checkExchanges(page);
    else {
      await Promise.all([
        checkMarket(page)
          .then(() => checkLayout(page))
          .then(() => checkRefusal(page)),
        checkVisitor(browser, "no-preference"),
        checkVisitor(browser, "reduce"),
      ]);
      // This one counts frames, so it runs alone.
      await checkStress(page);
    }
    check(!errors.length, errors.join("\n"));
  } finally {
    await browser.close();
  }
} finally {
  await site.stop();
}
