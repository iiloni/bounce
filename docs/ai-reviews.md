# Opt-in AI code review

Bounce's opt-in workflow requests [cubic](https://www.cubic.dev/) reviews before merge
approval once the owner connects the GitHub App. Add `ai review` to an open PR targeting `main` when the code is ready,
including while it is a draft. The
[AI review workflow](../.github/workflows/ai-review.yml) posts
`@cubic-dev-ai review this PR` and records the current head commit.

Agents may recommend a review using the criteria in
[AGENTS.md](../AGENTS.md#ai-code-review), but need explicit developer approval
before applying or reapplying `ai review`, or posting
`@cubic-dev-ai review this PR`. A developer's review request or label application
authorizes that review and the follow-up incremental reviews
(`@cubic-dev-ai incremental review`) that agents request after meaningful fixes.
Every additional full review still needs explicit developer approval.

Reviews are advisory. The `ai review` label does not approve functionality or
design, request Docker E2E, or authorize merging. `merge on pass` retains those
meanings from [the CI guide](ci.md). A successful **Request cubic review** job does
not mean cubic finished or found no issues. Check the PR for the request comment;
the job can also succeed after skipping a fork PR or an unauthorized, stale, or
duplicate request. Do not make this job or cubic's check required in branch protection while
evaluating the reviewer.

## GitHub App setup

The workflow and `cubic.yaml` live on the default branch, and the `ai review` label exists.
They do not install or connect the GitHub App. The repository owner must grant cubic
access in a browser, then verify the connection and a completed review separately.

1. Open [GitHub Settings → Applications → Installed GitHub Apps](https://github.com/settings/installations).
   Find cubic and choose **Configure**. Under **Only select repositories**, add
   `iiloni/bounce`, keep the existing repository selections, and **Save**. If cubic is
   not installed, sign in at [cubic.dev/sign-up](https://www.cubic.dev/sign-up) with
   GitHub, install its GitHub App on the `iiloni` account and select Bounce.
2. In cubic's **AI review settings**, select **Bounce**, not all repositories. Confirm
   that its default-branch YAML is loaded without validation errors. The YAML disables
   automatic and incremental reviews, auto-approval, automatic PR descriptions and
   comment/button fixes, and allows requested draft reviews. If YAML is not active,
   keep those automatic features off in Bounce's settings while investigating.
3. Keep public Bounce on cubic's free plan. Public repositories use a separate fair-use
   allowance with no published numerical guarantee. Private repositories on the free
   plan use the shared 20-review monthly quota. No cubic API key, PAT or repository
   secret is needed by Bounce's review-request workflow.
4. With explicit developer approval, add `ai review` to a draft PR targeting `main`
   using the owner's GitHub account or normal authenticated `gh` session. Confirm
   that the **AI review** workflow posts a request, then wait for cubic's acknowledgement
   and completed review. The successful request job alone does not verify the App
   connection or review completion. See [Troubleshooting](#troubleshooting) if cubic
   does not respond.

cubic reads configuration from the default branch, not the PR's feature branch. Future
configuration changes go through Bounce's normal PR approval and validation process.

The `ai review` label already exists. To recreate it if needed:

```bash
gh label create 'ai review' --color 1D76DB \
  --description 'Request an advisory cubic review; does not authorize merging'
```

See cubic's [quickstart](https://docs.cubic.dev/ai-review/quickstart),
[configuration reference](https://docs.cubic.dev/configure/cubic-yaml), and
[public-repository usage rules](https://docs.cubic.dev/account/ai-review-usage).

## Everyday workflow

1. Push iterations to the draft PR. `reviews.enabled: false` in `cubic.yaml`
   disables automatic reviews, including after marking a draft ready or pushing
   more commits. Explicit comment requests still work.
2. Add `ai review` when you want a full review. The workflow accepts requests only
   from people with write, maintain, or admin access. It checks that the PR is
   still open, targets `main`, still carries the label, and has the same head
   commit as the label event. A stale request is skipped with a workflow notice.
3. Read the findings and fix those supported by the code. Explain false positives
   in the review discussion. Wait for the review before deciding whether to apply
   `merge on pass`; normal CI does not wait for cubic.
4. After substantial fixes, post `@cubic-dev-ai incremental review` to review only
   changes since the previous completed review. Approving the PR's review covers
   these follow-ups, so agents request them without asking again. For another full
   review, remove and reapply `ai review`, or post `@cubic-dev-ai review this PR`;
   agents need your explicit approval for each one. Keeping the label present does
   not trigger reviews on subsequent pushes.
5. Approve functionality and design separately, then follow the existing
   `merge on pass` process. Recheck meaningful changes made after the last review.

For example:

```bash
gh pr edit <number> --add-label 'ai review'
gh pr comment <number> --body '@cubic-dev-ai incremental review'
```

Apply the label through the GitHub UI, a normal `gh` login, or a GitHub App/PAT.
Labels applied with an Actions `GITHUB_TOKEN` do not start another Actions
workflow. The workflow uses its built-in token only to check the requester and
PR and to post the review request. It does not check out or execute PR code.
It runs on `pull_request` because GitHub blocks `pull_request_target` on public
repositories by default. A PR from a fork gets a read-only token, so the workflow
skips it with a notice and a maintainer posts `@cubic-dev-ai review this PR` by hand.
Retries of the same workflow run do not post duplicate requests. Removing the
label does not cancel a request already posted; use cubic's **Cancel AI review**
control to stop a running review.

## Handling review results

Agents follow the [AI review instructions in AGENTS.md](../AGENTS.md#ai-code-review)
when you request or approve a review, or apply the label. They recommend a review
for changes to the higher-risk areas listed there (API compatibility, auth
and security, the schema, the outbox and local persistence, CI and deployment),
and skip it for docs, tests, styling and small contained fixes unless you ask.
They wait for your approval before requesting a review; that approval also
covers incremental reviews after meaningful fixes, but not another full review.
A requested or approved review must complete before merging. Review remains
optional unless you require it; a label still present after a push does not
authorize another full review.

Read cubic's completed summary, inline findings and follow-up discussion, and
confirm the reviewed revision. `gh pr view <number> --comments` shows the PR
conversation; fetch inline review comments separately:

```bash
gh api --paginate repos/iiloni/bounce/pulls/<number>/comments
gh api --paginate repos/iiloni/bounce/pulls/<number>/reviews
```

Check each claim against the current implementation, requirements and relevant
ADRs. Fix reproducible bugs and supported regressions within the task's scope;
do not automatically apply every suggestion. Reply with the disposition and
evidence: fixed, already addressed, false positive, or deferred with its remaining
impact. A thread should reflect the actual outcome, not be resolved merely to
clear the review. Material scope or design changes need the maintainer's decision.

Run relevant checks after fixes. Agents request an incremental review for
meaningful changes without asking again, since the approval of the PR's review
covers it, and obtain explicit approval before any further full review. Summarize the reviewed commit, fixes, rejected findings and outstanding
risks in the PR description and final update. If cubic cannot complete a review,
report it as pending and use the troubleshooting below. A clean AI review does
not authorize merging; fixes that change approved behavior still follow Bounce's
existing process for returning to draft and obtaining renewed approval.

## Troubleshooting

- **No workflow run.** Confirm the PR targets `main`, has no merge conflicts
  (`pull_request` runs need GitHub's merge commit), and the label was newly added
  using an account other than Actions' built-in token. Remove and reapply it.
  Check the workflow notices for fork, permission or stale-PR skips.
- **Startup failure.** If a run fails before any job starts, check the annotations
  on the run page. If GitHub reports that it restricts `pull_request_target`,
  the workflow still uses that trigger. The label workflow must use `pull_request`.
- **The request posted but cubic is silent:** confirm the App has access to Bounce,
  draft reviews are allowed, and there are no YAML validation or quota warnings
  in cubic's settings. The AI reviews switch can stay off for manual requests.
  The Actions job only verifies posting; the App's response must be checked on
  the PR. Try posting
  `@cubic-dev-ai review this PR` from your own account. If that works but the
  Actions comment does not, use the manual command and report the bot-comment
  handling to cubic before depending on the label workflow.
- **Unrequested reviews start:** verify AI reviews are off for Bounce, or
  `reviews.enabled: false` is active in the repo YAML. Explicit comment requests
  also start reviews without the label. The repo YAML overrides the dashboard
  once it is on `main`;
  changes to YAML on a feature branch do not take effect yet.
