# Recipes

Every block with a file name above it is a file from the repository, and CI compiles all of them. The [API reference](api.md) explains the names they use.

## Connect your own exchange

An adapter needs an address, a function that reads the messages and a rule for what may follow what. The book does the rest: it checks prices and sizes, sorts them, retries and resynchronizes.

This exchange is made up, but works like many real ones. It wants a subscription, and every update names the one before:

[examples/recipes/adapter.ts](https://github.com/avhn/depthbook/blob/main/examples/recipes/adapter.ts)

```ts
import { BookError, defineAdapter, type Frame, type Level } from "depthbook";

// {"id":8,"after":7,"time":1766500000123,"bids":[["10.02","0"],["10.01","5"]],"asks":[]}
interface Update {
  readonly full?: boolean;
  readonly id: number;
  readonly after?: number;
  readonly time: number;
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
}
// A heartbeat, or the answer to a ping or a subscription.
interface Reply {
  readonly error?: string;
  readonly bids?: undefined;
}

export const acme = defineAdapter({
  name: "Acme",
  connect: (symbol: `${string}-${string}`, options?: { region: "eu" | "us" }) => ({
    url: `wss://${options?.region ?? "eu"}.acme.example/book`,
    subscribe: [JSON.stringify({ subscribe: symbol })],
    ping: "ping",
    parse(text): Frame[] {
      const message = JSON.parse(text) as Update | Reply;
      if (!message.bids) {
        if (message.error) throw new BookError("rejected", message.error);
        return [];
      }
      const { full, id: seq, after: prevSeq, time: ts, bids, asks } = message;
      return [{ kind: full ? "snapshot" : "delta", seq, prevSeq, ts, bids, asks }];
    },
  }),
  sequence: (previous, delta) => (delta.prevSeq === previous ? "apply" : "gap"),
});
```

- Keep everything that belongs to one connection inside `connect`, which runs again for each new one.
- Return an empty array for messages without prices. They still count, because they prove that the exchange answers.
- Throw a `BookError` with the code `rejected` if another attempt cannot help, and any other error if a message makes no sense. The book puts the name of the exchange and the symbol in front of your text.

Leave out what your exchange does not need, and add what it does:

| If the exchange                              | Then                                                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| counts its updates one by one                | leave out `prevSeq`, and let `sequence` compare `delta.seq === previous + 1`                                                       |
| sends one update for a range of numbers      | give the frame the first one as `firstSeq` and the last one as `seq`, and let `sequence` compare `delta.firstSeq === previous + 1` |
| has the first snapshot at an HTTP address    | see the second adapter below                                                                                                       |
| sends a checksum                             | give it to the frame as `checksum`, and add a function `checksum` next to `sequence`                                               |
| keeps only the best levels up to date        | add `depth` next to `url`, with their number                                                                                       |
| closes every connection after a certain time | add `lifetimeMs` next to `url`, so that the book changes over before that                                                          |

If the snapshot has to be requested, it overlaps with the updates that arrive in the meantime. This adapter says how to join them. The number `limit` tells the book that there may be more levels than it has got:

[examples/recipes/snapshot.ts](https://github.com/avhn/depthbook/blob/main/examples/recipes/snapshot.ts)

```ts
import { defineAdapter, type Frame, type Level } from "depthbook";

interface Sides {
  readonly time: number;
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
}
// {"id":7,"time":1766500000100,"bids":[["10.02","2"]],"asks":[["10.05","1"]]}
interface Snapshot extends Sides {
  readonly id: number;
}
// {"from":6,"to":9,"time":1766500000123,"bids":[["10.02","0"]],"asks":[]}
interface Update extends Sides {
  readonly from: number;
  readonly to: number;
}

