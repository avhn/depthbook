import type { OrderBook, SyncStatus } from "depthbook";
import { SyncStatusBadge, useOrderBookStatus } from "depthbook/react";

function explain(status: SyncStatus) {
  switch (status.state) {
    case "live":
      return "Live";
    case "resyncing":
      return `Connection lost. Next attempt in ${Math.ceil(status.delay / 1000)} s.`;
    case "error":
      return status.error.message;
    default:
      return "Waiting for prices.";
  }
}

export function Health({ book }: { book: OrderBook }) {
  const status = useOrderBookStatus(book);
  return (
    <>
      <SyncStatusBadge status={status}>{explain(status)}</SyncStatusBadge>
      {status.state === "error" && <button onClick={book.start}>Try again</button>}
    </>
  );
}
