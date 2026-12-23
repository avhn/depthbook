import { afterEach, expect, spyOn, test } from "bun:test";
import { StrictMode, useEffect } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  createOrderBook,
  readOrderBook,
  streamOrderBook,
  type OrderBook,
  type OrderBookOptions,
} from "depthbook";
import { useOrderBook, useOrderBookConnection, useOrderBookStatus } from "depthbook/react";
import { createTestMarket } from "depthbook/testing";

afterEach(cleanup);

const prices = { bids: [["99", "2"]], asks: [["101", "1"]] } as const;
const state = (book: OrderBook) => book.getSnapshot().status.state;
const ask = (book: OrderBook) => book.getView().asks[0]?.price;

/** The best ask of a book that the component opens itself. */
function Quote({ market, onError }: { market: OrderBookOptions; onError?: () => void }) {
  const book = useOrderBookConnection(market);
  const status = useOrderBookStatus(book);
  const price = useOrderBook(book, { levels: 1 }, (view) => view.asks[0]?.price);
  useEffect(() => book.on("error", () => onError?.()), [book, onError]);
  return <output>{`${status.state} ${price ?? "-"}`}</output>;
}
const shown = () => screen.getAllByRole("status").map((element) => element.textContent);

test("a book has its prices when start returns, and listeners hear of a change at once", () => {
  const market = createTestMarket(prices);
  const book = createOrderBook(market.options);
  expect(state(book)).toBe("idle");
  const heard: (string | undefined)[] = [];
  book.subscribe(() => heard.push(ask(book)));
  book.start();
  expect([state(book), ask(book), book.getView().mid]).toEqual(["live", "101", 100]);
  market.set({
    asks: [
      ["102", "4"],
      ["100", "5"],
    ],
  });
  expect(book.getView().asks.map(({ price }) => price)).toEqual(["100", "102"]);
  // The bids have stayed.
  expect(book.getView().bids[0]).toEqual({ price: "99", size: "2", total: 2 });
  expect(heard.at(-1)).toBe("100");
  market.set({ asks: [] });
  expect([state(book), ask(book), book.getView().mid]).toEqual(["live", undefined, null]);
  market.set({});
  expect(book.getView().bids).toHaveLength(1);
  book.close();
  market.set(prices);
  expect(state(book)).toBe("closed");
  book.start();
  expect(ask(book)).toBe("101");
});

test("without prices, a book waits for the first ones", () => {
  const market = createTestMarket();
  render(<Quote market={market.options} />);
  expect(shown()).toEqual(["connecting -"]);
  act(() => market.fail("transport"));
  expect(shown()).toEqual(["resyncing -"]);
  // The book is connected again, but not back yet.
  act(() => market.recover());
  expect(shown()).toEqual(["resyncing -"]);
  act(() => market.set({ bids: [], asks: [] }));
  expect(shown()).toEqual(["live -"]);
  act(() => market.set(prices));
  expect(shown()).toEqual(["live 101"]);
});

test("every component on a market sees the same, also in strict mode and with an interval", () => {
  const market = createTestMarket(prices);
  render(
    <StrictMode>
      <Quote market={market.options} />
      <Quote market={{ ...market.options, intervalMs: 1000, staleMs: 10 }} />
    </StrictMode>,
  );
  expect(shown()).toEqual(["live 101", "live 101"]);
  act(() => market.set({ asks: [["100", "5"]] }));
  expect(shown()).toEqual(["live 100", "live 100"]);
  act(() => market.fail("gap"));
  expect(shown()).toEqual(["resyncing -", "resyncing -"]);
  act(() => market.set(prices));
  expect(shown()).toEqual(["resyncing -", "resyncing -"]);
  act(() => market.recover());
  expect(shown()).toEqual(["live 101", "live 101"]);
  act(() => market.fail("transport"));
  cleanup();
  market.recover();
  market.set({ asks: [["103", "1"]] });
});

