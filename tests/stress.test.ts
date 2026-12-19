import { expect, test } from "bun:test";
import { commitsMatch } from "../scripts/stress.js";

test("stress checks use each mode's own sample even when the mock falls behind", () => {
  expect(commitsMatch("frames", { updates: 300, commits: 60, frameMs: 16.7 })).toBe(true);
  expect(commitsMatch("immediate", { updates: 150, commits: 150, frameMs: 25 })).toBe(true);
  expect(commitsMatch("frames", { updates: 20, commits: 20, frameMs: 16.7 })).toBe(true);
});

test("stress checks reject swapped schedulers and empty samples", () => {
  expect(commitsMatch("frames", { updates: 150, commits: 150, frameMs: 16.7 })).toBe(false);
  expect(commitsMatch("immediate", { updates: 150, commits: 60, frameMs: 16.7 })).toBe(false);
  for (const mode of ["frames", "immediate"] as const) {
    expect(commitsMatch(mode, { updates: 0, commits: 0, frameMs: 16.7 })).toBe(false);
    expect(commitsMatch(mode, { updates: 150, commits: 1, frameMs: 16.7 })).toBe(false);
  }
});
