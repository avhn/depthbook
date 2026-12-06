import { createOrderBook, type OrderBook } from "depthbook";
import { binance } from "depthbook/binance";
import { coinbase } from "depthbook/coinbase";
import { okx } from "depthbook/okx";
import { kraken } from "depthbook/kraken";
import { bybit } from "depthbook/bybit";

async function smoke(name: string, book: OrderBook) {
  let started: number | undefined,
    gaps = 0;
  book.on("status", (status) => {
    if (status.state === "live" && started === undefined) {
      started = book.getSnapshot().seq ?? 0;
      console.log(name, "live", started);
    }
  });
  book.on("error", (error) => console.error(name, error.code, error.message));
  book.on("resync", () => gaps++);
  book.start();
  const deadline = Date.now() + 15000;
  while (started === undefined && Date.now() < deadline) await Bun.sleep(100);
  if (started !== undefined) await Bun.sleep(15000);
  const { status, seq, checksum, updates } = book.getSnapshot();
  const { bids, asks } = book.getView({ levels: 5 });
  console.log(
    name,
    JSON.stringify({
      state: status.state,
      seq,
      checksum,
      updates,
      resyncs: gaps,
      bids: bids.map((row) => [row.price, row.size]),
      asks: asks.map((row) => [row.price, row.size]),
    }),
  );
  if (
    status.state !== "live" ||
    seq === started ||
    gaps ||
    bids.length !== 5 ||
    asks.length !== 5 ||
    (name === kraken.name && checksum !== "verified")
  )
    process.exitCode = 1;
  book.close();
}
await Promise.all([
  smoke("Binance", createOrderBook({ adapter: binance, symbol: "BTCUSDT" })),
  smoke("OKX", createOrderBook({ adapter: okx, symbol: "BTC-USDT" })),
  smoke("Coinbase", createOrderBook({ adapter: coinbase, symbol: "BTC-USD" })),
  smoke(kraken.name, createOrderBook({ adapter: kraken, symbol: "BTC/USD" })),
  smoke(bybit.name, createOrderBook({ adapter: bybit, symbol: "BTCUSDT" })),
]);
