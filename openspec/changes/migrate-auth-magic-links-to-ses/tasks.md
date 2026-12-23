# Tasks

Two pull requests, not one: the dual path lands first, the cleanup lands after the soak. `codebar/auth` auto-deploys every merge to `main`, so a single PR would put SES-only code in production the moment it merged.

## 1. Baseline and regression pinning

- [x] 1.1 Measure coverage of the code this change touches. Start Postgres with `scripts/container.sh ensure`, then run `npx tap --coverage-report=text --show-full-coverage test/unit/magic-link-email.test.js test/features/magic-links.test.js`. Verification: the report is quoted in the pull request, the uncovered lines of `src/app/utils/magic-link-email.js` are named, and the body states that `src/auth.js`'s production sender is imported through `createApp` but never invoked, because the harness injects its own callback.

  Result: `magic-link-email.js` 100% statements. `src/auth.js` 67.32% of statements and 0% of functions, with `23-24, 75-76, 87-88, 93-136` uncovered, so the callback arrow on line 92 and its body are both unexecuted. The baseline run of the two files passed 22 tests before this group added its own; the same two files pass 27 now. Run against Postgres on 5433 with `npx tap --coverage-report=text --show-full-coverage`.

- [x] 1.2 Pin the SendGrid payload before any refactor: assert sender, subject, both parts and both tracking flags off in one test. Verification: `npm test` passes, and setting `click_tracking.enable` to `true` makes it fail.

  Result: one test asserts sender, subject, single recipient, both tracking flags and the text-then-HTML part order. Setting `click_tracking.enable` to `true` failed two assertions, which the review confirmed is the real count. Recipient cardinality and whole-object equality on `tracking_settings` are its only additions; the other three assertions repeat existing pins.

- [x] 1.3 Pin the link lifetime: with sinon fake timers around the test instance, request a link, verify it at four minutes fifty seconds, and verify a second link after five minutes one second. Verification: the near-expiry link signs in and the late one returns `INVALID_TOKEN`; both assertions fail if the plugin expiry changes.

  Result: `test/integration/magic-link-expiry.test.js` pins both edges: a link redeems at exactly 300 seconds and is refused at 300.001 seconds, because the plugin expires when `expiresAt < now`. A 291-second lifetime in the harness fails the acceptance assertions. The test uses an extracted `verifyMagicLink` helper rather than a second copy of the redirect handling. The gap the review found stays open here: production config is not asserted, and task 2.2 closes it.

## 2. Dependency, shared body and the SES command

- [x] 2.1 Add `@aws-sdk/client-sesv2` to `dependencies` and commit the lockfile. Verification: `node -e "import('@aws-sdk/client-sesv2')"` exits 0, and `git diff package.json` shows the single added dependency.

  Result: installed 3.1189.0, one line added to `dependencies`, lockfile updated. `node -e "import('@aws-sdk/client-sesv2')"` exits 0.

- [x] 2.2 Add a shared `MAGIC_LINK_EXPIRES_IN = 300` in `src/config.js` and use it in three places: the `magicLink` plugin options in `src/auth.js`, the body copy `This link expires in 5 minutes.`, and the test harness default. Then extract `magicLinkBody({ url })` from `buildMagicLinkPayload` so both providers render identical text and HTML, leaving the SendGrid `tracking_settings` intact. Verification: the 1.2 and 1.3 tests and the existing payload tests pass unchanged, and `npm run lint` plus `npx prettier --check 'src/**/*.js'` are clean. Also assert that the body copy and the configured lifetime both derive from the constant, so the sentence cannot drift from the real expiry.

  Result: `MAGIC_LINK_EXPIRES_IN = 300` lives in `src/config.js` and feeds the `magicLink` options in `src/auth.js`, the body copy, and the harness. `magicLinkBody` renders both providers and `buildMagicLinkPayload` returns its content by reference. The copy floors to whole minutes so it cannot understate, reads seconds below a minute, and handles the singular; tests cover 60s, 90s and 29s. `test/unit/auth-magic-link-options.test.js` imports the production instance and asserts the plugin carries the constant, which closes the review's wiring gap.

