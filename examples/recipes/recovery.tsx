import { useEffect, useState } from "react";
import type { OrderBook } from "depthbook";
import { useOrderBook, SyncStatusBadge } from "depthbook/react";

export function Health({ book }: { book: OrderBook }) {
  const status = useOrderBook(book, {}, (_, snapshot) => snapshot.status);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const stop = book.on("status", (s) => {
      if (s.state === "stale") setNotice("Quotes expired");
      if (s.state === "live") setNotice("");
    });
    const retry = book.on("resync", (s) => setNotice(`${s.error.code}: retry in ${s.delay} ms`));
    return () => {
      stop();
      retry();
    };
  }, [book]);
  return (
    <>
      <SyncStatusBadge status={status} />
      <p aria-live="polite">{notice}</p>
    </>
  );
}
