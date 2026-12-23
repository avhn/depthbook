// Open the built demo page in Chrome: `bun run site:test`. With --live it uses the real exchanges
// instead of a network that is cut off.
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { DepthChart, type DepthChartProps } from "depthbook/react";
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
        Array.from(row.querySelectorAll("span:not(.db-bar)"), (cell) => cell.textContent ?? ""),
      ),
    );
}

/** Lose an update, then watch the prices go and come back. */
async function recover(page: Page, keepsFocus = false) {
  const button = page.getByRole("button", { name: "Drop an update" });
  await (keepsFocus ? button.dispatchEvent("click") : button.click());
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

/** Open every document from the list at its side, on a phone and on a large screen. */
async function checkDocuments(browser: Browser) {
  const page = await openPage(browser);
  // Other systems have wider letters.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "body, code { letter-spacing: 0.1em }";
      document.head.append(style);
    });
  });
  await page.goto(site.url);
  await page.getByRole("link", { name: "Guide" }).click();
  const list = page.getByRole("navigation", { name: "Documentation" }).getByRole("link");
  const names = await list.allInnerTexts();
  check(names.length === 7, `The documentation lists ${names.join(", ")}`);
  for (const name of names) {
    await list.getByText(name, { exact: true }).click();
    await page.getByRole("heading", { level: 1, name }).waitFor();
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      const needed = await page.evaluate(() => document.documentElement.scrollWidth);
      check(needed <= width, `${name} needs ${needed} px in a window of ${width} px`);
      const isFolded = await page.locator("summary").isVisible();
      check(isFolded === width < 800, `${name} has the wrong contents in ${width} px`);
    }
  }
  await page.close();
}

/** The prices that somebody sees in a list, from its top to its bottom. */
function visiblePrices(list: Locator) {
  return list.evaluate((element) => {
    const { left, top, height } = element.getBoundingClientRect();
    return Array.from({ length: Math.floor(height / 24) }, (_, index) => {
      const row = document.elementFromPoint(left + 40, top + 24 * index + 12);
      return Number(row?.closest<HTMLElement>("[data-price]")?.dataset.price);
    });
  });
}

