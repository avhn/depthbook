// Use the package the way an app does: `bun run consumer`, after a build. This installs the
// tarball in an empty project, checks the examples against the types in it and runs the React
// tests on it. Everything else here works on the sources and React 19, so the project has React 18.
import { $ } from "bun";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

interface Manifest {
  readonly devDependencies: Readonly<Record<string, string>>;
}

const root = `${import.meta.dir}/..`;
const { devDependencies } = (await Bun.file(`${root}/package.json`).json()) as Manifest;
const tools = [
  "@happy-dom/global-registrator",
  "@testing-library/dom",
  "@testing-library/react",
  "@types/bun",
  "happy-dom",
];

const app = await mkdtemp(`${tmpdir()}/depthbook-`);
try {
  await $`bun pm pack --ignore-scripts --filename ${app}/depthbook.tgz`.cwd(root).quiet();
  await Bun.write(
    `${app}/package.json`,
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: { depthbook: "file:depthbook.tgz", react: "18.3.1", "react-dom": "18.3.1" },
      devDependencies: {
        ...Object.fromEntries(tools.map((name) => [name, devDependencies[name]])),
        "@types/react": "18.3.18",
        "@types/react-dom": "18.3.5",
      },
    }),
  );
  await Bun.write(
    `${app}/tsconfig.json`,
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        lib: ["ES2022", "DOM", "DOM.Iterable"],
        jsx: "react-jsx",
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        noEmit: true,
        types: ["bun"],
      },
      include: ["examples", "tests/helper.ts"],
    }),
  );
  await $`cp bunfig.toml ${app}/ && mkdir ${app}/tests ${app}/examples`.cwd(root);
  await $`cp -R examples/recipes examples/ladder.tsx examples/top.ts examples/follow.ts examples/book.ts ${app}/examples/`.cwd(
    root,
  );
  await $`cp tests/helper.ts tests/setup.ts ${app}/tests/`.cwd(root);
  await $`cp ${[...new Bun.Glob("tests/*.test.tsx").scanSync(root)]} ${app}/tests/`.cwd(root);

  await $`bun install`.cwd(app);
  await $`bun -e ${'import { version } from "react"; if (!version.startsWith("18.")) throw version;'}`.cwd(
    app,
  );
  await $`bun check`.cwd(app);
  await $`bun test`.cwd(app);
} finally {
  await rm(app, { recursive: true });
}