- [x] 2.3 Add `src/mail/ses-email.js` with `buildSesSendEmailInput`: `FromEmailAddress`, `Destination.ToAddresses`, `Content.Simple` with UTF-8 subject, text and HTML, and `ConfigurationOverrides.Tracking` with click and open tracking `DISABLED`. Verification: `test/unit/ses-email.test.js` covers a URL with a token, `callbackURL` and `errorCallbackURL`, the exact URL in the text part, the unescaped HTML target, and both tracking flags.

  Result: `buildSesSendEmailInput` sets `FromEmailAddress`, one `ToAddresses` entry, UTF-8 subject, text and HTML, and `ConfigurationOverrides.Tracking` with click and open tracking `DISABLED`. The unit file has four tests: addressing, exact URL in the text part plus the unescaped anchor and the escaped `&amp;` in HTML, the tracking overrides, and body parity with `magicLinkBody`.

- [x] 2.4 Assert the wire format with static synthetic credentials and a fake `requestHandler`, checking host `email.eu-west-1.amazonaws.com`, path `/v2/email/outbound-emails`, method, and the JSON body fields. Verification: the test passes, and constructing the command as `new SendEmailCommand({ input })` makes the body assertions fail without throwing, which is the failure this test must catch.

  Result: `test/unit/ses-serialization.test.js` injects a fake `requestHandler` that captures the request and stops, so no network call happens. It asserts host `email.eu-west-1.amazonaws.com`, path `/v2/email/outbound-emails`, POST, JSON content type, an `AWS4-HMAC-SHA256` authorization header, and the tracking overrides in the body. Wrapping the input as `new SendEmailCommand({ input })` still builds a request but empties the body, and the body test fails. Full suite 294 tests, 294 passed.

## 3. Transport selection, the boot check, and its call site

- [x] 3.1 Add `src/mail/mail-transport.js`: `MAIL_TRANSPORT` maps to `sendgrid` or `ses`, and any other non-empty value throws. Verification: `test/unit/mail-transport.test.js` covers unset, both valid values and an invalid one, and `node --input-type=module -e "process.env.MAIL_TRANSPORT='nonsense'; await import('./src/mail/mail-transport.js')"` exits 0, proving the module does not throw on load.

  Result: unset, empty and blank resolve to `sendgrid`; the two valid values resolve, trimmed and lowercased; an unknown value throws with the value in the message. The review found the module-load assertion vacuous, because the import happened before the environment was set; it now spawns a child process that imports the module with `MAIL_TRANSPORT=postmark` and proves the load succeeds.

- [x] 3.2 Add `assertMailConfiguration` in `src/mail/config.js`: phase-scoped requirements, every problem in one message, no values printed. Verification: `test/unit/mail-config.test.js` covers the SendGrid phase with no SES settings, the SES phase with each single setting missing, and the cleanup phase.

  Result: eleven tests. Outside production and in the SendGrid phase nothing is required. In the SES phase the error names every missing setting, names a missing one alone, refuses a foreign region with both values, and never prints an access key id or the secret. A padded credential is refused, because a value copied with a trailing newline would otherwise pass the boot and fail at request signing. Task 3.5 supersedes the region cases.

- [x] 3.3 Call `assertMailConfiguration` from `src/index.js` before `createApp`. Verification: `NODE_ENV=production BETTER_AUTH_SECRET=<32+ chars> MAIL_TRANSPORT=nonsense node --input-type=module -e "await import('./src/auth.js')"` exits 0, so the release path through `scripts/migrate.js` stays independent of mail configuration while the web path refuses to start. The secret is required because Better Auth rejects its default in production; that predates this change.

  Result: the check runs after the GitHub guard and before `createApp`. Startup failures are collected into one guard that writes them with `writeSync` and exits, so a piped message cannot be lost, and the server startup stays at top level with no `else`. Both transport cases import `src/auth.js` and exit 0 with a synthetic secret, and the boot test now pins that import path.

