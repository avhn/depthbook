import type { OrderBook } from "depthbook";
import { okx } from "depthbook/okx";
import {
  DepthChart,
  OrderBookLadder,
  SyncStatusBadge,
  useOrderBook,
  useOrderBookConnection,
  useOrderBookStatus,
} from "depthbook/react";

export function Market() {
  const book = useOrderBookConnection({ adapter: okx, symbol: "ETH-USDT" });
  return (
    <>
      <Status book={book} />
      <Depth book={book} />
      <Ladder book={book} />
    </>
  );
}

function Status({ book }: { book: OrderBook }) {
  return <SyncStatusBadge status={useOrderBookStatus(book)} />;
}

function Depth({ book }: { book: OrderBook }) {
  return <DepthChart view={useOrderBook(book, { levels: 500 })} />;
}

function Ladder({ book }: { book: OrderBook }) {
  return <OrderBookLadder view={useOrderBook(book, { levels: 15 })} />;
}
