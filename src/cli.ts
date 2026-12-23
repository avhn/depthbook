#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { binance } from "./binance.js";
import { bybit } from "./bybit.js";
import { coinbase } from "./coinbase.js";
import { createLadderFormat, plain } from "./format.js";
import {
  BookError,
  readOrderBook,
  streamOrderBook,
  type Adapter,
  type OrderBookReading,
  type StreamedOrderBook,
} from "./index.js";
import { kraken } from "./kraken.js";
import { okx } from "./okx.js";

const usage = `Usage: depthbook <exchange> <symbol> [options]

Print the order book of a market once, or follow it with --watch.

  depthbook binance BTCUSDT
  depthbook okx BTC-USDT --watch --grouping 10
  depthbook kraken BTC/USD --json --levels 1

Exchanges, and how each one writes a market:
  binance BTCUSDT, okx BTC-USDT, coinbase BTC-USD,
  kraken BTC/USD, bybit BTCUSDT

Options:
  -w, --watch            go on until you press Ctrl+C
  -j, --json             print one JSON object per line
  -l, --levels <n>       rows per side, 10 by default
  -g, --grouping <step>  add up the sizes of nearby prices, for example 0.5
  -i, --interval <s>     with --watch: seconds between outputs, 0.1 by default
  -t, --timeout <s>      without --watch: seconds to wait, 10 by default
  -h, --help             print this text
  -v, --version          print the version

Exit code: 0 done, 1 no prices (try again), 2 wrong arguments or market.
The reason goes to stderr.
`;

interface Exchange {
  readonly adapter: Adapter;
  readonly example: string;
}
const exchanges = new Map<string, Exchange>([
  ["binance", { adapter: binance, example: "BTCUSDT" }],
  ["okx", { adapter: okx, example: "BTC-USDT" }],
  ["coinbase", { adapter: coinbase, example: "BTC-USD" }],
  ["kraken", { adapter: kraken, example: "BTC/USD" }],
  ["bybit", { adapter: bybit, example: "BTCUSDT" }],
]);

const { stdout, stderr } = process;

/** Something that is wrong with the arguments. */
class UsageError extends Error {}

/** The arguments make sense, but not for this market or here, so trying again would not help. */
class FinalError extends Error {}

function print(stream: NodeJS.WriteStream, text: string) {
  // A slow reader gets fewer lines, not old ones.
  return new Promise<void>((resolve) => stream.write(text, () => resolve()));
}

function readArguments() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      watch: { type: "boolean", short: "w", default: false },
      json: { type: "boolean", short: "j", default: false },
      levels: { type: "string", short: "l", default: "10" },
      grouping: { type: "string", short: "g" },
      interval: { type: "string", short: "i", default: "0.1" },
      timeout: { type: "string", short: "t", default: "10" },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  return { ...values, positionals };
}
type Arguments = ReturnType<typeof readArguments>;

function milliseconds(name: "interval" | "timeout", args: Arguments) {
  const value = Math.round(Number(args[name]) * 1000);
  if (Number.isSafeInteger(value) && value > 0) return value;
  throw new UsageError(`--${name} takes seconds, 0.001 or more, not "${args[name]}"`);
}

function countLevels({ levels }: Arguments) {
  const count = Number(levels);
  if (Number.isSafeInteger(count) && count > 0) return count;
  throw new UsageError(`--levels takes a whole number above 0, not "${levels}"`);
}

function choose({ positionals: [name = "", symbol, ...rest] }: Arguments) {
  const exchange = exchanges.get(name.toLowerCase());
  const known = [...exchanges.keys()].join(", ");
  if (!exchange) {
    throw new UsageError(`${name ? `Unknown exchange "${name}"` : "Which exchange?"} (${known})`);
  }
  const { adapter, example } = exchange;
  if (!symbol) throw new UsageError(`Which market? ${adapter.name} writes them like ${example}`);
  if (rest.length) throw new UsageError(`Only one market at a time, not also "${rest[0]}"`);
  return { adapter, example, exchange: name.toLowerCase(), symbol: symbol.toUpperCase() };
}

/** An error in one line. It can contain a whole page from a proxy, or what moves the cursor. */
function describe({ message }: BookError) {
  return message.replace(/[\s\p{Cc}]+/gu, " ");
}

type Line = readonly [text: string, color?: number];

/** The asks above and the bids below, so the best prices meet in the middle. */
function draw(title: string, view: OrderBookReading): Line[] {
  const { formatPrice, formatSize } = createLadderFormat(view);
  const cells = (side: OrderBookReading["bids"]) =>
    side.map(({ price, size, total }) => [formatPrice(price), formatSize(size), formatSize(total)]);
  const [head, asks, bids] = [["Price", "Size", "Total"], cells(view.asks), cells(view.bids)];
  const widths = head.map((_, column) =>
    Math.max(...[head, ...asks, ...bids].map((row) => row[column]!.length)),
  );
  const line = (row: string[]) =>
    row.map((cell, column) => cell.padStart(widths[column]! + 2)).join("");
  const show = (value: number | null) => (value === null ? "none" : plain(value));
  const time = new Date(view.ts).toISOString().replace("T", " ").slice(0, 19);
  return [
    [`${title}  ${time} UTC`],
    [""],
    [line(head), 2],
    ...asks.reverse().map((row): Line => [line(row), 31]),
    [`  spread ${show(view.spread)}, midpoint ${show(view.mid)}`, 2],
    ...bids.map((row): Line => [line(row), 32]),
  ];
}

