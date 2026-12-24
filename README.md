<h1 align="center"><img src="https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/logo.png" width="88" alt=""><br>depthbook</h1>

<p align="center">
  Realtime order books from public exchange feeds, for TypeScript and React.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/depthbook"><img alt="npm" src="https://img.shields.io/npm/v/depthbook"></a>
  <a href="https://github.com/avhn/depthbook/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/avhn/depthbook/ci.yml?branch=main&label=ci"></a>
  <a href="https://github.com/avhn/depthbook/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/avhn/depthbook"></a>
  <a href="#size"><img alt="Core: 7.9 kB gzip" src="https://img.shields.io/badge/core-7.9%20kB%20gzip-249af0"></a>
  <a href="#size"><img alt="Runtime dependencies: 0" src="https://img.shields.io/badge/dependencies-0-249af0"></a>
</p>

An exchange sends its order book as one snapshot followed by a stream of changes. Miss a single change and the prices on screen are wrong, with nothing to tell you so.

**depthbook checks every message by the rules of its exchange and shows no prices once it finds one missing.** It then reconnects and rebuilds the book from a new snapshot. Binance, OKX, Coinbase, Kraken and Bybit are built in, and no account or API key is needed. It is for showing and watching a market, not for trading on it.

<a href="https://avhn.github.io/depthbook/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/market-depth-dark.png"><img src="https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/market-depth.png" alt="The same order book twice. On the left it is in sync and shows a depth chart above ten bids and asks. On the right an update is missing: a line says which one, and all prices are gone."></picture></a>

