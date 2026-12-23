import type { OrderBookOptions } from "depthbook";
import { useOrderBook, useOrderBookConnection } from "depthbook/react";
import { Health } from "./recovery.js";

export function BestAsk({ market }: { market: OrderBookOptions }) {
  const book = useOrderBookConnection(market);
  const price = useOrderBook(book, { levels: 1 }, (view) => view.asks[0]?.price);
  return (
    <>
      <output>{price ?? "No price"}</output>
      <Health book={book} />
    </>
  );
}
