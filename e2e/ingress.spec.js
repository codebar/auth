import { test, expect } from "@playwright/test";
import { PLANNER_DEFAULT_PORT } from "../src/config.js";

const redirectUri = `http://localhost:${PLANNER_DEFAULT_PORT}/auth/codebar/callback`;

test.skip(
  !process.env.CI && process.env.E2E_THROUGH_NGINX !== "1",
  "needs nginx in front of the app, see docs/development.md",
);

// The app does not send a Server header, so this fails when nginx is bypassed.
function expectThroughNginx(response) {
  expect(response.headers()["server"]).toBe("nginx");
}

test("an authorize request with production proxy headers redirects to login", async ({
  request,
}) => {
  const params = new URLSearchParams({
    client_id: "planner",
    redirect_uri: redirectUri,
    response_type: "code",
    state: "ingress-state",
    scope: "openid profile email",
    code_challenge: "MJk6-W6P2z_PgOvWcEvbyqeIyc-GthZov8-QX37r0Vo",
    code_challenge_method: "S256",
  });
  const response = await request.get(`/api/auth/oauth2/authorize?${params}`, {
    headers: { Host: "auth.codebar.io", "X-Forwarded-Proto": "https" },
    maxRedirects: 0,
  });

  expectThroughNginx(response);
  expect(response.status()).toBe(302);
  expect(response.headers()["location"]).toMatch(/^\/login\?/);
});

test.describe("planner user agent", () => {
  // Copied from lib/omniauth/strategies/codebar.rb in codebar/planner.
  test.use({ userAgent: "Codebar Planner/1.0" });

  test("gets the signing keys", async ({ request }) => {
    const response = await request.get("/api/auth/jwks");

    expectThroughNginx(response);
    expect(response.status()).toBe(200);
    expect((await response.json()).keys.length).toBeGreaterThan(0);
  });

  test("gets an OAuth error for an invalid code", async ({ request }) => {
    const response = await request.post("/api/auth/oauth2/token", {
      form: {
        grant_type: "authorization_code",
        code: "invalid-code",
        client_id: "planner",
        redirect_uri: redirectUri,
        code_verifier: "x".repeat(43),
      },
    });

    expectThroughNginx(response);
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toBe("invalid_grant");
  });

  test("gets 401 from userinfo without a token", async ({ request }) => {
    const response = await request.get("/api/auth/oauth2/userinfo");

    expectThroughNginx(response);
    expect(response.status()).toBe(401);
    expect((await response.json()).error).toBe("invalid_request");
  });
});