The [demo](https://avhn.github.io/depthbook/) shows both. It starts with a simulated market, and a button loses one update on purpose. That works with the real exchanges too, except for Bybit.

## Install

```sh
npm install depthbook
```

Types are included, and nothing else gets installed. React 18 or newer is needed only for `depthbook/react`. To run the examples below in a new Node.js project, name the files `.mjs` or run `npm pkg set type=module` first.

## Quick start

Look at a market from the terminal, without installing anything. This needs Node.js 22 or newer:

```sh
npx depthbook binance BTCUSDT --levels 3
```

```text
Binance BTCUSDT  2026-12-23 04:27:21 UTC

     Price     Size    Total
  47159.31  0.00035  1.61823
  47159.22  0.00044  1.61788
  47159.21  1.61744  1.61744
  spread 0.01, midpoint 47159.205
  47159.20  1.30496  1.30496
  47159.19  0.00077  1.30573
  47159.18  0.00030  1.30603
```

With `--json` it prints one object per line: `exchange`, `symbol`, `ts`, `error` and all that [`getView`](docs/api.md#orderbookview) returns. `--help` lists the options and the exit codes.

Read the best prices once in a script:

```ts
import { readOrderBook } from "depthbook";
import { kraken } from "depthbook/kraken";

const { bids, asks } = await readOrderBook({ adapter: kraken, symbol: "BTC/USD" });
console.log(bids[0]?.price, asks[0]?.price);
```

The script ends once the exchange has confirmed the end of the connection. With Binance, that can take ten seconds.

Or follow them. When an update is missing, the loop gets the reason instead of prices, and goes on by itself:

```ts
import { streamOrderBook } from "depthbook";
import { okx } from "depthbook/okx";

for await (const { error, bids, asks } of streamOrderBook({ adapter: okx, symbol: "BTC-USDT" })) {
  if (error) console.warn(error.message);
  else console.log(bids[0]?.price, asks[0]?.price);
}
```

The body of the loop runs after a change, at most once every 16 ms. If it takes longer than that, nothing piles up: the next turn gets the newest prices. With `intervalMs: 1000` next to the symbol, it runs at most once per second. A failure and the first prices after it come without that wait.

In React, a hook connects when the component mounts and disconnects when it unmounts:

```tsx
import { okx } from "depthbook/okx";
import { OrderBookLadder, useOrderBook } from "depthbook/react";
import "depthbook/react/styles.css";

export function Market() {
  const view = useOrderBook({ adapter: okx, symbol: "BTC-USDT" }, { levels: 25 });
  return <OrderBookLadder view={view} />;
}
```

| You want                           | Use                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| To look at a market                | `npx depthbook`, with `--watch` to follow it                                                            |
| Prices once, in a script           | `readOrderBook`                                                                                         |
| Prices as they change, in a script | `for await` over `streamOrderBook`                                                                      |
| To answer requests on a server     | One `createOrderBook` that stays open, as in [this recipe](docs/recipes.md#answer-requests-on-a-server) |
| A component in React               | `useOrderBook`                                                                                          |
| Anything else                      | `createOrderBook`, which all of these are built on                                                      |
| Prices in a test                   | `createTestMarket`, which [needs no network](#testing-without-a-network)                                |

## Exchanges

| Import               | Symbol     | Levels per side                            | How a missing message is noticed                        |
| -------------------- | ---------- | ------------------------------------------ | ------------------------------------------------------- |
| `depthbook/binance`  | `BTCUSDT`  | 1000. Also 5000 or 7500 with `limit`       | Update ranges have to join up, starting at the snapshot |
| `depthbook/okx`      | `BTC-USDT` | 400                                        | Each update names the one before it                     |
| `depthbook/coinbase` | `BTC-USD`  | All                                        | One sequence counts every message on the connection     |
| `depthbook/kraken`   | `BTC/USD`  | 100. Also 10, 25, 500 or 1000 with `depth` | A checksum over the ten best levels                     |
| `depthbook/bybit`    | `BTCUSDT`  | 50. Also 1, 200 or 1000 with `depth`       | A level too many. Update numbers must grow but may skip |

All five are spot markets, read from public channels. Futures and perpetuals are not supported. On Bybit, a lost message that only changes sizes leaves no trace, so those sizes stay wrong until they change again. Prices appear within a few seconds of `start()`. Binance takes the longest, because its snapshot is a separate request. The exact rules are in [architecture](docs/architecture.md#rules-per-exchange).

Any other feed needs a function that returns its address and one that reads its messages. See [writing an adapter](docs/recipes.md#connect-your-own-exchange).

## When something goes wrong

| What happens                                             | What the book does                                                                                                           |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| An update is missing, or a checksum does not match       | Hides its prices, reconnects and starts from a new snapshot                                                                  |
| The connection breaks, or nothing arrives for 30 seconds | The same. It tries again within half a second, then waits longer each time, up to 30 seconds or as long as the exchange asks |
| The market is quiet, but the exchange still answers      | Opens a second connection, which takes over once it has caught up. The status stays `live`                                   |
| The exchange is about to close the connection            | Opens the next one first and changes over without hiding a price                                                             |
| The exchange does not know the symbol                    | Stops with the error code `rejected` and does not retry. `start()` tries again                                               |

Whatever interrupts the book also reaches the `error` event, with a code to branch on and a message that names the market:

```text
gap        Binance BTCUSDT: Update 105887264579 does not follow 105887264519
stale      Kraken BTC/USD: Waited 30000 ms for a snapshot
rejected   Bybit NOPEUSDT: Invalid symbol :[orderbook.50.NOPEUSDT]
```

A loop over `streamOrderBook` ends by throwing `rejected`. After every other error it goes on.

One case is different: in a browser, an unknown Binance symbol is not `rejected`. Binance does not let web pages read its answer, so the error is `transport`, the message says that the symbol may be wrong, and the book keeps trying.

The [API reference](docs/api.md#errorcode) lists all codes. For your users, `getSnapshot().status` says where the book is. Once started, a book is `connecting`, `live` or `resyncing`. While it is `resyncing`, its status keeps the reason. `error` means that the exchange has refused and the book has stopped. [This recipe](docs/recipes.md#tell-people-what-is-wrong) turns that into a sentence.

The tests lose, repeat and swap messages at random and check that the prices disappear. Another one compares live books with a complete simulated market. [What they show, and what they cannot](docs/architecture.md#what-the-tests-show), is in architecture.

## Reading the book

`createOrderBook` gives you a book that you start and close yourself:

```ts
import { createOrderBook } from "depthbook";
import { okx } from "depthbook/okx";

const book = createOrderBook({ adapter: okx, symbol: "BTC-USDT" });
book.on("error", (error) => console.warn(error.message));
book.subscribe(() => {
  if (book.getSnapshot().status.state !== "live") return;
  const { bids, asks } = book.getView({ levels: 20, grouping: "0.5" });
  console.log(bids[0]?.price, asks[0]?.price);
});
book.start();
```

A bid is an offer to buy and an ask an offer to sell. The highest bid and the lowest ask are the best ones, and the spread is what lies between them. `size` is how much is offered at a price, and `total` adds up the sizes from the best price to that one.

`getView` returns bids and asks with the best price first, the spread, the midpoint and the imbalance between the sides. Both sides are empty while the book is not `live`. A grouped bid is rounded down and an ask up, so a grouped price never looks better than the real one. A last group that the book knows only in part is left out.

Without grouping, prices and sizes are the exact text the exchange sent. Totals, spread and midpoint are numbers for display, without the noise of floating point: a spread of 0.1 is not 0.09999999999854481. `getSnapshot` returns everything but the prices, such as the status and the time of the last message. `book.close()` disconnects and empties the book, and `start()` opens it again.

With `quote: true`, every row also has its worth in the quote asset: `quoteSize` is price times size, and `quoteTotal` adds that up. So `quoteTotal / total` is the average price down to that row.

`book.subscribe(listener)` calls your function after a change, at most once per display frame, however many messages arrive. The demo can measure what that saves. In one run in headless Chrome, with 2,000 updates per second, a chart and a ladder with 50 levels per side:

| One render per | Updates applied per second | React renders per second |
| -------------- | -------------------------: | -----------------------: |
| Display frame  |                      2,000 |                       60 |
| Update         |                      1,302 |                    1,302 |

When the page cannot keep up, the simulated market slows down. A real one would not. This is a single short run. Press **Measure** on the [demo page](https://avhn.github.io/depthbook/) for the numbers of your browser.

## Prices that you already have

If your app has a connection of its own that sends the whole book each time, `createManualBook` does the rest: sorting, grouping, totals. It opens nothing and is 2.7 kB on its own.

```ts
import { createManualBook } from "depthbook";

const book = createManualBook();
book.subscribe(() => console.log(book.getView({ levels: 20, grouping: "0.5" })));
book.replace({ bids: [["99", "2"]], asks: [["101", "1"]] }); // after every message
book.clear(); // when the connection breaks
```

`getView` returns null before the first `replace` and after `clear`. A market without orders is a view with two empty sides. If `replace` cannot read a price or a size, it throws and the book is empty. Nothing here notices a missing message, so for a feed of single changes write [an adapter](docs/recipes.md#connect-your-own-exchange) instead. [This recipe](docs/recipes.md#use-a-connection-that-you-already-have) shows such a book in React.

## React

`useOrderBook` with options is all that one component needs. If several show the same market, open the connection once and pass the book to them, as in [this recipe](docs/recipes.md#share-one-connection-between-components):

| Hook                                         | Gives you                                                    | Renders the component again when                 |
| -------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------ |
| `useOrderBookConnection(options)`            | The book, connected for as long as the component is mounted  | You choose another market or setting             |
| `useOrderBookStatus(book)`                   | Its status, and the error if it has one                      | The status changes                               |
| `useOrderBook(book, { levels, grouping })`   | Rows, totals, spread and midpoint                            | The book changes, at most once per display frame |
| `useOrderBook(book, {}, (view) => view.mid)` | One value that you pick                                      | That value changes                               |
| `useOrderBookLadder(book, { levels })`       | Rows for your own markup, with display text and a bar length | The book changes, at most once per display frame |

The hooks need no DOM, so they should work in React Native too. `useOrderBook` and `useOrderBookLadder` also take options in place of the book, and then each call opens a connection of its own.

`OrderBookLadder`, `DepthChart` and `SyncStatusBadge` are ready-made components for the browser. The ladder shows bids and asks side by side, or stacked with the best prices in the middle, and mounts only the rows you can see and a few around them:

<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/ladder-dark.png"><img src="https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/ladder.png" width="480" alt="A stacked ladder: seven asks in red, the spread, and seven bids in green, each with price, size and total. The bid under the pointer is highlighted."></picture>

```tsx
<OrderBookLadder
  view={view}
  layout="stacked"
  onSelectLevel={({ side, price }) => console.log(side, price)}
/>
```

With `onSelectLevel`, people can select a row with a mouse, a finger or the keyboard. Prices keep moving meanwhile, so you get the level that was under the pointer when the press began, not the one that has taken its place. With the keyboard, the list follows the chosen price when rows come and go above it. [This recipe](docs/recipes.md#select-a-price) fills in a form with the price.

The chart shows the total size between the midpoint and each price:

<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/chart-dark.png"><img src="https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/chart.png" width="480" alt="A depth chart: bids in green fall towards the midpoint, asks in red rise behind it. A dot marks the price under the pointer. The line above says its price, the total up to there and the distance from the midpoint in percent."></picture>

```tsx
<DepthChart view={useOrderBook(book, { levels: 500 })} />
```

Point at a price to read it, touch it or use the arrow keys. Ask for a few hundred levels: in December 2026, 20 levels of BTC reached less than 0.02 percent to each side, and 500 levels 0.2 to 2.6 percent, depending on the exchange. `range={0.001}` shows 0.1 percent to each side.

`groupingSteps(view)` finds steps for `grouping` that suit a market, for a menu like the one in [this recipe](docs/recipes.md#choose-the-grouping).

The colors follow the `color-scheme` of your page. [CSS variables](docs/api.md#depthbookreact) change them, for example to a blue and an orange that color-blind people can tell apart. `labels` changes the words.

## Testing without a network

`createTestMarket` from `depthbook/testing` creates a market that does what your test says:

```tsx
const market = createTestMarket({ bids: [["99", "2"]], asks: [["101", "1"]] });
render(<BestAsk market={market.options} />);
act(() => market.set({ asks: [["100", "5"]] }));
act(() => market.fail("gap")); // the price has to disappear
act(() => market.recover());
```

There is nothing to wait for: when a call returns, every book on the market has changed. [This recipe](docs/recipes.md#test-without-a-network) has the component and complete tests.

`createDemoMarket()` simulates a market that moves by itself, for a demo or while you work on the design. `createReplay()` plays back recorded messages, to test [an adapter of your own](docs/recipes.md#connect-your-own-exchange).

## Size

Minified and gzipped, without React:

| Import                                  |          Size |
| --------------------------------------- | ------------: |
| `depthbook`                             |        7.9 kB |
| One exchange                            | 0.9 to 1.5 kB |
| `depthbook/react`, including the core   |       12.7 kB |
| `depthbook/testing`, including the core |        7.9 kB |

With a bundler, an app that imports only `createOrderBook` gets 6.6 kB, and one with only `createManualBook` 2.7 kB. CI fails when an import exceeds its budget or the size stated here.

## Compatibility

| Runtime      | Notes                                                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modules      | ES modules. `require` works from Node.js 22.12 on, and in TypeScript from 5.8 on with `"module": "nodenext"`.                                                                                |
| Browsers     | ES2022 with BigInt, WebSocket and fetch. CI runs the demo in Chrome, Firefox and WebKit, the engine of Safari.                                                                               |
| Node.js      | 22 or newer, which has WebSocket built in. CI runs the package on 22, 24 and 26.                                                                                                             |
| Bun          | 1.5.0 runs the tests.                                                                                                                                                                        |
| React        | 18 or newer. The tests run on both 18 and 19.                                                                                                                                                |
| React Native | An [Expo example](https://github.com/avhn/depthbook/blob/main/examples/expo/README.md) with native lists is type checked and bundled for iOS and Android. It has not been tried on a device. |

Kraken's checksum needs the numbers exactly as they were written. Reading them that way takes Chrome or Edge 114, Firefox 135, Safari 18.4, Node.js 21 or Bun 1.1.43. Hermes, the engine of React Native, cannot do it. There the adapter stops with `rejected` instead of guessing. [Details](docs/usage-policy.md#kraken).

## What it does not do

- Place orders, sign requests or read balances. It has no private channels: use the exchange's own SDK for those.
- Keep history. After a reconnect the book starts from a new snapshot.
- Promise that prices are right. `live` means that no message is known to be missing, not that the exchange is correct or your network fast. Do not trade on it.

## For coding agents

The package contains [`llms.txt`](https://github.com/avhn/depthbook/blob/main/llms.txt), a one-page guide with the rules, the calls and the common mistakes. Point your agent at `node_modules/depthbook/llms.txt`. The guides it links to are in the package too, so it can read them offline. To see what a market looks like right now, it can run `npx depthbook kraken BTC/USD --json`.

## More

- [API reference](docs/api.md)
- [Recipes](docs/recipes.md): custom exchanges, a connection of your own, switching markets, shared feeds, Next.js, tests, servers
- [Architecture](docs/architecture.md): the rules per exchange, precision and limits
- [Usage policy](docs/usage-policy.md): versions, runtimes and exchange terms
- [What a book costs](docs/benchmarks.md): processor time and memory, measured with real trading
- [Changelog](https://github.com/avhn/depthbook/blob/main/CHANGELOG.md)
- [Contributing](https://github.com/avhn/depthbook/blob/main/CONTRIBUTING.md)

## License

[MIT](https://github.com/avhn/depthbook/blob/main/LICENSE). Exchange names belong to their owners, who are not involved in this project.
