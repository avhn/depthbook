# Architecture

With every message, depthbook checks whether anything is missing, as far as the exchange makes that possible. When it finds a gap, the book shows no prices until it has been rebuilt.

`src/connection.ts` owns connections, timers and events. `src/book.ts` keeps the levels sorted and builds views from them. Each exchange has one file, which translates its messages into frames. React components, `readOrderBook`, `streamOrderBook`, the command line and your own code all read the same store.

## Life of a connection

| State        | What it means                                        | What comes next                                             |
| ------------ | ---------------------------------------------------- | ----------------------------------------------------------- |
| `idle`       | Created                                              | `connecting`, after `start`                                 |
| `connecting` | Started, and not complete yet                        | `live`, or `resyncing` if the attempt fails                 |
| `live`       | In sync, the only state with prices                  | `resyncing`, when something fails                           |
| `resyncing`  | Something failed, and the book is trying to get back | `live`, or `resyncing` again with the error of this attempt |
| `error`      | Refused by the exchange, the adapter or the runtime  | `connecting`, after `start`                                 |
| `closed`     | Ended by `close`                                     | `connecting`, after `start`                                 |

`connecting`, `live` and `resyncing` turn into `error` when an attempt is refused, and `close` works in all states. `resyncing` lasts from the failure until the book is live again and keeps the last error all that time, so nobody has to remember it to show it.

Behind these states, an attempt has three steps: opening the socket, receiving the snapshot and joining the updates to it. Each step gets `staleMs`, 30 seconds by default, and the error says which of them took too long. Up to 4,096 updates are kept while a snapshot is on its way.

One message of an exchange can contain several changes, and each of them can turn out not to fit. So the book publishes a message as a whole, after its last change has passed. Whoever reads the book while it does that, for example in the `checksum` of an adapter, gets no prices.

When a connection fails, the book first drops its prices and then closes the socket, cancels the request and stops the timers. The next attempt comes after a random delay of 250 to 500 ms. Both limits double with each failure, up to 15 and 30 seconds, and go back to the start once the book has been live. Whatever an old connection still delivers is ignored.

Binance can refuse a snapshot for a while and name the time in a `Retry-After` header. If it refuses because of too many requests and names none, the book assumes a minute. The book plans no other request before that is over, and a retry adds its usual delay. Only the first attempt after `close` and `start` does not wait for it. Web pages cannot read that header, because Binance does not release it to other sites, so there it is the minute, if they can read the refusal at all.

One timer per connection checks every deadline except the ping, which has its own. The deadlines go by the time of day, and the timer looks at them at least once every five seconds, because timers stand still while a computer sleeps. After a sleep that was longer than `staleMs`, the old prices are gone after about five seconds, or a minute in a hidden tab, where browsers slow timers down. If the connection has survived and a message arrives before that, the book goes on with it. The wait for the next attempt goes by the time of day too, so time that was slept through counts.

A failure with the code `rejected` is different: the exchange has refused the symbol, the adapter has refused the options or has a mistake, or the runtime lacks something. Asking again would only repeat the answer, so the book stops in `error` until you call `start`.

## Changing connections without a gap

Some connections end for a reason that is known in advance:

- Binance closes every connection after 24 hours. The book opens the next one after 80 to 90 percent of that time, at a random moment, so that books which were opened together do not all leave together.
- Binance and OKX announce when a server is about to stop. The book opens the next connection at a random moment within 25 seconds, because every other client of that server has got the same message.

In both cases a second connection synchronizes out of sight. If the exchange has just asked for a pause, it waits for the end of that. It takes over once it has caught up with the first connection, and only then is the first one closed. Meanwhile the status stays `live`, and no price leaves the screen. If the exchange closes the first connection before the second is ready, the book reconnects as after any other failure. The second connection never takes the book back in time. On Binance, its last number has to be at least as high as that of the first. On the other exchanges, its last change has to be at least as recent. Two changes can have the same time, and then both books have to be equal, level by level. If the second connection fails, the first one goes on, and the book tries again after a few seconds, then after twice as long each time. Once that wait reaches `staleMs`, a failure counts like a failed check of a quiet market: three of them without a change in between start the book over. Only `rejected` ends both connections at once, because the exchange would refuse every other one too.

## Quiet markets

On a small market, minutes can pass without a change. An exchange can also lose a subscription and keep the socket open. From the outside both look the same, and depthbook tells them apart in two steps.

First, every connection has a sign of life that does not depend on trading:

| Exchange         | Sign of life                                                    |
| ---------------- | --------------------------------------------------------------- |
| Binance          | The list of subscriptions, requested every 15 seconds           |
| OKX, Bybit       | The answer to a ping, sent every 15 seconds                     |
| Coinbase, Kraken | A heartbeat, which both send on their own about once per second |

Once the book is live, any readable message counts as a sign of life. If none arrives for `staleMs`, the connection has failed. The 15 seconds are counted from the first message after the last question, not from the question. If every question started the timer for the next one, the timers would form a chain, and in a hidden tab browsers run such a chain only once per minute.

