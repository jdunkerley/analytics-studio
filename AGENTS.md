# Working on Analytics Studio

These instructions apply to the whole repository, including `sdk/`.
Keep credentials and local configuration out of commits and pull requests.
Do not name, link or quote private design documents in public material,
including PR titles, descriptions and review summaries.

## Mandatory reuse of the existing Studio application

**Do not reimplement existing functionality. A duplicate implementation
blocks approval, including in a prototype, demo or proof of concept.**

- Start in the existing Studio application. Trace the real user journey
  and inspect the current stack, including relevant open PRs. Build on
  the dependency's frozen commit while it is under review. Never recreate it
  to avoid a dependency.
- Use the same application entry point, shell, toolbar, File and Edit
  menus, theme, canvas, cards, ports, wires, component browser, forms and
  Inspector. A separate page that imports the shared canvas but rebuilds
  the surrounding UI violates this rule. Matching styling is insufficient.
- Integrate backends through the SDK. Use their real discovery, metadata,
  editing and execution services where supported. Never substitute a
  hardcoded catalogue or simulated operation for a real integration.
  Keep test doubles in isolated tests. Surface unsupported capabilities
  honestly.
- If a shared component or contract lacks a capability, extend it once
  for all backends. Keep backend-specific translation in the adapter.
  Do not fork controls, copy logic or add a backend-specific UI path.
  If reuse appears impossible, stop that part and obtain explicit owner
  approval for an exception before building an alternative.
- Identify the reused components and any shared gaps in the spec. Prove
  the feature through the normal Studio entry point with the real backend.
  Include that evidence in the PR and Council brief. Reviewers must reject
  unapproved duplicates even when tests pass.

## Build every feature with Superpowers

Use `superpowers:brainstorming`, `superpowers:writing-plans` and
`superpowers:test-driven-development` in that order for every feature,
including small features and SDK work. If the skills are unavailable,
follow the same steps below. Keep the written spec and plan even when
a skill offers a shorter path.

1. **Brainstorm and agree on a spec.** Read the issue, relevant code,
   tests and recent changes. Clarify the goal, constraints and success
   criteria one question at a time. Compare viable approaches, explain
   trade-offs and recommend one. Review the design with the owner.
   Write a public-safe spec in
   `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` covering scope,
   non-goals, behaviour, interfaces, data flow, failures and testable
   acceptance criteria. Check for gaps, contradictions and ambiguity.
   Obtain owner approval of the written spec before planning or coding.
   Commit the approved spec with the feature or its first slice.
2. **Plan locally.** Write `docs/superpowers/plans/YYYY-MM-DD-<topic>.md`.
   Keep this directory ignored and never stage or publish plans. Map each
   acceptance criterion to small, ordered tasks with dependencies, exact
   file paths, test cases, implementation steps, verification commands,
   expected results and commit boundaries. Check coverage against the spec
   before starting. Update the checklist as work proceeds.
3. **Develop test-first.** For each behaviour or bug fix, write one focused
   test and run it. Confirm it fails for the intended missing behaviour,
   resolving setup errors or an unexpected pass before writing production
   code. Make the smallest change that passes, rerun the test and related
   suite, then refactor while keeping them green. Repeat for each behaviour.
   Record the failing and passing results for review. Run the full checks
   below before Council.

For multi-PR features, use the Epic skill's design and slicing approach.
Keep the owner, decisions, acceptance criteria and dependencies on the
epic issue. Resolve open design decisions with the owner before planning.
After approval, create or reuse linked sub-issues for independently
testable slices. Resume from the first unfinished slice. Reuse an approved
spec across slices and revisit approval only for material design changes.
The delivery and merge rules below apply to every slice.

## Deliver an epic through final review

