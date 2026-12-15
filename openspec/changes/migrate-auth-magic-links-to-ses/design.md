# Design

## Context

See proposal.md for why. What shapes the approach:

- The only production mail path is the `sendMagicLink` callback in `src/auth.js`. Better Auth builds the URL, appends `callbackURL` and `errorCallbackURL`, stores a five-minute verification record, then calls the callback (`node_modules/better-auth/dist/plugins/magic-link/index.mjs:84-113`). The callback catches its own errors, so Better Auth returns `{status:true}` and `src/app/routes/auth.js` redirects to the success page whatever happened.
- `scripts/migrate.js` imports `src/auth.js` to reach `getMigrations`, and it is the Heroku release command. Anything that validates mail settings where `src/auth.js` or `src/config.js` can see it will also run for the release command and for DB-only one-off dynos.
- `src/index.js` is the web boot path only: it checks GitHub settings, builds the app, then listens.
- The test harness (`test/helpers/test-instance.js`) builds its own auth instance with a capturing callback, so the production sender is not exercised by feature tests today.
- `src/app/utils/magic-link-email.js` renders the text and HTML bodies and escapes the href. The SendGrid payload also disables click and open tracking.

## Goals / Non-Goals

**Goals:**

- One production send path that can be driven end to end in a test without network access.
- Mail configuration failures surface before the web process opens its port, never as a silent send failure.
- The provider switch and the reversibility of each step are visible in the code and in the deploy sequence.

**Non-Goals:**

