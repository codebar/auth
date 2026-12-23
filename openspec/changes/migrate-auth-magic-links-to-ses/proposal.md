# Proposal

## Why

Auth sends production magic links through SendGrid. Planner no longer does: production deployed the cleanup on 2026-12-12, and neither Planner app carries SendGrid configuration any more. That leaves Auth as the only codebar service on the paid provider, and its magic links are the sign-in path for both Planner environments, which share one Auth app.

## What Changes

- Provision a dedicated IAM user for Auth in `eu-west-1` with `ses:SendEmail` on the `codebar.io` identity, restricted to `auth-noreply@codebar.io` as the sender, and `ses:ApplyTrackingConfigurationOverrides` on `*`, because the sender disables tracking on each message. Store `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` as Heroku config vars on `codebar-auth-production`, and fix the region in code at `eu-west-1`, because the identity, policy and DKIM records are regional. No credential enters the repository. Confirm the production `MAGIC_LINK_FROM_EMAIL` value first: any address other than `auth-noreply@codebar.io` needs its own sending identity, policy scope and domain alignment. ([Auth #76](https://github.com/codebar/auth/issues/76))
- Preflight the live account through two identities: read account status, sending rate and identity settings with the operator's own IAM user, then send one message to an external controlled recipient with the restricted Auth credential. Planner's SMTP setup only proves the account and region for Planner's send path.
- Send magic links through the SES v2 `SendEmail` API. Build the command in a pure builder beside `buildMagicLinkPayload`, so both transports share one message body and the tests need no network. Keep the sender default, subject, text and HTML bodies, direct untracked link, and five-minute expiry. Keep the non-production console capture unchanged. ([Auth #77](https://github.com/codebar/auth/issues/77))
- Select the transport with `MAIL_TRANSPORT`, defaulting to SendGrid, so the deploy changes no behaviour. Reject an unrecognized non-empty value instead of falling back to SendGrid, and record the provider used with the SES message identifier or the error name on every production send. Log no recipient address, link or credential.
- Switch production to `MAIL_TRANSPORT=ses`, which restarts the shared app, then request a canary link to a controlled inbox, complete sign-in from it, and confirm the send line names SES. Keep a daily canary through the window, because SES acceptance is not delivery and a suppressed address receives nothing while the route still reports success. Confirm inbox placement, DKIM alignment for `codebar.io`, the unmodified link, and completed sign-in. Set a rollback threshold for throttling or slow delivery, since Auth and Planner now share the 14 messages per second quota of one account. Rollback is `MAIL_TRANSPORT=sendgrid`, which needs no deploy, until the cleanup deploy removes the switch. ([Auth #78](https://github.com/codebar/auth/issues/78), [#79](https://github.com/codebar/auth/issues/79))
- **BREAKING** for configuration: after the soak, write the credential snapshot, remove the SendGrid path and the `MAIL_TRANSPORT` switch, then remove the `SENDGRID_API_KEY` config var. Deploy that change first and revoke the key in the SendGrid account only afterwards, because a revoked key cannot be restored by rolling the release back. Planner production deployed the equivalent cleanup as release v810 on 2026-12-12 and neither Planner app holds SendGrid config, so Auth is the last consumer. Cancelling the SendGrid add-ons stays separate billing work ([planner#2933](https://github.com/codebar/planner/issues/2933)). ([Auth #80](https://github.com/codebar/auth/issues/80))
- Define what replaces the transport toggle after revocation: which incident triggers a restore of the credential, who does it, and how long after the cleanup that path stays tested.
- Remove every SendGrid mention from Auth code, tests, documentation and `AGENTS.md`, and record the SES variables in `docs/heroku-setup.md`. Scope the search to runtime code, tests, configuration and operator docs, because this proposal and the spec necessarily name SendGrid.
- Test the production send path rather than only the builder: drive the real callback with a stubbed HTTP request handler and assert the serialized request, so a wrong command shape cannot pass against a mocked `send`.

## Capabilities

### New Capabilities

- `magic-link-email-delivery`: how the service delivers magic-link email in production, which provider and credential it uses, and the guarantee that the link is delivered unmodified.

### Modified Capabilities

None. The project has no specs yet.

## Impact

- `src/auth.js`: the magic-link sender. `src/app/utils/magic-link-email.js`: the shared message body. New modules for transport selection and the SES command builder.
- `package.json`: adds `@aws-sdk/client-sesv2`.
- Tests: new unit tests for transport selection, the SES command, and the serialized request through a stubbed HTTP handler. The existing `buildMagicLinkPayload` tests move to the shared body builder.
- Heroku config on `codebar-auth-production`: two SES variables added (the region is a code constant), `SENDGRID_API_KEY` removed at cleanup.
- AWS: one IAM user and inline policy. No DNS, identity, quota, suppression-list or bounce-webhook work, because the Planner migration completed those.
- No change to GitHub OAuth, ID token claims, sessions, redirect URIs or magic-link expiry.
- `.worktrees/ses-dual-path` holds an unpushed partial implementation from October 2026 that can seed the transport work.
