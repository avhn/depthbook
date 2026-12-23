import { useEffect, useRef, useState } from "react";
import type {
  BookError,
  BookSnapshot,
  OrderBook,
  OrderBookOptions,
  OrderBookView,
} from "depthbook";
import {
  createLadderFormat,
  DepthChart,
  type LadderLevel,
  type OrderBookLadderProps,
  OrderBookLadder,
  SyncStatusBadge,
  useOrderBook,
  useOrderBookConnection,
  useOrderBookStatus,
} from "depthbook/react";
import { createDemoMarket } from "depthbook/testing";
import { GroupingSelect } from "../examples/recipes/grouping.js";
import { snippet, type Choice } from "./snippet.js";
import { loseUpdate, noneMissing, sources, type Source } from "./sources.js";

const demo = createDemoMarket();
const simulated = "Simulated";

export function Demo() {
  const [source, setSource] = useState<Source>();
  const [symbol, setSymbol] = useState("");
  const [grouping, setGrouping] = useState<string>();
  const [isStacked, setIsStacked] = useState(false);
  const [selected, setSelected] = useState<LadderLevel>();
  const market: OrderBookOptions = source ? { adapter: source.adapter, symbol } : demo.options;
  const book = useOrderBookConnection(market);

  useEffect(() => {
    // The first connection opens at once. The next ones take about as long as real ones do, so
    // that you can see how the page waits.
    demo.setLatency(700);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Show what happens to visitors who only look.
    const timer = setTimeout(demo.dropUpdate, 5000);
    const cancel = () => clearTimeout(timer);
    addEventListener("pointerdown", cancel, { once: true });
    addEventListener("keydown", cancel, { once: true });
    return cancel;
  }, []);

  function choose(name: string) {
    const next = sources.find(({ adapter }) => adapter.name === name);
    setSource(next);
    changeSymbol(next?.symbols[0] ?? "");
  }

  function changeSymbol(next: string) {
    setSymbol(next);
    setGrouping(undefined);
    setSelected(undefined);
  }

  function chooseSymbol(input: HTMLInputElement) {
    input.value = input.value.trim().toUpperCase() || symbol;
    if (input.value !== symbol) changeSymbol(input.value);
  }

  function drop() {
    if (book.getSnapshot().status.state !== "live") return;
    if (source) loseUpdate(book);
    else demo.dropUpdate();
  }

  const name = source?.adapter.name;
  return (
    <div className="demo">
      <section aria-label="Order book">
        <form
          className="controls"
          onSubmit={(event) => {
            event.preventDefault();
            const input = event.currentTarget.elements.namedItem("symbol");
            if (input instanceof HTMLInputElement) chooseSymbol(input);
          }}
        >
          <label>
            Exchange
            <select value={name ?? simulated} onChange={(event) => choose(event.target.value)}>
              <option>{simulated}</option>
              {sources.map(({ adapter }) => (
                <option key={adapter.name}>{adapter.name}</option>
              ))}
            </select>
          </label>
          {source && (
            <label>
              Symbol
              <SymbolInput
                key={name}
                symbol={symbol}
                suggestions={source.symbols}
                onChoose={chooseSymbol}
              />
            </label>
          )}
          <label>
            Grouping
            <GroupingSelect
              key={`${name} ${symbol}`}
              book={book}
              value={grouping}
              onChange={setGrouping}
            />
          </label>
          <label>
            Layout
            <select
              value={isStacked ? "Stacked" : "Columns"}
              onChange={(event) => setIsStacked(event.target.value === "Stacked")}
            >
              <option>Columns</option>
              <option>Stacked</option>
            </select>
          </label>
          <button type="button" onClick={drop} disabled={name === "Bybit"}>
            Drop an update
          </button>
        </form>
        <Status book={book} verdict={source?.verdict ?? noneMissing} />
        <Depth
          key={`${name} ${symbol}`}
          book={book}
          grouping={grouping}
          isStacked={isStacked}
          onSelectLevel={setSelected}
        />
        <output className="selected">
          {selected
            ? `Last selected: ${selected.side} at ${selected.price}, size ${selected.size}.`
            : "Press a price to select it."}
        </output>
      </section>
      <Code
        exchange={name}
        symbol={symbol}
        grouping={grouping}
        isStacked={isStacked}
        isSelecting={selected !== undefined}
      />
    </div>
  );
}