Second, if the exchange keeps answering but no level has changed for `staleMs`, the book opens a second connection and synchronizes it out of sight. When that one is complete it takes over, and the status stays `live`. If a level changes on the first connection in the meantime, the subscription evidently works and the second one is closed. Every check doubles the wait for the next one, up to 16 times `staleMs`, and every change shortens it by one percent. So a market that changes once a minute is checked about once an hour.

A check fails if the second connection breaks, or if it has not caught up with the first within `staleMs`, for example because its server lags. Two failed checks in a row change nothing. After the third the book starts over, because nobody can tell whether its prices still hold. In a browser, this is the only way to learn that Binance has delisted a pair, because a web page cannot read the refusal. In Node.js and Bun, and on the other four exchanges, the second connection is refused with `rejected`, and the book stops at once.

## Rules per exchange

| Exchange                | Snapshot                          | An update is accepted if                              | Checksum                          |
| ----------------------- | --------------------------------- | ----------------------------------------------------- | --------------------------------- |
| Binance spot            | From REST, joined to the stream   | Its range starts where the last one ended             | None                              |
| OKX `books`             | First message                     | It names the last sequence as its predecessor         | A fixed zero since 2026-06-23     |
| Coinbase Advanced Trade | First message of the channel      | It has the next number on the connection              | None                              |
| Kraken v2               | First message                     | The checksum matches                                  | Best 10 asks and bids, every time |
| Bybit v5 spot           | First message, and any time later | Its number is higher, and no side has too many levels | None                              |

A later snapshot replaces the whole book, whatever was missing before it. If both its number and its time are lower than those of the book, it is an old one that was sent again, and the book connects again.

### Binance

1. Open the `@depth` stream and keep its updates while `/api/v3/depth` loads. Its `lastUpdateId` is `L`.
2. Drop updates that end at or before `L`. The snapshot already contains them.
3. The first update that is left has to cover `L + 1`. Its sizes are absolute, so an overlap does no harm.
4. Every later update has to start exactly one after the end of the previous one.

On a quiet pair, the update of step 3 can take minutes. So the book asks for the list of subscriptions as soon as it has the snapshot. If the answer arrives before such an update, the stream has sent nothing that the snapshot lacks, and the book is live. Only this answer proves it, not any message without changes. The first update still has to pass step 3 whenever it comes, which also catches a snapshot that was out of date.

An update that breaks a rule starts a new connection. That includes one that repeats what is already known: a new snapshot costs less than a wrong guess.

Binance answers an unknown symbol with HTTP 400, but without the header that lets other websites read it. So the book stops with `rejected` in Node.js and Bun, while a browser only reports that the request failed, and the book keeps trying.

