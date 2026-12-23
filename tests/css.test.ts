import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import manifest from "../package.json";

test("every variable that the components and the stylesheet read is there", async () => {
  const files = ["ladder.tsx", "chart.tsx", "react.tsx", "assets/styles.css"];
  const texts = await Promise.all(
    files.map((file) => Bun.file(join(import.meta.dir, "../src", file)).text()),
  );
  const text = texts.join("\n");
  const read = [...text.matchAll(/var\((--[\w-]+)[,)]/g)].map(([, name]) => name!);
  const known = [...text.matchAll(/(--[\w-]+)"?\??:/g)].map(([, name]) => name!);
  expect(read.length).toBeGreaterThan(10);
  expect(read.filter((name) => !known.includes(name))).toEqual([]);
});

test("a production consumer retains the CSS side effect through the actual package export", async () => {
  expect(manifest.sideEffects).toEqual(["**/*.css"]);
  const dir = await mkdtemp(join(import.meta.dir, ".consumer-"));
  try {
    // Isolate consumer resolution from the development tsconfig and pre-build test order.
    const pkg = join(dir, "node_modules", "depthbook");
    await Bun.write(
      join(dir, "package.json"),
      JSON.stringify({ name: "ladder-consumer", private: true }),
    );
    await Bun.write(join(dir, "tsconfig.json"), "{}");
    await Bun.write(join(pkg, "package.json"), JSON.stringify(manifest));
    await Bun.write(
      join(pkg, "dist/styles.css"),
      Bun.file(join(import.meta.dir, "../src/assets/styles.css")),
    );
    await Bun.write(
      join(dir, "consumer.js"),
      'import "depthbook/react/styles.css"; console.log("consumer");',
    );
    const result = await Bun.build({
      entrypoints: [join(dir, "consumer.js")],
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
    });
    expect(result.success).toBe(true);
    const css = result.outputs.find((output) => output.path.endsWith(".css"));
    expect(await css?.text()).toContain(".db-ladder");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
