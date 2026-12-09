import { Book, positive } from "./book.js";
import {
  BookError,
  type Adapter,
  type OrderBookOptions,
  type OrderBook,
  type Scheduler,
  type BookEvents,
  type BookSnapshot,
  type SyncStatus,
  type Frame,
  type Cancel,
  type Socket,
} from "./types.js";
export * from "./types.js";

/** Define a reusable protocol. Annotate connect parameters to infer its symbol and options.
 * @example const custom = defineAdapter({name:'custom',connect:(s:'X')=>({url:s,parse:()=>[]}),sequence:()=> 'gap'});
 */
export function defineAdapter<S extends string, O extends object = Record<string, never>>(
  adapter: Adapter<S, O>,
): Adapter<S, O> {
  return adapter;
}

function after(ms: number, run: () => void) {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
}
const defaults: Scheduler = {
  after,
  random: Math.random,
  frame(run) {
    if (typeof requestAnimationFrame === "undefined") return after(16, run);
    const handle = requestAnimationFrame(run);
    return () => cancelAnimationFrame(handle);
  },
};
async function load(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok) throw new BookError("transport", `Snapshot HTTP ${response.status}`);
  return response.json();
}
function open(url: string): Socket {
  const ws = new WebSocket(url);
  const socket: Socket = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (text) => ws.send(text),
    close: () => ws.close(),
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.(event);
  ws.onerror = () => socket.onerror?.();
  ws.onclose = () => socket.onclose?.();
  return socket;
}
function events(status: () => SyncStatus) {
  const listeners: { [K in keyof BookEvents]: Set<(payload: BookEvents[K]) => void> } = {
    status: new Set(),
    error: new Set(),
    update: new Set(),
    resync: new Set(),
  };
  function emit<K extends keyof BookEvents>(key: K, payload: BookEvents[K]) {
    for (const fn of [...listeners[key]]) {
      // A prior listener can synchronously close or restart the book.
      if ((key === "status" || key === "resync") && payload !== status()) break;
      try {
        fn(payload);
      } catch (cause) {
        if (key !== "error")
          emit("error", new BookError("listener", `Failed ${key} listener`, { cause }));
      }
    }
  }
  const off: OrderBook["off"] = (key, fn) => {
    const remove = () => {
      listeners[key].delete(fn);
    };
    remove();
    return remove;
  };
  const on: OrderBook["on"] = (key, fn) => {
    listeners[key].add(fn);
    return () => {
      off(key, fn);
    };
  };
  return { emit, on, off };
}
const empty = { seq: null, ts: null, checksum: "unavailable" } as const;

/** Create an idle book. Calling start opens a connection; close cancels all retries.
 * @example const book = createOrderBook({ adapter: okx, symbol: 'BTC-USDT' }); book.start();
 */