- [x] 3.4 Add `test/integration/mail-boot.test.js`: a child process with `NODE_ENV=production` set before import, fake GitHub values, a synthetic auth secret, inherited mail variables cleared, and an isolated port. Verification: each negative case exits non-zero with a mail-specific diagnostic and opens no listener, the SendGrid phase starts without SES settings, and valid SES settings start; every child is torn down and no case queries the database.

  Result: seven child-process cases, 26 assertions. `PORT=0` keeps each boot off a fixed port, inherited mail variables are cleared per case, and a boot that reaches `Server is running` is stopped with SIGTERM; the record then shows code 0 and no signal, which separates a clean shutdown from a kill. Cases cover the SendGrid phase, the SES phase missing everything, a padded credential, complete SES settings, an unknown transport in production and in development, and the release import path. The helper settles on child errors and bounds each child below the tap file timeout. Task 3.5 supersedes the foreign-region case.

- [x] 3.5 Remove the `SES_REGION` config var, following PR review: keep `SES_REGION = "eu-west-1"` as a constant in `src/mail/config.js`, import it in the sender, drop the environment read from `src/index.js` and the sender, and remove the region validation. Remove the variable from `AGENTS.md`, `docs/architecture.md`, `docs/heroku-setup.md`, `.envrc-dist` and `app.json`, and delete the foreign-region cases from `test/unit/mail-config.test.js` and `test/integration/mail-boot.test.js`. Verification: `git grep -n SES_REGION -- ':!openspec'` returns only the constant definition and its imports; `npx tap`, `npm run lint`, `npm run prettier:check` and `npm run fallow` pass; the serialization test still shows host `email.eu-west-1.amazonaws.com`.

  Result: `SES_REGION` is now only a constant in `src/mail/config.js` and its import in the sender, which passes `region: SES_REGION` to the client; `src/index.js` passes only the two credentials to the check. The variable is gone from `AGENTS.md`, both tables and `.envrc-dist`, and the foreign-region cases are deleted from the config and boot tests. Suite went from 429 to 413 tests, all passing; `fallow`, lint and prettier are clean.

## 4. Sender and wiring

- [x] 4.1 Add `src/mail/magic-link-sender.js`: `createMagicLinkSender` owns the non-production capture branch and the production send. It resolves the transport per send, creates the client lazily, and bounds the whole send with a five-second deadline and an abort signal, retry cooldown included. Every failure is caught, logged as `provider`, `errorName`, `httpStatus` and `messageId`, and swallowed. That includes a throwing selector or client factory. Verification: `test/unit/magic-link-sender.test.js` covers four things. The factory creates no client. The capture branch logs and stores without a provider call. An accepted send logs the identifier. A rejected send logs sanitised fields and resolves. The same file proves a stalled send is cut off by the deadline, that the abort signal reaches the SDK send, and that a throwing selector still resolves.

  Result: the sender owns both branches and records `{ provider, messageId }` on acceptance or `{ provider, errorName, httpStatus }` on failure. The client is created once per process on the first SES send. Thirteen unit tests cover development capture, SES acceptance, one-client reuse with `maxAttempts: 2`, rejected send, a retryable throttling error, a stalled send cut off at 25ms, the abort signal reaching the SDK, a throwing selector, a missing SendGrid key, a throwing client factory, an accepted SendGrid send, a refused SendGrid send, and failures that quote the address, link or key. The review found the SendGrid branch, the provider selected while `MAIL_TRANSPORT` is unset, had no coverage; three SendGrid and abort tests close that. A SendGrid acceptance now records the `x-message-id` header, and a refusal consumes the response body without logging it. Also recorded: a send SES accepted just before the deadline is logged as a timeout, so task 7.5 reads a timeout as "unknown", not "not delivered".

  Accepted, not fixed: the failure record drops the provider message text by design, so only the error name and status distinguish causes; `fromEmail`, the fetch implementation, the deadline and the logger are captured when the factory runs, so changing them needs a restart; and the non-production branch keeps its inherited guard, which writes the live link to the log when `NODE_ENV` is unset or set to anything other than `production`. That last one predates this change.

- [x] 4.2 Wire the sender into the `magicLink` plugin in `src/auth.js`, one line replacing the inline branch. Verification: `npm test`, `npm run lint` and `npm run prettier:check` pass, `src/auth.js` has no mail logic left, and the 3.4 boot matrix still passes.

  Result: `src/auth.js` now passes `createMagicLinkSender()` straight to the plugin. It no longer imports `devMagicLinks` or `buildMagicLinkPayload` and holds no mail logic. The SendGrid branch lives in the sender while `MAIL_TRANSPORT` is unset, and the boot matrix still passes.

