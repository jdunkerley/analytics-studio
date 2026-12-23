---

name: council
description: Run independent Council reviews of Analytics Studio changes alongside PR checks and CodeRabbit, including after revisions or conflict resolutions. Use when asked for Council review.
---

# Council review

Ask two reviewers to assess the same change independently. The
[repository instructions](../../../AGENTS.md#run-council-for-every-change)
define the required approvals. In a skill-aware tool, ask
`Use $council to review my staged changes against origin/main`.
Otherwise, paste the brief below into two fresh review sessions.

## Prepare the review

1. Read the issue and owner decisions. Address existing review comments
   and fix known defects. Stage only the intended changes. For stacked
   changes substitute the agreed dependency commit for `origin/main`.

   ```sh
   git rev-parse origin/main
   git diff --cached --stat origin/main
   git diff --cached --check origin/main
   git write-tree
   ```

2. Freeze the index and working files. Save the base commit and candidate
   tree ID. Before and after you [run verification](../../../README.md#verify-changes),
   check that the working files match the index and the tree ID is unchanged.

   ```sh
   git diff --exit-code
   git ls-files --others --exclude-standard
   git write-tree
   ```

   Require a clean diff and inspect every untracked file. Check ignored
   inputs separately. If unrelated edits or extra files could affect the
   checks, verify an isolated checkout of the candidate tree instead.
   Preserve unrelated work. If verification changes the index or relevant
   files, reconcile the changes and repeat from step 1 before reporting
   results.

3. Record the verified base and tree IDs alongside passes, failures and
   skipped checks. Reviewers sharing the local
   Git object database can run `git diff <base> <tree>`. Another clone cannot
   see an unpublished tree. Give remote reviewers the same diff and relevant
   source context through an approved channel. Exclude credentials, local
   configuration and private design material.

## Start a round

Run Claude Opus and GPT Sol in parallel at high reasoning effort. Use
fresh contexts without the author's conversation or the other verdict.
In T3 Code, check `orchestrator_capabilities` for available models and use
`delegate_task` once per reviewer. Other tools can use independent sessions
with the same models. Add Claude Fable if requested. Report an unavailable
reviewer and leave the PR unmerged unless the owner explicitly waives that
review. Never substitute a model silently.

Give each reviewer the same completed brief. Omit inapplicable lines.

```text
Independently review this change. Read only. Do not edit, post or delegate.
Goal and acceptance criteria: ...
Scope, dependencies and owner decisions: ...
Where to inspect the change: ...
Full diff: git diff <base-commit> <current-tree>
Follow-up diff: git diff <previous-tree> <current-tree>
Prior findings and changes since the last round: ...
Verification run by the author, including failures and skipped checks: ...

Check the acceptance criteria, regressions and missing tests. For each
finding give severity, file and line, impact and a reproduction or evidence.
Separate blockers from optional suggestions. State any objections, what
you verified yourself, an explicit Approve or Request changes verdict,
and a score out of 10.
```

For a merge conflict, include both parent commits and ask reviewers to
compare the resolution with each parent and the previously approved patch.

## Decide and record

Check findings against the code as they arrive. Keep the reviewed files
unchanged until all reviewers finish. Resolve disagreements with evidence,
add regression coverage for confirmed defects and keep unrelated ideas
out of scope. After revisions, rerun affected checks, capture a new tree
and start a fresh round with both reviewers. Include both diffs so reviewers
can examine the fix in context.

Keep tree IDs in the review notes. Update the PR description after each
round, or include the results in your reply if there is no PR. Use one row
per round and write `no score` for any missing score.

```markdown
## Council review

| Round | Claude Opus         | GPT Sol             | Findings and resolution |
| ----- | ------------------- | ------------------- | ----------------------- |
| 1     | <verdict and score> | <verdict and score> | <fixes or rationale>    |
```

Record additional reviewers in their own columns. Require explicit approval
from both required reviewers on the final change. Scores alone cannot grant
approval. Check [CodeRabbit](../../../AGENTS.md#check-coderabbit-separately)
and [merge requirements](../../../AGENTS.md#land-the-change) separately.
