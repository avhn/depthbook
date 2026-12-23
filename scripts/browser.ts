import { chromium } from "playwright-core";
import { commitsMatch } from "./stress.js";

// Serve only built assets at the actual Pages prefix, never the project root.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    const match = /^\/depthbook\/([\w.-]+\.(?:js|css|html|svg))?$/.exec(path);
    return match
      ? new Response(Bun.file(`site/dist/${match[1] ?? "index.html"}`))
      : new Response("Not found", { status: 404 });
  },
});
try {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const withNetwork = Bun.argv.includes("--live");
    if (!withNetwork) {
      await page.routeWebSocket(/^wss:/, () => {});
      await page.route("https://data-api.binance.vision/**", (route) => route.abort());
    }
    await page.goto(`${server.url}depthbook/`);
    const live = page.locator('[data-state="live"]');
    await live.waitFor({ timeout: 10000 });
    await page.getByLabel("Grouping").selectOption("5");
    await page.getByRole("combobox", { name: "Levels" }).selectOption("25");
    await page.getByRole("button", { name: "Inject gap" }).click();
    // The resync counter can update before the next frame clears the old live badge.
    await live.waitFor({ state: "hidden", timeout: 4000 });
    await page.locator("dd").filter({ hasText: "gap" }).waitFor({ timeout: 4000 });
    await live.waitFor({ timeout: 4000 });
    await page.getByText("Frame interval", { exact: true }).waitFor({ timeout: 3000 });
    const aligned = await page.locator(".db-row").evaluateAll((rows) =>
      rows.every((row) => {
        const [price, size, total] = Array.from(
          row.querySelectorAll("[role=cell]"),
          (cell) => cell.textContent ?? "",
        );
        return (
          /^\d+\.\d{2}$/.test(price ?? "") &&
          /^\d+\.\d{4}$/.test(size ?? "") &&
          /^\d+\.\d{4}$/.test(total ?? "")
        );
      }),
    );
    if (!aligned) throw new Error("Inconsistent display scales");
    // A flex container shrinks its children to their content, here to the column titles.
    const ladderWidth = await page
      .locator(".db-ladder")
      .first()
      .evaluate((ladder) => {
        const box = document.createElement("div");
        box.style.cssText = "display: flex; width: 600px";
        box.append(ladder.cloneNode(true));
        document.body.append(box);
        const { width } = box.firstElementChild!.getBoundingClientRect();
        box.remove();
        return width;
      });
    if (ladderWidth !== 600) throw new Error(`Ladder is ${ladderWidth} px wide in 600 px of flex`);
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      await page.waitForFunction(
        () => {
          const canvas = document.querySelector("canvas");
          return (
            canvas && canvas.width === Math.round(canvas.clientWidth * window.devicePixelRatio)
          );
        },
        undefined,
        { timeout: 3000 },
      );
      const result = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        rows: document.querySelectorAll("[role=row]").length,
        pixels: document.querySelector("canvas")?.width,
      }));
      console.log("Mock", width, result);
      if (result.width > width || result.rows < 4 || !result.pixels)
        throw new Error("Broken layout");
      if (
        width === 390 &&
        !(await page
          .locator("pre")
          .evaluate(
            (el) =>
              getComputedStyle(el).whiteSpace === "pre" &&
              getComputedStyle(el).overflowX === "auto" &&
              el.scrollWidth > el.clientWidth,
          ))
      )
        throw new Error("Mobile snippet does not scroll independently");
    }
    await page.getByLabel("Grouping").selectOption({ label: "Native" });
    await page.getByRole("combobox", { name: "Levels" }).selectOption("50");
    const stress = page.getByRole("button", { name: "Stress" });
    const coalesce = page.getByRole("checkbox", { name: "Coalesce to frames" });
    const target = page.getByRole("slider", { name: /Target rate/ });
    await stress.click();
    if (!(await coalesce.isChecked()) || (await target.inputValue()) !== "2000")
      throw new Error("Stress should start at 2000 updates/s with coalescing enabled");
    async function measure() {
      const sample = await page.waitForFunction(
        () => {
          const values = new Map(
            Array.from(document.querySelectorAll(".measuring dt"), (term) => [
              term.textContent,
              parseFloat(term.nextElementSibling?.textContent ?? ""),
            ]),
          );
          const metrics = {
            updates: values.get("Applied updates/s")!,
            commits: values.get("React commits/s")!,
            renderP95Ms: values.get("Render p95")!,
            frameMs: values.get("Frame interval")!,
            dropped: values.get("Est. dropped frames/s")!,
          };
          if (Object.values(metrics).every(Number.isFinite)) return metrics;
        },
        undefined,
        { timeout: 5000 },
      );
      return sample.jsonValue();
    }
    const on = await measure();
    console.log("Stress (coalescing on)", on);
    await coalesce.uncheck({ timeout: 2000 });
    const off = await measure();
    console.log("Stress (coalescing off)", off);
    if (!on || !commitsMatch("frames", on))
      throw new Error("Coalesced commits should track animation frames or slower applied updates");
    if (!off || !commitsMatch("immediate", off))
      throw new Error("Uncoalesced commits should track individual updates");
    console.log("Stress commit ratio (off/on)", off.commits / on.commits);
    await page.setViewportSize({ width: 320, height: 850 });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
      throw new Error("Stress layout overflows at 320px");
    await target.press("ArrowLeft", { timeout: 2000 });
    if ((await target.inputValue()) !== "1900") throw new Error("Stress rate did not respond");
    await coalesce.check({ timeout: 2000 });
    await stress.click({ timeout: 2000 });
    if ((await target.inputValue()) !== "12" || (await coalesce.count()) !== 0)
      throw new Error("Exiting stress should restore normal mock controls");
    if (!withNetwork) {
      await page.getByRole("button", { name: "Live", exact: true }).click();
      await page.getByRole("alert").waitFor({ timeout: 4000 });
      const controls = page.locator(".controls select");
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 850 });
        const positions = await controls.evaluateAll((els) =>
          els.map((el) => el.getBoundingClientRect().top),
        );
        if (
          positions.length !== 4 ||
          new Set(positions).size !== (width === 1440 ? 1 : 2) ||
          (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        )
          throw new Error(`Live layout at ${width}`);
      }
      const ticks = () => page.getByLabel("Grouping").locator("option").allTextContents();
      const btc = await ticks();
      await page.getByLabel("Symbol").selectOption("ETH");
      const eth = await ticks();
      if (
        !btc.includes("50") ||
        eth.includes("50") ||
        !eth.includes("0.02") ||
        btc.includes("0.02")
      )
        throw new Error("Unexpected market ticks");
      for (const [name, pair, depth] of [
        ["Kraken", "ETH/USD", 500],
        ["Bybit", "ETHUSDT", 200],
      ] as const) {
        await page.getByLabel("Exchange").selectOption(name);
        const snippet = await page.locator("pre").innerText();
        if (
          !snippet.includes(`depthbook/${name.toLowerCase()}`) ||
          !snippet.includes(pair) ||
          !snippet.includes(`"depth":${depth}`)
        )
          throw new Error(`${name} example does not match the selected market`);
      }
      console.log("Live controls, offline fallback and market grouping passed");
    } else {
      page.on("response", (response) => {
        if (response.url().startsWith("https://data-api.binance.vision/"))
          console.log(
            "Binance REST",
            response.status(),
            response.headers()["access-control-allow-origin"],
          );
      });
      await page.getByRole("button", { name: "Live", exact: true }).click();
      for (const source of ["Binance", "OKX", "Coinbase", "Kraken", "Bybit"]) {
        try {
          await page.getByLabel("Exchange").selectOption(source);
          await page
            .locator(".market small")
            .filter({ hasText: source })
            .waitFor({ timeout: 3000 });
          await live.waitFor({ timeout: 20000 });
          if (source === "Kraken" || source === "Bybit") {
            const cells = await page
              .locator(".db-row")
              .first()
              .locator("[role=cell]")
              .allTextContents();
            const price = cells[0] ?? "",
              size = cells[1] ?? "";
            if (
              !/^\d+\.\d$/.test(price) ||
              size.split(".")[1]?.length !== (source === "Kraken" ? 8 : 6)
            )
              throw new Error(`Unexpected BTC precision: ${cells.join(" ")}`);
          }
          console.log(source, "browser live", await page.locator("dd").first().textContent());
        } catch (error) {
          const warning = await page.getByRole("alert").allTextContents();
          errors.push(`${source}: ${warning.join(" ")} ${String(error)}`);
        }
      }
    }
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    await browser.close();
  }
} finally {
  await server.stop(true);
}
