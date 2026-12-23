import { useCallback, useEffect, useRef, useState } from "react";
import type { Scheduler } from "depthbook";
import { useOrderBookConnection } from "depthbook/react";
import { createDemoMarket } from "depthbook/testing";
import { Depth } from "./market.js";

/** Tells listeners about every single update, for comparison. */
const immediate: Scheduler = {
  now: Date.now,
  random: Math.random,
  after(milliseconds, run) {
    const timer = setTimeout(run, milliseconds);
    return () => clearTimeout(timer);
  },
  frame: (run) => run(),
};
const modes = [
  { name: "frame", scheduler: undefined },
  { name: "update", scheduler: immediate },
];

/** How often things happened, per second. */
interface Sample {
  readonly updates: number;
  readonly renders: number;
  readonly frames: number;
}

export function Stress() {
  const [samples, setSamples] = useState<readonly Sample[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const add = useCallback((sample: Sample) => setSamples((before) => [...before, sample]), []);
  const mode = isRunning ? modes[samples.length] : undefined;
  if (isRunning && !mode) setIsRunning(false);
  const applied = samples[1]?.updates ?? 2000;
  const behind = applied < 1900 && applied.toLocaleString("en-US");

  useEffect(() => {
    if (!isRunning) return;
    // A hidden page draws no frames, so there would be nothing to compare.
    function stop() {
      if (document.hidden) setIsRunning(false);
    }
    document.addEventListener("visibilitychange", stop);
    return () => document.removeEventListener("visibilitychange", stop);
  }, [isRunning]);

  function start() {
    setSamples([]);
    setIsRunning(true);
  }

  return (
    <section className="stress" aria-labelledby="stress">
      <h2 id="stress">2,000 updates a second</h2>
      <p>
        A busy market changes more often than a screen can draw. depthbook applies every update and
        calls your component at most once per frame. Measure runs a simulated market at 2,000
        updates a second twice, for two seconds each: first that way, then with a render for every
        update.
      </p>
      <button type="button" onClick={start} disabled={isRunning}>
        {samples.length === modes.length ? "Measure again" : "Measure"}
      </button>
      <p role="status" className="note">
        {mode && `Rendering once per ${mode.name}...`}
        {behind &&
          `Rendering every update, this page managed only ${behind} a second, so the market had to wait.`}
      </p>
      {mode && <Probe key={mode.name} scheduler={mode.scheduler} onSample={add} />}
      {samples.length === modes.length && (
        <table>
          <thead>
            <tr>
              <th scope="col">Per second</th>
              <th scope="col">Updates</th>
              <th scope="col">Renders</th>
              <th scope="col">Frames</th>
            </tr>
          </thead>
          <tbody>
            {samples.map(({ updates, renders, frames }, index) => (
              <tr key={modes[index]!.name}>
                <th scope="row">Rendered once per {modes[index]!.name}</th>
                <td>{updates.toLocaleString("en-US")}</td>
                <td>{renders.toLocaleString("en-US")}</td>
                <td>{frames}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function createBusyMarket() {
  const demo = createDemoMarket();
  demo.setRate(2000);
  return demo;
}

function Probe({
  scheduler,
  onSample,
}: {
  scheduler: Scheduler | undefined;
  onSample: (sample: Sample) => void;
}) {
  const [demo] = useState(createBusyMarket);
  const book = useOrderBookConnection({ ...demo.options, scheduler });
  const renders = useRef(0);
  const countRender = useCallback(() => {
    renders.current++;
  }, []);

  useEffect(() => {
    let frames = 0;
    let frame = requestAnimationFrame(function next() {
      frames++;
      frame = requestAnimationFrame(next);
    });
    const read = () => ({
      time: performance.now(),
      updates: book.getSnapshot().updates,
      renders: renders.current,
      frames,
    });
    // Let the page settle before counting.
    let timer = setTimeout(() => {
      const before = read();
      timer = setTimeout(() => {
        const after = read();
        const rate = (key: keyof Sample) =>
          Math.round((1000 * (after[key] - before[key])) / (after.time - before.time));
        onSample({ updates: rate("updates"), renders: rate("renders"), frames: rate("frames") });
      }, 2000);
    }, 500);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [book, onSample]);

  return <Depth book={book} onRender={countRender} />;
}
