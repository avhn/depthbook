import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  createOrderBook,
  type OrderBook,
  type OrderBookOptions,
  type ViewOptions,
} from "depthbook";
import { binance } from "depthbook/binance";
import { okx } from "depthbook/okx";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { bybit } from "depthbook/bybit";
import { createMockFeed } from "depthbook/testing";
import {
  createLadderFormat,
  DepthChart,
  OrderBookLadder,
  SyncStatusBadge,
  useOrderBook,
} from "depthbook/react";
import "depthbook/react/styles.css";

const repo = "https://github.com/avhn/depthbook";
const sources = ["Binance", "OKX", "Coinbase", "Kraken", "Bybit"] as const;
type Source = (typeof sources)[number];
type Asset = "BTC" | "ETH";
function supportsNumberSource() {
  let supported = false;
  JSON.parse("1.00", (_key: string, value: unknown, context?: { source?: string }) => {
    supported = context?.source === "1.00";
    return value;
  });
  return supported;
}
function connectMarket<S extends string, O extends object>(options: OrderBookOptions<S, O>) {
  const settings = options.adapterOptions
    ? ", adapterOptions: " + JSON.stringify(options.adapterOptions)
    : "";
  return { book: createOrderBook(options), symbol: options.symbol, settings };
}
function market(source: Source, asset: Asset) {
  switch (source) {
    case "Binance":
      return connectMarket({ adapter: binance, symbol: `${asset}USDT` });
    case "OKX":
      return connectMarket({ adapter: okx, symbol: `${asset}-USDT` });
    case "Kraken":
      return connectMarket({
        adapter: kraken,
        symbol: `${asset}/USD`,
        adapterOptions: { depth: 500 },
      });
    case "Bybit":
      return connectMarket({
        adapter: bybit,
        symbol: `${asset}USDT`,
        adapterOptions: { depth: 200 },
      });
    case "Coinbase":
      return connectMarket({ adapter: coinbase, symbol: `${asset}-USD` });
  }
}
function useStats(book: OrderBook, enabled: boolean) {
  const [metrics, setMetrics] = useState({ rate: 0, frame: 0, resyncs: 0, reason: "" });
  useEffect(() => {
    if (!enabled) return;
    let previous = performance.now(),
      count = 0,
      total = 0,
      since = previous,
      updates = 0,
      handle = 0;
    function sample(now: number) {
      total += now - previous;
      count++;
      previous = now;
      if (now - since >= 1000) {
        const current = book.getSnapshot().updates;
        const rate = Math.round(((current - updates) * 1000) / (now - since)),
          frame = total / count;
        setMetrics((old) => ({ ...old, rate, frame }));
        since = now;
        updates = current;
        count = 0;
        total = 0;
      }
      handle = requestAnimationFrame(sample);
    }
    handle = requestAnimationFrame(sample);
    const stop = book.on("resync", (event) =>
      setMetrics((old) => ({ ...old, resyncs: old.resyncs + 1, reason: event.error.code })),
    );
    book.start();
    return () => {
      stop();
      cancelAnimationFrame(handle);
      book.close();
    };
  }, [book, enabled]);
  return metrics;
}
function selectPrice(value: number | null) {
  return value === null
    ? "..."
    : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}