/** Press prices while the market moves, and scroll. Time stands still unless a check needs it. */
async function checkLadder(browser: Browser) {
  const viewport = { width: 390, height: 1100 };
  const page = await openPage(browser, { viewport, hasTouch: true, reducedMotion: "reduce" });
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.goto(site.url);
  // The clock runs until it is told to stop, at a time that has to lie ahead.
  await page.clock.pauseAt(start + 10_000);
  await page.clock.runFor(100);
  await page.evaluate(() => {
    document.addEventListener(
      "pointerdown",
      ({ target }) => {
        const row = (target as Element).closest<HTMLElement>("[data-price]");
        document.body.dataset.pressed = row?.dataset.price ?? "nothing";
      },
      true,
    );
  });
  const devtools = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    devtools.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  const selected = page.locator("output");

  for (const layout of ["Columns", "Stacked"]) {
    await page.getByLabel("Layout").selectOption(layout);
    for (const side of ["Bids", "Asks"]) {
      const where = `${side} in ${layout}`;
      const list = page.getByRole("listbox", { name: side });
      await list.scrollIntoViewIfNeeded();
      // In the second layout, the list was scrolled when it moved to its new place.
      const atFirst = await visiblePrices(list);
      check(!atFirst.some(Number.isNaN), `${where}: some rows are missing at first`);
      const box = (await list.boundingBox())!;
      const [x, y] = [box.x + 40, box.y + box.height / 2];
      const pressed = () => page.evaluate(() => document.body.dataset.pressed);
      const under = async () => {
        const prices = await visiblePrices(list);
        return prices[Math.floor(prices.length / 2)];
      };
      const moveMarket = async () => {
        const price = Number(await pressed());
        while ((await under()) === price) await page.clock.runFor(100);
      };
      const expectSelected = async (how: string) => {
        const text = await selected.innerText();
        const start = `Selected: ${side === "Bids" ? "bid" : "ask"} at ${await pressed()}, size `;
        check(text.startsWith(start), `${where}, ${how}: "${text}" instead of "${start}"`);
      };

      await page.mouse.move(x, y);
      await page.mouse.down();
      await moveMarket();
      await page.mouse.up();
      await expectSelected("mouse");

      await touch("touchStart", x, y);
      await moveMarket();
      await touch("touchEnd");
      await page.waitForFunction(
        () =>
          document.querySelector("output")!.textContent.includes(document.body.dataset.pressed!),
        null,
        { polling: 20 },
      );
      await expectSelected("finger");

      // A finger that scrolls selects nothing, and rows fill the list wherever it stops.
      const before = await selected.innerText();
      const isUpward = layout === "Stacked" && side === "Asks";
      const direction = isUpward ? 1 : -1;
      const distance = () => list.evaluate(({ scrollTop }) => Math.abs(scrollTop));
      // Chrome goes on scrolling after the finger or the wheel has stopped.
      const scroll = async (gesture: () => Promise<void>) => {
        await list.evaluate((element) => {
          delete document.body.dataset.scrolled;
          const end = () => (document.body.dataset.scrolled = "yes");
          element.addEventListener("scrollend", end, { once: true });
        });
        await gesture();
        await page.waitForFunction(() => document.body.dataset.scrolled, null, { polling: 20 });
      };
      await scroll(async () => {
        await touch("touchStart", x, y);
        for (const step of [20, 40, 60, 80]) await touch("touchMove", x, y + step * direction);
        await touch("touchEnd");
      });
      check((await distance()) > 40, `${where}: a finger scrolled only ${await distance()} px`);
      check((await selected.innerText()) === before, `${where}: scrolling has selected a price`);

      // A fast finger gets to the end of the list, where a wheel has nothing left to scroll.
      await scroll(() => list.evaluate((element) => element.scrollTo(0, 0)));
      await page.mouse.move(x, y);
      await scroll(() => page.mouse.wheel(0, 300 * -direction));
      check((await distance()) === 300, `${where}: the wheel scrolled ${await distance()} px`);
      const prices = await visiblePrices(list);
      const step = layout === "Columns" && side === "Asks" ? 1 : -1;
      const isWhole = prices.every((price, index) => price === prices[0]! + step * index);
      check(isWhole, `${where}: after scrolling the rows are ${prices.join(" ")}`);

      // The keyboard moves the way it looks, and the list follows.
      await list.focus();
      await page.keyboard.press(isUpward ? "End" : "Home");
      check((await distance()) === 0, `${where}: the best price is not in view`);
      await page.keyboard.press(isUpward ? "ArrowUp" : "ArrowDown");
      const best = await visiblePrices(list);
      const second = isUpward ? best.at(-2) : best[1];
      await page.keyboard.press("Enter");
      const text = await selected.innerText();
      check(text.includes(` at ${second!.toFixed(2)},`), `${where}: Enter gave "${text}"`);
      await page.keyboard.press("PageDown");
      await page.keyboard.press("PageDown");
      const active = list.locator("[aria-selected=true]");
      const row = await active.boundingBox();
      const isInside = row && row.y >= box.y - 1 && row.y + row.height <= box.y + box.height + 1;
      check(isInside, `${where}: the active row is at ${row?.y} px, the list at ${box.y} px`);
      check(
        (await list.getAttribute("aria-activedescendant")) === (await active.getAttribute("id")),
        `${where}: screen readers hear of another row`,
      );
    }
  }
  const code = await page.locator("pre").last().innerText();
  check(code.includes('layout="stacked"'), "The code ignores the layout");
  check(code.includes("onSelectLevel={console.log}"), "The code ignores the selection");

  // The first digits are the same in every row, so prices that are cut off all look the same.
  const isCutOff = await page.locator(".db-ladder").evaluate((ladder: HTMLElement) => {
    ladder.style.setProperty("--db-font-size", "50px");
    const prices = [...ladder.querySelectorAll("[data-price] > :nth-child(2)")];
    return prices.some((price) => price.scrollWidth > price.clientWidth);
  });
  check(!isCutOff, "A narrow ladder cuts off its prices");

  // On Windows, a scrollbar takes its width from the rows.
  await page.addStyleTag({ content: "::-webkit-scrollbar { width: 16px }" });
  const [heading, cell] = await page
    .locator(".db-side")
    .first()
    .evaluate((side) =>
      [".db-header", ".db-row"].map(
        (row) => side.querySelector(row)!.lastElementChild!.getBoundingClientRect().right,
      ),
    );
  check(heading === cell, `A heading ends at ${heading} px and its column at ${cell} px`);
  await page.close();
}

