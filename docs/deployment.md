# Deployment

How to deploy codebar-auth to Heroku.

## Before Deploying

The Heroku router must redact request queries before this version handles traffic. Nginx access records omit the query, so a router record is the remaining place where a verification token can appear.

Check the feature state:

```bash
heroku features --app codebar-auth-production --json
```

The `http-router-no-log-query` entry must report as enabled. If it is off, get explicit approval before you turn it on:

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

## Monitoring

```bash
heroku logs --tail          # View app logs
heroku ps                   # Check dyno status
heroku releases             # View deployment history
```

## HTTP Log Diagnostics

Nginx access records keep the method, path, protocol, status, and user agent. They omit the query string and the `Referer` header. Nginx does not log HTTP error details. It keeps startup diagnostics on stderr.

To diagnose a failed request:

1. Read the status in the nginx access record. A 502 status means the Node upstream did not answer.
2. Find the same path and status in the application log. The application record adds the response time.
3. Use the request time and path to correlate the two records.

Heroku router records redact the query string. They do not contain `Referer`. The request query and `Referer` are not available from any log source.
