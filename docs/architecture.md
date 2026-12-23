# Architecture

With every message, depthbook checks whether anything is missing, as far as the exchange makes that possible. When it finds a gap, the book shows no prices until it has been rebuilt.

`src/index.ts` owns connections, timers and events. `src/book.ts` keeps the levels sorted and builds views from them. Each exchange has one file, which translates its messages into frames. React components and your own code read the same store.

## Life of a connection

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> connecting: start
    connecting --> buffering: socket open
    buffering --> snapshot: snapshot requested
    snapshot --> replaying: snapshot applied
    replaying --> live: nothing missing
    live --> error: any other failure
    live --> stale: silence
    stale --> resyncing
    error --> resyncing: unless rejected
    resyncing --> connecting: after a delay
    error --> connecting: start
    live --> closed: close
    closed --> connecting: start
```

The diagram leaves out that every state before `live` can fail in the same two ways, and that `close` works everywhere.

Opening the socket, receiving the snapshot and joining the updates to it each get `staleMs`, 30 seconds by default. The error says which of them took too long. Up to 4,096 updates are kept while a snapshot is on its way.

When a connection fails, the book first drops its prices and then closes the socket, cancels the request and stops the timers. The next attempt comes after a random delay of 250 to 500 ms. Both limits double with each failure, up to 15 and 30 seconds, and go back to the start once the book has been live. Whatever an old connection still delivers is ignored.

A failure with the code `rejected` is different: the exchange has refused the symbol, the adapter has refused the options, or the runtime lacks something. Asking again would only repeat the answer, so the book stays in `error` until you call `start`.

## Quiet markets

On a small market, minutes can pass without a change. An exchange can also lose a subscription and keep the socket open. From the outside both look the same, and depthbook tells them apart in two steps.

First, every connection has a sign of life that does not depend on trading:

| Exchange         | Sign of life                                                    |
| ---------------- | --------------------------------------------------------------- |
| Binance          | The list of subscriptions, requested every 15 seconds           |
| OKX, Bybit       | The answer to a ping, sent every 15 seconds                     |
| Coinbase, Kraken | A heartbeat, which both send on their own about once per second |

Once the book is live, any readable message counts as a sign of life. If none arrives for `staleMs`, the connection has failed. The 15 seconds begin with the first message after the last question. A question that started the wait for the next one would make a chain of timers, and browsers slow those down to one per minute in a hidden tab.

Second, if the exchange keeps answering but no level has changed for `staleMs`, the book opens a second connection and synchronizes it out of sight. When that one is complete it takes over, and the status stays `live`. If a level changes on the first connection in the meantime, the subscription evidently works and the second one is closed. Every check doubles the wait for the next one, up to 16 times `staleMs`, and every change shortens it by one percent. So a market that changes once a minute is checked about once an hour.

The first two checks that fail in a row change nothing. On Binance, a snapshot from a server that lags behind the book counts as a failure too. After the third one the book starts over, because nobody can tell whether its prices still hold. That is also how a browser notices that Binance has delisted a pair. Everywhere else the check gets the code `rejected`, and the book stops at once.

## Rules per exchange

| Exchange                | Snapshot                          | An update is accepted if                           | Checksum                          |
| ----------------------- | --------------------------------- | -------------------------------------------------- | --------------------------------- |
| Binance spot            | From REST, joined to the stream   | Its range starts where the last one ended          | None                              |
| OKX `books`             | First message                     | It names the last sequence as its predecessor      | A fixed zero since 2026-06-23     |
| Coinbase Advanced Trade | First message of the channel      | It has the next number on the connection           | None                              |
| Kraken v2               | First message                     | The checksum matches                               | Best 10 asks and bids, every time |
| Bybit v5 spot           | First message, and any time later | Its number is higher. A repeated number is dropped | None                              |

### Binance

1. Open the `@depth` stream and keep its updates while `/api/v3/depth` loads. Its `lastUpdateId` is `L`.
2. Drop updates that end at or before `L`. The snapshot already contains them.
3. The first update that is left has to cover `L + 1`. Its sizes are absolute, so an overlap does no harm.
4. Every later update has to start exactly one after the end of the previous one.

On a quiet pair, the update of step 3 can take minutes. So the book asks for the list of subscriptions as soon as it has the snapshot. If the answer arrives before such an update, the stream has sent nothing that the snapshot lacks, and the book is live. The first update still has to pass step 3 whenever it comes, which also catches a snapshot that was out of date.

An update that breaks a rule starts a new connection. That includes one that repeats what is already known: a new snapshot costs less than a wrong guess.

Binance answers an unknown symbol with HTTP 400, but without the header that lets other websites read it. So the book stops with `rejected` in Node.js and Bun, while a browser only reports that the request failed, and the book keeps trying.

The snapshot has 1,000 levels per side by default and 7,500 at most. A level beyond it stays unknown until an update mentions it. So once the price has moved past the end of the snapshot, levels can be missing, even the best one. In December 2026, 1,000 levels of BTC/USDT reached 0.6 percent to each side, and 7,500 levels reached 5 percent. For a book that runs through larger moves, set a higher `limit`, or call `close` and `start` from time to time to get a new snapshot.

The adapter uses the [market data hosts](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md), which have no account endpoints. The rules are from [the stream documentation](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams).

### OKX

Every update carries `seqId` and `prevSeqId`, and the second has to equal the last `seqId`. Numbers can skip, repeat with no changes, or fall when OKX restarts its counter. The link holds in all three cases. Both sides are cut to 400 levels after each update. See the [order book channel](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-ws-order-book-channel).

OKX [retired its checksum](https://www.okx.com/docs-v5/log_en/#2026-06-23-deprecation-of-checksum-field-in-order-book-channels) and now sends zero, which is reported as `unavailable`. Recordings from before that date still have a real one, and it is verified.

### Coinbase

`sequence_num` counts everything on the connection, including subscription notices and heartbeats. Leaving those out would look like a gap, so after the snapshot they count as updates without levels. One socket carries one product. All changes of one message are applied together. See [level2](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/websocket/level2) and [heartbeats](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-channels).

### Kraken

Kraken sends no sequence. `seq` is a local count of the book messages on the connection and says nothing about lost ones. The checksum does: a CRC32 over the best ten asks and then the best ten bids, from the digits exactly as they were written. A lost change deeper in the book goes unnoticed until it reaches the first ten levels.

Kraken writes prices as JSON numbers, and `JSON.parse` would lose their trailing zeros. The adapter reads the original digits through the `context.source` argument of a reviver, which [not every runtime has](usage-policy.md#kraken). When a level falls out of the subscribed depth, Kraken does not say so. The adapter removes it. See [Kraken's description of the checksum](https://docs.kraken.com/api/docs/guides/spot-ws-book-v2/).

### Bybit

Updates have an ID `u` that only ever grows, but Bybit does not promise that it grows by one. A jump is therefore no proof of a loss, and a real loss can go unnoticed. A lower ID starts a new connection. A new snapshot can come at any time, for example after a restart of the service, and replaces the whole book in one step. With `depth: 1` every message is a snapshot. See the [orderbook channel](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook).

## Numbers

Prices and sizes stay in the text the exchange sent. Accepted are plain decimals of up to 100 characters, without sign, exponent or spaces. A price has to be above zero, and a size of zero removes the level.

Levels are sorted by the price as a JavaScript number. Two prices that differ only beyond its precision would become one level. If an exchange sends such a pair, the connection fails with `invalid`.

Grouping uses integer arithmetic on the decimal text. A bid moves down to the next multiple of the step and an ask up, and a price that is already a multiple stays where it is: `0.30` with a step of `0.05` is still `0.30`. Sizes in a group are added exactly.

Totals, spread, midpoint and imbalance are floating point numbers. They are made for charts and labels, not for accounting.

`depthLimit` restricts what a view can use, not what is stored. The levels behind it are kept, because the next one moves up when a price in front disappears.

## Speed

Each side has a sorted array of prices and a map with the text of each level. Changing a size is one write to the map. A new or removed price is found by binary search and shifts the array. Reading 20 levels takes 20 steps, and a grouped view visits every level in its groups. [Benchmarks](benchmarks.md) has measured numbers.

A view is built when somebody asks for it and kept until the next change, so many readers with the same options share one. An update with a checksum is applied to a copy first, and readers see it only after the check. Today only Kraken's feed needs this.

`getSnapshot` and `getView` are current after every message. Listeners of `update` are called once per display frame, or once per `intervalMs`, and read the latest state, so nobody works through a backlog. `status`, `error` and `resync` arrive at once. If a connection cannot even be opened, they arrive right after `start()` has returned, so you can still add a listener then. A new status also brings the next `update` forward to the next frame, because prices that are gone must not stay on screen for the rest of `intervalMs`. If a listener closes or restarts the book, the listeners after it are not told about the state that is already gone. A message that a listener brings forward waits until the current one is done. A hidden tab has no display frames, so there `update` listeners wait until it is visible again, unless you set `intervalMs`. The book itself keeps up.

## What the tests show

[Generated histories](https://github.com/avhn/depthbook/blob/main/tests/property.test.ts) with gaps, repeats, swapped messages and late snapshots are compared with a simple model that sorts on every read. Recorded messages from all five exchanges [run through the adapters](https://github.com/avhn/depthbook/blob/main/tests/adapters.test.ts), and so do [recorded refusals](https://github.com/avhn/depthbook/blob/main/tests/refusal.test.ts). [Quiet markets](https://github.com/avhn/depthbook/blob/main/tests/quiet.test.ts) run on a simulated clock. Another test [closes and restarts the book](https://github.com/avhn/depthbook/blob/main/tests/meddling.test.ts) from inside every function that it calls, at random moments.

They do not show that an exchange follows its own rules, or that a price is right. `live` means that no message is known to be missing.
