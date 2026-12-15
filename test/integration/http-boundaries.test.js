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
const productionEnv = {
  NODE_ENV: "production",
  BETTER_AUTH_SECRET: "unused-http-tests-secret-not-for-production",
  GITHUB_CLIENT_ID: "test-client-id",
  GITHUB_CLIENT_SECRET: "test-client-secret",
};
const verifyPath = "/api/auth/magic-link/verify";
const appQueryMarker = "synthetic-app-query";
const appReferrerMarker = "synthetic-app-referrer";
const verifyTarget = `${verifyPath}?token=${appQueryMarker}&callbackURL=%2Fprofile`;
const referrerUrl = `https://auth.example.test${verifyPath}?token=${appReferrerMarker}`;

async function runProductionApp(source) {
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "--eval", source],
    { cwd: new URL("../../", import.meta.url), env: productionEnv },
  );

  return {
    stdout,
    stderr,
    lines: stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line)),
  };
}

function assertMarkersAbsent(t, stdout, stderr) {
  for (const [name, marker] of [
    ["query", appQueryMarker],
    ["referrer", appReferrerMarker],
  ]) {
    t.notMatch(stdout, marker, `${name} marker does not reach stdout`);
    t.notMatch(stderr, marker, `${name} marker does not reach stderr`);
  }
}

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
  const { stdout, lines } = await runProductionApp(`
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
  `);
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

test("production keeps the redirect and omits the referrer", async (t) => {
  const { stdout, stderr, lines } = await runProductionApp(`
    import { createApp } from "./src/app/app.js";
    const seenUrls = [];
    const app = createApp({
      api: { getSession: async () => null },
      handler: async (request) => {
        seenUrls.push(request.url);
        return new Response(null, {
          status: 302,
          headers: { location: "/login?error=INVALID_TOKEN" },
        });
      },
    }, null);
    const verify = await app.request(${JSON.stringify(verifyTarget)});
    const login = await app.request("/login?probe=synthetic-app-probe", {
      headers: { referer: ${JSON.stringify(referrerUrl)} },
    });
    const received = new URL(seenUrls[0]);
    console.log(JSON.stringify({
      result: {
        verifyStatus: verify.status,
        verifyLocation: verify.headers.get("location"),
        receivedPath: received.pathname,
        receivedQueryMatches:
          received.search === ${JSON.stringify(`?token=${appQueryMarker}&callbackURL=%2Fprofile`)},
        loginStatus: login.status,
      },
    }));
  `);
  const result = lines.find((line) => line.result)?.result;

  t.equal(result?.verifyStatus, 302, "verification returns the redirect");
  t.equal(result?.verifyLocation, "/login?error=INVALID_TOKEN");
  t.equal(
    result?.receivedPath,
    verifyPath,
    "handler receives the verification path",
  );
  t.ok(result?.receivedQueryMatches, "handler receives the original query");
  t.equal(result?.loginStatus, 200, "follow-up login request succeeds");

  const requestPaths = lines
    .filter((line) => line.req)
    .map((line) => line.req.url);
  t.ok(requestPaths.includes(verifyPath), "log records the verification path");
  t.ok(requestPaths.includes("/login"), "log records the referrer path");

  assertMarkersAbsent(t, stdout, stderr);
});

test("production omits URL secrets when verification fails", async (t) => {
  const { stdout, stderr, lines } = await runProductionApp(`
    import { createApp } from "./src/app/app.js";
    const app = createApp({
      api: { getSession: async () => null },
      handler: async () => {
        throw new Error("synthetic handler failure");
      },
    }, null);
    const res = await app.request(${JSON.stringify(verifyTarget)}, {
      headers: { referer: ${JSON.stringify(referrerUrl)} },
    });
    console.log(JSON.stringify({ result: { status: res.status } }));
  `);
  const result = lines.find((line) => line.result)?.result;
  t.equal(result?.status, 500, "failing verification returns 500");

  const request = lines.find((line) => line.req?.url === verifyPath);
  t.ok(request, "log records the verification request");
  t.equal(request?.res?.status, 500, "log records the response status");

  assertMarkersAbsent(t, stdout, stderr);
});
