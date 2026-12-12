import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { serve } from "@hono/node-server";
import { test } from "tap";
import { createApp } from "../../src/app/app.js";

const anonymousAuth = { api: { getSession: async () => null } };
const capturePath = "/api/test/magic-links";
const captureMethods = ["GET", "DELETE"];

test("the Node adapter serves the application stylesheet", async (t) => {
  const app = createApp(anonymousAuth, null);
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  t.teardown(promisify(server.close.bind(server)));
  await once(server, "listening");

  const res = await fetch(
    `http://127.0.0.1:${server.address().port}/static/codebar.css`,
  );
  t.equal(res.status, 200, "returns the stylesheet");
  t.match(res.headers.get("content-type"), /^text\/css(?:;|$)/);
  t.equal(
    await res.text(),
    await readFile(
      new URL("../../static/codebar.css", import.meta.url),
      "utf8",
    ),
  );
});

test("dev mail capture denies requests from a non-loopback peer", async (t) => {
  const app = createApp(anonymousAuth, null);
  const bindings = { incoming: { socket: { remoteAddress: "192.0.2.1" } } };

  for (const method of captureMethods) {
    const res = await app.request(capturePath, { method }, bindings);
    t.equal(res.status, 403, `${method} denies a non-loopback peer`);
  }
});

test("production hides dev mail capture and redacts request logs", async (t) => {
  const headers = {
    cookie: "session=synthetic-session-value",
    authorization: "Bearer synthetic-auth-value",
    "user-agent": "synthetic-user-agent",
    "x-test-request": "log-redaction-check",
  };
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
        import { createApp } from "./src/app/app.js";
        const app = createApp({ api: { getSession: async () => null } }, null);
        const bindings = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
        const statuses = {};
        for (const method of ${JSON.stringify(captureMethods)}) {
          const res = await app.request(${JSON.stringify(capturePath)}, {
            method,
            headers: ${JSON.stringify(headers)},
          }, bindings);
          statuses[method] = res.status;
        }
        console.log(JSON.stringify({ statuses }));
      `,
    ],
    {
      cwd: new URL("../../", import.meta.url),
      env: {
        NODE_ENV: "production",
        BETTER_AUTH_SECRET: "unused-http-tests-secret-not-for-production",
        GITHUB_CLIENT_ID: "test-client-id",
        GITHUB_CLIENT_SECRET: "test-client-secret",
      },
    },
  );
  const lines = stdout.trim().split("\n").map(JSON.parse);
  t.same(
    lines.find((line) => line.statuses)?.statuses,
    { GET: 404, DELETE: 404 },
    "production does not mount dev mail capture",
  );

  const requests = lines.filter((line) => line.req?.url === capturePath);
  t.same(
    requests.map((line) => line.req.method),
    captureMethods,
  );
  for (const line of requests) {
    t.equal(line.level, "info");
    t.equal(line.req.headers["x-test-request"], headers["x-test-request"]);
  }
  for (const name of ["cookie", "authorization", "user-agent"]) {
    t.notMatch(stdout, headers[name], `${name} value is not logged`);
  }
});
