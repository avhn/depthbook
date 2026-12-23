import { expect, test as base } from "bun:test";
import { version } from "../package.json";

// Each test waits for processes of its own.
const test = base.concurrent;

const root = `${import.meta.dir}/..`;
const command = [process.execPath, "--preload", "./tests/fake-okx.ts", "src/cli.ts"];

/** Start the command line in a process of its own, with a simulated OKX. */
function start(line: string, okx = "quiet") {
  return Bun.spawn([...command, ...line.split(" ").filter(Boolean)], {
    cwd: root,
    env: { ...process.env, OKX: okx },
    stdout: "pipe",
    stderr: "pipe",
  });
}

const textOf = (stream: ReadableStream<Uint8Array<ArrayBuffer>>) => new Response(stream).text();

async function run(line: string, okx?: string) {
  const child = start(line, okx);
  const [stdout, stderr, code] = await Promise.all([
    textOf(child.stdout),
    textOf(child.stderr),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

test("prints a market once and exits, even if the exchange keeps the connection open", async () => {
  expect(await run("okx btc-usdt")).toEqual({
    stdout: `OKX BTC-USDT  2023-11-14 22:13:20 UTC

  Price   Size  Total
  101.0  10.00  11.75
  100.3   1.25   1.75
  100.2   0.50   0.50
  spread 0.1, midpoint 100.15
  100.1   2.00   2.00
  100.0   0.50   2.50
   99.5   7.00   9.50
`,
    stderr: "",
    code: 0,
  });
});

test("prints fewer or grouped rows", async () => {
  const [few, grouped] = await Promise.all([
    run("okx BTC-USDT --levels 1"),
    run("OKX BTC-USDT -g 1"),
  ]);
  expect(few.stdout.split("\n").slice(3, -1)).toEqual([
    "  100.2   0.5    0.5",
    "  spread 0.1, midpoint 100.15",
    "  100.1   2.0    2.0",
  ]);
  expect(grouped.stdout.split("\n").slice(3, -1)).toEqual([
    "    101  11.75  11.75",
    "  spread 0.1, midpoint 100.15",
    "    100   2.50   2.50",
    "     99   7.00   9.50",
  ]);
});

test("prints JSON that a program can read", async () => {
  const { stdout, code } = await run("okx BTC-USDT --json --levels 1");
  expect(stdout.split("\n")).toHaveLength(2);
  expect(JSON.parse(stdout)).toEqual({
    exchange: "okx",
    symbol: "BTC-USDT",
    ts: 1700000000000,
    bids: [{ price: "100.1", size: "2", total: 2 }],
    asks: [{ price: "100.2", size: "0.5", total: 0.5 }],
    maxTotal: 2,
    mid: 100.15,
    spread: 0.1,
    imbalance: 0.6,
    error: null,
  });
  expect(code).toBe(0);
});

test("prints everything, even if nobody reads it yet", async () => {
  const child = start("okx BTC-USDT --json --levels 400", "deep");
  await Bun.sleep(500);
  const text = await textOf(child.stdout);
  expect(text.length).toBeGreaterThan(65536);
  const { bids, asks } = JSON.parse(text) as Record<string, unknown[]>;
  expect([bids?.length, asks?.length]).toEqual([400, 400]);
});

test("prints a market without buyers or anybody, and high and low prices in plain digits", async () => {
  const [sellers, empty, grouped, deep, cheap] = await Promise.all([
    run("okx BTC-USDT -l 1", "sellers"),
    run("okx BTC-USDT", "empty"),
    run("okx BTC-USDT -g 5", "empty"),
    run("okx BTC-USDT -l 1 -t 1.005", "deep"),
    run("okx BTC-USDT", "cheap"),
  ]);
  expect(sellers.stdout.split("\n").slice(3)).toEqual([
    "  100.2   0.5    0.5",
    "  spread none, midpoint none",
    "",
  ]);
  expect(empty.stdout).toEndWith("\n\n  Price  Size  Total\n  spread none, midpoint none\n");
  // There is nothing to group, so the step is not to blame.
  expect(grouped).toEqual(empty);
  expect(deep.stdout).toContain("  spread 1, midpoint 47000.5\n");
  expect(cheap.stdout).toContain("  spread 0.0000001, midpoint 0.00000015\n");
});

test("says so when a step is too large for the known levels", async () => {
  const [once, json, bid, ask, watching] = await Promise.all([
    run("okx BTC-USDT -g 5000", "deep"),
    run("okx BTC-USDT -g 5000 --json", "deep"),
    run("okx BTC-USDT -g 1000", "deep"),
    run("okx BTC-USDT -g 23600", "deep"),
    first(3, start("okx BTC-USDT -g 5000 --watch", "deep")),
  ]);
  const reason = "OKX BTC-USDT: No group of 5000 is complete. Use a smaller --grouping, or none.";
  expect(once).toEqual({ stdout: "", stderr: `${reason}\n`, code: 2 });
  expect(json).toEqual(once);
  // One side can still have a row: 47000 is a bid, and 47200 is twice 23600.
  expect(ask.stdout).toMatch(/^ {2}47200 .+\n {2}spread 1, midpoint 47000\.5\n$/m);
  expect(bid.stdout.split("\n").slice(3)).toEqual([
    "  spread 1, midpoint 47000.5",
    expect.stringMatching(/^ {2}47000 /) as string,
    "",
  ]);
  expect(watching).toEqual(["OKX BTC-USDT", "", reason]);
});

test("JSON lines stay the same when a step is too large, and the reason is on stderr", async () => {
  const child = start("okx BTC-USDT -g 5000 --watch --json -i 0.01", "deep steady");
  const [line = "", next = ""] = await first(2, child);
  expect(JSON.parse(line)).toMatchObject({ bids: [], asks: [], mid: 47000.5, error: null });
  expect(JSON.parse(next)).toMatchObject({ bids: [], asks: [], error: null });
  await child.exited;
  const reason = "OKX BTC-USDT: No group of 5000 is complete. Use a smaller --grouping, or none.";
  expect(await textOf(child.stderr)).toBe(`${reason}\n`);
});

test("says why there are no prices, and nothing on stdout", async () => {
  const [unknown, silent] = await Promise.all([
    run("okx BTCUSDT", "unknown"),
    run("okx BTC-USDT --json --timeout 0.2", "silent"),
  ]);
  expect(unknown).toEqual({
    stdout: "",
    stderr: "OKX BTCUSDT: 60018 No such market\nOKX writes its markets like BTC-USDT.\n",
    code: 2,
  });
  expect(silent).toEqual({
    stdout: "",
    stderr: "OKX BTC-USDT: No prices in 200 ms\n",
    code: 1,
  });
});

test("says in one line what went wrong, whatever the exchange has sent", async () => {
  const child = start("okx BTC-USDT --watch", "broken");
  const [lines, once] = await Promise.all([first(4, child), run("okx BTC-USDT -t 0.1", "broken")]);
  const reason = "50001 <html> [2JOut of service";
  expect(lines).toEqual(["OKX BTC-USDT", "", `OKX BTC-USDT: ${reason}`, ""]);
  expect(once.stderr).toBe(`OKX BTC-USDT: No prices in 100 ms. ${reason}\n`);
  await child.exited;
});

for (const [line, reason] of [
  ["", "Which exchange? (binance, okx, coinbase, kraken, bybit)"],
  ["okex BTC-USDT", 'Unknown exchange "okex" (binance, okx, coinbase, kraken, bybit)'],
  ["okx", "Which market? OKX writes them like BTC-USDT"],
  ["okx BTC-USDT ETH-USDT", 'Only one market at a time, not also "ETH-USDT"'],
  ["okx BTC-USDT --levels ten", '--levels takes a whole number above 0, not "ten"'],
  ["okx BTC-USDT --grouping x", 'Invalid grouping "x", use decimal text such as "0.5"'],
  ["okx BTC-USDT --timeout 0", '--timeout takes seconds, 0.001 or more, not "0"'],
  ["okx BTC-USDT --timeout Infinity", '--timeout takes seconds, 0.001 or more, not "Infinity"'],
  ["okx BTC-USDT --watch --interval x", '--interval takes seconds, 0.001 or more, not "x"'],
  ["okx BTC-USDT --once", "Unknown option '--once'"],
] as const)
  test(`explains what is wrong with "${line}"`, async () => {
    const { stdout, stderr, code } = await run(line);
    expect(stdout).toBe("");
    expect(stderr).toStartWith(reason);
    expect(stderr).toEndWith("\nSee depthbook --help.\n");
    expect(code).toBe(2);
  });

test("prints its help and its version", async () => {
  const [help, short] = await Promise.all([run("--help"), run("-v")]);
  expect(help.stdout).toStartWith("Usage: depthbook <exchange> <symbol> [options]\n");
  // Every line fits into a terminal of the usual width.
  for (const line of help.stdout.split("\n")) expect(line.length).toBeLessThanOrEqual(80);
  expect(short).toEqual({ stdout: `${version}\n`, stderr: "", code: 0 });
});

/** The first lines of a process that would go on. */
async function first(count: number, child: ReturnType<typeof start>) {
  let text = "";
  const decoder = new TextDecoder();
  for await (const part of child.stdout as AsyncIterable<Uint8Array>) {
    text += decoder.decode(part);
    if (text.split("\n").length > count) break;
  }
  return text.split("\n").slice(0, count);
}

test("follows a market, and says so when its prices are gone", async () => {
  const child = start("okx BTC-USDT --watch --json --interval 0.001 -l 1 -g 1", "busy");
  const lines = (await first(12, child)).map(
    (line) => JSON.parse(line) as { bids: unknown[]; error: { code: string } | null },
  );
  // Whoever reads this has left, like `head`, and that is no failure.
  expect(await child.exited).toBe(0);
  expect(await textOf(child.stderr)).toBe("");
  const lost = lines.findIndex(({ error }) => error);
  expect(lines[lost]).toMatchObject({
    bids: [],
    ts: null,
    error: { code: "gap", message: "OKX BTC-USDT: Update 5 does not follow 3" },
  });
  expect(lines.slice(0, lost).every(({ bids }) => bids.length)).toBe(true);
  expect(lines.slice(lost + 1).every(({ bids }) => bids.length)).toBe(true);
  expect(lost).toBeGreaterThan(0);
  expect(lost).toBeLessThan(11);
});

test("prints one picture after another into a file", async () => {
  const child = start("okx BTC-USDT --watch --levels 1 --interval 0.01", "busy");
  const lines = await first(16, child);
  expect(lines.slice(0, 8)).toEqual([
    "OKX BTC-USDT  2023-11-14 22:13:20 UTC",
    "",
    "  Price  Size  Total",
    "  100.2   0.5    0.5",
    "  spread 0.1, midpoint 100.15",
    expect.stringMatching(/^ {2}100\.1 +\d+\.0 +\d+\.0$/) as string,
    "",
    "OKX BTC-USDT  2023-11-14 22:13:20 UTC",
  ]);
  expect(lines.join("\n")).not.toContain("\x1b");
  await child.exited;
});

test("waits between two outputs, a tenth of a second if nobody says how long", async () => {
  /** The shortest wait in milliseconds. A busy computer can only make one longer. */
  async function measure(interval: string) {
    const child = start(`okx BTC-USDT --watch --json ${interval}`, "steady timed");
    await first(5, child);
    // The process has taken the times itself. Here, several lines can arrive at once.
    const times = (await textOf(child.stderr)).split("\n", 5).map(Number);
    return Math.min(...times.slice(1).map((time, index) => time - times[index]!));
  }
  const [usual, slow] = await Promise.all([measure(""), measure("--interval 0.25")]);
  expect(usual).toBeGreaterThan(95);
  expect(usual).toBeLessThan(200);
  expect(slow).toBeGreaterThan(245);
});

test("prints all rows once, however small the terminal is", async () => {
  let text = "";
  const child = Bun.spawn([...command, "okx", "BTC-USDT"], {
    cwd: root,
    env: { ...process.env, NO_COLOR: "1", TERM: "xterm-256color" },
    terminal: {
      cols: 20,
      rows: 6,
      data: (_, part: Uint8Array) => void (text += new TextDecoder().decode(part)),
    },
  });
  await child.exited;
  expect(text).toContain("OKX BTC-USDT  2023-11-14 22:13:20 UTC\r\n");
  expect(text).toContain("  101.0  10.00  11.75\r\n");
  expect(text).toContain("   99.5   7.00   9.50\r\n");
});

// What moves the cursor back to the first line of the picture.
const back = new RegExp(String.raw`\x1b\[(?=\d+A)`);

/** What a terminal of this size receives until the market has been drawn a few times. */
async function watch(rows: number, env: Record<string, string> = {}, laterRows = rows) {
  let text = "";
  const { promise, resolve } = Promise.withResolvers<void>();
  const child = Bun.spawn(
    [...command, "okx", "BTC-USDT", "--watch", "--levels", "3", "--interval", "0.01"],
    {
      cwd: root,
      env: { ...process.env, NO_COLOR: "", TERM: "xterm-256color", ...env, OKX: "busy" },
      terminal: {
        cols: 30,
        rows,
        data(_terminal, part: Uint8Array) {
          text += new TextDecoder().decode(part);
          const drawn = text.split("\x1b[J").length - 1;
          if (drawn === 3 && laterRows !== rows) child.terminal?.resize(30, laterRows);
          if (drawn > 5 + (laterRows === rows ? 0 : 5)) resolve();
        },
      },
    },
  );
  await promise;
  child.kill("SIGINT");
  await child.exited;
  expect(child.signalCode).toBe("SIGINT");
  return text.replaceAll("\r\n", "\n");
}

test("draws in the same place of a terminal", async () => {
  const text = await watch(24);
  const [picture = "", next] = text.split(back);
  // As many lines up as the picture is high.
  expect(next).toStartWith(`${picture.split("\n").length - 1}A\x1b[J`);
  expect(picture).toContain("\x1b[31m  101.0  10.00  11.75\x1b[0m\n");
  expect(picture).toContain("\x1b[32m   99.5   7.00");
  // The reason takes the place of the prices. It is cut off at the edge of the screen.
  expect(text).toContain("A\x1b[JOKX BTC-USDT\n\nOKX BTC-USDT: Update 5 does >\n");
});

test("fits into a small terminal without colors", async () => {
  const text = await watch(10, { NO_COLOR: "1" });
  const [picture = ""] = text.split(back);
  expect(picture.split("\n").length).toBeLessThanOrEqual(10);
  expect(picture).toContain("  100.3");
  expect(picture).not.toContain("  101");
  expect(picture).not.toContain("\x1b");
});

test("shows the best prices even in the smallest terminal", async () => {
  const [picture = ""] = (await watch(4, { NO_COLOR: "1" })).split(back);
  expect(picture).toContain("  100.2");
  expect(picture).toContain("  100.1");
  expect(picture).not.toContain("  100.3");
});

test("starts again at the top when the terminal changes its size", async () => {
  const text = await watch(24, { NO_COLOR: "1" }, 10);
  const [before = "", after = ""] = text.split("\x1b[H\x1b[J");
  expect(before).toContain("  101");
  expect(after).toStartWith("OKX BTC-USDT");
  expect(after).toContain("  100.3");
  expect(after).not.toContain("  101");
  for (const picture of after.split(back)) expect(picture.split("\n").length).toBeLessThan(11);
});

test("a quiet market stays on the screen when the terminal gets narrow", async () => {
  let text = "";
  const { promise, resolve } = Promise.withResolvers<void>();
  const child = Bun.spawn([...command, "okx", "BTC-USDT", "--watch", "--levels", "1"], {
    cwd: root,
    env: { ...process.env, NO_COLOR: "1", TERM: "xterm-256color" },
    terminal: {
      cols: 80,
      rows: 24,
      data(terminal, part: Uint8Array) {
        text += new TextDecoder().decode(part).replaceAll("\r\n", "\n");
        // Both pictures end with the best bid.
        if (text.endsWith("  100.1   2.0    2.0\n")) terminal.resize(7, 24);
        if (text.endsWith("  100>\n")) resolve();
      },
    },
  });
  await promise;
  child.kill();
  await child.exited;
  // Half a price would look like another one, so the end of every cut line is marked.
  const [, after] = text.split("\x1b[H\x1b[J");
  expect(after).toBe("OKX B>\n\n  Pri>\n  100>\n  spr>\n  100>\n");
});
