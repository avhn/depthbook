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
  type Feed,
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
  const native = new WebSocket(url);
  const socket: Socket = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (text) => native.send(text),
    close: () => native.close(),
  };
  native.onopen = () => socket.onopen?.();
  native.onmessage = (event) => socket.onmessage?.(event);
  native.onerror = () => socket.onerror?.();
  native.onclose = () => socket.onclose?.();
  return socket;
}

function createNotifications(read: () => BookSnapshot, scheduler: Scheduler, intervalMs?: number) {
  const listeners: { [K in keyof BookEvents]: Set<(payload: BookEvents[K]) => void> } = {
    status: new Set(),
    error: new Set(),
    update: new Set(),
    resync: new Set(),
  };
  let pendingUpdate: Cancel | undefined;

  function emit<K extends keyof BookEvents>(key: K, payload: BookEvents[K]) {
    for (const listener of [...listeners[key]]) {
      // A prior listener can synchronously close or restart the book.
      if ((key === "status" || key === "resync") && payload !== read().status) break;
      try {
        listener(payload);
      } catch (cause) {
        if (key !== "error") {
          emit("error", new BookError("listener", `Failed ${key} listener`, { cause }));
        }
      }
    }
  }

  function flushUpdate() {
    pendingUpdate = undefined;
    emit("update", read());
  }

  function notify(status?: SyncStatus) {
    // Coalesce renders, not transitions. The queued callback reads the latest snapshot.
    pendingUpdate ??=
      intervalMs === undefined
        ? scheduler.frame(flushUpdate)
        : scheduler.after(intervalMs, flushUpdate);
    if (status) emit("status", status);
  }

  const off: OrderBook["off"] = (key, listener) => {
    const remove = () => {
      listeners[key].delete(listener);
    };
    remove();
    return remove;
  };
  const on: OrderBook["on"] = (key, listener) => {
    listeners[key].add(listener);
    return () => {
      off(key, listener);
    };
  };
  return { emit, notify, on, off };
}