export const globex = defineAdapter({
  name: "Globex",
  connect: (symbol: `${string}_${string}`) => ({
    url: `wss://globex.example/updates/${symbol}`,
    ping: "ping",
    // Requested as soon as the socket is open. Updates wait until it is there.
    snapshot: {
      url: `https://globex.example/book/${symbol}?levels=500`,
      limit: 500,
      parse(json): Frame {
        const { id: seq, time: ts, bids, asks } = json as Snapshot;
        return { kind: "snapshot", seq, ts, bids, asks };
      },
    },
    parse(text): Frame[] | "confirmed" {
      // Asked right after the snapshot. No update came before the answer, so none is missing.
      if (text === "pong") return "confirmed";
      const { from: firstSeq, to: seq, time: ts, bids, asks } = JSON.parse(text) as Update;
      return [{ kind: "delta", firstSeq, seq, ts, bids, asks }];
    },
  }),
  // Without a first number, an update fits nowhere, because no comparison with NaN is true.
  sequence(previous, { firstSeq = NaN, seq }, first) {
    const next = previous + 1;
    // The snapshot has some of the updates that waited, and the next one may begin inside of it.
    if (first && seq < next) return "drop";
    const follows = first ? firstSeq <= next : firstSeq === next;
    return follows && seq >= next ? "apply" : "gap";
  },
});
```

The book is live when an update has joined the snapshot, or when `parse` returns `"confirmed"`. Without a ping that the exchange answers, a quiet market has to wait for its first update. If none comes within `staleMs`, the attempt fails with `stale`.

[`Feed`](api.md#feed), [`Frame`](api.md#frame) and [`Adapter`](api.md#adapter) describe all of this. For the rules of the built-in exchanges, see the [architecture](architecture.md#rules-per-exchange).

To test an adapter, record some messages and play them back with `createReplay`. If it asks for a snapshot over HTTP, pass the answer, as in [this test](https://github.com/avhn/depthbook/blob/main/tests/globex.test.ts): `createReplay({ snapshot })`.

[tests/acme.test.ts](https://github.com/avhn/depthbook/blob/main/tests/acme.test.ts)

```ts
import { expect, test } from "bun:test";
import { createOrderBook } from "depthbook";
import { createReplay } from "depthbook/testing";
import { acme } from "../examples/recipes/adapter.js";

function open() {
  const replay = createReplay();
  const book = createOrderBook({
    adapter: acme,
    symbol: "ABC-USD",
    transport: replay.transport,
  });
  book.on("error", () => {});
  book.start();
  replay.open();
  return { book, replay };
}

test("adds an update to the snapshot and notices when one is missing", () => {
  const { book, replay } = open();
  replay.send({ full: true, id: 7, time: 1, bids: [["10.02", "2"]], asks: [["10.05", "1"]] });
  replay.send({ heartbeat: true });
  replay.send({ id: 8, after: 7, time: 2, bids: [["10.03", "3"]], asks: [["10.05", "0"]] });
  expect(book.getView().bids.map(({ price }) => price)).toEqual(["10.03", "10.02"]);
  expect(book.getView().asks).toEqual([]);
  replay.send({ id: 10, after: 9, time: 3, bids: [["10.04", "1"]], asks: [] });
  expect(book.getView().bids).toEqual([]);
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", error: { code: "gap" } });
  book.close();
});

test("does not repeat a request that was refused", () => {
  const { book, replay } = open();
  replay.send({ error: "Unknown symbol" });
  expect(book.getSnapshot().status).toMatchObject({
    state: "error",
    error: { code: "rejected", message: "Acme ABC-USD: Unknown symbol" },
  });
});
```

## Use a connection that you already have

Some apps get the whole order book from their own server, over a connection that they need anyway. `createManualBook` takes such books as they are and gives you the same views as `createOrderBook`. It has no hook of its own, because `useSyncExternalStore` is all that it needs.

The book shows what it was given last, for as long as you let it. So this component clears it when the connection breaks, and starts with an empty one for every symbol. With `quote`, it can also say what everything costs that is offered down to the last row.

[examples/recipes/manual.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/manual.tsx)

```tsx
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
```

- Prices and sizes can be text or numbers. If your server sends objects, turn them into pairs: `bids.map(({ price, size }) => [price, size] as const)`.
- `quoteTotal / total` is the average price down to a row. Print it with as many decimals as your market has.
- Give it every level that your server sends. If those are only the best 20, the last group of a view with `grouping` can be too small, because the book cannot know that there is more.
- Without React, call `book.subscribe` and read `book.getView()` in the listener. It is called at once when the book changes, and not once per frame. If your server sends many messages per second, wait for the next frame before you draw.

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

Call `useOrderBookConnection` in the closest common parent and pass the book down. The parent does not render when prices change, only the components that read them do. Each of them can ask for as many levels as it needs. If a server renders this component, do not keep the book in a module variable, because all visitors would share it. To share one on purpose, see [answering requests](#answer-requests-on-a-server).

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

After a failure the state is `resyncing` until the book is live again, however many attempts that takes. The status has the last error, the number of failures since the book was last live and the wait before the next attempt. When the exchange refuses, the state is `error`. Show the message then, because nothing more happens until somebody calls `start`. A browser cannot tell that Binance does not know a symbol, so there such a book stays in `resyncing`.

[examples/recipes/recovery.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/recovery.tsx)

```tsx
import type { OrderBook, SyncStatus } from "depthbook";
import { SyncStatusBadge, useOrderBookStatus } from "depthbook/react";

