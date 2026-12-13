import { createOrderBook } from "depthbook";
import { binance } from "depthbook/binance";

export function watchTop() {
  const book = createOrderBook({ adapter: binance, symbol: "BTCUSDT" });
  book.on("error", (error) => console.warn(error.code, error.message));
  book.subscribe(() => {
    if (book.getSnapshot().status.state !== "live") return;
    const { bids, asks } = book.getView({ levels: 1 });
    console.log(bids[0]?.price, asks[0]?.price);
  });
  book.start();
  return book.close;
}
if (import.meta.main) setTimeout(watchTop(), 15000);