function connectionError(cause: unknown) {
  if (cause instanceof BookError) return cause;
  const message = cause instanceof Error ? cause.message : "Connection failed";
  return new BookError("transport", message, { cause });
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

  // Keep unbridged or partially replayed data out of render paths, even for synchronous readers.
  const emptyBook = new Book();
  let data = new Book(depthLimit, adapter.feedDepth);
  let state: BookSnapshot = { version: 0, status: { state: "idle" }, updates: 0, ...empty };
  const { emit, notify, on, off } = createNotifications(() => state, scheduler, intervalMs);
  let cancelConnection: Cancel | undefined;
  let generation = 0;
  let attempt = 0;
  let running = false;

  function publish(change: Partial<BookSnapshot>, cancel?: Cancel) {
    state = { ...state, ...change, version: state.version + 1 };
    // Cancellation may synchronously read the book or start another transition.
    try {
      cancel?.();
    } catch (cause) {
      emit("error", new BookError("transport", "Failed to close socket", { cause }));
    }
    notify(change.status);
  }

  function reset(status: SyncStatus) {
    // Invalidate callbacks before closing the socket or aborting a pending snapshot.
    generation++;
    const cancel = cancelConnection;
    cancelConnection = undefined;
    data = new Book(depthLimit, adapter.feedDepth);
    publish({ ...empty, status }, cancel);
  }

  function scheduleRetry(error: BookError, retryGeneration: number) {
    if (!running || generation !== retryGeneration) return;
    const maxDelay = Math.min(30000, 500 * 2 ** attempt);
    const delay = Math.round(maxDelay * (0.5 + scheduler.random() / 2));
    const status = { state: "resyncing", error, attempt: ++attempt, delay } as const;
    cancelConnection = scheduler.after(delay, () => {
      if (running && generation === retryGeneration) connect();
    });
    publish({ status });
    if (generation === retryGeneration) emit("resync", status);
  }

  function createFrameHandler(isCurrent: () => boolean, markLive: () => void) {
    const buffered: Frame[] = [];
    let awaitingFirstDelta = true;

    // Returns true to apply the frame and false to drop a stale delta. Throws on a gap or bad
    // metadata, and clears awaitingFirstDelta once the snapshot bridge is crossed.
    function checkSequence(frame: Frame) {
      if (!Number.isSafeInteger(frame.seq) || frame.seq < 0 || !Number.isFinite(frame.ts)) {
        throw new BookError("invalid", "Invalid sequence or timestamp");
      }
      if (frame.kind !== "delta") {
        if (state.seq !== null) throw new BookError("gap", "Unexpected replacement snapshot");
        return true;
      }
      const verdict =
        state.seq === null ? "gap" : adapter.sequence(state.seq, frame, awaitingFirstDelta);
      if (verdict === "drop") return false;
      if (verdict !== "apply") {
        throw new BookError("gap", `Sequence discontinuity: ${state.seq} to ${frame.seq}`);
      }
      awaitingFirstDelta = false;
      return true;
    }

    function apply(frame: Frame) {
      if (!checkSequence(frame) || !isCurrent()) return;
      // A checksum callback can read the book. Keep unverified changes private until it returns.
      const candidate = frame.checksum === undefined ? data : data.copy();
      candidate.apply(frame);
      if (
        frame.checksum !== undefined &&
        (!adapter.checksum || candidate.checksum(adapter.checksum) !== frame.checksum)
      ) {
        throw new BookError("checksum", `Checksum mismatch at ${frame.seq}`);
      }
      if (!isCurrent()) return;
      data = candidate;
      publish({
        seq: frame.seq,
        ts: frame.ts,
        updates: state.updates + 1,
        checksum: frame.checksum === undefined ? "unavailable" : "verified",
      });
    }

    function replay(frame: Frame, source: "rest" | "socket") {
      if (frame.kind !== "snapshot" || state.seq !== null) {
        throw new BookError("gap", "Expected one initial snapshot");
      }
      apply(frame);
      if (!isCurrent()) return;
      publish({ status: { state: "replaying" } });
      if (!isCurrent()) return;
      for (const delta of buffered) {
        apply(delta);
        if (!isCurrent()) return;
      }
      buffered.length = 0;
      // Covered deltas do not bridge a REST snapshot. Wait for one that spans the boundary.
      if (source === "socket" || !awaitingFirstDelta) markLive();
    }

    function receive(feed: Feed, text: unknown) {
      if (typeof text !== "string") throw new BookError("invalid", "Expected a text frame");
      for (const frame of feed.parse(text)) {
        if (!isCurrent()) return;
        if (feed.snapshot && state.seq === null) {
          if (frame.kind !== "delta" || buffered.length >= 4096) {
            throw new BookError("gap", "Invalid snapshot buffer");
          }
          buffered.push(frame);
        } else if (frame.kind === "snapshot") {
          replay(frame, "socket");
        } else {
          // Dropped deltas must not refresh the data watchdog.
          const previousVersion = state.version;
          apply(frame);
          if (isCurrent() && state.version !== previousVersion) markLive();
        }
      }
    }
    return { receive, replay };
  }

  function connect() {
    const connectionGeneration = ++generation;
    const isCurrent = () => generation === connectionGeneration;
    publish({ status: { state: "connecting" } });
    if (!isCurrent()) return;

    const abort = new AbortController();
    let activeSocket: Socket | undefined;
    let cancelWatchdog: Cancel | undefined;
    let cancelPing: Cancel | undefined;
    cancelConnection = () => {
      cancelWatchdog?.();
      cancelPing?.();
      abort.abort();
      activeSocket?.close();
    };

    function fail(cause: unknown) {
      if (!isCurrent()) return;
      const error = connectionError(cause);
      reset({ state: error.code === "stale" ? "stale" : "error", error });
      emit("error", error);
      // Reset advances once. Any further change means a listener took over the lifecycle.
      scheduleRetry(error, connectionGeneration + 1);
    }

    function guard(run: () => void) {
      if (!isCurrent()) return;
      try {
        run();
      } catch (error) {
        fail(error);
      }
    }

    function armWatchdog() {
      cancelWatchdog?.();
      cancelWatchdog = scheduler.after(staleMs, () =>
        fail(new BookError("stale", "Market data timed out")),
      );
    }

    function markLive() {
      if (state.status.state !== "live") {
        attempt = 0;
        publish({ status: { state: "live" } });
      }
      if (isCurrent()) armWatchdog();
    }

    const frames = createFrameHandler(isCurrent, markLive);

    function schedulePing(socket: Socket, text: string) {
      if (!isCurrent()) return;
      const delay = Math.min(15000, Math.ceil(staleMs / 2));
      cancelPing = scheduler.after(delay, () => guard(sendPing));
      function sendPing() {
        socket.send(text);
        schedulePing(socket, text);
      }
    }

    function subscribe(feed: Feed, socket: Socket) {
      publish({ status: { state: "buffering" } });
      if (!isCurrent()) return;
      // send() can deliver a complete snapshot before returning.
      publish({ status: { state: "snapshot" } });
      if (!isCurrent()) return;
      armWatchdog();
      for (const text of feed.subscribe ?? []) {
        socket.send(text);
        if (!isCurrent()) return;
      }
      if (feed.ping) schedulePing(socket, feed.ping);
      const rest = feed.snapshot;
      if (rest) {
        void (transport.fetch ?? load)(rest.url, abort.signal).then(
          (json) => guard(() => frames.replay(rest.parse(json), "rest")),
          fail,
        );
      }
    }

    guard(() => {
      const feed = adapter.connect(symbol, adapterOptions);
      if (!isCurrent()) return;
      const socket = (transport.socket ?? open)(feed.url);
      // A synchronous close inside the factory ran before it could return this socket.
      if (!isCurrent()) {
        socket.close();
        return;
      }
      activeSocket = socket;
      armWatchdog();
      socket.onerror = () => fail(new BookError("transport", `${adapter.name} socket error`));
      socket.onclose = () => fail(new BookError("transport", `${adapter.name} socket closed`));
      socket.onopen = () => guard(() => subscribe(feed, socket));
      socket.onmessage = ({ data: text }) => guard(() => frames.receive(feed, text));
    });
  }

  return {
    on,
    off,
    subscribe: (listener) => on("update", listener),
    getView: (viewOptions) => (state.status.state === "live" ? data : emptyBook).view(viewOptions),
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