test("each further failure is another attempt", () => {
  const market = createTestMarket(prices);
  const { book } = market;
  market.fail("gap");
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    attempt: 1,
    error: { code: "gap", message: "Test TEST: Simulated gap" },
  });
  market.fail("transport", "Socket closed");
  expect(book.getSnapshot().status).toMatchObject({
    attempt: 2,
    error: { code: "transport", message: "Test TEST: Socket closed" },
  });
  for (let attempt = 3; attempt < 12; attempt++) market.fail("stale");
  expect(book.getSnapshot().status).toMatchObject({ attempt: 11, delayMs: 15000 });
  market.recover();
  expect([state(book), ask(book)]).toEqual(["live", "101"]);
  market.fail("checksum");
  expect(book.getSnapshot().status).toMatchObject({ attempt: 1 });
  market.recover();
  // There is nothing to recover from.
  market.recover();
  expect(state(book)).toBe("live");
});

test("after a refusal, a book waits until somebody starts it", () => {
  const market = createTestMarket(prices);
  const errors: unknown[] = [];
  const onError = () => errors.push(0);
  render(<Quote market={market.options} onError={onError} />);
  market.book.on("error", ({ code }) => errors.push(code));
  act(() => market.fail("rejected", "Unknown symbol"));
  expect(shown()).toEqual(["error -"]);
  act(() => market.recover());
  expect(state(market.book)).toBe("error");
  market.book.start();
  expect([state(market.book), ask(market.book)]).toEqual(["live", "101"]);
  expect(errors.sort()).toEqual([0, "rejected"]);
});

test("a market can fail before anybody looks", async () => {
  const market = createTestMarket(prices);
  market.fail("invalid", "Bad data");
  render(<Quote market={market.options} />);
  const { book } = market;
  await Promise.resolve();
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    attempt: 1,
    error: { code: "invalid", message: "Test TEST: Bad data" },
  });
  expect(shown()).toEqual(["resyncing -"]);
  act(() => market.recover());
  expect(shown()).toEqual(["live 101"]);
});

test("only a book that somebody asks for is opened", () => {
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const market = createTestMarket(prices);
  // A refusal is logged if nobody listens.
  market.fail("rejected");
  expect(logged).not.toHaveBeenCalled();
  expect(market.book).toBe(market.book);
  expect(state(market.book)).toBe("error");
  expect(logged).toHaveBeenCalledTimes(1);
  logged.mockRestore();
});

test("wrong text throws where the test has written it, and books keep what they have", () => {
  const market = createTestMarket(prices);
  const { book } = market;
  expect(() => market.set({ asks: [["1e3", "1"]] })).toThrow('Invalid price "1e3"');
  expect(() => market.set({ bids: [["1", "-1"]] })).toThrow('Invalid size "-1"');
  expect(() => createTestMarket({ bids: [["", "1"]] })).toThrow('Invalid price ""');
  expect([state(book), ask(book)]).toEqual(["live", "101"]);
});

test("a listener can change the market", () => {
  const market = createTestMarket(prices);
  const { book } = market;
  const heard: (string | undefined)[] = [];
  book.on("status", ({ state: next }) => {
    if (next === "resyncing") market.set({ asks: [["105", "1"]] });
  });
  book.subscribe(() => {
    heard.push(ask(book));
    if (ask(book) === "102") market.set({ asks: [["103", "1"]] });
  });
  market.set({ asks: [["102", "1"]] });
  expect(heard).toEqual(["102", "103"]);
  market.fail("gap");
  market.recover();
  expect(ask(book)).toBe("105");
});

test("reading once and in a loop work too", async () => {
  const market = createTestMarket(prices);
  expect((await readOrderBook(market.options)).asks[0]?.price).toBe("101");
  const turns: (string | undefined)[] = [];
  for await (const { error, asks } of streamOrderBook(market.options)) {
    turns.push(error?.code ?? asks[0]?.price);
    if (turns.length === 1) market.fail("gap");
    else if (turns.length === 2) market.recover();
    else break;
  }
  expect(turns).toEqual(["101", "gap", "101"]);
});

