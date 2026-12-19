# Working on Analytics Studio

These instructions apply to the whole repository, including `sdk/`.
Keep credentials and local configuration out of commits and pull requests.
Do not name, link or quote private design documents in public material,
including PR titles, descriptions and review summaries.

## Start a change

1. Check the working tree and preserve unrelated work. Fetch `origin` and
   create a focused feature branch from the latest `origin/main`.
2. Keep the change small enough to review. Update tests and documentation
   alongside the behaviour they cover.
3. Follow the [verification instructions](README.md#verify-changes)
   from the repository root. Run `pnpm verify` and `pnpm e2e`. Check the
   diff for unintended files, including generated route changes.

## Review each step

Use the Council skill to get independent, read-only reviews from Claude
Opus and GPT Sol at high reasoning effort. Give both reviewers the goal,
the same diff and the checks already run. Ask for findings and a score
out of 10. Keep the reviewed files unchanged until both reviews return.

Check findings against the code, address valid issues and rerun affected
checks. Request a fresh review after revisions. Record each round in the
PR description with the reviewer names, scores and a brief summary of
what changed. Report missing scores explicitly.

Complete both Council reviews before merging. If a reviewer is
unavailable, report it and leave the PR open unless the owner explicitly
waives that review. GitHub requires zero approving reviews, so the agent
must check Council completion separately.

## Land the change

1. Push the feature branch and open a pull request against `main`. Use
   a descriptive title and explain the change, tests and Council results
   in the body. GitHub uses the PR title and body for the squash commit.
   For every PR that changes the frontend, include screenshots of the
   affected screens in the PR description. Capture the running app with
   sample data, label the states shown and refresh the screenshots if
   the UI changes during review.
2. Address review feedback and keep the branch up to date with `main`.
   After any push, verify the [required checks](.github/workflows/ci.yml)
   on the latest commit. **Biome**, **Build and test** and **TruffleHog**
   must all pass.
3. When authorised to merge, use **Squash and merge** for one commit per
   PR. Confirm the merge and fast-forward the local `main` when safe.

The [main branch rules](https://github.com/jdunkerley/analytics-studio/rules/29941789)
apply to administrators too. Never bypass protection. Direct pushes,
force pushes and deletion of `main` are prohibited.
