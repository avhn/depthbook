type StressSample = {
  readonly updates: number;
  readonly commits: number;
  readonly frameMs: number;
};

export function commitsMatch(mode: "frames" | "immediate", sample: StressSample) {
  const { updates, commits, frameMs } = sample;
  if (![updates, commits, frameMs].every((n) => Number.isFinite(n) && n > 0)) return false;
  if (mode === "immediate") return Math.abs(commits - updates) <= updates * 0.1;

  // The mock drops backlog under load, so even a frame can have no new update.
  const expected = Math.min(updates, 1000 / frameMs);
  return commits >= expected / 2 && commits <= expected + 2;
}