function SymbolInput({
  symbol,
  suggestions,
  onChoose,
}: {
  symbol: string;
  suggestions: readonly string[];
  onChoose: (input: HTMLInputElement) => void;
}) {
  return (
    <>
      <input
        name="symbol"
        list="symbols"
        defaultValue={symbol}
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onFocus={(event) => event.target.select()}
        onBlur={(event) => onChoose(event.target)}
        onChange={(event) => {
          if (suggestions.includes(event.target.value)) onChoose(event.target);
        }}
      />
      <datalist id="symbols">
        {suggestions.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
    </>
  );
}

interface Outage {
  readonly book: OrderBook;
  readonly reason: string;
  readonly start: number;
  /** When the book was live again, and how many updates it had by then. */
  readonly end?: { readonly time: number; readonly updates: number };
}

/** The last time that the book lost its prices. */
function useOutage(book: OrderBook) {
  const [outage, setOutage] = useState<Outage>();
  useEffect(() => {
    let wasLive = book.getSnapshot().status.state === "live";
    return book.on("status", (status) => {
      const isLive = status.state === "live";
      const isLost = wasLive && "error" in status;
      wasLive = isLive;
      const time = performance.now();
      const { updates } = book.getSnapshot();
      setOutage((last) => {
        if (isLost) return { book, reason: explain(status.error), start: time };
        if (last?.book !== book || last.end) return last;
        if (isLive) return { ...last, end: { time, updates } };
        return "error" in status ? { ...last, reason: explain(status.error) } : last;
      });
    });
  }, [book]);
  return outage?.book === book ? outage : undefined;
}

const count = new Intl.NumberFormat("en-US");

/** The message without the name of the market, which the controls already show. */
function explain({ message }: BookError) {
  return message.slice(message.indexOf(": ") + 2).replace(/\.?$/, ".");
}

function Status({ book, verdict }: { book: OrderBook; verdict: string }) {
  const status = useOrderBookStatus(book);
  const outage = useOutage(book);
  const isLive = status.state === "live";
  let word = outage ? "Reconnecting" : "Connecting";
  if (isLive) word = "In sync";
  if (status.state === "error") word = "Stopped";

  let sentence;
  if ("error" in status) sentence = explain(status.error);
  else if (!isLive) sentence = outage?.reason;
  else {
    const seconds = outage?.end && ((outage.end.time - outage.start) / 1000).toFixed(1);
    sentence = (
      <>
        {seconds && `In sync again after ${seconds} s. `}
        <Updates book={book} since={outage?.end?.updates} />
        {verdict}
      </>
    );
  }
  return (
    <p className="status">
      <SyncStatusBadge status={status}>{word}</SyncStatusBadge>
      <span>{sentence}</span>
    </p>
  );
}

const selectUpdates = (_: OrderBookView, { updates }: BookSnapshot) => updates;

function Updates({ book, since = 0 }: { book: OrderBook; since: number | undefined }) {
  const updates = useOrderBook(book, {}, selectUpdates);
  return `${count.format(Math.max(0, updates - since))} updates ${since ? "since then" : "so far"}`;
}

/** The chart and the ladder, both from the same book. */
export function Depth({
  book,
  grouping,
  isStacked = false,
  onSelectLevel,
  onRender,
}: {
  book: OrderBook;
  grouping?: string | undefined;
  isStacked?: boolean;
  onSelectLevel?: OrderBookLadderProps["onSelectLevel"];
  onRender?: () => void;
}) {
  const view = useOrderBook(book, { levels: 50, grouping });
  const market = useOrderBook(book, { levels: 500 });
  // Without dependencies it runs after every render.
  useEffect(() => onRender?.());
  return (
    <div className="depth">
      <DepthChart view={market} {...createLadderFormat(market)} />
      <OrderBookLadder
        view={view}
        layout={isStacked ? "stacked" : "columns"}
        height={isStacked ? 168 : 240}
        rowHeight={24}
        onSelectLevel={onSelectLevel}
        {...createLadderFormat(view)}
      />
      {!market.bids.length && !market.asks.length && <Empty book={book} />}
    </div>
  );
}

function Empty({ book }: { book: OrderBook }) {
  const { state } = useOrderBookStatus(book);
  let sentence = "No prices until the book is complete.";
  if (state === "live") sentence = "Nobody buys or sells here at the moment.";
  if (state === "error") {
    sentence =
      "Asking again would get the same answer, so depthbook stopped. Choose another market.";
  }
  return <p className="empty">{sentence}</p>;
}

function Code(choice: Choice) {
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState<string>();
  const code = snippet(choice);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
    } catch {
      // Without permission to write, leave it to the visitor.
      getSelection()?.selectAllChildren(pre.current!);
    }
  }
  return (
    <section className="code" aria-labelledby="code">
      <h2 id="code">The code for this book</h2>
      <pre>
        <code>npm install depthbook</code>
      </pre>
      <pre ref={pre} tabIndex={0}>
        <code>{code}</code>
      </pre>
      <button type="button" onClick={copy}>
        {copied === code ? "Copied" : "Copy"}
      </button>
    </section>
  );
}
