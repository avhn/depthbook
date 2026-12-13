import { createOrderBook } from "depthbook";
import { binance } from "depthbook/binance";

export function readMarket() {
  const book = createOrderBook({ adapter: binance, symbol: "ETHUSDT", intervalMs: 250 });
  book.on("error", (error) => console.warn(error.code));
  book.subscribe(() => {
    if (book.getSnapshot().status.state === "live") console.log(book.getView({ levels: 1 }).mid);
  });
  book.start();
  return book.close;
}

if (import.meta.main) setTimeout(readMarket(), 15000);