function explain(status: SyncStatus) {
  switch (status.state) {
    case "live":
      return "Live";
    case "resyncing":
      return `Connection lost. Reconnecting, attempt ${status.attempt}.`;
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

To log every failure, use `book.on("error", listener)`.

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

A step of 0.5 suits BTC. On a coin that costs 0.00001, it leaves one row per side or none. `groupingSteps` looks at a market and returns the steps that fit its prices.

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

Hooks need a client component. A server component can pass it a symbol, but not a book or a function. The server renders an empty ladder, and the browser connects after hydration. This file has run in an app with Next.js 16.5, and CI compiles it.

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

`createTestMarket` creates a market with the prices you choose. It needs neither a network nor timers: prices are there as soon as a component is rendered, and `fail` shows what your app does when something goes wrong.

To be tested this way, a component has to take the market or the book as a prop. This one takes the market and opens the book itself:

[examples/recipes/price.tsx](https://github.com/avhn/depthbook/blob/main/examples/recipes/price.tsx)

```tsx
import type { OrderBookOptions } from "depthbook";
import { useOrderBook, useOrderBookConnection } from "depthbook/react";
import { Health } from "./recovery.js";

export function BestAsk({ market }: { market: OrderBookOptions }) {
  const book = useOrderBookConnection(market);
  const price = useOrderBook(book, { levels: 1 }, (view) => view.asks[0]?.price);
  return (
    <>
      <output>{price ?? "No price"}</output>
      <Health book={book} />
    </>
  );
}
```

Pass `market.options` to such a component, and `market.book` to one that expects a book, like `Health` from [the recipe above](#tell-people-what-is-wrong). In your app, the prop is `{ adapter: okx, symbol: "BTC-USDT" }`.

[tests/recipes.test.tsx](https://github.com/avhn/depthbook/blob/main/tests/recipes.test.tsx)

```tsx
import { afterEach, expect, test } from "bun:test";
import { act, cleanup, render, screen } from "@testing-library/react";
import { createTestMarket } from "depthbook/testing";
import { BestAsk } from "../examples/recipes/price.js";
import { Health } from "../examples/recipes/recovery.js";

afterEach(cleanup);
const prices = { bids: [["99", "2"]], asks: [["101", "1"]] } as const;

test("follows the best ask", () => {
  const market = createTestMarket(prices);
  render(<BestAsk market={market.options} />);
  expect(screen.getByText("101")).toBeDefined();
  act(() => market.set({ asks: [["100", "5"]] }));
  expect(screen.getByText("100")).toBeDefined();
});

test("shows no price while an update is missing", () => {
  const market = createTestMarket(prices);
  render(<BestAsk market={market.options} />);
  act(() => market.fail("gap"));
  expect(screen.getByText("No price")).toBeDefined();
  expect(screen.getByText("Connection lost. Reconnecting, attempt 1.")).toBeDefined();
  act(() => market.recover());
  expect(screen.getByText("101")).toBeDefined();
});

test("explains a refusal, and tries again when asked to", () => {
  const market = createTestMarket(prices);
  // A refusal that nobody listens to is logged.
  market.book.on("error", () => {});
  render(<Health book={market.book} />);
  act(() => market.fail("rejected", "Unknown symbol"));
  expect(screen.getByText("Test TEST: Unknown symbol")).toBeDefined();
  market.recover();
  act(() => screen.getByRole("button").click());
  expect(screen.getByText("Live")).toBeDefined();
});
```

`fail` takes the codes of a [`BookError`](api.md#errorcode), except `listener` and `timeout`, which no exchange can cause. `fail("stale")` is what follows when an exchange has been silent for `staleMs`.

This file is for `bun test`. In Vitest, import from `vitest` in the first line, and in Jest leave that line out. Like all tests of components, these need a DOM, for example from happy-dom or jsdom.

Jest also has to be told how to read ES modules. Start it with `NODE_OPTIONS=--experimental-vm-modules`, on Node.js 24.9 or newer if your tests are CommonJS. Or let Babel translate the package. Your presets then have to be in `babel.config.js` or in the Jest configuration, because a `.babelrc` does not apply to packages:

```js
transformIgnorePatterns: ["/node_modules/(?!depthbook/)"],
```

`createDemoMarket` from the same module moves by itself. That is good for a demo or while you work on the design, but its prices are random.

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
