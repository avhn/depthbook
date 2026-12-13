import { useEffect, useMemo } from "react";
import { createOrderBook, type OrderBook } from "depthbook";
import { okx } from "depthbook/okx";
import { DepthChart, useOrderBook } from "depthbook/react";

function Mid({ book }: { book: OrderBook }) {
  const mid = useOrderBook(book, {}, (view) => view.mid);
  return <output>{mid ?? "Waiting for quotes"}</output>;
}
export function SharedMarket() {
  const book = useMemo(() => createOrderBook({ adapter: okx, symbol: "ETH-USDT" }), []);
  useEffect(() => {
    book.start();
    return book.close;
  }, [book]);
  const view = useOrderBook(book, { levels: 40 });
  return (
    <>
      <Mid book={book} />
      <DepthChart view={view} />
    </>
  );
}