- [x] 4.3 Re-assert the wire format through the production sender with a fake `requestHandler`: POST, both tracking fields `DISABLED`, UTF-8 parts, exact text URL, decoded HTML target, no configuration set and no added headers. Verification: the test fails if the sender drops `ConfigurationOverrides` or wraps its input, and passes otherwise.

  Result: two tests drive the real sender with a real `SESv2Client` whose handler captures the request and answers a synthetic acceptance. They assert the SES API host, path, signed header, recorded message id, UTF-8 charsets, exact URL in the text part, decoded anchor, tracking disabled, and that no configuration set, custom headers or template part appears. Full suite 415 tests, 415 passed; `fallow` no longer reports the SDK as test-only.

## 5. Documentation for the dual path

- [x] 5.1 Update `AGENTS.md` (magic links, the SES variables, the development section), both `docs/architecture.md` mentions of the mail flow and its environment table, `docs/heroku-setup.md`, and `.envrc-dist`. Verification: `git grep -n -e SES_ -e MAIL_TRANSPORT -- AGENTS.md docs .envrc-dist` shows all four variables, and no document claims that production sends only through SendGrid.

  Result: `AGENTS.md` names the sender module, the four variables and the SES requirement. `docs/architecture.md` relabels the mail provider in both diagrams and adds five rows to the environment table. `docs/heroku-setup.md` lists all six mail variables. `.envrc-dist` carries commented SES placeholders. Stale line references to `src/auth.js` and `src/index.js` went with the edits that moved that code. `npm run prettier:check` and `npx tap` pass; `.envrc-dist` is not a prettier target.

## 6. Cleanup code, prepared on its own branch

- [x] 6.1 Remove the SendGrid path, the selector and `MAIL_TRANSPORT`, drop the `transport !== "ses"` gate from `assertMailConfiguration` so the check always runs, and update the boot matrix in the same change. Repoint the shared-body regressions so they test `magicLinkBody` rather than the removed `buildMagicLinkPayload`. Verification: `npm test`, `npm run lint` and `npm run prettier:check` pass, and `test/unit/magic-link-email.test.js` no longer imports a deleted module.

  Result: `src/mail/mail-transport.js`, `buildMagicLinkPayload` and their tests are gone; the sender posts to SES only and records `provider: "ses"`. The shared body keeps its copy and escaping tests. The suite dropped from 431 to 397 tests, all passing, because the SendGrid and selector cases were removed with the code they covered. Review follow-ups: template literals restored where the rewrite added noise; the boot environment scrubs `MAIL_TRANSPORT` again, proven by exporting it; `app.json` and the setup block declare the SES variables; the stale "both transports" wording is gone.

- [x] 6.2 Replace the dual-path boot cases with SES-only cases: one positive start and one missing-setting failure. Verification: `test/integration/mail-boot.test.js` has no SendGrid-phase case and still passes.

  Result: the boot matrix now covers a production boot missing both credentials, a padded credential, a complete configuration, a development boot with no mail settings, and the release import path. 16 assertions pass.

- [x] 6.3 Update `AGENTS.md`, `docs/architecture.md`, `docs/heroku-setup.md` and `.envrc-dist` for the single provider. Verification: `git grep -in sendgrid -- ':!openspec/changes'` returns no match, and the documented SES variables match `src/mail/config.js`.

  Result: `git grep -in sendgrid -- ':!openspec/changes'` returns no match. A search for `MAIL_TRANSPORT` finds the boot test, which still scrubs that variable from the inherited environment on purpose, and the rollback steps in `docs/deployment.md`, which cover releases that still read it. `AGENTS.md`, both diagrams, the environment tables and `.envrc-dist` describe a single SES provider, with the two credentials required in production.

- [x] 6.4 Keep this work on a branch that does not merge yet. Verification: the draft pull request exists, `main` still contains the dual path, and the branch name and the merge gate are recorded in the change.

  Result: the dual path merged as PR #123 on 2026-12-23 (`7149db5`), so `main` contains it. The cleanup branch is `feat/ses-cleanup`, opened as draft PR #124 and rebased onto `main`. #124 waits for the soak result in 7.5 and for the recovery rehearsal in 7.6.

