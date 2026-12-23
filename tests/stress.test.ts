import { expect, test } from "bun:test";
import { rendersMatch } from "../scripts/stress.js";

test("the measurement passes when the renders follow the frames or the updates", () => {
  expect(rendersMatch("frame", { updates: 300, renders: 60, frames: 60 })).toBe(true);
  expect(rendersMatch("frame", { updates: 20, renders: 20, frames: 60 })).toBe(true);
  expect(rendersMatch("update", { updates: 150, renders: 150, frames: 40 })).toBe(true);
});

test("the measurement fails when the modes are swapped or nothing happened", () => {
  expect(rendersMatch("frame", { updates: 150, renders: 150, frames: 60 })).toBe(false);
  expect(rendersMatch("update", { updates: 150, renders: 60, frames: 60 })).toBe(false);
  for (const mode of ["frame", "update"] as const) {
    expect(rendersMatch(mode, { updates: 0, renders: 0, frames: 60 })).toBe(false);
    expect(rendersMatch(mode, { updates: 150, renders: 1, frames: 60 })).toBe(false);
  }
});
