# Review log

Provenance for the planning reviews of this change. They ran before the OpenSpec review instruction of 2026-12-13, which names the `openspec-review` agent and `openrouter/deepseek/deepseek-v4.1-flash-1017`. The planning reviews used `review-adversarial` on `openai/gpt-6.2-sol`, direct to OpenAI, at Morgan's request. The material therefore went to OpenAI, not OpenRouter.

## Reviews

- Proposal and specs: 10 findings, all addressed. Seven changed the artifacts. One was resolved by checking the live SES account. One became a rollback threshold instead of an admission limiter. One became the three test layers.
- Design: 12 findings, all addressed. Nine changed the design. One folded into the verification wording. One moved to auth#120 (token in the access log). One accepted: no admission limiter.
- Tasks: 16 findings, all addressed. Fifteen changed the task list. One accepted: no admission limiter.

## Facts the reviews corrected

Each review read the artifacts against the code, and each finding was checked against the repository before it was applied. Four facts changed:

- The SES v2 endpoint is `email.eu-west-1.amazonaws.com`. The SMTP host is `email-smtp.eu-west-1.amazonaws.com`.
- `scripts/migrate.js` imports `src/auth.js`, so module-scope validation would break the release command.
- `bin/start.sh` opens the dyno port with nginx before Node starts.
- `codebar/auth` deploys every merge to `main`, so the dual path and the cleanup need separate pull requests.

Code reviews in the apply workflow follow the new instruction: `openspec-review` running `pi-review` on the DeepSeek model through OpenRouter.

## PR review, 2026-12-14

till reviewed PR #123 and left five inline comments. The region decision is captured in task 3.5: the SES region becomes a code constant and the `SES_REGION` config var goes. Two comments remain open: the unrelated line-reference cleanups in `AGENTS.md` should move to their own change, and the `src/index.js` startup refactor needs a reason or a smaller diff.