export function createOrderBook<S extends string, O extends object = Record<string, never>>(
  options: OrderBookOptions<S, O>,
): OrderBook {
  const {
    adapter,
    symbol,
    adapterOptions,
    scheduler = defaults,
    transport = {},
    staleMs = 30000,
    intervalMs,
    depthLimit,
  } = options;
  positive(staleMs);
  if (intervalMs !== undefined) positive(intervalMs);
  if (depthLimit !== undefined) positive(depthLimit);
  if (adapter.feedDepth !== undefined) positive(adapter.feedDepth);
  const { emit, on, off } = events(() => state.status);
  // Keep unbridged or partially replayed data out of render paths, even for synchronous readers.
  const pending = new Book();
  let data = new Book(depthLimit, adapter.feedDepth);
  let state: BookSnapshot = { version: 0, status: { state: "idle" }, updates: 0, ...empty };
  let cancelFrame: Cancel | undefined, cancelConnection: Cancel | undefined;
  let generation = 0,
    attempt = 0,
    running = false;
  function notify() {
    cancelFrame = undefined;
    emit("update", state);
  }
  function publish(change: Partial<BookSnapshot>, cancel?: Cancel) {
    state = { ...state, ...change, version: state.version + 1 };
    // Cancellation may synchronously read the book or start another transition.
    try {
      cancel?.();
    } catch (cause) {
      emit("error", new BookError("transport", "Failed to close socket", { cause }));
    }
    cancelFrame ??=
      intervalMs === undefined ? scheduler.frame(notify) : scheduler.after(intervalMs, notify);
    if (change.status) emit("status", change.status);
  }
  function reset(status: SyncStatus) {
    generation++;
    const cancel = cancelConnection;
    cancelConnection = undefined;
    data = new Book(depthLimit, adapter.feedDepth);
    publish({ ...empty, status }, cancel);
  }
  function connect() {
    const id = ++generation;
    const current = () => generation === id;
    publish({ status: { state: "connecting" } });
    if (!current()) return;
    const abort = new AbortController();
    let socket: Socket | undefined, watchdog: Cancel | undefined, ping: Cancel | undefined;
    cancelConnection = () => {
      watchdog?.();
      ping?.();
      abort.abort();
      socket?.close();
    };
    function fail(cause: unknown) {
      if (!current()) return;
      const error =
        cause instanceof BookError
          ? cause
          : new BookError(
              "transport",
              cause instanceof Error ? cause.message : "Connection failed",
              { cause },
            );
      reset({ state: error.code === "stale" ? "stale" : "error", error });
      emit("error", error);
      if (!running || generation !== id + 1) return;
      const delay = Math.round(
        Math.min(30000, 500 * 2 ** attempt) * (0.5 + scheduler.random() / 2),
      );
      const status = { state: "resyncing", error, attempt: ++attempt, delay } as const;
      cancelConnection = scheduler.after(delay, () => {
        if (running && generation === id + 1) connect();
      });
      publish({ status });
      if (generation === id + 1) emit("resync", status);
    }
    function guard(run: () => void) {
      if (current())
        try {
          run();
        } catch (error) {
          fail(error);
        }
    }
    function arm() {
      watchdog?.();
      watchdog = scheduler.after(staleMs, () =>
        fail(new BookError("stale", "Market data timed out")),
      );
    }
    let first = true;
    const buffered: Frame[] = [];
    function apply(frame: Frame) {
      if (!Number.isSafeInteger(frame.seq) || frame.seq < 0 || !Number.isFinite(frame.ts))
        throw new BookError("invalid", "Invalid sequence or timestamp");
      if (frame.kind === "delta") {
        const verdict = state.seq === null ? "gap" : adapter.sequence(state.seq, frame, first);
        if (verdict === "drop") return;
        if (verdict !== "apply")
          throw new BookError("gap", `Sequence discontinuity: ${state.seq} to ${frame.seq}`);
        first = false;
      } else if (state.seq !== null) throw new BookError("gap", "Unexpected replacement snapshot");
      if (!current()) return;
      const candidate = frame.checksum === undefined ? data : data.copy();
      candidate.apply(frame);
      if (
        frame.checksum !== undefined &&
        (!adapter.checksum || candidate.checksum(adapter.checksum) !== frame.checksum)
      )
        throw new BookError("checksum", `Checksum mismatch at ${frame.seq}`);
      if (!current()) return;
      data = candidate;
      publish({
        seq: frame.seq,
        ts: frame.ts,
        updates: state.updates + 1,
        checksum: frame.checksum === undefined ? "unavailable" : "verified",
      });
    }
    function live() {
      if (state.status.state !== "live") {
        attempt = 0;
        publish({ status: { state: "live" } });
      }
      if (current()) arm();
    }
    function snapshot(frame: Frame, bridge: boolean) {
      if (frame.kind !== "snapshot" || state.seq !== null)
        throw new BookError("gap", "Expected one initial snapshot");
      apply(frame);
      if (!current()) return;
      publish({ status: { state: "replaying" } });
      if (!current()) return;
      for (const delta of buffered) {
        apply(delta);
        if (!current()) return;
      }
      buffered.length = 0;
      // A REST snapshot is not live until an event actually spans the boundary.
      if (!bridge || !first) live();
    }
    guard(() => {
      const feed = adapter.connect(symbol, adapterOptions);
      if (!current()) return;
      const ws = (transport.socket ?? open)(feed.url);
      // A synchronous close inside the factory ran before it could return this socket.
      if (!current()) {
        ws.close();
        return;
      }
      socket = ws;
      arm();
      ws.onerror = () => fail(new BookError("transport", `${adapter.name} socket error`));
      ws.onclose = () => fail(new BookError("transport", `${adapter.name} socket closed`));
      ws.onopen = () =>
        guard(() => {
          publish({ status: { state: "buffering" } });
          if (!current()) return;
          // send() can deliver a complete snapshot before returning.
          publish({ status: { state: "snapshot" } });
          if (!current()) return;
          arm();
          for (const text of feed.subscribe ?? []) {
            ws.send(text);
            if (!current()) return;
          }
          if (feed.ping) {
            const text = feed.ping;
            const beat = () => {
              if (!current()) return;
              ping = scheduler.after(Math.min(15000, Math.ceil(staleMs / 2)), () =>
                guard(() => {
                  ws.send(text);
                  if (current()) beat();
                }),
              );
            };
            beat();
          }
          const rest = feed.snapshot;
          if (rest)
            void (transport.fetch ?? load)(rest.url, abort.signal).then(
              (json) => guard(() => snapshot(rest.parse(json), true)),
              fail,
            );
        });
      ws.onmessage = ({ data: text }) =>
        guard(() => {
          if (typeof text !== "string") throw new BookError("invalid", "Expected a text frame");
          for (const frame of feed.parse(text)) {
            if (!current()) return;
            if (feed.snapshot && state.seq === null) {
              if (frame.kind !== "delta" || buffered.length >= 4096)
                throw new BookError("gap", "Invalid snapshot buffer");
              buffered.push(frame);
            } else if (frame.kind === "snapshot") snapshot(frame, false);
            else {
              const previous = state.version;
              apply(frame);
              if (current() && state.version !== previous) live();
            }
          }
        });
    });
  }
  return {
    on,
    off,
    subscribe: (fn) => on("update", fn),
    getView: (opts) => (state.status.state === "live" ? data : pending).view(opts),
    getSnapshot: () => state,
    start() {
      if (running) return;
      running = true;
      attempt = 0;
      connect();
    },
    close() {
      if (state.status.state === "closed") return;
      running = false;
      reset({ state: "closed" });
    },
  };
}
