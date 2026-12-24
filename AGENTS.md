# Working on depthbook

This file is for changing depthbook. To use it in an app, read [llms.txt](llms.txt).

depthbook keeps order books from public exchange feeds in sync and shows no prices while anything is missing. It is for display, monitoring and tests. Orders, private channels, API keys, price history and exact accounting are out of scope.

## Where things are

| Path                                                                     | Responsible for                                                                                                               |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `src/connection.ts`, `src/time.ts`                                       | Connections, timers, retries, events, second connections, new snapshots                                                       |
| `src/read.ts`, `src/cli.ts`                                              | Reading once or in a loop, and the command line                                                                               |
| `src/manual.ts`                                                          | A book that the app fills, without a connection                                                                               |
| `src/book.ts`, `src/steps.ts`                                            | Sorted levels, grouping, views, suitable steps                                                                                |
| `src/types.ts`, `src/index.ts`                                           | Public types and `BookError`, and what the package exports                                                                    |
| `src/{binance,okx,coinbase,kraken,bybit}.ts`, `src/wire.ts`              | One exchange each, and the checks they share                                                                                  |
| `src/{react,ladder,chart}.tsx`, `src/format.ts`, `src/assets/styles.css` | Hooks and badge, the ladder, the chart, display text, optional styles                                                         |
| `src/equal.ts`                                                           | When options of a hook or a row of the ladder count as the same                                                               |
| `src/testing.ts`                                                         | Test market, simulated market and replay                                                                                      |
| `docs/api.md`                                                            | Generated. Edit the doc comments in `src`, or the introduction and CSS variables in `scripts/api.ts`, then run `bun run docs` |
| `docs/recipes.md`                                                        | Copies of checked files in `examples/recipes` and `tests`                                                                     |
| `site/`                                                                  | The demo. `scripts/site.ts` builds it and a page for each document                                                            |

[Architecture](docs/architecture.md) explains the design and the rules of each exchange.

## What must stay true

1. Only a live book shows prices. There are six states, and `resyncing` lasts from a failure until the book is live again. When a connection fails, drop the prices first, then stop its socket, timers and request. Nothing that an old connection delivers may count. A connection takes one step at a time: messages, timers and the snapshot go through `guard`. A message is published as a whole, once every part of it has passed. A second connection, for a quiet market or before a planned disconnect, shows nothing until it takes over, and takes over only when it is at least as new as the first. If their last changes have the same time, both books have to be equal.
2. Sizes from an exchange are absolute, and zero deletes. Keep the original text of prices and sizes. Bids descend, asks ascend. Group with exact decimal arithmetic before cutting to `levels`, and never round a bid up or an ask down. A book ends where its snapshot was cut off: ignore levels beyond that, and leave out a group that reaches beyond it.
3. Each exchange has its own rule. Binance's first update is checked differently from the later ones. OKX's link to the previous update holds even when its numbers fall, and its zero checksum means that there is none. Coinbase's control messages count after the snapshot. Kraken's checksum needs the original digits, so never parse and print its numbers. Bybit's numbers may skip, but a level too many proves a loss. On every exchange, a later snapshot replaces the book. A snapshot from a request is complete once an update joins it or `parse` returns `"confirmed"`. A message without changes proves only that the exchange answers.
4. Use the code `rejected` only for an answer that another attempt cannot change. Everything else is retried.
5. Deadlines go by the time of day, because timers stand still while a computer sleeps. One timer per connection checks all of them except the ping, so a message only notes the time.
6. An accepted message changes the metadata at once. `update` listeners run at most once per frame, and without one the book plans nothing. `getSnapshot` and `getView` return the same object until something changes.
7. The ladder keeps the row under the keyboard in view by setting `scrollTop` before the browser paints. A wheel, a press or any scrolling that is not its own ends that. It never scrolls the page. Handlers go by where the list really is, never by what was rendered last: React 18 can render an update of the book between an event and its state.
8. A manual book shows all of the last `replace` or nothing. If a level cannot be read, clear it, then throw. It has no timer and no status, and nobody else can tell whether its prices are still right.
9. The core imports neither React nor any package. Public types are readonly and contain no `any`. Imports in `src` end in `.js`. Examples import only what the package exports.

## Checks

Use Bun 1.5.0 and `bun install --frozen-lockfile`. New dependency versions have to be at least two weeks old.

```sh
bun run verify                 # what CI runs, except for two browsers, needs Google Chrome
bun run verify typecheck test  # only some of it
bun run site:test --firefox    # or --webkit, after site:build, if you change the components
bun run format
bun run docs                   # after changing a doc comment
bun run smoke                  # real exchanges, about a minute, never in automated tests
```

`verify` does not cover the [Expo example](examples/expo/README.md), which has its own checks.

## Conventions

- Test behavior offline, with the simulated clock and network in `tests/helper.ts`. Add a type test when inference changes.
- Every export has a doc comment with an `@example`, and every property has a sentence. A test compiles the examples.
- `README.md` contains `examples/{top,follow,book}.ts` and `examples/ladder.tsx` word for word. Change both together.
- Commits are small and named `type(scope): lowercase summary`. Write plainly, without long dashes or emojis.
- Do not publish or deploy to check something. [Releases](CONTRIBUTING.md#releases) start from a tag.