The snapshot has 1,000 levels per side by default and 7,500 at most. [Binance warns](https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-streams.md#how-to-manage-a-local-order-book-correctly) that a level beyond it stays unknown until it changes. A book that adds the ones it hears about has holes, and once the price gets there, even its best price can be wrong. So the book ends where its snapshot does and ignores what lies beyond.

When half of the levels on one side are used up, the book requests another snapshot. The stream goes on meanwhile. Its updates since the request are joined to the new snapshot by the rules above, and then the new book replaces the old one in one step. If the snapshot turns out to be older than those updates, or the request fails, the book keeps what it has and asks again with a later change. On one connection, there are at least 5 ms per level between an answer and the next request, so 5 seconds with 1,000 levels. If the price is faster than that and passes the last level, the book goes blank with the code `gap` instead of showing a wrong best price.

In December 2026, 1,000 levels of BTC/USDT reached 0.6 percent to each side, and in seven minutes of trading half of them were used up twice. 7,500 levels reached 5 percent. On a smaller pair the levels lie further apart: 1,000 of SOL/USDT reached 17 percent.

The adapter uses the [market data hosts](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md), which have no account endpoints. The rules are from [the stream documentation](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams).

### OKX

Every update carries `seqId` and `prevSeqId`, and the second has to equal the last `seqId`. Numbers can skip, repeat with no changes, or fall when OKX restarts its counter. The link holds in all three cases. The feed carries 400 levels per side. See the [order book channel](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-ws-order-book-channel).

OKX [retired its checksum](https://www.okx.com/docs-v5/log_en/#2026-06-23-deprecation-of-checksum-field-in-order-book-channels) and now sends zero, which is reported as `unavailable`. Recordings from before that date still have a real one, and it is verified.

### Coinbase

`sequence_num` counts everything on the connection, including subscription notices and heartbeats. Leaving those out would look like a gap, so after the snapshot they count as updates without levels. One socket carries one product. All changes of one message are applied together. See [level2](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/websocket/level2) and [heartbeats](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-channels).

### Kraken

Kraken sends no sequence. `seq` is a local count of the book messages on the connection and says nothing about lost ones. The checksum does: a CRC32 over the best ten asks and then the best ten bids, from the digits exactly as they were written. A lost change deeper in the book goes unnoticed until it reaches the first ten levels.

Kraken writes prices as JSON numbers, and `JSON.parse` would lose their trailing zeros. The adapter reads the original digits through the `context.source` argument of a reviver, which [not every runtime has](usage-policy.md#kraken). When a level falls out of the subscribed depth, Kraken does not say so. The book removes it. See [Kraken's description of the checksum](https://docs.kraken.com/api/docs/guides/spot-ws-book-v2/).

### Bybit

Updates have an ID `u` that only ever grows, but Bybit does not promise that it grows by one, so a jump is no proof of a loss. A lower ID starts a new connection, and a repeated one is dropped.

On a busy market, the number of levels gives losses away. Bybit says which level falls out whenever another one comes in, so a side never has more levels than the subscription. If an update with such a pair is lost, the book soon has one level too many, and starts over. A lost change of a size goes unnoticed until that level changes again. We took one message at a time out of a recording of BTC/USDT from December 2026. 9 of 10 losses showed within 2 seconds, most of them with the next message. The others had mostly corrected themselves after a tenth of a second. On SOL/USDT, whose levels rarely come and go, nearly all of them corrected themselves, which took a second or two.

A new snapshot can come at any time, for example after a restart of the service, and replaces the whole book in one step. With `depth: 1` every message is a snapshot. See the [orderbook channel](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook).

## Numbers

Prices and sizes stay in the text the exchange sent. Accepted are plain decimals of up to 100 characters, without sign, exponent or spaces. A price has to be above zero, and a size of zero removes the level.

Levels are sorted by the price as a JavaScript number. Two prices that differ only beyond its precision would become one level. If an exchange sends such a pair, the connection fails with `invalid`.

Grouping uses integer arithmetic on the decimal text. A bid moves down to the next multiple of the step and an ask up, and a price that is already a multiple stays where it is: `0.30` with a step of `0.05` is still `0.30`. Sizes in a group are added exactly. If an exchange sends only part of its levels, a group that reaches beyond the last one is left out, because its size would be too small.

Totals, spread, midpoint and imbalance are JavaScript numbers. They are made for charts and labels, not for accounting. Spread and midpoint are calculated from the decimal text. Totals are rounded to the last decimal that the sizes need, because 0.1 + 0.2 would otherwise be 0.30000000000000004. That works for up to 15 digits, counted down to that decimal. A longer total keeps the usual error of floating point.

With `quote`, price and size are multiplied and added up in the same integer arithmetic, level by level and before grouping, because the price of a group is only its edge. `quoteSize` has all digits. `quoteTotal` is the number next to the exact sum.

## Books without a connection

`createManualBook` uses the same sorted levels and views, and nothing else of the engine. Each `replace` builds a new book and shows it only when all of its levels have been read. If one cannot be read, the old prices go as well: the app has just been told that they are no longer right. Whether a message is late, belongs to another market or is missing, only the app can know.

Its listeners are called at once and not once per frame, so it needs no scheduler. Before the first `replace` and after `clear`, `getView` is null. An empty view would look like a market without orders, and the book has no status that could tell the two apart.

## Speed

Each side has a sorted array of prices and a map with the text of each level. Changing a size is one write to the map. A new or removed price is found by binary search and shifts the array. Reading 20 levels takes 20 steps, and a grouped view visits every level in its groups. [What a book costs](benchmarks.md) has measured numbers.

A view is built when somebody asks for it and kept until the next change, so many readers with the same options share one.

`getSnapshot` and `getView` are current after every message. Listeners of `update` are called once per display frame, or once per `intervalMs`, and read the latest state, so nobody works through a backlog. Without such a listener the book asks for no frames and sets no timer for them. A new status brings the next `update` forward to the next frame, because prices that are gone must not stay on screen for the rest of `intervalMs`.

`status` and `error` arrive at once. If a connection cannot even be opened, they arrive right after `start()` has returned, so you can still add a listener then.

A listener can close or restart the book. The listeners after it are then not told about the state that is already gone. If a listener makes the socket deliver another message, that one waits until everybody has heard of the current one.

A hidden tab has no display frames, so there `update` listeners wait until it is visible again, unless you set `intervalMs`. The book itself keeps up. `streamOrderBook` uses a timer of 16 ms instead of frames, because a loop that writes a log should not stop when somebody switches to another tab. Browsers slow this timer down to about once per second there.

## What the tests show

[Generated histories](https://github.com/avhn/depthbook/blob/main/tests/property.test.ts) with gaps, repeats, swapped messages and late snapshots are compared with a simple model that sorts on every read. [A complete simulated market](https://github.com/avhn/depthbook/blob/main/tests/edge.test.ts) sends only part of its levels, like Binance and Kraken do, and every row that the book shows has to be in it. Recorded messages from all five exchanges [run through the adapters](https://github.com/avhn/depthbook/blob/main/tests/adapters.test.ts), and so do [recorded refusals](https://github.com/avhn/depthbook/blob/main/tests/refusal.test.ts). [Quiet markets](https://github.com/avhn/depthbook/blob/main/tests/quiet.test.ts) run on a simulated clock. Another test [closes and restarts the book](https://github.com/avhn/depthbook/blob/main/tests/meddling.test.ts) from inside every function that it calls, at random moments.

They do not show that an exchange follows its own rules, or that a price is right. `live` means that no message is known to be missing.
