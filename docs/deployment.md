# Deployment

How to deploy codebar-auth to Heroku.

## Automatic Deployments

The standard workflow. Every merge to `main` triggers:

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

**Mail caveat:** a release rollback does not restore configuration. After a
release has run with the mail settings changed or removed, rolling back yields a
healthy app that cannot deliver magic links, and the failure is invisible to the
user because the sign-in form still reports success. Before rolling back, check
that `SES_REGION`, `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` are set and
valid, or restore the SendGrid variables for a release that reads them. Send one
real sign-in link and complete it before treating the rollback as finished.

`NODE_ENV` is set to `production` by the Node buildpack. Do not unset it: the
mail configuration check and the production send branch both depend on it, and
without it links are logged instead of sent.

## Monitoring

```bash
heroku logs --tail          # View app logs
heroku ps                   # Check dyno status
heroku releases             # View deployment history
```
