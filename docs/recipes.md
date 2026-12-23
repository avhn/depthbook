# Recipes

Every block below is a file from the repository, and CI compiles all of them. The [API reference](api.md) explains the names they use.

## Connect your own exchange

A feed needs an address, a function that reads its messages and a rule for what may follow what. The engine does the rest: it checks prices and sizes, sorts them, retries and resynchronizes.

Keep everything that belongs to one connection inside `connect`, which runs again for each new one. Return an empty array for messages without prices, such as heartbeats, because they prove that the exchange still answers. Throw a `BookError` with the code `rejected` when another attempt cannot help, and any other error when a message makes no sense.

This exchange is made up and sends bids only. Its host does not exist, so play messages into it with `createReplay`, as in [the test below](#test-without-a-network).

[examples/recipes/adapter.ts](https://github.com/avhn/depthbook/blob/main/examples/recipes/adapter.ts)

```ts
import { BookError, defineAdapter, type Frame } from "depthbook";

// The messages of this feed: snapshot|1|10.02|2, update|2|10.03|3, heartbeat, error|reason
export const quotes = defineAdapter({
  name: "Example",
  connect(symbol: "ABC-USD", options?: { region: "eu" | "us" }) {
    return {
      url: `wss://${options?.region ?? "eu"}.example.invalid/${symbol}`,
      parse(text): Frame[] {
        const [type, id = "", price = "", size = ""] = text.split("|");
        if (type === "heartbeat") return [];
        if (type === "error") throw new BookError("rejected", id);
        if ((type !== "snapshot" && type !== "update") || !/^\d+$/.test(id)) {
          throw new Error("Unexpected message");
        }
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

If the exchange numbers its messages differently, see how the built-in adapters do it in [architecture](architecture.md#rules-per-exchange).

## Switch between exchanges

A list of markets has the type `OrderBookOptions[]`. When the market changes, the hook closes the old connection and opens the new one. The ladder is empty in between, so prices of two markets never mix.

[examples/recipes/switcher.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/switcher.tsx)

```tsx
import { useState } from "react";
import type { OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { OrderBookLadder, useOrderBook } from "depthbook/react";

const markets: OrderBookOptions[] = [
  { adapter: binance, symbol: "BTCUSDT" },
  { adapter: coinbase, symbol: "BTC-USD" },
  { adapter: kraken, symbol: "BTC/USD", adapterOptions: { depth: 25 } },
];

export function Switcher() {
  const [market, setMarket] = useState(markets[0]!);
  const view = useOrderBook(market, { levels: 15 });
  return (
    <>
      {markets.map((option) => (
        <button
          key={option.adapter.name}
          type="button"
          aria-pressed={option === market}
          onClick={() => setMarket(option)}
        >
          {option.adapter.name}
        </button>
      ))}
      <OrderBookLadder view={view} />
    </>
  );
}
```

## Share one connection between components

Create the book in the closest common parent, start it in an effect and pass it down. Hooks that get a book only read it. If the market can change, add it to the dependencies of `useMemo`. On a server, do not keep a book in a module variable, because every request would share it.

[examples/recipes/shared.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/shared.tsx)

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

## Tell people what is wrong

The status carries the error, so one selector is enough. While the book retries, its state is `resyncing`, with the reason and the delay. After a refusal it stays in `error`: show the message, because nothing more will happen on its own.

[examples/recipes/recovery.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/recovery.tsx)

```tsx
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
```

React renders at most once per display frame, so it can miss a state that lasts less than a frame. To log every interruption, use `book.on("error", listener)`.

## Render only when one value changes

This component groups prices in steps of 0.05 and shows the size of the best bid. It does not render while other prices move.

[examples/recipes/selection.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/selection.tsx)

```tsx
import type { OrderBook } from "depthbook";
import { useOrderBook } from "depthbook/react";

export function GroupedBid({ book }: { book: OrderBook }) {
  const size = useOrderBook(book, { grouping: "0.05", levels: 5 }, (view) => view.bids[0]?.size);
  return <output>{size ?? "No bids"}</output>;
}
```

## Use it in Next.js

Hooks need a client component. A server component can pass it a symbol, but not a book or a function. The server renders an empty ladder, and the browser connects after hydration. CI compiles this file, but it has not been run in a Next.js app.

[examples/recipes/client.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/client.tsx)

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

## Test without a network

`createMockFeed` is enough to see that a component shows a book. `createReplay` lets the test decide which message arrives when. With a clock of your own, timeouts and retries take no time at all: [the one used here](https://github.com/avhn/depthbook/blob/main/tests/helper.ts) is short enough to copy.

[tests/recipes.test.tsx](https://github.com/avhn/depthbook/blob/main/tests/recipes.test.tsx)

```tsx
import { afterEach, expect, test } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";
import { createOrderBook } from "depthbook";
import { createMockFeed, createReplay } from "depthbook/testing";
import { quotes } from "../examples/recipes/adapter.js";
import { GroupedBid } from "../examples/recipes/selection.js";
import { Health } from "../examples/recipes/recovery.js";
import { clock } from "./helper.js";

afterEach(cleanup);

test("shows a simulated market", async () => {
  const time = clock();
  const feed = createMockFeed(() => 0.5);
  const book = createOrderBook({ ...feed.options, scheduler: time.scheduler });
  const screen = render(<GroupedBid book={book} />);
  await act(async () => {
    book.start();
    await Promise.resolve();
    time.advance(16);
  });
  expect(screen.getByText("0.7700")).toBeDefined();
  book.close();
});

function open() {
  const time = clock();
  const replay = createReplay();
  const book = createOrderBook({
    adapter: quotes,
    symbol: "ABC-USD",
    transport: replay.transport,
    scheduler: time.scheduler,
    staleMs: 100,
  });
  const screen = render(
    <>
      <GroupedBid book={book} />
      <Health book={book} />
    </>,
  );
  // The component shows errors. Without a listener, a refusal is also logged.
  book.on("error", () => {});
  book.start();
  replay.open();
  return { time, replay, screen };
}

test("hides the price of a silent feed and says when it tries again", () => {
  const { time, replay, screen } = open();
  act(() => {
    replay.send("snapshot|1|10.02|2");
    replay.send("update|2|10.03|3");
    time.advance(16);
  });
  expect(screen.getByText("5")).toBeDefined();
  act(() => time.advance(100));
  expect(screen.getByText("No bids")).toBeDefined();
  expect(screen.getByText("Connection lost (stale). Next attempt in 250 ms.")).toBeDefined();
});

test("explains why a market does not open", () => {
  const { time, replay, screen } = open();
  act(() => {
    replay.send("error|Unknown symbol");
    time.advance(16);
  });
  expect(screen.getByText("Example ABC-USD: Unknown symbol")).toBeDefined();
});
```

To test one of the built-in adapters, record its messages and send them in order. Keep the original text for Kraken, whose checksum counts the zeros in it. Binance also needs its REST snapshot: `createReplay(snapshot)`.

## Print prices from a script or server

`intervalMs` limits how often you are called, not how often the book is updated. Close the book when the job that needs it ends. `import.meta.main` needs Bun or Node.js 24.2, so leave that line out in older versions and call the function yourself.

[examples/recipes/server.ts](https://github.com/avhn/depthbook/blob/main/examples/recipes/server.ts)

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

## Use it in React Native

`useOrderBook` and `useOrderBookLadder` need no DOM. Render their rows with native lists, and leave out the ready-made components, `getRowProps` and the stylesheet. The [Expo example](https://github.com/avhn/depthbook/blob/main/examples/expo/README.md) does this with a simulated market, Binance, OKX, Coinbase and Bybit. It closes the book while the app is in the background.

Kraken does not work there, because Hermes cannot give the adapter [the digits](usage-policy.md#kraken) that Kraken's checksum needs. The example is type checked and bundled for iOS and Android, but it has not been tried on a device.
