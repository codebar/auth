import { serve } from "@hono/node-server";
import { createApp } from "./app/app.js";
import { assertMailConfiguration } from "./mail/config.js";
import { mailTransport } from "./mail/mail-transport.js";
import appConfig from "./config.js";
import { auth, db } from "./auth.js";

const githubId = appConfig.social.github.id;
const githubSecret = appConfig.social.github.secret;

// Collect startup failures instead of exiting from inside a callback. A pipe
// write from console.error is asynchronous, so the message can be lost when a
// process exits immediately after writing it.
const startupErrors = [];

if (!githubId || !githubSecret) {
  startupErrors.push(
    "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set.",
    "Copy .envrc-dist to .envrc, fill in your values, and run: source .envrc",
  );
}

// Fail here, before serving, when the mail settings a production boot needs are
// missing. The release command imports src/auth.js but never this file, so a
// database migration still runs with no mail configuration at all.
try {
  assertMailConfiguration({
    isProduction: appConfig.isProduction,
    transport: mailTransport(),
    ses: {
      region: process.env.SES_REGION,
      accessKeyId: process.env.SES_ACCESS_KEY_ID,
      secretAccessKey: process.env.SES_SECRET_ACCESS_KEY,
    },
  });
} catch (error) {
  startupErrors.push(error.message);
}

if (startupErrors.length > 0) {
  for (const message of startupErrors) console.error(message);
  process.exitCode = 1;
} else {
  const app = createApp(auth);

  const server = serve(
    {
      fetch: app.fetch,
      port: appConfig.port,
    },
    () => {
      console.log(`Server is running on ${appConfig.base_url}`);
    },
  );

  // graceful shutdown
  process.on("SIGINT", async () => {
    // Close database connection pool if using Postgres
    if (db.end) {
      try {
        await db.end();
      } catch (err) {
        console.error("Error closing database connection:", err);
      }
    }
    server.close();
    process.exit(0);
  });
  process.on("SIGTERM", async () => {
    // Close database connection pool if using Postgres
    if (db.end) {
      try {
        await db.end();
      } catch (err) {
        console.error("Error closing database connection:", err);
      }
    }
    server.close((err) => {
      if (err) {
        console.error(err);
        process.exit(1);
      }
      process.exit(0);
    });
  });
}
