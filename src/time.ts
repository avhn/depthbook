import type { Scheduler } from "./types.js";

function after(ms: number, run: () => void) {
  // A longer delay overflows, and the timer would run at once.
  const handle = setTimeout(run, Math.min(ms, 2 ** 31 - 1));
  return () => clearTimeout(handle);
}

/** What ends `readOrderBook` when its time is up. A test market runs the timers of a book when
 * something changes, but has to leave these alone. */
export const deadlines = new WeakSet<() => void>();

export const defaults: Scheduler = {
  after,
  now: () => Date.now(),
  random: Math.random,
  frame(run) {
    if (typeof requestAnimationFrame === "undefined") after(16, run);
    else requestAnimationFrame(run);
  },
};

// The time of day, because timers stand still while a computer sleeps. If somebody sets it back,
// this one goes on from where it was, so no wait becomes longer or shorter.
export function createClock(scheduler: Scheduler) {
  let latest = -Infinity;
  let ahead = 0;
  return () => {
    const time = scheduler.now() + ahead;
    ahead += Math.max(0, latest - time);
    latest = Math.max(latest, time);
    return latest;
  };
}