test("a change that a listener asks for waits until all have heard the current one", () => {
  const market = createTestMarket(prices);
  const books = [market.book, createOrderBook(market.options)] as const;
  books[1].start();
  const heard: string[] = [];
  for (const [index, book] of books.entries()) {
    book.on("error", ({ code }) => {
      heard.push(`${index} ${code}`);
      market.recover();
    });
  }
  market.fail("gap");
  expect(heard).toEqual(["0 gap", "1 gap"]);
  expect(books.map(state)).toEqual(["live", "live"]);

  const asks: (string | undefined)[] = [];
  books[1].subscribe(() => asks.push(ask(books[1])));
  const stop = books[0].subscribe(() => {
    if (ask(books[0]) !== "102") return;
    stop();
    market.set({ asks: [["103", "1"]] });
    market.set({ bids: [["98", "1"]] });
  });
  market.set({ asks: [["102", "1"]] });
  expect(books.map(ask)).toEqual(["103", "103"]);
  expect(asks).toEqual(["102", "103", "103"]);
  expect(books[1].getView().bids[0]?.price).toBe("98");
});

test("listeners hear the last prices, even if one changes them while the book starts", async () => {
  const market = createTestMarket(prices);
  const book = createOrderBook({ ...market.options, intervalMs: 1000 });
  const heard: (string | undefined)[] = [];
  book.subscribe(() => heard.push(ask(book)));
  book.on("status", ({ state }) => {
    if (state === "live") market.set({ asks: [["102", "1"]] });
  });
  book.start();
  expect(ask(book)).toBe("102");
  await Promise.resolve();
  expect(heard.at(-1)).toBe("102");
  book.close();
  book.start();
  market.fail("gap");
  await Promise.resolve();
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", attempt: 1 });
});

test("a refusal still reaches the test if console.error throws", () => {
  const logged = spyOn(console, "error").mockImplementation((error) => {
    throw error;
  });
  const market = createTestMarket(prices);
  market.book.on("status", () => {});
  expect(() => market.fail("rejected", "Unknown symbol")).toThrow("Unknown symbol");
  logged.mockRestore();
  market.recover();
  market.book.start();
  expect(ask(market.book)).toBe("101");
});

test("every book gets a refusal, even if console.error throws because of the first one", () => {
  const logged = spyOn(console, "error").mockImplementation((error) => {
    throw error;
  });
  const market = createTestMarket(prices);
  const books = [0, 1, 2].map(() => createOrderBook(market.options));
  for (const book of books) book.start();
  books[1]!.on("error", () => market.set({ asks: [["103", "1"]] }));
  expect(() => market.fail("rejected", "Unknown symbol")).toThrow("Unknown symbol");
  expect(books.map(state)).toEqual(["error", "error", "error"]);
  logged.mockRestore();
  market.recover();
  for (const book of books) book.start();
  expect(books.map(ask)).toEqual(["103", "103", "103"]);
});

test("a market keeps its own copy of the prices", () => {
  const asks: [string, string][] = [["101", "1"]];
  const market = createTestMarket({ asks });
  asks[0]![0] = "102";
  asks.push(["103", "1"]);
  expect(market.book.getView().asks).toEqual([{ price: "101", size: "1", total: 1 }]);
});

test("a read ends when it has prices, when it is aborted and after real time", async () => {
  const market = createTestMarket();
  const reading = readOrderBook(market.options, { timeoutMs: 60_000 });
  const controller = new AbortController();
  const aborted = readOrderBook(market.options, { signal: controller.signal });
  market.fail("gap");
  market.recover();
  controller.abort("Enough");
  expect(await aborted.catch((reason: unknown) => reason)).toBe("Enough");
  market.set(prices);
  expect((await reading).mid).toBe(100);
  const late = readOrderBook(createTestMarket().options, { timeoutMs: 5 });
  expect(await late.catch((error: unknown) => error)).toMatchObject({ code: "timeout" });
});
