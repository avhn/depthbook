# Changelog

## 1.1.1

There is nothing to do when you update.

### Fixed

- With `grouping`, the last row could show too small a size if the exchange sends only part of its levels. A group that reaches beyond the last known price is left out, but its border was taken for that price if both are the same as a JavaScript number, which can happen from 16 digits on. Now their digits decide. For the same reason, an update just beyond the end of a snapshot could pass for a known price, and no longer does.

## 1.1.0

For apps that already receive whole order books over a connection of their own. Nothing changes for the books from `createOrderBook`, and there is nothing to do when you update.

### New

- **`createManualBook()`** returns a book without a connection. `replace({ bids, asks })` shows a whole book, `clear()` takes it away, and `getView` and `subscribe` are those of the other books, except that `getView` returns null before the first `replace` and after `clear`. Prices and sizes can be text or numbers. If one cannot be read, the book is cleared and `replace` throws a `BookError` with the code `invalid`. There is a [recipe](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#use-a-connection-that-you-already-have) for React.
- **`quote: true`** next to `levels` and `grouping`, for `getView`, the hooks, `readOrderBook` and `streamOrderBook`. Every row then has `quoteSize`, its price times its size as exact text, and `quoteTotal`, which adds those up from the best price. A group adds up its levels at their own prices, so `quoteTotal / total` is the average price down to a row, also with `grouping`.

### Changed

- The core has 7.9 kB instead of 7.3. An app that imports only `createOrderBook` gets 0.1 kB more, and one that imports only `createManualBook` 2.7 kB in all.

## 1.0.0

depthbook keeps order books from Binance, OKX, Coinbase, Kraken and Bybit in sync, and shows no prices once it finds that a message is missing. It needs no API key and no other package, and comes with React hooks, a ladder and a depth chart. It is for showing and watching a market, not for trading on it.

This release adds nothing. It removes the names that 0.9.0 has marked as deprecated, and from now on the [usage policy](https://github.com/avhn/depthbook/blob/main/docs/usage-policy.md#versions) says what can change before 2.0.0.

**Coming from 0.9.0:** before you install 1.0.0, replace the names that your editor crosses out, and search your code for `depthLimit`, `speed` and `resync`, which it does not cross out. If you find none, there is nothing to do.

**Coming from an older version:** these two tables have what most apps will meet. The rest is under Changed in the versions below. TypeScript points to most of what is in the first one. It can miss `depthLimit` and `speed` in options that you keep in a variable, and it says nothing about the `adapterOptions` of a value of the type `OrderBookOptions` or about anything of the type `any`. So search your code for `depthLimit`, `speed` and `limit`. In plain JavaScript, search for every name in the table, because most of them fail there without a word: `depthLimit` and `speed` are ignored, and `delay` is undefined.

| In 0.x                                             | In 1.0.0                                                                                                                                                                | Since |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| The states `buffering`, `snapshot` and `replaying` | `connecting`                                                                                                                                                            | 0.9.0 |
| The state `stale`                                  | `resyncing`, with the error code `stale`                                                                                                                                | 0.9.0 |
| `delay` of `resyncing`                             | `delayMs`                                                                                                                                                               | 0.9.0 |
| The event `resync`                                 | The event `status`, when the state is `resyncing`. It comes before `error`, not after it                                                                                | 0.9.0 |
| `depthLimit: 10`                                   | `getView({ levels: 10 })`, or `{ levels: 10 }` as the second argument of a hook. With `grouping`, these are ten groups and no longer ten levels before they are grouped | 0.9.0 |
| A `switch` that covers every error code            | It needs `rejected` and, since 0.5.0, `timeout`. Better give it a `default`                                                                                             | 0.2.0 |
| `limit: 100` for Binance, to get a short list      | Leave it out and use `levels`. A `limit` starts at 1000 now, because a shorter book soon runs out                                                                       | 0.4.0 |
| `speed` for Binance                                | `updateMs`                                                                                                                                                              | 0.9.0 |
| `okxChecksum`                                      | Gone, because OKX no longer sends checksums                                                                                                                             | 0.9.0 |
| `LadderProps`                                      | `OrderBookLadderProps`                                                                                                                                                  | 0.9.0 |
| `createMockFeed(random)` and `MockFeed`            | `createDemoMarket({ random })` and `DemoMarket`                                                                                                                         | 0.9.0 |
| `injectGap()`                                      | `dropUpdate()`                                                                                                                                                          | 0.9.0 |
| `createReplay(snapshot)`                           | `createReplay({ snapshot })`                                                                                                                                            | 0.8.0 |
| A scheduler of your own                            | It also needs `now`, for example `() => Date.now()`                                                                                                                     | 0.4.0 |
| `feedDepth` of an adapter of your own              | `depth` in the object that `connect` returns                                                                                                                            | 0.4.0 |

Nothing points to these:

| In 0.x                                                                                           | In 1.0.0                                                                                                         | Since |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ----- |
| The state `error` during a failure                                                               | Only after a refusal. The book has stopped then, and `start()` tries again                                       | 0.9.0 |
| 10 levels per side from Kraken                                                                   | 100. For the old number, set `adapterOptions: { depth: 10 }`                                                     | 0.2.0 |
| An adapter, a scheduler or a simulated market created inside a component                         | Create it outside, or React stops with "Too many re-renders"                                                     | 0.3.0 |
| A ladder or a chart on a dark page                                                               | With the stylesheet, its colors follow a page that sets `color-scheme: dark`                                     | 0.7.0 |
| The `height` of a chart                                                                          | From 120 on, it includes two lines of text. For the same curve, add 43, or usually 48 without the stylesheet     | 0.7.0 |
| Both sides of a chart in full                                                                    | It ends where the shorter side ends, unless you set `range`                                                      | 0.7.0 |
| Prices and sizes from `createLadderFormat(view)` with zeros at the end, such as `97000.01000000` | Without them. For a fixed number of decimals: `createLadderFormat(view, { price: 2, size: 8 })`                  | 0.3.0 |
| A total with at most eight digits, without `formatSize`                                          | All of its digits. `{...createLadderFormat(view, { size: 4 })}` shortens it to four decimals                     | 0.6.0 |
| Prices in the HTML of a server, from a hook with a live book                                     | A server renders an empty book. Pass `book.getView()` to the components instead                                  | 0.3.0 |
| A last group that the book knows only in part                                                    | Left out, so a large `grouping` can leave few rows or none. Group less, or get more levels with `adapterOptions` | 0.4.0 |
| `getByLabelText("Bids")` in a test                                                               | `getByRole("table", { name: "Bids" })`                                                                           | 0.6.0 |
| The symbol `MOCK` of the simulated market                                                        | `DEMO`                                                                                                           | 0.9.0 |
| An adapter of your own that requests its snapshot and returns `[]` for the answer to a ping      | Return `"confirmed"`, or a quiet market is not live before its first update                                      | 0.9.0 |
| HTTP 400 or 404 for the snapshot of your own adapter                                             | The built-in `fetch` stops the book with `rejected`, and it no longer tries again                                | 0.2.0 |

## 0.9.0

The last release before 1.0.0. The status of a book has six states instead of ten, a few names have changed, and the [usage policy](https://github.com/avhn/depthbook/blob/main/docs/usage-policy.md#versions) says what can change from 1.0.0 on. That release will only remove the names that are marked `@deprecated` in this one.

### New

- **The ladder follows the keyboard.** When prices came and went above a row that somebody had reached with the arrow keys, that row moved out of sight. Now the list moves with it, until somebody scrolls, presses or leaves.
- The [API reference](https://github.com/avhn/depthbook/blob/main/docs/api.md#depthbookreact) has a blue and an orange for people who cannot tell green from red. A test measures the difference as they see it.
- `SyncStatusBadge` takes `className` and `style`, like the ladder and the chart.
- `JSON.stringify` keeps the message of a `BookError`. It used to lose it.
- An error of the connection names the host, for example `OKX BTC-USDT: Connection to ws.okx.com closed (1006)`. An error about a wrong frame from an adapter of your own has the code `invalid` and quotes the frame.
- CI runs the demo in Firefox and WebKit too.

### Changed

These need a change in your code if you use them. TypeScript points to most of them.

- `status.state` is `idle`, `connecting`, `live`, `resyncing`, `error` or `closed`. Delete the other cases. `buffering`, `snapshot` and `replaying` are `connecting` now, and `stale` is `resyncing` with the error code `stale`.
- `resyncing` lasts until the book is live again and keeps the last error. Before, it ended when the next attempt began. The state `error` always means that the book has stopped. Before, every failure except a silence passed through it.
- The command line ends with 2 and not 1 if the exchange does not know the market or, without `--watch`, if no group of `--grouping` is complete. Trying again would not help. In its JSON, `exchange` is in small letters, like the argument: `binance`, not `Binance`.
- The symbol of the simulated market is `DEMO` and no longer `MOCK`.
- An adapter of your own that requests its snapshot: return `"confirmed"` from `parse` for the answer to `ping`. An empty array no longer makes the book live. If you keep it, a market without an update within `staleMs` fails with `stale` and connects again, over and over.
- `firstSeq` of a frame has to be a nonnegative safe integer, like `seq`. Anything else fails with `invalid`. An adapter that sends a checksum without a `checksum` function, or makes no snapshot of the answer to its request, stops with `rejected` and no longer tries again without end.
- `okxChecksum` is gone. OKX stopped sending checksums in June.
- `BookStyle` lists the documented variables, so TypeScript no longer accepts any other name that starts with `--db-`.
- Every word of `LadderLabels` and `DepthChartLabels` is optional. Code that reads one from a variable of that type can get `undefined`.
- If your CSS sets a variable that the stylesheet uses for itself, such as `--db-bid-color`, set the documented one instead: `--db-bid`.

These names have changed, and the old ones work until 1.0.0. Your editor crosses them out, except for `depthLimit`, `speed` and `on("resync")`. Search your code for these three:

| Before                                          | Now                                                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createMockFeed`, `MockFeed`, `MockFeedOptions` | `createDemoMarket`, `DemoMarket`, `DemoMarketOptions`                                                                                                                                      |
| `injectGap()`                                   | `dropUpdate()`                                                                                                                                                                             |
| `delay` of `resyncing`                          | `delayMs`. TypeScript now says that `delay` can be undefined                                                                                                                               |
| `speed` for Binance                             | `updateMs`                                                                                                                                                                                 |
| `LadderProps`                                   | `OrderBookLadderProps`                                                                                                                                                                     |
| `on("resync")`                                  | `on("status")`, when the state is `resyncing`. It comes before `error`, not after                                                                                                          |
| `depthLimit`                                    | `levels` of `getView`, or the depth option of an adapter. `depthLimit` counted levels before they were grouped and `levels` counts groups, so a grouped view can reach further than before |

These happen without a change in your code:

- A book changes once per message. Some messages contain several changes, and code that read the book between them could see half of a message.
- `streamOrderBook` goes on while its browser tab is hidden. It runs every 16 ms at most, and no longer once per display frame.
- A book without `update` listeners plans no frames and no timers for them.
- `seq` and `ts` are null whenever the book is not live, and `updates` leaves out a snapshot that nobody has seen yet.
- If a listener throws and nobody listens to `error`, the error is logged.
- The core grew from 6.8 to 7.4 kB, and `depthbook/react` with everything in it from 11.5 to 12.6 kB (minified, gzip). The old names are part of that.

### Fixed

- The second connection that checks a quiet market could take over with older prices, if its last change had the same time as that of the first. Now both books have to be equal then. Binance was not affected, because its numbers decide.
- Markets in USDC on Coinbase, such as `BTC-USDC`, never got any prices. Coinbase keeps one book for dollars and USDC and calls it `BTC-USD`, and that looked like an answer for another market.
- `npx depthbook` with `--grouping` took a market without orders for one whose step is too large.
- `createLadderFormat` wrote a negative spread wrongly if it had to be rounded, for example `0.-5` for -0.054. A spread is negative while a bid is above an ask.
- `defineAdapter` accepted a `connect` that cannot do without its options, although nobody has to pass them. Now that is a type error.
- A listener could still hear one more event after an earlier listener had removed it.
- A list of the ladder that somebody had scrolled went blank when it moved in the page, for example in a watchlist that is sorted again. So did one that had been scrolled before React was there.
- The arrow keys, Page Up, Page Down, Home, End and Enter belong to the browser again while Ctrl, Alt or Cmd is down.
- Inside an area that scrolls, the stacked ladder could make the page around it scroll too.
- The chart keeps its reading while another window has the focus. In a chart that is too narrow for it, a number is left out and no longer cut off.
- `createLadderFormat` with fixed decimals could round a size and the total of the same amount in different directions: 1.005 to 1.01 and 1.00.
- Coinbase can end a subscription that it has confirmed. The book now connects again instead of waiting.
- An old snapshot that an exchange sends a second time took a live book back in time. If both its number and its time are lower than those of the book, the book now connects again.
- A label that is `undefined`, such as a missing translation, stays English. It used to be empty.

## 0.8.0

`createTestMarket` gives the tests of your app a market with the prices and failures you choose. The documentation is now on the website.

### New

- **`createTestMarket(prices)`** in `depthbook/testing`. Pass `market.options` to a component that opens its own book, or `market.book` to one that takes a book. `market.set({ asks: [["100", "5"]] })` changes the prices, `market.fail("gap")` takes them away, and `market.recover()` brings them back. Each call takes effect before it returns, so a test needs neither a network nor fake timers. The [recipe](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#test-without-a-network) has a component with its tests, and the settings for Jest.
- **[The documentation](https://avhn.github.io/depthbook/guide.html)** has pages of its own on the website.
- The [recipe for an exchange of your own](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#connect-your-own-exchange) now shows one that wants a subscription and links its updates, together with a test.
- `require("depthbook")` works, from Node.js 22.12 on. Before, it failed in Node.js and in Jest.
- The package contains this changelog.

### Changed

- `createReplay` and `createMockFeed` take an object, like every other function. Write `createReplay({ snapshot })` for `createReplay(snapshot)`, and `createMockFeed({ random })` for `createMockFeed(random)`. TypeScript points to both, except where the argument is `any`, such as the result of `JSON.parse`. Without an argument, nothing changes.
- `depthbook/testing` contains the core now and has 7.3 kB. A demo that uses only `createMockFeed` still adds 0.6 kB to an app that has the core.

## 0.7.0

The depth chart now shows prices and totals, and `groupingSteps` finds useful steps for the `grouping` of a market.

### New

- **`DepthChart` can be read.** Below the curve are the midpoint and the price at each end. Above it are the midpoint, the spread and the largest total. Point at a price, and this line shows the last level up to there: its price, the total and the distance from the midpoint. A click, a tap or the arrow keys choose a place that stays until something else gets the focus. The numbers follow the market, and are gone while the book has no prices.
- `range` sets how far the chart goes. `range={0.01}` is one percent to each side.
- The chart takes `formatPrice`, `formatSize`, `labels`, `className` and `style`, as the ladder does, and `{...createLadderFormat(view)}` fits both.
- **`groupingSteps(view)`** returns steps for `grouping`, for example `["0.5", "1", "5"]`. A [recipe](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#choose-the-grouping) makes a menu of them.

### Changed

- The chart ends where the shorter side ends. Before, it went as far as the longer side and continued the shorter one as a flat line.
- `height` includes the two lines of text, so the curve is about 42 pixels lower than before. Add them if you want it back. Below a `height` of 120 there is only the curve, without text and without reading.
- From a `height` of 120, the tab key stops at the chart, because the arrow keys read it.
- With the stylesheet, the colors of the chart follow the `color-scheme` of the page, like those of the ladder since 0.6.0. On a dark page that declares none, set `color-scheme: dark`, or the text is dark as well.
- The chart is an SVG and no longer a canvas. In your tests, `getByRole("img")` still finds it. Its description now starts with `Market depth: Bids 812.4, Asks 640.2` and does not count the levels. A replacement for `getContext` is no longer needed.
- The core grew from 6.6 to 6.8 kB, but not for an app that does not import `groupingSteps`. `depthbook/react` with everything in it grew from 10.1 to 11.5 kB (minified, gzip).

## 0.6.0

A ladder with prices that people can select. It can also stack the asks above the bids, show your words instead of the English ones, and follow the dark mode of your page.

### New

- **`onSelectLevel`** makes the rows of `OrderBookLadder` selectable with a mouse, a finger or the keyboard. The market can move between press and release, and a click handler could then get another price or none. You get the level that was under the pointer when the press began. Nothing is selected if somebody scrolls or moves away, or if the book loses its prices in between. Each side is then a `listbox` with an `option` per row, and no longer a table.
- **`layout="stacked"`** puts the asks above the bids, with the best prices next to each other. The spread stands between them, or whatever you pass as `children`. Side by side stays the default.
- `labels` replaces the English words. `className` and `style` go to the outer element, and `style` accepts variables such as `--db-bid`.
- A [recipe](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#select-a-price) that fills in a form with the selected price.

### Changed

- The colors of the ladder and the badge follow the `color-scheme` of the page. If yours declares `dark` or `light dark`, both now have lighter colors in the dark. Variables such as `--db-bid` still win. The chart does not follow yet and needs these variables on a dark page, as before.
- The default colors need `color-mix()`: Chrome and Edge 111, Firefox 113 or Safari 16.2. For older browsers, set the variables.
- Bids and asks stand below each other when the ladder is narrower than 33.5 rem, usually 536 pixels. Before, it was the window that had to be narrower than 720. To keep them side by side in less room, set `grid-template-columns: 1fr 1fr` on `.db-ladder`.
- The part that scrolls is now named "Bids" or "Asks" for screen readers, without "levels" behind it. In your tests, `getByLabelText("Bids")` therefore finds two elements. Use `getByRole("table", { name: "Bids" })`, or the role `rowgroup` for the part that scrolls.
- A narrow ladder no longer cuts off its prices. Every row of a cheap coin could read `0.000012…`. Sizes and totals now give way first.
- The headings stand above their columns on systems where a scrollbar takes up room, such as Windows.
- `OrderBookLadder` calls `formatPrice` and `formatSize` only for the rows on screen and a few around them. Stacked, it also formats the two best prices, and the spread if it shows it.
- `createLadderFormat(view)` no longer rounds a price that has more decimals than the rows, such as a midpoint of 100.5 between whole prices. To round, name the places: `createLadderFormat(view, { price: 0 })`.
- Without `formatSize`, a total shows all of its digits. It used to be cut to eight.
- `feedDepth` of an adapter is gone, as announced in 0.4.0. Return `depth` from `connect` instead. TypeScript points to an adapter that still has it.
- `depthbook/react` with everything in it grew from 8.9 to 10.1 kB (minified, gzip).

## 0.5.0

Order books for scripts, servers and the terminal. Reading a price used to take a listener, a check for `live`, a timeout and a `close`. `readOrderBook` does all of that. Programs written for 0.4.0 still run. TypeScript may ask for one more error code, see Changed.

### New

- **`readOrderBook(market)`** connects, waits until the book is live, returns its prices and disconnects. It rejects if the exchange does not know the symbol, or if the book is not live after ten seconds. The error then has the last failure, if there was one, as its cause.
- **`streamOrderBook(market)`** gives you the book in a `for await` loop. Each turn has the newest state, however long the one before took. When an update is missing, one turn has the reason instead of prices, and the loop goes on once the book is back. A failure that is over before the loop asks again is skipped. Leaving the loop disconnects.
- **`npx depthbook binance BTCUSDT`** prints a market in the terminal, from any of the five exchanges. `--watch` follows it, and `--json` prints JSON for `jq`, a log file or a coding agent.
- A [recipe for servers](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#answer-requests-on-a-server) answers every request from one book, with a 503 while it is not in sync.
- CI now also runs the built package on Node.js 22, 24 and 26, against a WebSocket server on the same machine.

### Changed

- Totals, spread and midpoint no longer show the noise of floating point. A spread of 0.1 could be 0.09999999999854481 before.
- `ErrorCode` has a new member, `timeout`. Only `readOrderBook` uses it. TypeScript asks for it if you have a `switch` or a `Record` that covers every code.
- All of `depthbook` is now 6.6 kB (minified, gzip). An app that uses only `createOrderBook` or the hooks grows by about 0.1 kB.

## 0.4.0

A book stays on screen when its exchange is about to close the connection, and a Binance book no longer shows a wrong best price after a large move. Most apps can upgrade without a change. The exceptions are listed under Changed.

### New

- **A planned disconnect no longer empties the screen.** Binance closes every connection after 24 hours, and both Binance and OKX announce when a server is about to stop. The book now opens the next connection first and changes over once that one has caught up. Prices used to be gone for a few seconds. That still happens if the exchange closes the old connection before the new one is ready.
- **Binance books renew themselves.** A Binance snapshot holds 1,000 levels per side by default, and what lies beyond is unknown. After the price had moved that far, levels were missing, sometimes the best one, while the status still said `live`. Now a book ends where its snapshot does. Once more than half of the levels are used up, it gets another snapshot without reconnecting. If the price is faster than that, the book goes blank with the code `gap` and reconnects.
- **The book waits when an exchange says so.** After too many requests, Binance refuses the next snapshot and names a time in `Retry-After`. The book now asks again only when that is over, or after a minute if no time was named. If the refusal leaves you without prices, the error has the time in `retryAfterMs`. A `fetch` of your own in `transport` can pass it on by throwing a `BookError` with that option.
- **No old prices after sleep.** If a computer has slept for longer than `staleMs`, the prices from before are gone about five seconds after it wakes up, unless the connection has survived and a message has arrived by then. They used to stay for up to `staleMs`.
- **A grouped view takes about half as long as before**, and a message from Kraken or Bybit about two thirds as long. [What a book costs](https://github.com/avhn/depthbook/blob/main/docs/benchmarks.md) is now measured with real trading.

### Changed

- A group that reaches beyond the last level of the book is left out. It used to show a size that was too small, because the book did not know all of it. Only Coinbase sends every level, and `depthLimit` counts as an end too. The 50 levels per side that Bybit sends by default covered about 25 dollars of the price of BTC in December 2026, so `grouping: "10"` leaves two or three rows per side. For more, set `adapterOptions: { depth: 200 }` or group less.
- On Binance, the types allow a `limit` of 1000 (the default), 5000 or 7500. A smaller one still runs, but the book now ends after that many levels and goes blank with `gap` when the price moves through them. BTC does that within seconds for 100 levels and within minutes for 500. If you set one to get a short list, leave it out and use `getView({ levels: 10 })`. TypeScript does not check the options in a list of the type `OrderBookOptions[]`, so look there yourself.
- The code `gap` also covers two new cases: the price has moved past the last level that the book knows, or a Bybit book has a level too many, which used to be `invalid`. In a recording of BTC/USDT, [nine out of ten lost updates showed this way](https://github.com/avhn/depthbook/blob/main/docs/architecture.md#bybit).
- If an exchange sends another snapshot, it replaces the whole book. Except on Bybit, that used to count as a gap.
- The core grew from 4.6 to 5.9 kB (minified, gzip).

In an adapter of your own:

- Move `feedDepth` into the object that `connect` returns and call it `depth`. The old place still works until 0.6.0.
- A second connection takes over from the first only if its last change is at least as recent. With a snapshot request, `seq` decides that, otherwise `ts`. If your exchange sends a snapshot without a time, use `Date.now()`.
- While `checksum` runs, the book does not show the levels that are being checked. Use the ones that the function gets.
- If you call `parse` of a built-in adapter, check for `"closing"` before you use the frames, and pass it on. Binance and OKX announce the end of a connection this way. Every snapshot from Bybit is now a frame of the kind `snapshot`, and Kraken's frames no longer delete the levels that fall out of its depth, because the book does.

In tests:

- A scheduler of your own needs `now`: `() => Date.now()`, or the time of your simulated clock.
- The book looks at the time of day every five seconds instead of starting one long timer. Let the time pass, as in `advanceTimersByTime(30000)`, instead of running the next timer. If you replace `setTimeout`, replace `Date` as well.
- `BookError` has a new property, `retryAfterMs`. Create the errors in your fixtures with `new BookError(code, message)`.

### New for adapters

All of these are optional:

- `snapshot.limit` is the number of levels per side that the snapshot request asks for. Set it if the exchange cuts the snapshot off there. The book then renews itself as described above.
- `surplus: "gap"` says that the exchange never leaves more levels than `depth`, so one too many proves a loss.
- `lifetimeMs` is the time after which the exchange closes a connection.
- `parse` can return `"closing"` when the exchange announces that it will close this one.

### Fixed

- A heartbeat from Coinbase no longer changes the view, so components that show it do not render again.

## 0.3.0

React components can share one connection without any wiring, and the demo page is new. Most apps can upgrade without a change. The exceptions are listed under Changed.

### New

- **`useOrderBookConnection(options)`** opens a connection for as long as the component is mounted and returns the book. Pass that book to every component that shows part of the market. It replaces the `useMemo` and the effect with `start` and `close` that sharing a connection used to take. [The recipe](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#share-one-connection-between-components) shows it.
- **`useOrderBookStatus(book)`** gives you the status without a render for every price change.
- **`SyncStatusBadge` takes children**, so it can speak your app's language instead of showing the name of the state.
- **Slow connections in the simulated market.** With `feed.setLatency(500)` a connection takes half a second to open, so you can see your app wait.
- **A new [demo page](https://avhn.github.io/depthbook/).** Pick an exchange and any of its symbols, lose an update on purpose and watch the book recover. Only Bybit cannot do that, because its numbers do not show a loss. Next to it is the code for the book you see.
- Optional settings accept `undefined`, also with `exactOptionalPropertyTypes`. You can write `{ levels: 20, grouping: chosen }` when nothing has been chosen yet. The same goes for the optional properties of an adapter and its frames.
- CI now runs the React tests on the packed library with React 18, next to those with React 19.

### Changed

- With `intervalMs`, a new status no longer waits for the interval. Prices used to stay on screen for up to `intervalMs` after a book had lost its connection. Now they are gone with the next frame.
- `createLadderFormat` leaves out the zeros that Binance and Kraken append to every number: `97000.01` and no longer `97000.01000000`. Name the decimals yourself to get a fixed number: `createLadderFormat(view, { price: 2, size: 8 })`.
- A server renders an empty book, even if you pass a hook one that is already live. A page starts out with what the server has rendered, and the two used to differ. To print prices on a server, pass `book.getView()` to the components.
- After a component is unmounted, its connection closes one microtask later. In React's StrictMode, that saves the second connection that every hook used to open in development.
- A symbol or an option that cannot work is refused right after `start()` has returned, no longer while it runs. Listeners that you add next now hear about it, also in an effect of the component that opened the connection. A test that reads the error right after `start()` has to wait for one microtask.
- A custom `adapter`, a `scheduler` or a simulated market that is created inside a component makes React stop with "Too many re-renders". It used to open another connection with every render. Create it outside of the component.
- With `exactOptionalPropertyTypes`, the types of the options no longer fit into a type of your own that allows a setting to be missing, but not `undefined`. Add `| undefined` to yours. If you wrote `Required<LadderFormat>` for the result of `createLadderFormat`, leave that out.
- Sizes in the simulated market grow with the distance from the midpoint, with a few large orders in between. If a test of yours contains its numbers, they are different now.

### Fixed

- The hooks no longer change a ref while rendering, which React does not allow.
- Lists and objects inside the `adapterOptions` of a custom adapter count by their values. Written inline, they used to open another connection with every render.
- A hook takes the socket and the snapshot of one connection from the same `transport`. If the component rendered again while the socket was opening, the snapshot used to come from the newer one.

## 0.2.0

Quiet markets stay live, a wrong symbol stops the book instead of being retried forever, and every `error` event names its market. Most apps can upgrade without a change.

### New

- **Quiet markets.** On every exchange except Coinbase, a market in which nothing changed for 30 seconds used to count as broken, and the book reconnected again and again. Now any answer from the exchange keeps it live. If no level changes for `staleMs`, the book checks itself against a second connection in the background. When that one takes over, the status stays `live`. The longer a market stays quiet, the rarer the checks get. After three failed ones in a row, the book reconnects. A quiet Binance pair also opens at once. It used to wait for its first change, which can take minutes.
- **The error code `rejected`.** An unknown symbol, a depth the exchange does not offer or a runtime without `WebSocket` used to be retried forever. The book now stops with this code, and `start()` tries again. If nothing listens to `error`, the refusal is printed with `console.error`. In a browser, Binance hides its answer to an unknown symbol. The book keeps trying there, and the message says that the symbol may be wrong.
- **Errors you can act on.** Messages start with the exchange and the market. They include the exchange's own answer, the value that was wrong or the message that could not be read, as in `Binance BTCUSDT: Update 14 does not follow 10`.
- **Every spot pair.** The types of Binance and Bybit symbols no longer list quote assets, so a new quote asset works without a new release. Binance pairs with Chinese names work too.
- **`limit: 7500` on Binance**, its new maximum for a snapshot.
- **Lists of markets.** `OrderBookOptions[]` holds markets of different exchanges, for a component that [switches between them](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#switch-between-exchanges).
- **Better documentation.** Every property has a doc comment, which your editor shows, and the [API reference](https://github.com/avhn/depthbook/blob/main/docs/api.md) is generated from them. [`llms.txt`](https://github.com/avhn/depthbook/blob/main/llms.txt), the one-page guide for coding agents, has been rewritten.

### Changed

- Kraken follows 100 levels per side by default, no longer 10. Set `adapterOptions: { depth: 10 }` to go back.
- `ErrorCode` has one more member. A `switch` that covers every code needs a case for `rejected`.
- When an exchange answers over the socket that it is busy or that you ask too often, the code is now `transport` and no longer `invalid`.
- `OrderBookOptions`, `Adapter` and `BookInput` without type arguments stand for any exchange. They used to stand for an exchange without options. If your books share settings typed as `Partial<OrderBookOptions>`, name the ones you share: `Pick<OrderBookOptions, "staleMs" | "transport">`.
- In an adapter of your own:
  - An empty array from `parse` now means that the exchange still answers.
  - Throw a `BookError` with the code `rejected` if the exchange refuses the symbol for good. A `BookError` keeps its code. Any other error that `parse` throws now has the code `invalid`, no longer `transport`.
  - If the feed has a REST snapshot, the book sends `ping` as soon as it has one that no update has joined yet. If `parse` then returns an empty array, the book is live. When the built-in fetch gets HTTP 400 or 404, the book stops with `rejected`. It used to retry.
  - The regular pings start when the book is live, no longer when the socket opens. A ping that is followed by silence is not repeated.
- In a transport of your own, `socket` can be called while an earlier socket is still open. `onclose` accepts a close event, and its code and reason end up in the error message. When the exchange answers with an error, let `fetch` return its JSON instead of throwing. Only then can the book recognize that Binance refuses a symbol.
- In a scheduler of your own, `frame` no longer has to return a cancel function. It can also run its callback at once, which gives you an `update` after every single change.
- When an `update` listener closes or restarts the book, the listeners after it no longer get the old state. They get the new one with the next frame.
- `off` no longer returns a function.
- The core grew from 3.5 to 4.5 kB (minified, gzip).

### Fixed

- The ladder no longer collapses inside a flex container.
- When Binance announces that a server will shut down, the book no longer takes that for an unreadable message.
- `staleMs` can be longer than 24 days. The timer used to overflow and run out at once.
- `--db-font-size` changes the column titles too, not only the rows.
- The function that `on` and `subscribe` return does nothing when you call it again, as documented. It used to remove the listener even if you had added it again in between.

## 0.1.0

- Headless TypeScript order book with per-feed continuity checks, automatic recovery, readonly projections and coalesced notifications.
- Public adapters for Binance spot, OKX books, Coinbase Advanced Trade, Kraken v2 and Bybit v5 spot. Kraken verifies live top-10 CRC32 values. OKX live checksum zero is unavailable; signed CRC32 remains supported for older nonzero captures.
- React hooks, virtualized ladder tables, depth canvas, status badge and optional CSS.
- Mock and replay transports, captured public fixtures, generated convergence checks, runnable examples and an interactive showcase.
- A standalone [Expo example](https://github.com/avhn/depthbook/tree/main/examples/expo) with an offline mock, native depth lists and public Binance, OKX, Coinbase and Bybit feeds.
- A **Stress** mode in the demo's mock feed: up to 2,000 updates/s with frame coalescing on or off, comparing applied updates, React commits, render p95 and estimated dropped frames.
- `createMockFeed` delivers high-rate updates individually in bounded bursts.
- Release automation that publishes new versions with npm provenance and creates GitHub Releases from this changelog.