function Dashboard({
  source,
  asset,
  children,
}: {
  source: Source | null;
  asset: Asset;
  children: ReactNode;
}) {
  const mock = useMemo(() => createMockFeed(), []);
  const unsupported = useMemo(() => source === "Kraken" && !supportsNumberSource(), [source]);
  const { book, symbol, settings } = useMemo(
    () =>
      source
        ? market(source, asset)
        : { book: createOrderBook(mock.options), symbol: "MOCK", settings: "" },
    [source, asset, mock],
  );
  const [levels, setLevels] = useState(50),
    [grouping, setGrouping] = useState(""),
    [rate, setRate] = useState(12),
    [volatility, setVolatility] = useState(2);
  const options: ViewOptions = grouping ? { levels, grouping } : { levels };
  const view = useOrderBook(book, options);
  const status = useOrderBook(book, {}, (_, snapshot) => snapshot.status);
  const metrics = useStats(book, !unsupported);
  const tenthTick =
    asset === "BTC" && (source === "OKX" || source === "Kraken" || source === "Bybit");
  const groups =
    asset === "ETH"
      ? ["0.02", "0.05", "0.1", "0.25", "0.5", "1", "2", "5"]
      : [tenthTick ? "0.2" : "0.1", "0.5", "1", "5", "10", "25", "50"];
  const format = createLadderFormat(view, {
    price: tenthTick ? 1 : 2,
    size: source === "Bybit" ? (asset === "BTC" ? 6 : 5) : source ? 8 : 4,
  });
  const quote = source === "Coinbase" || source === "Kraken" ? "USD" : "USDT";
  const name = source?.toLowerCase();
  const snippet = `import { createOrderBook } from "depthbook";\nimport { useOrderBook } from "depthbook/react";\n${source ? `import { ${name} } from "depthbook/${name}";\n\nconst book = createOrderBook({ adapter: ${name}, symbol: "${symbol}"${settings} });` : `import { createMockFeed } from "depthbook/testing";\n\nconst feed = createMockFeed();\nfeed.setRate(${rate});\nfeed.setVolatility(${volatility});\nconst book = createOrderBook(feed.options);`}\nbook.start(); // Call book.close() on teardown.\n\nfunction BestBid() {\n  const view = useOrderBook(book, { levels: ${levels}${grouping ? `, grouping: "${grouping}"` : ""} });\n  return <span>{view.bids[0]?.price}</span>;\n}`;
  return (
    <>
      <section className="controls" aria-label="Display options">
        {children}
        {!source && (
          <>
            <label>
              Update rate <strong>{rate}/s</strong>
              <input
                type="range"
                min="1"
                max="100"
                value={rate}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  mock.setRate(n);
                  setRate(n);
                }}
              />
            </label>
            <label>
              Volatility <strong>{volatility} ticks</strong>
              <input
                type="range"
                min="1"
                max="12"
                value={volatility}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  mock.setVolatility(n);
                  setVolatility(n);
                }}
              />
            </label>
          </>
        )}
        <label>
          Grouping
          <select value={grouping} onChange={(e) => setGrouping(e.target.value)}>
            <option value="">Native</option>
            {groups.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Levels
          <select value={levels} onChange={(e) => setLevels(Number(e.target.value))}>
            {[10, 25, 50, 100, 200].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        {!source && (
          <button type="button" onClick={() => mock.injectGap()}>
            Inject gap
          </button>
        )}
      </section>
      <section className="board" aria-label="Market depth">
        <div className="market">
          <h2>
            {source ? `${asset} / ${quote}` : "BTC / USDT"} <small>{source ?? "Simulated"}</small>
          </h2>
          <SyncStatusBadge status={status} />
        </div>
        {unsupported && (
          <p className="warning" role="alert">
            Kraken needs JSON.parse reviver source support to verify prices. Update your browser or
            choose another feed.
          </p>
        )}
        {source && ["error", "resyncing", "stale"].includes(status.state) && (
          <p className="warning" role="alert">
            Live data unavailable. The feed may be blocked in your region or by browser CORS rules.
            Retrying automatically. Choose Mock to continue offline.
          </p>
        )}
        <dl className="metrics">
          <div>
            <dt>Mid price</dt>
            <dd>{selectPrice(view.mid)}</dd>
          </div>
          <div>
            <dt>Spread</dt>
            <dd>{selectPrice(view.spread)}</dd>
          </div>
          <div>
            <dt>Updates / s</dt>
            <dd>{metrics.rate}</dd>
          </div>
          <div>
            <dt title="Mean time between animation frames, not render duration">Frame interval</dt>
            <dd>{metrics.frame.toFixed(1)} ms</dd>
          </div>
          <div aria-live="polite">
            <dt>Resyncs</dt>
            <dd>
              {metrics.resyncs} <small>{metrics.reason}</small>
            </dd>
          </div>
        </dl>
        <DepthChart view={view} height={164} />
        <div className="legend">
          <span>Bids</span>
          <span>Cumulative size ({asset})</span>
          <span>Asks</span>
        </div>
        <OrderBookLadder view={view} height={280} {...format} />
      </section>
      <section className="code">
        <div>
          <h2>Use this feed</h2>
          <p>React example with the current settings.</p>
        </div>
        <pre>
          <code>{snippet}</code>
        </pre>
      </section>
    </>
  );
}
function App() {
  const [live, setLive] = useState(false),
    [source, setSource] = useState<Source>("Binance"),
    [asset, setAsset] = useState<Asset>("BTC");
  return (
    <>
      <header>
        <div className="wrap nav">
          <div className="wordmark">
            <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="currentColor" d="M1 3h22v4H1zM1 10h16v4H1zM1 17h10v4H1z" />
            </svg>
            depthbook
          </div>
          <nav>
            <a href={`${repo}/blob/main/docs/api.md`}>API docs</a>
            <a href={repo}>GitHub</a>
          </nav>
        </div>
      </header>
      <main className="wrap">
        <div className="intro">
          <div>
            <h1>Market depth</h1>
            <p>A realtime order book for TypeScript and React.</p>
          </div>
          <div className="switch" role="group" aria-label="Feed mode">
            <button type="button" aria-pressed={!live} onClick={() => setLive(false)}>
              Mock
            </button>
            <button type="button" aria-pressed={live} onClick={() => setLive(true)}>
              Live
            </button>
          </div>
        </div>
        <Dashboard
          key={live ? `${source}:${asset}` : "mock"}
          source={live ? source : null}
          asset={live ? asset : "BTC"}
        >
          {live && (
            <>
              <label>
                Exchange
                <select value={source} onChange={(e) => setSource(e.target.value as Source)}>
                  {sources.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Symbol
                <select value={asset} onChange={(e) => setAsset(e.target.value as Asset)}>
                  <option>BTC</option>
                  <option>ETH</option>
                </select>
              </label>
            </>
          )}
        </Dashboard>
        <footer>
          Public market data for demonstration only.{" "}
          <a href={`${repo}/blob/main/docs/usage-policy.md`}>Usage policy</a>
        </footer>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
