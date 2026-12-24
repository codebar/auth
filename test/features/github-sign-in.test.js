import { test } from "tap";
import { createApp } from "../../src/app/app.js";
import appConfig from "../../src/config.js";

const BASE = appConfig.base_url;

/**
 * Submit the GitHub sign-in form and return the callbackURL Better Auth gets
 */
async function submittedCallbackURL(callbackURL) {
  const calls = [];
  const auth = {
    api: {
      getSession: async () => null,
      signInSocial: async ({ body }) => {
        calls.push(body);
        return { url: "https://github.com/login/oauth/authorize" };
      },
    },
  };

  await createApp(auth, null).request("/login/github", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(callbackURL === undefined ? {} : { callbackURL }),
  });

  return calls[0]?.callbackURL;
}

test("GitHub sign-in callback destination", async (t) => {
  const authorize = `${BASE}/api/auth/oauth2/authorize?client_id=planner&state=abc`;

  for (const [label, submitted, expected] of [
    ["keeps the OAuth authorize URL", authorize, authorize],
    ["keeps the profile URL", `${BASE}/profile`, `${BASE}/profile`],
    ["defaults to the profile", undefined, `${BASE}/profile`],
    [
      "replaces another origin with the profile",
      "https://other.example/x",
      `${BASE}/profile`,
    ],
  ]) {
    t.equal(await submittedCallbackURL(submitted), expected, label);
  }
});
