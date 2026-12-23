import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

/** The checker takes a second, but much longer when the computer is busy with something else. */
export const patience = 60_000;

/** Type check some code as if it were part of the project, and return what the checker says. */
export async function compile(sources: readonly string[]) {
  // Ignored by Git, the formatter and the linter, but still below the project's tsconfig.
  const cache = join(root, "node_modules/.cache");
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(cache, "examples-"));
  try {
    const files = sources.map((_, index) => join(directory, `${index}.tsx`));
    await Promise.all(files.map((file, index) => Bun.write(file, sources[index]!)));
    const command = [process.execPath, "check", "--no-script", ...files];
    const { stdout, stderr } = Bun.spawnSync(command, { cwd: root });
    return stdout.toString() + stderr.toString();
  } finally {
    await rm(directory, { recursive: true });
  }
}
