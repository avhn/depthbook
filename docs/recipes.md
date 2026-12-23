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

Call `useOrderBookConnection` in the closest common parent and pass the book down. The parent does not render when prices change, only the components that read them do. Each of them can ask for as many levels as it needs. On a server, do not keep a book in a module variable, because every request would share it.

[examples/recipes/shared.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/shared.tsx)

```tsx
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
```

## Show many markets at once

Every market is a connection of its own, so ask for few levels where the exchange lets you choose. With dozens of markets, open a few per second, because [the exchanges limit that](usage-policy.md#exchanges). The selector rounds the midpoint, and a row renders again only when that text changes.

[examples/recipes/tickers.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/tickers.tsx)

```tsx
import type { OrderBookOptions, OrderBookView } from "depthbook";
import { kraken } from "depthbook/kraken";
import { okx } from "depthbook/okx";
import { useOrderBook } from "depthbook/react";

const markets: OrderBookOptions[] = [
  { adapter: kraken, symbol: "BTC/USD", adapterOptions: { depth: 10 } },
  { adapter: kraken, symbol: "ETH/USD", adapterOptions: { depth: 10 } },
  { adapter: okx, symbol: "SOL-USDT" },
];

const midpoint = (view: OrderBookView) => view.mid?.toFixed(2);

function Ticker({ market }: { market: OrderBookOptions }) {
  const price = useOrderBook(market, {}, midpoint);
  return (
    <li>
      {market.symbol} {price ?? "No price"}
    </li>
  );
}

export function Tickers() {
  return (
    <ul>
      {markets.map((market) => (
        <Ticker key={`${market.adapter.name} ${market.symbol}`} market={market} />
      ))}
    </ul>
  );
}
```

## Tell people what is wrong

The status carries the error. While the book retries, its state is `resyncing`, with the reason and the delay. The delay does not count down. After a refusal the state stays `error`. Show the message then, because nothing more happens until somebody calls `start`. An unknown Binance symbol is retried in a browser, so there the message comes with `resyncing`.

[examples/recipes/recovery.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/recovery.tsx)

```tsx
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
```

React can skip a state that ends right away. To log every interruption, use `book.on("error", listener)`.

## Select a price

Selecting a row in the ladder fills in the price in this form. The ladder is a component of its own, because it can render with every display frame and the form does not have to.

[examples/recipes/alert.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/alert.tsx)

```tsx
import { useState } from "react";
import type { OrderBook } from "depthbook";
import { OrderBookLadder, useOrderBook } from "depthbook/react";

/** A form for a price alert. Selecting a row in the ladder fills in its price. */
export function AlertForm({ book, onSave }: { book: OrderBook; onSave: (price: string) => void }) {
  const [price, setPrice] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(price);
      }}
    >
      <label>
        Tell me when the price reaches
        <input value={price} onChange={(event) => setPrice(event.target.value)} required />
      </label>
      <button>Save</button>
      <Prices book={book} onSelect={setPrice} />
    </form>
  );
}

function Prices({ book, onSelect }: { book: OrderBook; onSelect: (price: string) => void }) {
  const view = useOrderBook(book, { levels: 50 });
  return (
    <OrderBookLadder view={view} layout="stacked" onSelectLevel={({ price }) => onSelect(price)} />
  );
}
```

`side` says where the level was found: an `ask` is a price at which somebody sells. With `grouping`, the price is the edge of its group, so a bid is rounded down and an ask up.

## Choose the grouping

A step of 0.5 suits BTC and hides every price of a coin that costs 0.00001. `groupingSteps` looks at a market and returns the steps that fit its prices.

[examples/recipes/grouping.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/grouping.tsx)

```tsx
import { useState } from "react";
import { groupingSteps, type OrderBook } from "depthbook";
import { useOrderBook } from "depthbook/react";

/** A menu of price steps for the market of this book. Another market needs another `key`. */
export function GroupingSelect({
  book,
  value,
  onChange,
}: {
  book: OrderBook;
  value: string | undefined;
  onChange: (grouping: string | undefined) => void;
}) {
  const latest = useOrderBook(book, { levels: 500 }, groupingSteps);
  // Keep the first ones, so an option does not vanish while somebody chooses.
  const [steps, setSteps] = useState(latest);
  if (!steps.length && latest.length) setSteps(latest);
  return (
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">None</option>
      {steps.map((step) => (
        <option key={step}>{step}</option>
      ))}
    </select>
  );
}
```

The menu belongs next to a ladder with `useOrderBook(book, { levels: 20, grouping })`. Reset `grouping` when somebody changes the market.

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
  expect(screen.queryByText("No bids")).toBeNull();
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
  expect(screen.getByText("Connection lost. Next attempt in 1 s.")).toBeDefined();
});

test("explains why a market does not open, and tries again when asked to", () => {
  const { replay, screen } = open();
  act(() => replay.send("error|Unknown symbol"));
  expect(screen.getByText("Example ABC-USD: Unknown symbol")).toBeDefined();
  act(() => screen.getByRole("button").click());
  expect(screen.getByText("Waiting for prices.")).toBeDefined();
});
```

To test one of the built-in adapters, record its messages and send them in order. Keep the original text for Kraken, whose checksum counts the zeros in it. Binance also needs its REST snapshot: `createReplay(snapshot)`.

## Answer requests on a server

Open one book when the server starts and answer every request from it. `readOrderBook` would open a connection per request, which takes a second or more and soon reaches the limits of the exchange. While the book is not live, say so with a 503 instead of sending an empty book.

[examples/recipes/server.ts](https://github.com/avhn/depthbook/blob/main/examples/recipes/server.ts)

```ts
import { createServer } from "node:http";
import { createOrderBook, type OrderBookOptions } from "depthbook";

/** Answers every request from the same book, which opens and closes together with the server. */
export function serve(market: OrderBookOptions, port: number) {
  const book = createOrderBook(market);
  book.on("error", (error) => console.warn(error.message));
  const server = createServer((_request, response) => {
    const isLive = book.getSnapshot().status.state === "live";
    response.writeHead(isLive ? 200 : 503, { "Content-Type": "application/json" });
    response.end(JSON.stringify(isLive ? book.getView({ levels: 10 }) : { error: "Not in sync" }));
  });
  return server.on("listening", book.start).on("close", book.close).listen(port);
}
```

`serve({ adapter: binance, symbol: "ETHUSDT" }, 3000)` starts it and returns the server. `server.close()` ends both.

After `close()`, Node.js keeps running until the exchange has confirmed the end of the connection. In December 2026, that took Binance six to ten seconds and the others less than half a second. A script that must not wait can call `process.exit()`.

## Use it in React Native

`useOrderBook` and `useOrderBookLadder` need no DOM. Render their rows with native lists, and leave out the ready-made components, `getRowProps` and the stylesheet. The [Expo example](https://github.com/avhn/depthbook/blob/main/examples/expo/README.md) does this with a simulated market, Binance, OKX, Coinbase and Bybit. It closes the book while the app is in the background.

Kraken does not work there, because Hermes cannot give the adapter [the digits](usage-policy.md#kraken) that Kraken's checksum needs. The example is type checked and bundled for iOS and Android, but it has not been tried on a device.
