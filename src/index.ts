import { Book, idle, positive, unsynced } from "./book.js";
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

function after(ms: number, run: () => void) {
  // A longer delay overflows, and the timer would run at once.
  const handle = setTimeout(run, Math.min(ms, 2 ** 31 - 1));
  return () => clearTimeout(handle);
}

const defaults: Scheduler = {
  after,
  random: Math.random,
  frame(run) {
    if (typeof requestAnimationFrame === "undefined") after(16, run);
    else requestAnimationFrame(run);
  },
};

async function load(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, credentials: "omit" });
  if (response.ok) return response.json();
  // 400 and 404 are answers about the request itself, so repeating it cannot help.
  const refused = response.status === 400 || response.status === 404;
  const reason = (await response.text()).slice(0, 200);
  throw new BookError(
    refused ? "rejected" : "transport",
    `HTTP ${response.status} ${reason}`.trimEnd(),
  );
}

function open(url: string): Socket {
  if (typeof WebSocket === "undefined") {
    throw new BookError("rejected", "This runtime has no WebSocket. Pass one as transport.socket");
  }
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
  native.onclose = (event) => socket.onclose?.(event);
  return socket;
}

function reasonOf(cause: unknown) {
  try {
    return String(cause instanceof Error ? cause.message : cause);
  } catch {
    // Anything can be thrown, even an object without a text form.
    return "Unknown error";
  }
}

function createNotifications(
  market: string,
  read: () => BookSnapshot,
  scheduler: Scheduler,
  intervalMs?: number,
) {
  const listeners: { [K in keyof BookEvents]: Set<(payload: BookEvents[K]) => void> } = {
    status: new Set(),
    error: new Set(),
    update: new Set(),
    resync: new Set(),
  };
  // The update that listeners have not heard about yet, and the interval it waits for.
  let pending: { cancel?: Cancel; needsFrame?: boolean } | undefined;
  let isFramePending = false;
  let heard: BookSnapshot | undefined;

  // Returns false when nobody is listening.
  function emit<K extends keyof BookEvents>(key: K, payload: BookEvents[K]) {
    const current = [...listeners[key]];
    for (const listener of current) {
      // An earlier listener can close or restart the book. The others hear about that instead.
      if (key !== "error" && payload !== (key === "update" ? read() : read().status)) break;
      try {
        listener(payload);
      } catch (cause) {
        if (key !== "error") {
          const message = `${market}: A listener for "${key}" threw: ${reasonOf(cause)}`;
          emit("error", new BookError("listener", message, { cause }));
        }
      }
    }
    return current.length > 0;
  }

  // Coalesce renders, not transitions. Listeners get the latest snapshot, however many there were.
  function flushUpdate() {
    if (!pending) return;
    const { cancel } = pending;
    const snapshot = read();
    heard = snapshot;
    pending = undefined;
    // This can change the book. Then listeners hear about that instead.
    cancel?.();
    emit("update", snapshot);
  }

  function schedule(status?: SyncStatus) {
    // An earlier frame can come between a change and this, while a connection stops.
    if (read() === heard) return;
    const isNew = !pending;
    const update = (pending ??= {});
    if (isNew && intervalMs !== undefined) {
      update.cancel = scheduler.after(intervalMs, flushUpdate);
    }
    // The scheduler can change the book, and then everybody has heard already.
    if (update !== pending) return update.cancel?.();
    // Prices can wait for the interval, but not a status that takes them away. A hidden tab has no
    // frames, so the interval still counts there.
    if (status || intervalMs === undefined) update.needsFrame = true;
    if (!update.needsFrame || isFramePending) return;
    isFramePending = true;
    scheduler.frame(() => {
      isFramePending = false;
      // The interval may have been faster. Then the next prices wait for their own.
      if (pending?.needsFrame) flushUpdate();
    });
  }

  function notify(status?: SyncStatus) {
    schedule(status);
    if (status) emit("status", status);
  }

  const off: OrderBook["off"] = (key, listener) => {
    listeners[key].delete(listener);
  };
  const on: OrderBook["on"] = (key, listener) => {
    listeners[key].add(listener);
    let isActive = true;
    return () => {
      // Somebody may have added the same listener again since.
      if (isActive) off(key, listener);
      isActive = false;
    };
  };
  return { emit, notify, on, off };
}

