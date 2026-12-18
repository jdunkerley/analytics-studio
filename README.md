# Analytics Studio

An early frontend for exploring analytics workflows. The app opens a
read-only example of 855 bike trips across four fictional stations. Try
folding an expression, hiding its result and opening Code or Logs below
the workflow. Everything runs in memory. No credentials or services are
required.

## Run locally

Use Node 24.15 or later in the 24.x line. The version in
[.node-version](.node-version) matches CI. From the repository root, run

```sh
npm install --global pnpm@12.29.0
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite.

## Project structure

| Location                                       | Responsibility                                                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [frontend-sdk](frontend-sdk/src/index.ts)      | Framework-independent TypeScript contracts for reading a workflow snapshot. The [example client](frontend-sdk/src/example.ts) supplies the sample. |
| [frontend/src/main.tsx](frontend/src/main.tsx) | Connects the client, TanStack Query cache and router to React.                                                                                     |
| [routes](frontend/src/routes)                  | TanStack file routes. The pathless shell wraps the index route, which loads the snapshot.                                                          |
| [features](frontend/src/features)              | The shell and workflow screens, query options and interaction tests.                                                                               |
| [components](frontend/src/components)          | Shared views that receive data through props.                                                                                                      |
| [ui](frontend/src/ui)                          | Base UI controls and Lucide icons. [Tailwind and CSS](frontend/src/styles.css) provide the styling.                                                |
| [e2e](frontend/e2e)                            | Playwright tests against the production bundle.                                                                                                    |

Both packages disable registry publishing. The SDK exports TypeScript
source for the app build. To try a different data provider, implement
`WorkflowClient` and inject it in `main.tsx` with a fresh query cache.
The sample expressions are illustrative text. Editing, execution and a
network protocol are outside this starter.

Add a screen under `features` and wire it into `routes`. Running Vite or
building regenerates `frontend/src/routeTree.gen.ts`. Commit that file with
route changes so a clean checkout can type-check immediately.

## Verify changes

```sh
pnpm verify
pnpm --dir frontend exec playwright install --only-shell chromium
pnpm e2e
```

`pnpm verify` runs Biome, TypeScript, Vitest and the production build.
`pnpm e2e` builds from the current source, starts a temporary preview on
port 4173 and closes it after the test. After editing, use `pnpm format` to apply Biome's
formatting and safe fixes.

## Licence

[MIT](LICENSE)