- Moving the non-production console capture or the `/api/test/magic-links` route.
- Adding SES configuration sets, event destinations or an SNS bounce webhook (planner#2932 covers the last one).
- Changing the magic-link URL shape, expiry, or the OAuth and JWT paths.

## Decisions

### Sender module with an injected client

New `src/mail/magic-link-sender.js` exports `createMagicLinkSender({ fromEmail, transport, sesClient })`, which returns the async function handed to the `magicLink` plugin. `src/auth.js` builds it once at module scope, and the sender owns both branches: the non-production console capture and the production send.

Moving the development capture into the sender is a review-driven change from the first draft. It keeps `src/auth.js` to a single wiring line and makes the capture branch testable; today the feature harness injects its own callback, so that branch has no test at all.

The transport is resolved inside that returned function, not when the factory runs. `src/auth.js` is imported by `scripts/migrate.js` (`scripts/migrate.js:11-13`), which the release phase runs (`Procfile:2` → `scripts/heroku-release.sh:10`), so anything that throws at module scope in `auth.js` fails every release, including releases of unrelated changes. Rejecting an unknown transport value therefore belongs to the boot check below, not to module load.

The SES client is created lazily on the first production send and reused afterwards, so importing `src/auth.js` constructs no client and opens no connection. `scripts/migrate.js` and DB-only one-off dynos stay independent of mail configuration.

Alternatives: inline the SES call in `src/auth.js`, as the October worktree did. That leaves no seam for a stub client and grows the plugin block.

### Shared body, separate command builders

Extract `magicLinkBody({ url })` from `buildMagicLinkPayload` so the SendGrid payload and the SES input render identical text and HTML. `buildSesSendEmailInput` stays a pure function returning the `SendEmailCommand` input: `FromEmailAddress`, `Destination.ToAddresses`, `Content.Simple` with `Subject`, `Text` and `Html` at UTF-8, and `ConfigurationOverrides.Tracking` with click and open tracking set to `DISABLED`.

The tracking override is explicit because SES can rewrite a link after acceptance when the identity's default configuration set, or account-level engagement tracking, enables it. The codebar.io identity has no default configuration set today, so this is a guard against a later console change, not a fix for a current defect. The SendGrid payload keeps its own `tracking_settings` regression test until cleanup, so extracting the shared body cannot silently drop the opt-out.

No configuration set is attached and no headers are added.

Alternatives: `SendRawEmail` with a hand-built MIME part, rejected because it adds MIME assembly and encoding bugs for no capability we need.

### Validate in the web boot path, not in shared config

`assertMailConfiguration(config)` lives in `src/mail/config.js`, is pure, and is called from `src/index.js` before `createApp`. Validation there cannot break the release command, because `scripts/migrate.js` never imports `src/index.js`. When the check fails the Node process exits before it listens, so no request reaches a process that cannot send mail.

Be precise about what that buys: `bin/start.sh` starts nginx on `PORT` and puts Node on `PORT + 1` (`bin/start.sh:8-17`), so the dyno's port is already open when the check runs. A failed boot therefore looks like a crash loop behind nginx rather than a clean refusal, and the recovery step is resetting the switch, not waiting for a rollback.

The check is phase-scoped: with `MAIL_TRANSPORT` unset or `sendgrid` it demands nothing; with `MAIL_TRANSPORT=ses` it requires `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY`; after the SendGrid path is deleted the two are always required in production. It also rejects an unrecognized transport value. It reports every problem in one message and never prints a value.

It is a local check: presence and shape, not credential validity. A revoked key or a permission change cannot be detected without calling AWS, which is what the preflight and the canary are for.

Alternatives: validate at import time in `src/config.js` or `src/auth.js`, rejected because the release command and DB-only one-offs import both; validate at send time, rejected because a broken deploy would then serve traffic and fail silently behind the success redirect.

### Region is a code constant, not configuration

`SES_REGION = "eu-west-1"` lives in `src/mail/config.js` and the sender imports it. The SDK derives `email.eu-west-1.amazonaws.com` from that one value, so a single constant determines the endpoint. The SES identity, its IAM policy and its DKIM records are all regional, so an environment variable adds only a way for the region to disagree with them. Planner hardcodes the same region in its SMTP host default.

Alternatives: a validated environment variable, which is what a reviewer objected to and what the check below would have had to police; and a literal endpoint beside a signing region, which is two values that must agree or request signing fails.

### One client per process, bounded retries, hard deadline

The sender creates one `SESv2Client` lazily, with `region`, static credentials from the environment, `maxAttempts: 2`, a `requestHandler` that defaults to the SDK's own and can be replaced in tests, and a five-second total deadline per send. The deadline covers connection, response and retry delay, because `maxAttempts` bounds attempts without ending a stalled one.

Alternatives: a client per send, rejected because it rebuilds connection pools on a sign-in critical path. `maxAttempts: 5` lengthens the request without improving a five-minute token. No deadline leaves the requester waiting on a hung TLS connection while the token ages.

### Explicit transport selector

`src/mail/mail-transport.js` maps `MAIL_TRANSPORT` to `sendgrid` or `ses` and throws on any other non-empty value. The selector is called at send time; the boot check calls it too, so a running production process cannot hold an unrecognized value. The module is deleted with the SendGrid path, at which point SES is the only branch.

Alternatives: defaulting unknown values to SendGrid, rejected because a typo would leave the soak exercising SendGrid while claiming SES coverage; validating only in the selector at module scope, rejected because the release phase imports the same module.

### Combined failure record, uniform response

The sender catches every failure, logs `provider`, `errorName`, `httpStatus` and `messageId` when present, and returns. It never logs the recipient address, the URL or a credential, and never rethrows, so the route's success redirect is unchanged and the response does not reveal whether an account exists.

Alternatives: rethrow so the route can report a send failure, rejected because it turns the form into an account-existence oracle.

### Test the production wiring, the serialized request, and the boot check

Three layers, because any one of them alone can go green while production mail is broken:

- Boot: a child process starts `src/index.js` with `NODE_ENV=production` set before import, and asserts that each phase-specific configuration failure exits, and that a valid configuration listens. `src/config.js` captures environment values at import, so the environment must be set outside the process.
- Wiring: construct the production `createMagicLinkSender` with a fake client and call it as Better Auth does, covering the transport branch and the failure branch that must not throw.
- Wire format: drive `SendEmailCommand` through `SESv2Client` with static synthetic credentials and a fake `requestHandler` that captures the request. Assert the host `email.eu-west-1.amazonaws.com`, which is the SES API endpoint, not the SMTP host `email-smtp.`. Assert the path `/v2/email/outbound-emails`, the method, and the JSON body fields, including the tracking overrides and the decoded anchor. Fixtures use a URL with a token plus `callbackURL` and `errorCallbackURL` so escaping and parameter survival are covered. Repeat the wire assertions through the production sender once it exists in the wiring layer.

What no test covers: real delivery. The canary in the migration plan covers that.

Alternatives: stub `client.send`, rejected because it never serialises and would pass with a wrongly constructed command; rely on the existing feature suite, rejected because it injects a capturing callback and never runs the production sender.

### Canary correlation without a message-identifier header

A canary proves the running release if it is requested after the switch, the recipient completes sign-in from the delivered link, and the app log shows a `ses` provider line for that send. The SES `MessageId` is an acceptance identifier returned to the sender only; it is not present in the delivered mail, so the plan does not compare it against an inbox.

The correlation window is the send request and the following minute. A canary that does not arrive, or a send line that names `sendgrid` after the switch, stops the rollout and sets `MAIL_TRANSPORT=sendgrid` again.

Alternatives: match the opaque identifier in the inbox, rejected because nothing delivers it to the recipient; compare SES metrics only, rejected because acceptance metrics cannot show that a link completed a sign-in.

### Recovery after revocation

The cleanup deploy lands first, with the SendGrid variables still present and unused. The credential snapshot is written before the variables are removed, not after. Key revocation follows only once the snapshot exists and the soak window closes.

Recovery within the snapshot window is a redeploy of the last SendGrid-capable release plus the snapshot's variables. After that window the snapshot names a revoked key, so recovery means creating a new SendGrid key in the account, which stays available while the add-ons are attached, or creating a replacement SES credential. Morgan holds the AWS and SendGrid console access for both.

Alternatives: revoke during the cleanup deploy, rejected because a rollback would then restore code with no working credential; keep the switch permanently, rejected because it leaves an unused provider path in production.

## Risks / Trade-offs

- **SES acceptance is not delivery** → the soak depends on canaries that complete sign-in from real inboxes, plus SES account dashboards; per-message delivery events need a configuration set, which this change does not add.
- **The 14 messages/second quota is shared with Planner** → measure headroom before the switch, and treat throttling or a slow canary as a rollback trigger. No admission limiter is added, because magic-link volume is tens per day; the thresholds are the control.
- **A sender override fails only at send time** → the preflight confirms the effective sender against the credential scope before the switch.
- **One Auth app serves both Planner environments** → the rollout keeps SendGrid as the default until a canary requested after the switch completes sign-in and its send line names SES.
- **Config validation is local, not authoritative** → a revoked key or a narrowed policy passes the check; only the preflight and the canary detect it.
- **A failed boot is not a clean refusal** → nginx holds the dyno port before the Node check runs, so a misconfigured switch shows as a crash loop. The runbook step is to reset the switch immediately, not to wait for a rollback.
- **Verification tokens reach the HTTP access log** → `config/nginx.conf.erb:20` logs the full request line, so a `?token=` link that the recipient opens is written to stdout. This predates the change and stays out of scope; it needs its own issue, and the sender keeps its logs free of links.

## Migration Plan

1. Create the IAM user and inline policy, then set `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` on `codebar-auth-production`.
2. Preflight, using two identities: read account status, sending rate and identity settings with the operator's own IAM user, which holds `AmazonSESFullAccess` and can call `GetAccount`; then send one message to an external controlled recipient with the restricted Auth credential.
3. Deploy the transport code with `MAIL_TRANSPORT` unset. Behaviour is unchanged; confirm the release succeeded and the app serves.
4. Set `MAIL_TRANSPORT=ses`, which restarts the app. Request a magic link to the canary inbox, complete sign-in from it, and confirm the send line names SES. If either check fails, reset the switch. Then run the soak window with one canary sign-in per day.
5. Write the credential snapshot, deploy the SES-only cleanup, confirm a send, then remove `SENDGRID_API_KEY`. Confirm the app still serves and sends.
6. After the soak window, revoke the key in the SendGrid account and record the date. From then, recovery means a new key or a new SES credential.

Rollback: `MAIL_TRANSPORT=sendgrid` until step 5; a failed boot at step 4 is recovered by resetting the switch to `sendgrid`; after step 5, redeploy the previous release and restore the snapshot variables, if the snapshot's key is still valid.
