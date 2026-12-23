import { expect, test } from "bun:test";

type Color = readonly number[];

/** Red, green and blue as shares of light. A screen makes them from other numbers. */
const light = (color: Color) =>
  color.map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
const hex = (text: string): Color =>
  [1, 3, 5].map((start) => parseInt(text.slice(start, start + 2), 16) / 255);
const times = (matrix: readonly Color[], color: Color) =>
  matrix.map((row) => row.reduce((sum, factor, index) => sum + factor * color[index]!, 0));

/** Contrast by the rules of WCAG 2. Small text needs 4.5. */
function contrast(color: Color, background: Color) {
  const [low = 0, high = 0] = [color, background]
    .map((one) => times([[0.2126, 0.7152, 0.0722]], light(one))[0]!)
    .sort((left, right) => left - right);
  return (high + 0.05) / (low + 0.05);
}

// What people see who lack one of the three kinds of cones, by Machado, Oliveira and Fernandes
// (2009): https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html
const eyes: Record<string, readonly Color[]> = {
  "no red cones": [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  "no green cones": [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  "no blue cones": [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

/** How different two colors look, as their distance in OKLab. Black and white are 100 apart. */
function difference(first: Color, second: Color, eye: readonly Color[]) {
  const [one, two] = [first, second].map((color) => {
    const seen = times(eye, light(color)).map((part) => Math.min(1, Math.max(0, part)));
    const cones = times(
      [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
      ],
      seen,
    ).map(Math.cbrt);
    return times(
      [
        [0.2104542553, 0.793617785, -0.0040720468],
        [1.9779984951, -2.428592205, 0.4505937099],
        [0.0259040371, 0.7827717662, -0.808675766],
      ],
      cones,
    );
  });
  return 100 * Math.hypot(...one!.map((part, index) => part - two![index]!));
}

// Chrome paints this behind a page. Other browsers are close.
const backgrounds = { light: hex("#ffffff"), dark: hex("#121212") };

test("prices are easy to read on a light and on a dark page", async () => {
  const styles = await Bun.file("src/assets/styles.css").text();
  const mixes = [...styles.matchAll(/--_db-(\w+)-color: .*color-mix\(in srgb, (#\w+) (\d+)%/g)];
  expect(mixes.map(([, name]) => name)).toEqual(["bid", "ask", "focus", "muted"]);
  for (const [, name, color, share] of mixes) {
    for (const [scheme, background] of Object.entries(backgrounds)) {
      const text = scheme === "light" ? 0 : 1;
      const mixed = hex(color!).map((part) => text + (part - text) * (Number(share) / 100));
      expect([name, scheme, contrast(mixed, background) >= 4.5]).toEqual([name, scheme, true]);
    }
  }
});

test("the documented blue and orange look different to everybody", async () => {
  const reference = await Bun.file("docs/api.md").text();
  const pair = [...reference.matchAll(/--db-(?:bid|ask): light-dark\((#\w+), (#\w+)\);/g)];
  expect(pair).toHaveLength(2);
  for (const [index, [scheme, background]] of Object.entries(backgrounds).entries()) {
    const [bid, ask] = pair.map((colors) => hex(colors[index + 1]!));
    for (const color of [bid!, ask!]) expect(contrast(color, background)).toBeGreaterThan(4.5);
    for (const [name, eye] of Object.entries(eyes)) {
      expect([scheme, name, difference(bid!, ask!, eye) > 20]).toEqual([scheme, name, true]);
    }
  }
});
