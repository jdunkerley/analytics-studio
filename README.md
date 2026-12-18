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

| Location                     | Responsibility                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [sdk](sdk/src/index.ts)      | Framework-independent TypeScript contracts for reading a workflow snapshot. The [example client](sdk/src/example.ts) supplies the sample. |
| [src/main.tsx](src/main.tsx) | Connects the client, TanStack Query cache and router to React.                                                                            |
| [routes](src/routes)         | TanStack file routes. The pathless shell wraps the index route, which loads the snapshot.                                                 |
| [features](src/features)     | The shell and workflow screens, query options and interaction tests.                                                                      |
| [components](src/components) | Shared views that receive data through props.                                                                                             |
| [ui](src/ui)                 | Base UI controls and Lucide icons. [Tailwind and CSS](src/styles.css) provide the styling.                                                |
| [e2e](e2e)                   | Playwright tests against the production bundle.                                                                                           |

The app and SDK share workspace tooling and disable registry publishing.
The SDK exports TypeScript source for the app build. To try a different
data provider, implement `WorkflowClient` and inject it in `src/main.tsx`
with a fresh query cache.
The sample expressions are illustrative text. Editing, execution and a
network protocol are outside this starter.

Add a screen under `src/features` and wire it into `src/routes`. Running Vite or
building regenerates `src/routeTree.gen.ts`. Commit that file with
route changes so a clean checkout can type-check immediately.

## Verify changes

```sh
pnpm verify
pnpm exec playwright install --only-shell chromium
pnpm e2e
```

`pnpm verify` runs Biome, TypeScript, Vitest and the production build.
`pnpm e2e` builds from the current source, starts a temporary preview on
port 4173 and closes it after the test. After editing, use `pnpm format` to apply Biome's
formatting and safe fixes.

## Continuous integration

Every pull request and push to `main` runs three independent checks.

- **Biome** runs `pnpm lint` across the app and SDK. Lint warnings, errors,
  formatting differences and import ordering issues fail the check.
- **Build and test** checks types, runs the unit tests, builds and exercises
  the production app in Chromium, and checks the generated route tree.
- **TruffleHog** checks incoming commit diffs and separately scans the
  resulting files to cover merge resolutions. Findings and scan errors
  fail the job. The scanner does not contact service providers to
  validate candidate secrets.

If a real credential is committed, revoke or rotate it immediately. Remove
it from the affected commits before resubmitting the change.

## Licence

[MIT](LICENSE)