async function run() {
  const args = readArguments();
  if (args.help) return print(stdout, usage);
  if (args.version) {
    const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    return print(stdout, `${(JSON.parse(manifest) as { version: string }).version}\n`);
  }
  const { adapter, exchange, symbol, example } = choose(args);
  if (typeof WebSocket === "undefined") throw new FinalError("depthbook needs Node.js 22 or newer");
  const title = `${adapter.name} ${symbol}`;
  const isScreen = stdout.isTTY && args.watch && !args.json;
  const [timeoutMs, intervalMs] = [milliseconds("timeout", args), milliseconds("interval", args)];
  const view = { levels: countLevels(args), grouping: args.grouping };
  const market = { adapter, symbol, intervalMs };
  let turns: AsyncIterable<StreamedOrderBook>;
  try {
    // This checks the options and does not connect yet.
    turns = streamOrderBook(market, view);
  } catch (error) {
    throw new UsageError((error as Error).message);
  }

  let height = 0;
  let last: StreamedOrderBook | undefined;
  let hasWarned = false;
  // Lines wrap differently at another width, so nobody knows where the last picture begins.
  if (isScreen) {
    stdout.on("resize", () => {
      height = 0;
      stdout.write("\x1b[H\x1b[J");
      if (last) void show(last);
    });
  }

  // The library leaves out a group that it knows only in part. That can be every group. A market
  // without orders has no midpoint either.
  const isTooCoarse = ({ bids, asks, mid }: OrderBookReading) =>
    mid !== null && !bids.length && !asks.length;
  const tooCoarse = `${title}: No group of ${args.grouping} is complete. Use a smaller --grouping, or none.`;

  // A picture that is higher than the screen could not be drawn again in the same place.
  function fit(view: OrderBookReading): OrderBookReading {
    const rows = isScreen ? Math.max(1, Math.floor((stdout.rows - 6) / 2)) : Infinity;
    return { ...view, bids: view.bids.slice(0, rows), asks: view.asks.slice(0, rows) };
  }

  function show(turn: StreamedOrderBook) {
    last = turn;
    if (args.json) {
      // Whoever reads the lines sees two empty sides, and nothing about the reason.
      if (!turn.error && isTooCoarse(turn) && !hasWarned) {
        hasWarned = true;
        void print(stderr, `${tooCoarse}\n`);
      }
      const error = turn.error && { code: turn.error.code, message: turn.error.message };
      return print(stdout, `${JSON.stringify({ exchange, symbol, ...turn, error })}\n`);
    }
    let lines: Line[];
    if (turn.error) lines = [[title], [""], [describe(turn.error)]];
    else if (isTooCoarse(turn)) lines = [[title], [""], [tooCoarse]];
    else lines = draw(title, fit(turn));
    const text = lines.map(([full, color]) => {
      // Mark what is cut off, or half a price would look like another one.
      const isCut = isScreen && full.length >= stdout.columns;
      const visible = isCut ? `${full.slice(0, Math.max(0, stdout.columns - 2))}>` : full;
      return color && stdout.isTTY && stdout.hasColors()
        ? `\x1b[${color}m${visible}\x1b[0m`
        : visible;
    });
    const before = isScreen && height ? `\x1b[${height}A\x1b[J` : "";
    height = lines.length;
    return print(stdout, `${before}${text.join("\n")}\n${args.watch && !isScreen ? "\n" : ""}`);
  }

  try {
    if (args.watch) for await (const turn of turns) await show(turn);
    else {
      const reading = await readOrderBook(market, { ...view, timeoutMs });
      if (isTooCoarse(reading)) throw new FinalError(tooCoarse);
      await show({ ...reading, error: null });
    }
  } catch (error) {
    if (!(error instanceof BookError)) throw error;
    const reason = describe(error);
    if (error.code !== "rejected") throw new Error(reason, { cause: error });
    throw new FinalError(`${reason}\n${adapter.name} writes its markets like ${example}.`);
  }
}

stdout.on("error", ({ code, message }: NodeJS.ErrnoException) => {
  // Whoever reads this may have seen enough, like `head`. A full disk is something else.
  if (code === "EPIPE") process.exit(0);
  void print(stderr, `${message}\n`).then(() => process.exit(1));
});
// Then nobody wants to know. The prices still count.
stderr.on("error", () => {});
let code = 0;
try {
  await run();
} catch (error) {
  const { message, code: name } = error as Error & { code?: string };
  // The arguments themselves are wrong, so nothing has been tried.
  const isUsage = error instanceof UsageError || name?.startsWith("ERR_PARSE_ARGS");
  code = isUsage || error instanceof FinalError ? 2 : 1;
  await print(stderr, `${message}\n${isUsage ? "See depthbook --help.\n" : ""}`);
}
// The process would otherwise live until the exchange has confirmed the end of the connection.
process.exit(code);