// Name the market in every message, because an app can log several books.
function connectionError(market: string, cause: unknown) {
  const known = cause instanceof BookError;
  const origin = known ? cause.cause : cause;
  return new BookError(
    known ? cause.code : "transport",
    `${market}: ${reasonOf(cause)}`,
    origin === undefined ? undefined : { cause: origin },
  );
}

// Read exchange data. If that fails, quote it, because the message itself is the best clue.
function decode<T>(data: unknown, parse: () => T): T {
  try {
    return parse();
  } catch (cause) {
    // Any other code is a decision by the adapter, such as a refusal.
    if (cause instanceof BookError && cause.code !== "invalid") throw cause;
    const text = typeof data === "string" ? data : String(JSON.stringify(data));
    const sample = text.length > 200 ? `${text.slice(0, 200)}...` : text;
    throw new BookError("invalid", `${reasonOf(cause)} in ${sample}`, { cause });
  }
}

interface Connection {
  book: Book;
  live: boolean;
  // Metadata of the last accepted frame, and how many there have been.
  latest: Pick<BookSnapshot, "seq" | "ts" | "checksum">;
  updates: number;
  readonly stop: Cancel;
}

/** Create the order book of one market. It stays idle until you call `start`, so it is safe to
 * create while a server renders. Throws a `RangeError` if a number in the options is not a
 * positive integer.
 * @example
 * const book = createOrderBook({ adapter: okx, symbol: "BTC-USDT" });
 * book.on("error", (error) => console.warn(error.code, error.message));
 * book.subscribe(() => console.log(book.getView({ levels: 1 })));
 * book.start();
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
  positive(staleMs, "staleMs");
  if (intervalMs !== undefined) positive(intervalMs, "intervalMs");
  if (depthLimit !== undefined) positive(depthLimit, "depthLimit");
  if (adapter.feedDepth !== undefined) positive(adapter.feedDepth, "feedDepth");

  const market = `${adapter.name} ${symbol}`;
  let state = idle;
  const { emit, notify, on, off } = createNotifications(market, () => state, scheduler, intervalMs);
  // Readers see the active connection. A spare one synchronizes out of sight to check it.
  let active: Connection | undefined;
  let spare: Connection | undefined;
  let cancelRetry: Cancel | undefined;
  let generation = 0;
  let attempt = 0;
  let running = false;
  let checkMs = staleMs;
  let failedChecks = 0;
  // Keep unbridged or partially replayed data out of render paths, even for synchronous readers.
  // Outside of this function it would end up in the bundle of every adapter.
  const emptyBook = new Book();

  // One step at a time. A callback can make a socket deliver the next message early, and that has
  // to wait until the current one has been judged as a whole. Closing and failing never wait.
  const steps: (() => void)[] = [];
  function takeTurn(step: () => void) {
    if (steps.push(step) > 1) return;
    try {
      for (const next of steps) next();
    } finally {
      steps.length = 0;
    }
  }

  type Stoppable = { readonly stop?: Cancel | undefined } | undefined;

  function stop(finished: Stoppable) {
    // This may synchronously read the book or start another transition.
    try {
      finished?.stop?.();
    } catch (cause) {
      emit("error", new BookError("transport", `${market}: Failed to close the socket`, { cause }));
    }
  }

  function publish(change: Partial<BookSnapshot>, ...finished: Stoppable[]) {
    const version = state.version + 1;
    state = { ...state, ...change, version };
    finished.forEach(stop);
    // Whatever changed the book while something stopped has told everybody already.
    if (state.version === version) notify(change.status);
  }

  function reset(status: SyncStatus) {
    // Disown everything before stopping it, so nothing that it still delivers counts.
    generation++;
    const finished = [active, spare, { stop: cancelRetry }];
    active = undefined;
    spare = undefined;
    cancelRetry = undefined;
    publish({ ...unsynced, status }, ...finished);
  }

  function scheduleRetry(error: BookError, retryGeneration: number) {
    // The scheduler and the listeners can close or restart the book, so look again after them.
    const isDue = () => running && generation === retryGeneration;
    const maxDelay = Math.min(30000, 500 * 2 ** attempt);
    const delay = Math.round(maxDelay * (0.5 + scheduler.random() / 2));
    if (!isDue()) return;
    const status = { state: "resyncing", error, attempt: ++attempt, delay } as const;
    publish({ status });
    emit("resync", status);
    const cancel = scheduler.after(delay, () => connect(false));
    if (isDue()) cancelRetry = cancel;
    else cancel();
  }

  function connect(asSpare: boolean) {
    const abort = new AbortController();
    const buffered: Frame[] = [];
    let activeSocket: Socket | undefined;
    let cancelSilence: Cancel | undefined;
    let cancelCheck: Cancel | undefined;
    let cancelPing: Cancel | undefined;
    let awaited = "a connection";
    let awaitingFirstDelta = true;
    let changed = false;
    const self: Connection = {
      book: new Book(depthLimit, adapter.feedDepth),
      live: false,
      latest: unsynced,
      updates: 0,
      stop() {
        cancelSilence?.();
        cancelCheck?.();
        cancelPing?.();
        abort.abort();
        activeSocket?.close();
      },
    };
    const isCurrent = () => self === active || self === spare;

    // Only the active connection shows its progress.
    function enter(phase: "connecting" | "buffering" | "snapshot" | "replaying") {
      if (self === active) publish({ status: { state: phase } });
    }

    function fail(cause: unknown) {
      if (!isCurrent()) return;
      const error = connectionError(market, cause);
      // Look again, because reading what was thrown can run code that closes the book.
      if (!isCurrent()) return;
      const refused = error.code === "rejected";
      if (self === spare && !refused && ++failedChecks < 3) {
        // The check failed, not the book. The next one is already scheduled. After three in a row
        // nobody can tell whether the prices still hold, so the book starts over.
        spare = undefined;
        stop(self);
        return;
      }
      // Asking again cannot change a refusal, so wait for the next start().
      if (refused) running = false;
      const nextGeneration = generation + 1;
      reset({ state: error.code === "stale" ? "stale" : "error", error });
      // A book that will stay empty must not do so without a word.
      if (!emit("error", error) && refused) console.error(error);
      // Reset advances once. Any further change means a listener took over the lifecycle.
      scheduleRetry(error, nextGeneration);
    }

    // Opening, messages, the snapshot and every timer go through here.
    function guard(run: () => void) {
      takeTurn(() => {
        if (!isCurrent()) return;
        try {
          run();
        } catch (error) {
          fail(error);
        }
      });
    }

    // Replace a timer of this connection. None outlives it, even if the scheduler closes the book.
    // One that has been replaced while it waited for its turn does nothing.
    function rearm(previous: Cancel | undefined, ms: number, run: () => void) {
      previous?.();
      let isCanceled = false;
      const clear = scheduler.after(ms, () => {
        guard(() => {
          if (!isCanceled) run();
        });
      });
      function cancel() {
        isCanceled = true;
        clear();
      }
      if (!isCurrent()) cancel();
      return cancel;
    }

    function armSilence() {
      cancelSilence = rearm(cancelSilence, staleMs, () => {
        throw new BookError("stale", `Waited ${staleMs} ms for ${awaited}`);
      });
    }

    // The exchange still answers, but no level has changed. Either the market is quiet or the
    // subscription died without a word. A second connection finds out, and takes over if it
    // synchronizes. Each check doubles the wait for the next one, and each change shortens it a
    // little, so it settles above the usual pause between two changes.
    function armCheck() {
      cancelCheck = rearm(cancelCheck, checkMs, () => {
        if (!spare) {
          checkMs = Math.min(checkMs * 2, staleMs * 16);
          connect(true);
        }
        armCheck();
      });
    }

    function markChanged() {
      checkMs = Math.max(staleMs, Math.floor(checkMs * 0.99));
      const unneeded = spare;
      spare = undefined;
      stop(unneeded);
      armCheck();
    }

    function markLive(ping: string | undefined) {
      if (self.live || !isCurrent()) return;
      self.live = true;
      failedChecks = 0;
      awaited = "any message";
      if (self === spare) {
        const replaced = active;
        active = self;
        spare = undefined;
        publish({ ...self.latest, updates: state.updates + self.updates }, replaced);
      } else {
        attempt = 0;
        publish({ status: { state: "live" } });
      }
      armSilence();
      armCheck();
      schedulePing(ping);
    }

    // The message after a ping starts the wait for the next one. If a ping did that, it would be a
    // chain of timers. Browsers slow those down in a hidden tab, and without its answers a quiet
    // market looks dead.
    function schedulePing(text: string | undefined) {
      if (!text || cancelPing) return;
      cancelPing = rearm(undefined, Math.min(15000, Math.ceil(staleMs / 2)), () => {
        cancelPing = undefined;
        activeSocket?.send(text);
      });
    }

    // Returns true to apply the frame and false to drop a stale delta. Throws on a gap or bad
    // metadata, and clears awaitingFirstDelta once the snapshot bridge is crossed.
    function checkSequence(frame: Frame) {
      const previous = self.latest.seq;
      if (!Number.isSafeInteger(frame.seq) || frame.seq < 0 || !Number.isFinite(frame.ts)) {
        throw new BookError("invalid", `Invalid sequence ${frame.seq} or timestamp ${frame.ts}`);
      }
      if (frame.kind !== "delta") {
        if (previous !== null) throw new BookError("gap", "Unexpected replacement snapshot");
        return true;
      }
      if (previous === null) throw new BookError("gap", "Expected a snapshot before any update");
      const verdict = adapter.sequence(previous, frame, awaitingFirstDelta);
      if (verdict === "drop") return false;
      if (verdict !== "apply") {
        throw new BookError("gap", `Update ${frame.seq} does not follow ${previous}`);
      }
      awaitingFirstDelta = false;
      return true;
    }

    // A callback can close or restart the book in here. That does no harm, because nobody reads
    // what is left of this connection.
    function apply(frame: Frame) {
      if (!isCurrent() || !checkSequence(frame) || !isCurrent()) return;
      // A checksum callback can read the book. Keep unverified changes private until it returns.
      const candidate = frame.checksum === undefined ? self.book : self.book.copy();
      candidate.apply(frame);
      if (
        frame.checksum !== undefined &&
        (!adapter.checksum || candidate.checksum(adapter.checksum) !== frame.checksum)
      ) {
        throw new BookError("checksum", `Checksum mismatch after update ${frame.seq}`);
      }
      self.book = candidate;
      self.updates++;
      self.latest = {
        seq: frame.seq,
        ts: frame.ts,
        checksum: frame.checksum === undefined ? "unavailable" : "verified",
      };
      // Sequenced heartbeats are accepted too, but only a level proves the subscription.
      changed ||= frame.kind === "delta" && frame.bids.length + frame.asks.length > 0;
      if (changed) failedChecks = 0;
      if (self === active) publish({ ...self.latest, updates: state.updates + 1 });
    }

    function replay(frame: Frame) {
      if (frame.kind !== "snapshot") throw new BookError("gap", "Expected a snapshot");
      apply(frame);
      enter("replaying");
      awaited = "an update after the snapshot";
      armSilence();
      for (const delta of buffered.splice(0)) apply(delta);
    }

    // Decide once per message, because any of its frames could have failed.
    function settle(feed: Feed, isAnswer: boolean) {
      // An update has to connect to a REST snapshot first. An answer without one will do too:
      // the exchange answers in order, so it has sent nothing that the snapshot lacks. The
      // first update is still checked when it comes.
      const isConnected = !feed.snapshot || !awaitingFirstDelta || isAnswer;
      if (self.latest.seq !== null && isConnected) markLive(feed.ping);
      if (changed) markChanged();
      changed = false;
    }

    function receive(feed: Feed, text: unknown) {
      if (typeof text !== "string") throw new BookError("invalid", "Expected a text message");
      const frames = decode(text, () => feed.parse(text));
      // Until the book is live only progress counts, however much the exchange has to say.
      if (self.live) {
        armSilence();
        schedulePing(feed.ping);
      }
      for (const frame of frames) {
        if (feed.snapshot && self.latest.seq === null) {
          if (frame.kind !== "delta") {
            throw new BookError("gap", "Expected the snapshot from its request, not the socket");
          }
          if (buffered.length >= 4096) {
            throw new BookError("gap", "Too many updates before the snapshot");
          }
          buffered.push(frame);
        } else if (frame.kind === "snapshot") {
          replay(frame);
        } else {
          apply(frame);
        }
      }
      settle(feed, !frames.length);
    }

    function receiveSnapshot(feed: Feed, socket: Socket, json: unknown) {
      const frame = decode(json, () => feed.snapshot!.parse(json));
      // This can only happen to a check. The book has not changed since the check began, so the
      // snapshot comes from a server that lags.
      if (frame.seq < (active?.latest.seq ?? 0)) {
        throw new BookError("gap", "The snapshot is older than the book");
      }
      replay(frame);
      settle(feed, false);
      // A quiet market may send no update for minutes. Ask instead of waiting for one.
      if (feed.ping && !self.live && isCurrent()) socket.send(feed.ping);
    }

    function snapshotError(cause: unknown) {
      const code = cause instanceof BookError ? cause.code : "transport";
      // Browsers hide the answer to a failed cross-origin request.
      const hint =
        cause instanceof TypeError ? " (in a browser, an unknown symbol looks like this too)" : "";
      return new BookError(code, `Snapshot request failed: ${reasonOf(cause)}${hint}`, { cause });
    }

    function subscribe(feed: Feed, socket: Socket) {
      enter("buffering");
      enter("snapshot");
      awaited = "a snapshot";
      armSilence();
      for (const text of feed.subscribe ?? []) if (isCurrent()) socket.send(text);
      const rest = feed.snapshot;
      if (rest && isCurrent()) {
        void (transport.fetch ?? load)(rest.url, abort.signal).then(
          (json) => guard(() => receiveSnapshot(feed, socket, json)),
          (cause) => fail(snapshotError(cause)),
        );
      }
    }

    if (asSpare) {
      spare = self;
    } else {
      generation++;
      active = self;
    }
    function openSocket() {
      const feed = adapter.connect(symbol, adapterOptions);
      if (!isCurrent()) return;
      const socket = (transport.socket ?? open)(feed.url);
      // A synchronous close inside the factory ran before it could return this socket.
      if (!isCurrent()) {
        socket.close();
        return;
      }
      activeSocket = socket;
      armSilence();
      socket.onerror = () => fail(new BookError("transport", "Socket failed"));
      socket.onclose = (event) => {
        const detail = [event?.code, event?.reason].filter(Boolean).join(" ");
        fail(new BookError("transport", `Socket closed${detail && ` (${detail})`}`));
      };
      socket.onopen = () => guard(() => subscribe(feed, socket));
      socket.onmessage = ({ data }) => guard(() => receive(feed, data));
    }

    enter("connecting");
    takeTurn(() => {
      try {
        if (isCurrent()) openSocket();
      } catch (error) {
        // Say so after start() has returned. Whoever adds a listener next still hears about it,
        // like the effect of a component whose hook has started the book.
        queueMicrotask(() => fail(error));
      }
    });
  }

  return {
    on,
    off,
    subscribe: (listener) => on("update", listener),
    getView: (viewOptions) =>
      (state.status.state === "live" && active ? active.book : emptyBook).view(viewOptions),
    getSnapshot: () => state,
    start() {
      if (running) return;
      running = true;
      attempt = 0;
      checkMs = staleMs;
      connect(false);
    },
    close() {
      if (state.status.state === "closed") return;
      running = false;
      reset({ state: "closed" });
    },
  };
}

/** Describe a feed of your own. Annotate the parameters of `connect`, and the allowed symbols
 * and options follow from them.
 * @example
 * const custom = defineAdapter({
 *   name: "Custom",
 *   connect: (symbol: "BTC-USD" | "ETH-USD") => ({
 *     url: `wss://feed.example.com/${symbol}`,
 *     parse: (text) => [JSON.parse(text) as Frame],
 *   }),
 *   sequence: (previous, { seq }) => (seq === previous + 1 ? "apply" : "gap"),
 * });
 */
export function defineAdapter<S extends string, O extends object = Record<string, never>>(
  adapter: Adapter<S, O>,
): Adapter<S, O> {
  return adapter;
}
