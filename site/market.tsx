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
  OrderBookLadder,
  SyncStatusBadge,
  useOrderBook,
  useOrderBookConnection,
  useOrderBookStatus,
} from "depthbook/react";
import { createMockFeed } from "depthbook/testing";
import { snippet, type Choice } from "./snippet.js";
import { loseUpdate, noneMissing, sources, type Source } from "./sources.js";

const feed = createMockFeed();
const simulated = "Simulated";

export function Demo() {
  const [source, setSource] = useState<Source>();
  const [symbol, setSymbol] = useState("");
  const [grouping, setGrouping] = useState<string>();
  const market: OrderBookOptions = source ? { adapter: source.adapter, symbol } : feed.options;
  const book = useOrderBookConnection(market);

  useEffect(() => {
    // The first connection opens at once. The next ones take about as long as real ones do, so
    // that you can see how the page waits.
    feed.setLatency(700);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Show what happens to visitors who only look.
    const timer = setTimeout(feed.injectGap, 5000);
    const cancel = () => clearTimeout(timer);
    addEventListener("pointerdown", cancel, { once: true });
    addEventListener("keydown", cancel, { once: true });
    return cancel;
  }, []);

  function choose(name: string) {
    const next = sources.find(({ adapter }) => adapter.name === name);
    setSource(next);
    setSymbol(next?.symbols[0] ?? "");
    setGrouping(undefined);
  }

  function chooseSymbol(input: HTMLInputElement) {
    input.value = input.value.trim().toUpperCase() || symbol;
    if (input.value === symbol) return;
    setSymbol(input.value);
    setGrouping(undefined);
  }

  function drop() {
    if (book.getSnapshot().status.state !== "live") return;
    if (source) loseUpdate(book);
    else feed.injectGap();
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
            <Grouping
              key={`${name} ${symbol}`}
              book={book}
              value={grouping}
              onChange={setGrouping}
            />
          </label>
          <button type="button" onClick={drop} disabled={name === "Bybit"}>
            Drop an update
          </button>
        </form>
        <Status book={book} verdict={source?.verdict ?? noneMissing} />
        <Depth book={book} grouping={grouping} />
      </section>
      <Code exchange={name} symbol={symbol} grouping={grouping} />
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

/** Round price steps that fill at least five rows, as one text because a selected value has to stay
 * the same. A book with few levels reaches only a little way from its midpoint. */
function selectSteps({ mid, bids, asks }: OrderBookView) {
  if (mid === null) return "";
  const reach = Math.min(mid - Number(bids.at(-1)?.price), Number(asks.at(-1)?.price) - mid);
  const magnitude = Math.floor(Math.log10(mid)) - 4;
  return [1, 5, 10, 50, 100]
    .map((step) => step * 10 ** magnitude)
    .filter((step) => step * 5 <= reach)
    .map((step) => step.toFixed(Math.max(0, -magnitude)))
    .join(" ");
}

function Grouping({
  book,
  value,
  onChange,
}: {
  book: OrderBook;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const steps = useOrderBook(book, { levels: 500 }, selectSteps);
  // Keep the first ones, so an option does not vanish while somebody chooses.
  const [first, setFirst] = useState("");
  if (!first && steps) setFirst(steps);
  return (
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">None</option>
      {first && first.split(" ").map((step) => <option key={step}>{step}</option>)}
    </select>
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
  onRender,
}: {
  book: OrderBook;
  grouping?: string | undefined;
  onRender?: () => void;
}) {
  const view = useOrderBook(book, { levels: 50, grouping });
  const market = useOrderBook(book, { levels: 500 });
  // Without dependencies it runs after every render.
  useEffect(() => onRender?.());
  return (
    <div className="depth">
      <DepthChart view={market} height={140} />
      <OrderBookLadder view={view} height={240} rowHeight={24} {...createLadderFormat(view)} />
      {view.mid === null ? <Empty book={book} /> : <Quote view={view} />}
    </div>
  );
}

function print(price: number | null) {
  // Ten places are more than any price has, and hide what floating point adds to a difference.
  return price?.toFixed(10).replace(/\.?0+$/, "");
}

function Quote({ view }: { view: OrderBookView }) {
  return (
    <dl className="quote">
      <dt>Midpoint</dt>
      <dd>{print(view.mid)}</dd>
      <dt>Spread</dt>
      <dd>{print(view.spread)}</dd>
    </dl>
  );
}

function Empty({ book }: { book: OrderBook }) {
  const isStopped = useOrderBookStatus(book).state === "error";
  return (
    <p className="empty">
      {isStopped
        ? "Asking again would get the same answer, so depthbook stopped. Choose another market."
        : "No prices until the book is complete."}
    </p>
  );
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