/** Read the chart with a mouse, a finger and the keyboard while the market moves. */
async function checkChart(browser: Browser) {
  const viewport = { width: 390, height: 1100 };
  const page = await openPage(browser, { viewport, hasTouch: true, reducedMotion: "reduce" });
  await page.goto(site.url);
  await status(page, /^In sync/).waitFor();
  const chart = page.locator(".db-chart").first();
  await chart.scrollIntoViewIfNeeded();
  const facts = () => chart.locator(".db-reading b").allInnerTexts();
  const box = (await chart.locator("svg").boundingBox())!;
  const at = (share: number) => [box.x + box.width * share, box.y + box.height / 2] as const;
  // All at once, because the market goes on between two questions.
  const read = () =>
    chart.evaluate((element) => {
      const numbers = (selector: string) =>
        Array.from(element.querySelectorAll(selector), (item) => parseFloat(item.textContent));
      const [, low, , high] = numbers(".db-axis > span");
      const [price, , distance] = numbers(".db-reading b");
      const cursor = element.querySelector(".db-cursor")!.getBoundingClientRect().x;
      return { low: low!, high: high!, price: price!, distance: distance!, cursor };
    });

  for (const [place, sign] of [
    [0.25, -1],
    [0.75, 1],
  ] as const) {
    await page.mouse.move(...at(place));
    const { low, high, price, distance, cursor } = await read();
    const where = `At ${place} of ${low} to ${high}`;
    check(Math.abs(price - low - (high - low) * place) < 2, `${where}, the chart reads ${price}`);
    check(Math.sign(distance) === sign, `${where}, it says ${distance}`);
    check(Math.abs(cursor - at(place)[0]) < 2, `${where}, the cursor is at ${cursor} px`);
  }
  await page.mouse.move(0, 0);
  check((await facts()).length === 2, "The chart is still read after the pointer has left");

  await page.touchscreen.tap(...at(0.25));
  check((await facts()).length === 3, "A tap does not read the chart");
  const slider = chart.getByRole("slider", { name: "Market depth" });
  const said = () => slider.getAttribute("aria-valuetext");
  await slider.press("End");
  const last = await said();
  check(last?.startsWith("Price 47"), `After the End key, a screen reader says ${last}`);
  await slider.press("ArrowLeft");
  check((await said()) !== last, "An arrow key does not move the reading");
  const plot = await chart.locator(".db-plot").elementHandle();
  await page.evaluate((element) => {
    const sizes = new Set<number>();
    new ResizeObserver(([entry]) => {
      sizes.add(entry!.contentRect.height);
      document.body.dataset.heights = [...sizes].join(" ");
    }).observe(element);
  }, plot);
  await recover(page, true);
  const heights = await page.evaluate(() => document.body.dataset.heights);
  check(
    heights && !heights.includes(" "),
    `Without prices, the height of the plot changes: ${heights}`,
  );
  const back = await said();
  check(back?.startsWith("Price 47"), `With the prices back, a screen reader says ${back}`);
  check((await facts()).length === 3, "The chart has forgotten where somebody was reading");
  await page.close();
}

/** Put the chart where there is little room, with the stylesheet and without it. */
async function checkRoom(browser: Browser) {
  const page = await openPage(browser);
  const level = (price: string) => [{ price, size: "1", total: 98123456.12 }];
  const view = {
    bids: level("0.00001034"),
    asks: level("0.00001434"),
    mid: 0.00001234,
    spread: 0.000004,
    maxTotal: 98123456.12,
    imbalance: 0,
  };
  const draw = (props: Partial<DepthChartProps>) =>
    renderToString(createElement(DepthChart, { view, ...props }));
  const small = draw({ height: 40 });
  const places = ["inline-block", "inline-flex", "table-cell"].map(
    (display) => `<div><div style="display: ${display}">${small}</div></div>`,
  );
  const widths = Array.from({ length: 21 }, (_, index) => 200 + 20 * index);
  const charts = widths.map((width) => `<div style="width: ${width}px">${draw({})}</div>`);
  const styles = await Bun.file("src/assets/styles.css").text();
  for (const style of ["", styles]) {
    const kind = style ? "With" : "Without";
    await page.setContent(`<style>${style}</style>${places.join("")}${charts.join("")}`);
    const pictures = await page
      .locator("svg")
      .evaluateAll((all) => all.map((picture) => picture.getBoundingClientRect().width));
    const least = Math.min(...pictures);
    check(least >= 80, `${kind} the stylesheet, a chart is ${least} px wide`);

    // A number is there as a whole or not at all, and never touches the next one.
    const lines = await page.locator(".db-reading, .db-axis").evaluateAll((all) =>
      all.map((line) => {
        const box = line.getBoundingClientRect();
        const items = [...line.querySelectorAll("*")]
          .filter((item) => item.textContent && !item.querySelector("span"))
          .map((item) => ({ text: item.textContent, box: item.getBoundingClientRect() }))
          .filter((item) => item.box.top < box.bottom - 1);
        return {
          width: box.width,
          shown: items.map(({ text }) => text).join(" "),
          isClean: items.every(
            (item, index) =>
              item.box.left >= box.left - 1 &&
              item.box.right <= box.right + 1 &&
              (!index || item.box.left > items[index - 1]!.box.right),
          ),
        };
      }),
    );
    for (const { width, shown, isClean } of lines) {
      check(isClean, `${kind} the stylesheet, ${width} px are not enough for ${shown}`);
    }
    const axes = new Set(lines.filter((_, index) => index % 2).map(({ shown }) => shown));
    const expected = "0.00001030 0.00001438, 0.00001030 0.00001234 0.00001438";
    check(
      [...axes].join(", ") === expected,
      `With more and more room, an axis reads ${[...axes].join(", ")}`,
    );
  }
  await page.close();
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
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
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
        checkLadder(browser),
        checkChart(browser),
        checkRoom(browser),
        checkDocuments(browser),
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
