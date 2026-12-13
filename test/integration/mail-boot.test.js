import { test } from "tap";
import { spawn } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ENTRY = path.join(ROOT, "src/index.js");
const AUTH_MODULE = path.join(ROOT, "src/auth.js");
const STARTED = "Server is running";
const SECRET = "synthetic-secret-for-boot-test-0123456789";
const CHILD_TIMEOUT_MS = 12000;

// A production boot with deterministic non-mail settings the app checks first,
// so a failure can only come from the mail configuration under test.
const bootEnv = (overrides = {}) => {
  const env = {
    ...process.env,
    NODE_ENV: "production",
    PORT: "0",
    CODEBAR_AUTH_URL: "http://localhost:3001",
    GITHUB_CLIENT_ID: "test-client-id",
    GITHUB_CLIENT_SECRET: "test-client-secret",
    BETTER_AUTH_SECRET: SECRET,
    ...overrides,
  };

  for (const key of [
    "MAIL_TRANSPORT",
    "SES_REGION",
    "SES_ACCESS_KEY_ID",
    "SES_SECRET_ACCESS_KEY",
    "SENDGRID_API_KEY",
  ]) {
    if (!(key in overrides)) delete env[key];
  }

  return env;
};

// Run one process to completion. A boot that reaches "Server is running" is
// stopped with SIGTERM; a boot that refuses exits on its own. Nothing queries
// the database, so no Postgres connection is opened.
const run = (args, overrides) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      env: bootEnv(overrides),
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let started = false;

    const timer = setTimeout(() => child.kill("SIGKILL"), CHILD_TIMEOUT_MS);
    const settle = (result) => {
      clearTimeout(timer);
      resolve(result);
    };

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (!started && stdout.includes(STARTED)) {
        started = true;
        child.kill("SIGTERM");
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (code, signal) => {
      settle({ code, signal, stdout, stderr, started });
    });
  });

const boot = (overrides) => run([ENTRY], overrides);

const importAuth = (overrides) =>
  run(
    [
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(AUTH_MODULE)});`,
    ],
    overrides,
  );

test("the SendGrid phase boots with no SES settings", async (t) => {
  t.setTimeout(60000);
  const result = await boot({});

  t.equal(result.started, true, "the app listens");
  t.match(
    result.stdout,
    /Server is running on http/,
    "it reports the base URL",
  );
  t.equal(result.code, 0, "SIGTERM shuts it down cleanly");
  t.equal(
    result.signal,
    null,
    "it handled SIGTERM itself, so no SIGKILL timeout",
  );
});

test("the SES phase refuses to start when a setting is missing", async (t) => {
  t.setTimeout(60000);
  const result = await boot({ MAIL_TRANSPORT: "ses" });

  t.equal(result.started, false, "no listener opens");
  t.equal(result.code, 1, "the process exits non-zero");
  t.match(result.stderr, /SES_REGION is not set/, "region is named");
  t.match(result.stderr, /SES_ACCESS_KEY_ID is not set/, "access key is named");
  t.match(result.stderr, /SES_SECRET_ACCESS_KEY is not set/, "secret is named");
});

test("the SES phase refuses a padded credential", async (t) => {
  t.setTimeout(60000);
  const result = await boot({
    MAIL_TRANSPORT: "ses",
    SES_REGION: "eu-west-1",
    SES_ACCESS_KEY_ID: "AKIDTEST",
    SES_SECRET_ACCESS_KEY: "test-secret\n",
  });

  t.equal(result.started, false, "no listener opens");
  t.equal(result.code, 1, "the process exits non-zero");
  t.match(
    result.stderr,
    /SES_SECRET_ACCESS_KEY has leading or trailing whitespace/,
  );
});

test("the SES phase refuses a region other than eu-west-1", async (t) => {
  t.setTimeout(60000);
  const result = await boot({
    MAIL_TRANSPORT: "ses",
    SES_REGION: "us-east-1",
    SES_ACCESS_KEY_ID: "AKIDTEST",
    SES_SECRET_ACCESS_KEY: "test-secret",
  });

  t.equal(result.started, false, "no listener opens");
  t.equal(result.code, 1, "the process exits non-zero");
  t.match(result.stderr, /SES_REGION must be eu-west-1, got us-east-1/);
});

test("outside production the SES phase needs no settings", async (t) => {
  t.setTimeout(60000);
  const result = await boot({ NODE_ENV: "development", MAIL_TRANSPORT: "ses" });

  t.equal(result.started, true, "the app listens without SES settings");
  t.equal(result.code, 0, "SIGTERM shuts it down cleanly");
});

test("the SES phase boots with complete settings", async (t) => {
  t.setTimeout(60000);
  const result = await boot({
    MAIL_TRANSPORT: "ses",
    SES_REGION: "eu-west-1",
    SES_ACCESS_KEY_ID: "AKIDTEST",
    SES_SECRET_ACCESS_KEY: "test-secret",
  });

  t.equal(result.started, true, "the app listens");
  t.equal(result.code, 0, "SIGTERM shuts it down cleanly");
  t.equal(
    result.signal,
    null,
    "it handled SIGTERM itself, so no SIGKILL timeout",
  );
});

test("an unrecognized transport stops the boot, in any environment", async (t) => {
  t.setTimeout(60000);
  const production = await boot({ MAIL_TRANSPORT: "postmark" });
  const development = await boot({
    NODE_ENV: "development",
    MAIL_TRANSPORT: "postmark",
  });

  for (const [name, result] of [
    ["production", production],
    ["development", development],
  ]) {
    t.equal(result.started, false, `${name}: no listener opens`);
    t.equal(result.code, 1, `${name}: the process exits non-zero`);
    t.match(
      result.stderr,
      /MAIL_TRANSPORT must be "sendgrid" or "ses", got "postmark"/,
      `${name}: the value is named`,
    );
  }
});

// The release command imports src/auth.js and never src/index.js. This pins
// that import graph, so a future check added to src/auth.js fails here instead
// of failing every release.
test("the release import path ignores mail configuration", async (t) => {
  t.setTimeout(60000);
  const result = await importAuth({ MAIL_TRANSPORT: "ses" });

  t.equal(
    result.code,
    0,
    "importing src/auth.js succeeds without SES settings",
  );
  t.equal(result.started, false, "it never starts a listener");
});