## 7. Deploy and cutover

- [ ] 7.1 Read the effective production sender with `heroku config:get MAGIC_LINK_FROM_EMAIL -a codebar-auth-production` and record it. Verification: the recorded value is `auth-noreply@codebar.io`, or the policy and identity work is widened to the address found before anything else proceeds. Also confirm `heroku run --no-tty printenv NODE_ENV` prints `production`, because the mail check and the send branch both depend on it and it is not a config var.
- [ ] 7.2 Create the IAM user and inline policy in the console (`ses:SendEmail` on the `codebar.io` identity, conditioned on `ses:FromAddress=auth-noreply@codebar.io`, and a second statement with `ses:ApplyTrackingConfigurationOverrides` on `*`, because the sender disables tracking on each message and AWS defines no resource type for that action) and set `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` on `codebar-auth-production`. Verification: with the operator identity, `aws sesv2 get-account --region eu-west-1` reports production access and 14 messages per second; the Auth key cannot read account status, which is expected. A send with the Auth key from the operator machine's AWS CLI using `sesv2 send-email`, with click and open tracking set to `DISABLED` in `ConfigurationOverrides`, delivers to `morgan@roderick.dk`.
- [ ] 7.3 Merge and deploy the dual-path pull request. Verification: the release reports succeeded, `GET https://auth.codebar.io/health` returns 200, and a fresh magic link to a controlled inbox arrives through SendGrid and completes sign-in, with a `sendgrid` provider line in the log. Health alone does not prove mail works.
- [ ] 7.4 Set `MAIL_TRANSPORT=ses`, which restarts the shared app that both Planner environments use. Verification: a canary link requested after the restart arrives in the inbox, its link points straight at `auth.codebar.io` rather than a tracking host, DKIM shows `d=codebar.io`, sign-in completes, and the log line names `ses`. On any failure, reset the switch immediately and repeat a delivered SendGrid sign-in before standing down.
- [ ] 7.5 Run the soak: one canary sign-in per day for the window, with SES dashboard and log checks. Verification: one recorded result per day covering inbox placement, DKIM, the direct link and sign-in, no send failure in the logs, and throttling or a slow canary below the agreed threshold; otherwise roll back and stop.
- [ ] 7.6 Prepare recovery before the cleanup. Verification: the credential snapshot exists, the last SendGrid-capable release is recorded with both SES credentials and `MAIL_TRANSPORT=ses` among its config vars, because a Heroku rollback restores the config vars of the target release, and the restore sequence has been written down and read back by Morgan, who holds the Heroku and SendGrid access.
- [ ] 7.7 Merge the cleanup pull request with `SENDGRID_API_KEY` still present, then verify a delivered SES canary and `GET /health`. Only then unset `SENDGRID_API_KEY` and repeat both checks. Leave `MAIL_TRANSPORT` set to `ses` through the recovery window, so that a redeploy of the dual-path code keeps delivering through SES. Roll back only to the release recorded in 7.6: an earlier release without `MAIL_TRANSPORT=ses` returns to the SendGrid branch, whose key 7.8 revokes. Verification: the release succeeded at each step, mail arrived after both, and `heroku config --json` no longer lists the key.
- [ ] 7.8 After the soak window, revoke the key in the SendGrid account. Verification: the revoked key returns 401 from the SendGrid API while the other keys stay valid, and the recovery path recorded in 7.6 is the one written into the change.
- [ ] 7.9 Tell planner#2933 the date the add-ons can be cancelled, and cancel them only after the recovery window closes. Verification: the comment is on the issue and the add-ons are gone once it does.

## Workflow follow-up

- Dual-path branch from `main` with reviewable commits; cleanup branch stacked on it but opened as its own draft PR.
- Deploy gate: the dual-path merge waits for 7.1 and 7.2; the cleanup merge waits for the soak result in 7.5.
- Close Auth #76 to #80 as their steps land.
- Reconcile `spec.md`, `proposal.md` and `design.md` with the SES-only end state before archiving. The spec still describes the dual-path phase, including the transport-rejection requirement that no longer exists, and the design describes a phase-scoped check and a factory signature that never shipped.
- Archive the change once 7.8 and 7.9 are done.
