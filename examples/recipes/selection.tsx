import type { OrderBook } from "depthbook";
import { useOrderBook } from "depthbook/react";

export function GroupedBid({ book }: { book: OrderBook }) {
  const size = useOrderBook(book, { grouping: "0.05", levels: 5 }, (view) => view.bids[0]?.size);
  return <output>{size ?? "No bids"}</output>;
}
