# Deployment

How to deploy codebar-auth to Heroku.

## Before Deploying

The Heroku router must redact request queries before this version handles traffic. Nginx access records and application request records omit the query. When the router flag is off, a router record can contain a verification token.

Check the feature state:

```bash
heroku features --app codebar-auth-production --json
```

The `http-router-no-log-query` entry must report as enabled. If it is off, get explicit approval before you enable it:

```bash
heroku features:enable http-router-no-log-query --app codebar-auth-production
```

Read the state again after the change. Do not deploy until the feature is enabled.

## Automatic Deployments

The standard workflow. Check the [deployment gate](#before-deploying) first. Every merge to `main` triggers:

1. Heroku pulls the latest code
2. Build phase installs dependencies
3. Release phase runs database migrations
4. New dynos start serving traffic

No manual intervention required.

## Manual Deployment (Emergency Only)

Use only when automatic deploys fail or during incidents requiring immediate hotfixes.

```bash
# Break-the-glass: bypass automatic deploys
git push heroku main --force
```

**Warning:** Manual deployment bypasses GitHub branch protection and CI checks. Use sparingly.

## Rollback

```bash
# Rollback to previous release
heroku releases:rollback

# Rollback to specific version
heroku releases:rollback v42
```

Keep `http-router-no-log-query` enabled after a rollback. An earlier release can restore nginx and application behavior that logs the request query or the `Referer` header. If a rollback restores a log source that exposes tokens, record the lost protection.

Correct the problem with a new release. After the new release handles traffic, repeat the synthetic production check. The check requires these records in both log stores:

- Router records
- Nginx access records
- Application request records

**Mail settings:** A Heroku rollback restores the config vars of the target release together with its code ([Heroku documentation](https://devcenter.heroku.com/articles/releases#rollback)). If the target release has incorrect mail settings, the app cannot deliver magic links, or it does not start. The user cannot see a failed send, because the sign-in form still reports success.

1. Before the rollback, read the config vars of the target release with `heroku releases:info v42`. The output contains secrets. Do not share it.
2. Select a release that has `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY`. If its code reads `MAIL_TRANSPORT`, make sure that the value is `ses`.
3. After the rollback, set each missing or replaced value again with `heroku config:set`. Do this before the next deploy.
4. Request one sign-in link and sign in with it. The rollback is complete only when this sign-in works.

`NODE_ENV` is set to `production` by the Node buildpack. Do not unset it: the
mail configuration check and the production send branch both depend on it, and
without it links are logged instead of sent.

## Monitoring

```bash
heroku logs --tail          # View app logs
heroku ps                   # Check dyno status
heroku releases             # View deployment history
```

## HTTP Log Diagnostics

Nginx access records keep the method, path, protocol, status, and user agent. They omit the request query and the `Referer` header. Nginx sends HTTP error details to `/dev/null`. It keeps startup diagnostics on stderr.

Application request records keep the method and path. They add the response status and the response time. They omit the request query and redact `Cookie`, `Authorization`, `User-Agent`, and `Referer`.

The documented Heroku router fields do not include `Referer`. With `http-router-no-log-query` enabled, router records redact the request query.

These omissions apply to the named fields in each source. The redaction does not filter client text in other record fields.

To diagnose a failed request:

1. Read the status in the nginx access record. A 502 status can indicate that the Node upstream is unavailable.
2. Find the same path and status in the application log.
3. Use the request time and path to correlate the two records.
