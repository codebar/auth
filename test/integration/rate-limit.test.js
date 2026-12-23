import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "tap";

// The test migrates this database and replaces the planner client.
const { DATABASE_URL } = process.env;
if (
  DATABASE_URL &&
  !["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL).hostname)
) {
  throw new Error("rate-limit.test.js requires a local DATABASE_URL");
}

const run = promisify(execFile);
const options = {
  cwd: new URL("../../", import.meta.url),
  env: {
    ...process.env,
    NODE_ENV: "production",
    BETTER_AUTH_SECRET: "unused-http-tests-secret-not-for-production",
    GITHUB_CLIENT_ID: "test-client-id",
    GITHUB_CLIENT_SECRET: "test-client-secret",
  },
};

// Better Auth limits requests only in production, and the test instance has its
// own config, so run the real one in a production subprocess.
async function runProductionAuth(source) {
  await run(process.execPath, ["scripts/migrate.js"], options);
  const { stdout } = await run(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
        import { auth } from "./src/auth.js";
        import { createApp } from "./src/app/app.js";
        const app = createApp(auth, null);
        const send = async (clientIp, forwardedFor) => {
          const res = await app.request("/api/auth/ok", {
            headers: { "x-client-ip": clientIp, "x-forwarded-for": forwardedFor },
          });
          return res.status;
        };
        const chain = (visitor) => \`\${visitor}, 172.64.0.1, \${visitor}\`;
        const sendUntilLimited = async (visitor) => {
          for (let sent = 1; sent <= 150; sent += 1) {
            const status = await send(visitor, chain(visitor));
            if (status !== 200) return status;
          }
          return "not limited";
        };
        ${source}
        console.log(JSON.stringify({ result }));
        process.exit(0);
      `,
    ],
    options,
  );
  const line = stdout.split("\n").find((text) => text.startsWith('{"result"'));
  return JSON.parse(line).result;
}

test("authentication endpoints limit requests", async (t) => {
  const result = await runProductionAuth(`
    const result = {
      first: await sendUntilLimited("203.0.113.1"),
      second: await send("203.0.113.2", chain("203.0.113.2")),
    };
  `);

  t.equal(result.first, 429, "the first visitor reaches the limit");
  t.equal(result.second, 429, "status for the second visitor");
});
