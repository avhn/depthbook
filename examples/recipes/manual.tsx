import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createManualBook, type ManualPrices } from "depthbook";
import { OrderBookLadder } from "depthbook/react";

/** The connection that your app already has. It hands over the whole book after every change, and
 * null when it breaks. The function that it returns ends that, so nothing arrives late. */
export type Follow = (
  symbol: string,
  onPrices: (prices: ManualPrices | null) => void,
) => () => void;

/** Create `follow` outside of the component, because another function is another connection. */
export function OwnMarket({ symbol, follow }: { symbol: string; follow: Follow }) {
  // Another symbol begins with a book of its own, and not with the prices of the last one.
  const market = useMemo(() => ({ symbol, follow, book: createManualBook() }), [symbol, follow]);
  const { book } = market;
  useEffect(() => {
    const { symbol, follow, book } = market;
    const stop = follow(symbol, (prices) => {
      if (!prices) return book.clear();
      try {
        book.replace(prices);
      } catch (error) {
        // The book is empty now. It fills again with the next message that can be read.
        console.warn(error);
      }
    });
    return () => {
      stop();
      book.clear();
    };
  }, [market]);

  const view = useSyncExternalStore(
    book.subscribe,
    () => book.getView({ levels: 10, quote: true }),
    // A server has no connection.
    () => null,
  );
  if (!view) return <p>No prices</p>;
  const last = view.asks.at(-1);
  return (
    <>
      <OrderBookLadder view={view} />
      {last && (
        <p>
          {last.total} for {last.quoteTotal}
        </p>
      )}
    </>
  );
}
