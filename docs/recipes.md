# Order book recipes

These examples use public data only. See the [API reference](api.md) for signatures and [architecture](architecture.md) for sequence, depth and precision limits. The code blocks match type-checked source files.

## How do I write a custom adapter?

Use `defineAdapter` to carry the symbol literal and settings from `connect` into `createOrderBook`. This intentionally fictional, one-sided feed accepts a snapshot followed by absolute updates. Its hostname cannot resolve. Use the replay transport below, not a network connection. Real adapters must also validate product routing, timestamps and any exchange-specific checksum. Keep per-connection state inside `connect`.

[Checked source](../examples/recipes/adapter.ts)

```ts
import { defineAdapter, type Frame } from "depthbook";

// Example wire format: snapshot|sequence|price|size or update|sequence|price|size.
export const quotes = defineAdapter({
  name: "One-sided sample",
  connect(symbol: "ABC-USD", options?: { region: "eu" | "us" }) {
    return {
      url: `wss://${options?.region ?? "eu"}.example.invalid/${symbol}`,
      parse(text): Frame[] {
        const fields = text.split("|");
        const [type, id, price, size] = fields;
        if (
          fields.length !== 4 ||
          !id ||
          !/^\d+$/.test(id) ||
          !price ||
          !size ||
          (type !== "snapshot" && type !== "update")
        )
          throw new Error("Invalid quote");
        return [
          {
            kind: type === "snapshot" ? "snapshot" : "delta",
            seq: Number(id),
            ts: Date.now(),
            bids: [[price, size]],
            asks: [],
          },
        ];
      },
    };
  },
  sequence: (previous, delta) => (delta.seq === previous + 1 ? "apply" : "gap"),
});
```

## How do I use depthbook in a Next.js App Router page?

Put this component in a client entry module. A Server Component can pass a serializable symbol such as `BTC-USD`, not a book, socket or callback. The initial render has empty sides; the hook opens the connection in an effect. Here the price and size scales are presentation choices for this pair, not exchange metadata. See [the client boundary](https://nextjs.org/docs/app/api-reference/directives/use-client). The component is type checked here, not tested in a Next.js application.

[Checked source](../examples/recipes/client.tsx)

```tsx
"use client";

import { coinbase, type CoinbaseSymbol } from "depthbook/coinbase";
import { OrderBookLadder, useOrderBook, createLadderFormat } from "depthbook/react";
import "depthbook/react/styles.css";

export default function MarketClient({ symbol }: { symbol: CoinbaseSymbol }) {
  const view = useOrderBook({ adapter: coinbase, symbol }, { levels: 30 });
  const format = createLadderFormat(view, { price: 2, size: 8 });
  return <OrderBookLadder view={view} {...format} />;
}
```

## How can two React components share a single feed?

Create the book once in the common owner, start it in an effect, and return its close function. Borrowing this object from two hooks does not open additional sockets. For a changing symbol, include the symbol in the memo dependencies. Do not share a mutable module singleton across SSR requests.

[Checked source](../examples/recipes/shared.tsx)

```tsx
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
```

## How do I select one grouped price level?

This selector returns only the size of the best five-cent bid bucket. It stays unchanged when another bucket moves. Grouping uses the original decimal strings. Formatting the result is independent: `createLadderFormat` affects labels, not the selected value, and a formatted price is never a row key.

[Checked source](../examples/recipes/selection.tsx)

```tsx
import type { OrderBook } from "depthbook";
import { useOrderBook } from "depthbook/react";

