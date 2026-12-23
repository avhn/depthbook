// Check every exchange with its public data: a busy market, a quiet one and one that does not
// exist. Takes about a minute. Not for CI, because a region block would look like a failure.
import { createOrderBook, type OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { bybit } from "depthbook/bybit";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { okx } from "depthbook/okx";

async function get<T>(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  return (await response.json()) as T;
}

/** The least traded pair that still trades. */
function quietest(pairs: [symbol: string, traded: number][]) {
  const [first] = pairs.filter(([, traded]) => traded > 0).sort((a, b) => a[1] - b[1]);
  return first![0];
}

async function quietMarkets(): Promise<OrderBookOptions[]> {
  const kraken24h = "https://api.kraken.com/0/public";
  const [binanceDay, bybitDay, coinbaseDay, okxDay, krakenDay, krakenPairs] = await Promise.all([
    get<{ symbol: string; count: number }[]>(
      "https://data-api.binance.vision/api/v3/ticker/24hr?type=MINI",
    ),
    get<{ result: { list: { symbol: string; turnover24h: string }[] } }>(
      "https://api.bybit.com/v5/market/tickers?category=spot",
    ),
    get<{ products: { product_id: string; approximate_quote_24h_volume: string }[] }>(
      "https://api.coinbase.com/api/v3/brokerage/market/products?product_type=SPOT",
    ),
    get<{ data: { instId: string; volCcy24h: string }[] }>(
      "https://www.okx.com/api/v5/market/tickers?instType=SPOT",
    ),
    get<{ result: Record<string, { t: [today: number, day: number] }> }>(`${kraken24h}/Ticker`),
    get<{ result: Record<string, { wsname: string }> }>(`${kraken24h}/AssetPairs`),
  ]);
  return [
    { adapter: binance, symbol: quietest(binanceDay.map((row) => [row.symbol, row.count])) },
    {
      adapter: bybit,
      symbol: quietest(bybitDay.result.list.map((row) => [row.symbol, Number(row.turnover24h)])),
    },
    {
      adapter: coinbase,
      symbol: quietest(
        coinbaseDay.products.map((row) => [
          row.product_id,
          Number(row.approximate_quote_24h_volume),
        ]),
      ),
    },
    {
      adapter: okx,
      symbol: quietest(okxDay.data.map((row) => [row.instId, Number(row.volCcy24h)])),
    },
    {
      adapter: kraken,
      symbol: quietest(
        Object.entries(krakenPairs.result)
          .filter(([, { wsname }]) => !/XBT|XDG/.test(wsname))
          .map(([key, { wsname }]) => [wsname, krakenDay.result[key]?.t[1] ?? 0]),
      ),
    },
  ];
}

async function watch(kind: "busy" | "quiet" | "unknown", options: OrderBookOptions) {
  const book = createOrderBook(options);
  const started = performance.now();
  let connected: number | undefined;
  const errors: string[] = [];
  book.on("status", ({ state }) => {
    if (state === "live") connected ??= performance.now() - started;
  });
  book.on("error", ({ code, message }) => errors.push(`${code}: ${message}`));
  book.start();
  await Bun.sleep(45000);
  const { status, updates, checksum } = book.getSnapshot();
  const { bids, asks } = book.getView({ levels: 5 });
  book.close();

  const refused = errors.length === 1 && status.state === "error";
  const steady = errors.length === 0 && status.state === "live";
  const full = bids.length === 5 && asks.length === 5 && updates > 20;
  const verified = checksum === "verified" || options.adapter !== kraken;
  const passed =
    kind === "unknown" ? refused && status.error.code === "rejected" : steady && verified;
  const ok = passed && (kind !== "busy" || full);
  if (!ok) process.exitCode = 1;
  const seconds = connected === undefined ? "never" : `after ${(connected / 1000).toFixed(1)} s`;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${kind.padEnd(7)} ${options.adapter.name} ${options.symbol}:`,
    [`live ${seconds}`, `${updates} updates`, ...errors].join(", "),
  );
}

const busy: OrderBookOptions[] = [
  { adapter: binance, symbol: "BTCUSDT" },
  { adapter: bybit, symbol: "BTCUSDT" },
  { adapter: coinbase, symbol: "BTC-USD" },
  { adapter: kraken, symbol: "BTC/USD" },
  { adapter: okx, symbol: "BTC-USDT" },
];
const unknown: OrderBookOptions[] = [
  { adapter: binance, symbol: "NOPEUSDT" },
  { adapter: bybit, symbol: "NOPEUSDT" },
  { adapter: coinbase, symbol: "NOPE-USD" },
  { adapter: kraken, symbol: "NOPE/USD" },
  { adapter: okx, symbol: "NOPE-USDT" },
];
// A short limit makes a quiet book compare itself with a second connection several times.
const quiet = (await quietMarkets()).map((market) => ({ ...market, staleMs: 10000 }));
await Promise.all([
  ...busy.map((market) => watch("busy", market)),
  ...quiet.map((market) => watch("quiet", market)),
  ...unknown.map((market) => watch("unknown", market)),
]);
