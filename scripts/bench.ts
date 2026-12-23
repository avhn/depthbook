// What a book costs: record a busy market on each exchange for half a minute, then replay the
// messages at full speed. Prints the table of docs/benchmarks.md. Connects to real exchanges.
import { createOrderBook, type OrderBook, type OrderBookOptions, type Socket } from "depthbook";
import { binance } from "depthbook/binance";
import { bybit } from "depthbook/bybit";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { okx } from "depthbook/okx";
import { arch, cpus } from "node:os";

const seconds = 30;
const markets: OrderBookOptions[] = [
  { adapter: binance, symbol: "BTCUSDT" },
  { adapter: okx, symbol: "BTC-USDT" },
  { adapter: coinbase, symbol: "BTC-USD" },
  { adapter: kraken, symbol: "BTC/USD" },
  { adapter: bybit, symbol: "BTCUSDT" },
];

interface Recording {
  readonly rest: unknown;
  readonly messages: readonly string[];
}

async function record({ adapter, symbol }: OrderBookOptions): Promise<Recording> {
  const feed = adapter.connect(symbol);
  const messages: string[] = [];
  const socket = new WebSocket(feed.url);
  socket.onmessage = ({ data }) => messages.push(String(data));
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`${adapter.name} did not answer`));
  });
  for (const text of feed.subscribe ?? []) socket.send(text);
  const rest: unknown = feed.snapshot && (await (await fetch(feed.snapshot.url)).json());
  await Bun.sleep(seconds * 1000);
  socket.close();
  return { rest, messages };
}

async function replay(
  options: OrderBookOptions,
  { rest, messages }: Recording,
  read?: (book: OrderBook) => void,
) {
  const socket: Socket = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send() {},
    close() {},
  };
  const book = createOrderBook({
    ...options,
    transport: { socket: () => socket, fetch: () => Promise.resolve(rest) },
    // Time stands still, and nobody is told about updates.
    scheduler: { after: () => () => {}, frame() {}, now: () => 0, random: () => 0 },
  });
  book.start();
  const opened = performance.now();
  socket.onopen?.();
  // The snapshot request answers after two microtasks.
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  let live = 0;
  for (const data of messages) {
    socket.onmessage?.({ data });
    if (live) read?.(book);
    else if (book.getSnapshot().status.state === "live") live = performance.now();
  }
  const { status, updates } = book.getSnapshot();
  if (status.state !== "live") throw new Error(`${options.adapter.name} ended as ${status.state}`);
  return { book, updates, start: live - opened, run: performance.now() - live };
}

async function measure(options: OrderBookOptions, recording: Recording) {
  async function time(read?: (book: OrderBook) => void) {
    // The fastest of many rounds. Whatever takes longer is the work of the compiler or of another
    // program.
    let best = { start: Infinity, run: Infinity };
    for (let round = 0; round < 40; round++) {
      const { book, start, run } = await replay(options, recording, read);
      book.close();
      best = { start: Math.min(best.start, start), run: Math.min(best.run, run) };
    }
    return best;
  }
  const plain = await time();
  const view = await time((book) => book.getView({ levels: 20 }));
  const grouped = await time((book) => book.getView({ levels: 20, grouping: "10" }));

  const books: OrderBook[] = [];
  Bun.gc(true);
  const before = process.memoryUsage().heapUsed;
  for (let count = 0; count < 5; count++) books.push((await replay(options, recording)).book);
  Bun.gc(true);
  const memory = (process.memoryUsage().heapUsed - before) / books.length;

  const { updates } = books[0]!.getSnapshot();
  const reading = ({ run }: { run: number }) => (Math.max(0, run - plain.run) / updates) * 1000;
  return [
    options.adapter.name,
    (updates / seconds).toFixed(0),
    `${plain.start.toFixed(1)} ms`,
    `${(plain.run / seconds).toFixed(2)} ms`,
    `${reading(view).toFixed(0)} us`,
    `${reading(grouped).toFixed(0)} us`,
    `${(memory / 1000).toFixed(0)} kB`,
  ];
}

console.log(`${cpus()[0]?.model}, ${arch()}, Bun ${Bun.version}`);
const recordings = await Promise.all(markets.map(record));
const titles = "BTC on|Updates/s|First snapshot|One second|View|Grouped view|Memory".split("|");
console.log(`| ${titles.join(" | ")} |\n|${" --- |".repeat(titles.length)}`);
for (const [index, options] of markets.entries()) {
  console.log(`| ${(await measure(options, recordings[index]!)).join(" | ")} |`);
}