export function GroupedBid({ book }: { book: OrderBook }) {
  const size = useOrderBook(book, { grouping: "0.05", levels: 5 }, (view) => view.bids[0]?.size);
  return <output>{size ?? "No bids"}</output>;
}
```

## How should a UI handle stale depth and resync?

Hide untrusted prices. A coalesced render can skip a transient stale phase, so subscribe to status and resync directly for a notice. A retry event carries the failure code and scheduled delay, not a guarantee that the connection will succeed. A live transition clears the notice. Use `book.close()` to stop retries.

[Checked source](../examples/recipes/recovery.tsx)

```tsx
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
```

## How do I test market depth without a WebSocket?

These two tests run with `bun test tests/recipes.test.tsx`, Testing Library and the happy-dom preload. The [fake clock](../tests/helper.ts) implements `Scheduler`: after stores a cancellable deadline, frame advances at 16 ms and random returns zero. Advancing time drains due callbacks in order. The mock schedules its first snapshot on a microtask and subsequent ticks on real timers; close it after the initial render. Use `createReplay` for fully controlled frames and retry timing. The second test sends two bids into the same bucket, then verifies a 100 ms timeout and the first 250 ms retry delay.

[Checked source](../tests/recipes.test.tsx)

```tsx
import { expect, test } from "bun:test";
import { act, render } from "@testing-library/react";
import { createOrderBook } from "depthbook";
import { createMockFeed, createReplay } from "depthbook/testing";
import { quotes } from "../examples/recipes/adapter.js";
import { GroupedBid } from "../examples/recipes/selection.js";
import { Health } from "../examples/recipes/recovery.js";
import { clock } from "./helper.js";

test("mock quote without a network connection", async () => {
  const time = clock();
  const mock = createMockFeed(() => 0.5);
  const book = createOrderBook({ ...mock.options, scheduler: time.scheduler });
  const ui = render(<GroupedBid book={book} />);
  try {
    await act(async () => {
      book.start();
      await Promise.resolve();
      time.advance(16);
    });
    expect(ui.getByText("0.7700")).toBeDefined();
  } finally {
    ui.unmount();
    book.close();
  }
});

test("manual replay clears the quote on timeout and reports the retry", () => {
  const time = clock();
  const replay = createReplay();
  const book = createOrderBook({
    adapter: quotes,
    symbol: "ABC-USD",
    transport: replay.transport,
    scheduler: time.scheduler,
    staleMs: 100,
  });
  const ui = render(
    <>
      <GroupedBid book={book} />
      <Health book={book} />
    </>,
  );
  try {
    act(() => {
      book.start();
      replay.open();
      replay.send("snapshot|1|10.02|2");
      replay.send("update|2|10.03|3");
      time.advance(16);
    });
    expect(ui.getByText("5")).toBeDefined();
    act(() => time.advance(100));
    expect(ui.getByText("No bids")).toBeDefined();
    expect(ui.getByText("stale: retry in 250 ms")).toBeDefined();
  } finally {
    ui.unmount();
    book.close();
  }
});
```

## How do I read the top of book in Bun or Node.js?

Run `bun examples/recipes/server.ts` for a 15-second public stream. For Node.js use an ESM project with the package installed and native WebSocket, fetch and AbortController. On Node 24.2+ the entry guard uses `import.meta.main`; otherwise call the exported function and retain its cleanup handle yourself. A timer controls notifications, not ingestion. In a service, close the book when the owning job stops. Do not use live market calls as CI assertions.

[Checked source](../examples/recipes/server.ts)

```ts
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
```

## Does depthbook support React Native?

Try the [standalone Expo example](https://github.com/avhn/depthbook/blob/main/examples/expo/README.md). It starts with an offline mock and lets you select Binance, OKX, Coinbase or Bybit. `useOrderBook` reads sync status and `useOrderBookLadder` supplies price-keyed rows for native `FlatList` views. Both hooks borrow one book, which the screen closes when it leaves the foreground. Use native views and accessibility props, not the web ladder, badge, canvas chart, `getRowProps` or CSS.

The example omits Kraken because the Hermes version pinned by React Native 0.88.1 does not supply the [JSON reviver source text](usage-policy.md#kraken-runtime-requirement) needed for its checksum. Type checking and Metro bundling are not device or live-feed tests. Verify networking, lifecycle transitions and runtime APIs on your target devices.
