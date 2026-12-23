import type { OrderBook, SyncStatus } from "depthbook";
import { SyncStatusBadge, useOrderBook } from "depthbook/react";

function explain(status: SyncStatus) {
  switch (status.state) {
    case "live":
      return "";
    case "resyncing":
      return `Connection lost (${status.error.code}). Next attempt in ${status.delay} ms.`;
    case "error":
      return status.error.message;
    default:
      return "Waiting for prices.";
  }
}

export function Health({ book }: { book: OrderBook }) {
  const status = useOrderBook(book, {}, (_, snapshot) => snapshot.status);
  return (
    <>
      <SyncStatusBadge status={status} />
      <p aria-live="polite">{explain(status)}</p>
    </>
  );
}
