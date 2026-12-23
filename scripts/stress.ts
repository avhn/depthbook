/** One row of the demo's measurement: how often things happened per second. */
export interface StressSample {
  readonly updates: number;
  readonly renders: number;
  readonly frames: number;
}

/** Whether the renders followed what they were supposed to follow. */
export function rendersMatch(mode: "frame" | "update", { updates, renders, frames }: StressSample) {
  if (![updates, renders, frames].every((rate) => Number.isFinite(rate) && rate > 0)) return false;
  if (mode === "update") return Math.abs(renders - updates) <= updates * 0.1;

  // The simulated market drops its backlog under load, so even a frame can have no new update.
  const expected = Math.min(updates, frames);
  return renders >= expected / 2 && renders <= expected + 2;
}