When the owner asks to build an epic, carry it through every acceptance
criterion and dependency. Unless the owner specifies otherwise, this
authorises merging the epic's slices once all gates below pass. Keep the
issue checklist and decision log current. Continue with the next slice
without asking for approval between PRs. Resume automatically on review,
CI and scheduled updates. Ask only when a decision or blocker genuinely
requires the owner, and continue independent work in the meantime.
Hand back the integrated result for one owner review after verifying
merged main. Include how to try it, the checks run and any limitations.

Investigate every CI failure, including earlier failed attempts and
intermittent failures that pass on retry. Read the failing logs, reproduce
where possible and record the cause, evidence and any uncertainty.
For repository defects, fix the cause, add regression coverage and repeat
affected tests under the failing conditions. A passing retry alone does
not resolve a flaky test. For a confirmed external outage with no
repository fix, document the evidence and retry after recovery. Proceed
once all required checks and reviews pass.

## Start a change

1. Read the issue, its acceptance criteria and any dependencies or owner
   decisions. Check the working tree and preserve unrelated work. Fetch
   `origin` and create a focused branch from the latest `origin/main`.
   For unmerged dependencies, use the branch base described below.
2. Keep the change small enough to review. Update tests and documentation
   alongside the behaviour they cover.
3. Follow the [verification instructions](README.md#verify-changes)
   from the repository root. Run `pnpm verify` and `pnpm e2e`. Check the
   staged diff for unintended files, including generated route changes.
   Run `git diff --cached --check <base>` against the chosen base and
   keep the tree ID from `git write-tree` in the review notes as the
   comparison point for the next Council round.

## Run Council for every change

After verification, commit the exact staged tree and start Council.
Once each available review has launched, open the PR for that commit so
CodeRabbit and CI run alongside Council. Mark unfinished reviews as
pending with no score. If a reviewer is unavailable, record that and
continue the other reviews. Approval is required at merge time. Use the
[Council skill](.agents/skills/council/SKILL.md) to run independent, read-only
reviews by Claude Opus and GPT Sol in parallel, each in a fresh context
at high reasoning effort. Give both the same goal, acceptance criteria,
diff and actual check results. Ask for findings, an explicit verdict and
a score out of 10. Keep the reviewed files unchanged until both return.

Check findings against the code. Fix valid issues, add regression tests
where appropriate and explain any disagreements. Rerun affected checks
and start a fresh round with both reviewers after revisions. For follow-up
rounds, give both reviewers the same changes since the last reviewed
snapshot and the original goal. Keep unrelated suggestions out of scope.

Require both approvals before merging. A score alone is insufficient.
If a reviewer is unavailable, report it and leave the PR open unless the
owner explicitly waives that review. GitHub requires zero approving
reviews, so the agent must check Council completion separately.

## Open and monitor the PR

1. Target `main` for independent PRs and the immediate dependency branch
   for stacked PRs. Follow the Council launch rule above. Use
   a descriptive title and explain the change, tests and Council results
   in the body. GitHub uses the PR title and body for the squash commit.
   Link the issue. Keep a **Council review** section in the description
   with one score per reviewer per round, verdicts and a brief summary of
   fixes. Write `no score` for missing scores. Update it after every round.
   For every PR that changes the frontend, include screenshots of the
   affected screens in the PR description. Capture the running app with
   sample data, label the states shown and refresh the screenshots if
   the UI changes during review. Keep screenshots on the shared
   `pr-screenshots` branch under `pr-<number>/`. Add commits on top of
   its latest remote tip, preserving other folders. Only fast-forward
   this branch. Link to the published commit and verify each image in
   the PR body.
2. Read checks, comments and review threads. In T3 Code, watch the PR
   through merge and act on updates. Keep the existing watch on each wake.
   Sync root PRs with `main`, then stacked PRs with their immediate parent
   in dependency order. After syncing, inspect the
   diff, rerun affected checks and review conflict resolutions with Council.
   After each PR branch push, verify the [required checks](.github/workflows/ci.yml)
   on the latest commit. **Biome**, **Build and test** and **TruffleHog**
   must all pass.
3. Build the next slice while Council, CodeRabbit and CI run. Use a
   separate worktree and branch so the reviewed checkout stays frozen.
   Start dependent work from the exact commit under review. Record its
   SHA, link the parent PR and review only the changes above that base.
   Maintain watches on every PR and address upstream findings first.
   Pause only work that depends on an unresolved decision or failure.
4. When a parent changes, update its children in dependency order.
   Rebase unpublished work onto the updated base. For published branches,
   merge the updated base without rewriting history. Compare each diff
   with the reviewed change, rerun affected checks and send revisions
   through Council.
5. Merge the root PR first. Only squash merge into `main`. After a
   parent lands, fetch `origin` and retarget its direct children to
   `main` before removing the parent branch. Merge `origin/main` into
   published children. For unpublished work use
   `git rebase --onto origin/main <dependency-commit>`. Verify the PR
   diff contains only the intended slice, review any resolutions and
   recheck all merge gates. Require fresh checks against the new base even
   if the head SHA did not change. If retargeting triggers no CI, push
   an empty commit on the feature branch to trigger the PR workflow.

## Check CodeRabbit separately

- Read CodeRabbit's latest **Merge Risk** and the commit it covers. Require
  **Minimal** or **Low** for the PR.
  A passing check, walkthrough, lack of comments
  or rate-limit notice alone does not satisfy this requirement.
- Verify inline and architecture findings even at Low or Minimal. Fix
  valid issues, verify revisions, launch Council, then push while it runs.
  Resolve addressed threads. Explain any accepted limitations in the PR body.
- While the latest rating is Minimal or Low, do not request or wait for
  another CodeRabbit review. Retain the rating across later commits,
  including behaviour changes, fixes and merges from main.
  A processing or rate-limit notice does not invalidate the rating.
  Council approvals and required checks still apply to revisions.
- A newer rating supersedes the previous one, including automatic reviews.
  If it is Moderate or higher, address the findings and obtain a new rating.
  Wait for automatic review first. If CodeRabbit skips a stacked PR,
  apply the request rules below immediately. On any open PR missing a qualifying
  rating, check for an active review, an unanswered request and a shared
  rate limit. If none applies, post exactly `@coderabbitai review`.
  Allow only one outstanding request per PR. A rate-limit reply ends
  that attempt, so a new request is allowed after reset.
- If rate-limited, check the latest reset notice across active PRs in
  this repository. Schedule one retry after the shared reset. At retry
  time recheck the PR state, rating, active review and latest limit.
  Skip closed PRs, PRs rated Minimal or Low and reviews in progress.
  Defer the retry if the reset
  moved. Prioritise dependencies and avoid duplicate requests.

## Land the change

When authorised to merge, recheck the PR head, both Council approvals,
CodeRabbit rating, review threads, dependencies and all three required
checks. Use **Squash and merge** for one commit per PR. Confirm the merge,
stop the watch and fast-forward local `main` when safe. At the end of an
epic, rerun verification and the acceptance scenarios on merged `main`.
Report any remaining limitations and outstanding issues.

After a squash merge, fetch origin and confirm the squash commit is on
`origin/main`. Use the squash commit's first parent, `<squash-commit>^1`,
even if main has advanced. Compare the squash commit's tree with the
output of `git merge-tree --write-tree <squash-commit>^1 <reviewed-head>`.
Never substitute the squash commit itself or `origin/main^`. If the merge conflicts,
the trees differ or either Git check fails, keep the branch and report why.
Otherwise remove the merged feature branch from origin and locally only
where the tip still matches the reviewed PR head. Use an expected SHA
guard on each deletion. Keep branches needed by open PRs or checked out
in any worktree, including the current one. Always preserve `main` and
`pr-screenshots`.

The [main branch rules](https://github.com/jdunkerley/analytics-studio/rules/29941789)
apply to administrators too. Never bypass protection. Direct pushes,
force pushes and deletion of `main` are prohibited.
