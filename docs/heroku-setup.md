# Heroku Setup

One-time setup for deploying codebar-auth to Heroku.

## Prerequisites

- Heroku CLI installed and authenticated (`heroku login`)
- GitHub OAuth app created at https://github.com/settings/developers
- Admin access to the codebar/auth GitHub repository

## Create the Heroku App

```bash
# Create app in EU region
heroku create codebar-auth-production --region eu

# app.json is NOT read by `heroku create`, so provision everything manually:
heroku stack:set heroku-26 -a codebar-auth-production
heroku labs:enable runtime-dyno-metadata -a codebar-auth-production
heroku addons:create heroku-postgresql:essential-0 --as DATABASE -a codebar-auth-production

# Set required GitHub OAuth credentials
heroku config:set GITHUB_CLIENT_ID=your_client_id -a codebar-auth-production
heroku config:set GITHUB_CLIENT_SECRET=your_client_secret -a codebar-auth-production

# Redact request queries in router log records
heroku features:enable http-router-no-log-query -a codebar-auth-production

# Set the SES credentials. The app refuses to start in production without them.
heroku config:set SES_ACCESS_KEY_ID=your_access_key_id -a codebar-auth-production
heroku config:set SES_SECRET_ACCESS_KEY=your_secret_access_key -a codebar-auth-production

# Optional: a different sender, which the SES policy must permit
# heroku config:set MAGIC_LINK_FROM_EMAIL=auth-noreply@codebar.io -a codebar-auth-production

# Scale dyno (run after first deploy — requires Procfile to be registered)
heroku ps:scale web=1:basic -a codebar-auth-production
```

## Connect GitHub Repository

1. Open the Heroku Dashboard: `heroku open`
2. Navigate to the **Deploy** tab
3. In **Deployment method**, select **GitHub**
4. Search for and connect to the `codebar/auth` repository
5. In **Automatic deploys**, select the `main` branch
6. Click **Enable Automatic Deploys**

## First Deploy

The `main` branch is protected from direct pushes. Merge the infrastructure PR to trigger the first deployment.

Heroku deploys automatically when code merges to `main`. The release phase runs database migrations before dynos start.

## Router Query Redaction

Heroku router records include the request query string by default. Magic-link verification tokens travel in that query, so the router must redact it before the service handles traffic. The `http-router-no-log-query` feature turns query redaction on.

The setup command enables the feature. Confirm its state before you deploy:

```bash
heroku features --app codebar-auth-production --json
```

The output lists `http-router-no-log-query` with its current state. Do not deploy while the feature is off. The deploy gate in [the deployment guide](deployment.md#before-deploying) describes the approval step.

## GitHub OAuth Configuration

After deploying, update your GitHub OAuth app settings:

- **Homepage URL:** `https://auth.codebar.io`
- **Authorization callback URL:** `https://auth.codebar.io/api/auth/callback/github`

## Infrastructure

| Component    | Configuration                     |
| ------------ | --------------------------------- |
| **Dyno**     | Basic (always-on)                 |
| **Database** | Heroku Postgres Essential-0 (1GB) |
| **Stack**    | heroku-26                         |
| **Node.js**  | >= 24.0.0                         |

## Environment Variables

| Variable                 | Source                | Description                                                              |
| ------------------------ | --------------------- | ------------------------------------------------------------------------ |
| `DATABASE_URL`           | Auto-provisioned      | PostgreSQL connection string                                             |
| `GITHUB_CLIENT_ID`       | Required              | GitHub OAuth client ID                                                   |
| `GITHUB_CLIENT_SECRET`   | Required              | GitHub OAuth client secret                                               |
| `BETTER_AUTH_SECRET`     | Auto-generated        | Session encryption key                                                   |
| `CODEBAR_AUTH_URL`       | Auto-set              | Application base URL                                                     |
| `SES_ACCESS_KEY_ID`      | Required              | Mail-sending IAM user key                                                |
| `SES_SECRET_ACCESS_KEY`  | Required              | Mail-sending IAM user secret                                             |
| `MAGIC_LINK_FROM_EMAIL`  | Optional              | Sender, default `auth-noreply@codebar.io`; the SES policy must permit it |
| `PLANNER_REDIRECT_URIS`  | Required              | Comma-separated allowed planner callback URLs                            |
| `NODE_ENV`               | Node buildpack        | `production`; the mail check and send branch depend on it                |
| `PORT`                   | Heroku                | Dyno port                                                                |
| `HEROKU_RELEASE_VERSION` | runtime-dyno-metadata | Static asset cache-busting version                                       |

## Files

- `app.json` — App manifest
- `Procfile` — Process definitions
- `scripts/heroku-release.sh` — Release tasks
