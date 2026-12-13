import pg from "pg";
import { betterAuth } from "better-auth";
import { admin, magicLink, jwt } from "better-auth/plugins";
import { oauthProvider } from "@better-auth/oauth-provider";
import { getMigrations } from "better-auth/db/migration";
import { seedPlannerClient } from "../../src/app/db/seed-client.js";
import { getGithubAccountId } from "../../src/auth/id-token-claims.js";
import {
  AUTH_DEFAULT_PORT,
  MAGIC_LINK_EXPIRES_IN,
  PLANNER_DEFAULT_PORT,
} from "../../src/config.js";

/**
 * Parse DATABASE_URL into a pool config, falling back to defaults on failure
 */
function getPoolConfig() {
  const {
    AUTH_TEST_PG_HOST: host = "localhost",
    AUTH_TEST_PG_PORT: port = "5433",
    AUTH_TEST_PG_DB: database = "test",
    AUTH_TEST_PG_USER: user = "auth",
    AUTH_TEST_PG_PASSWORD: password = "auth",
  } = process.env;

  const cfg = { host, port: parseInt(port), database, user, password, max: 1 };

  if (!process.env.DATABASE_URL) return cfg;

  try {
    const p = new URL(process.env.DATABASE_URL);
    cfg.host = p.hostname || cfg.host;
    cfg.port = parseInt(p.port) || cfg.port;
    cfg.database = p.pathname.replace(/^\//, "") || cfg.database;
    cfg.user = decodeURIComponent(p.username) || cfg.user;
    cfg.password = decodeURIComponent(p.password) || cfg.password;
  } catch {
    /* keep defaults */
  }

  return cfg;
}

/**
 * Creates a Better Auth test instance with isolated PostgreSQL schema
 *
 * @param {Object} t - Tap test context, required: it registers the teardown that drops the schema
 * @returns {Promise<{auth: Object, pool: pg.Pool, client: Object, getAuthHeaders: Function, teardown: Function}>}
 */
export async function getTestInstance(t) {
  if (!t || typeof t.teardown !== "function") {
    throw new Error(
      "getTestInstance requires the tap context: it registers the teardown that drops the test schema",
    );
  }

  // Unique schema per test instance
  const schemaName = `test_${crypto.randomUUID().replace(/-/g, "_")}`;

  // Create a small pool for this test
  const poolConfig = getPoolConfig();
  const pool = new pg.Pool(poolConfig);

  // Registered before the setup below, so a migration or seed failure still
  // drops the schema instead of leaving it behind.
  let cleanedUp = false;
  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await pool.end();
  };
  t.teardown(cleanup);

  // Create the schema and set search_path so Better Auth tables go here
  await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`);
  await pool.query(`SET search_path TO "${schemaName}"`);

  // Store magic links for test retrieval
  const magicLinksStore = [];

  // Configure Better Auth with the pool as database
  const auth = betterAuth({
    database: pool,
    baseURL: `http://localhost:${AUTH_DEFAULT_PORT}`,
    logger: {
      disabled: true,
    },
    socialProviders: {
      github: {
        clientId: "test-client-id",
        clientSecret: "test-client-secret",
      },
    },
    telemetry: {
      enabled: false,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // 1 day
    },
    plugins: [
      jwt({
        jwt: {
          issuer: `http://localhost:${AUTH_DEFAULT_PORT}`,
          audience: "planner",
          expirationTime: "15m",
          definePayload: (session) => ({
            email: session.user.email,
            name: session.user.name,
          }),
        },
      }),
      oauthProvider({
        loginPage: "/login",
        scopes: ["openid", "profile", "email"],
        accessTokenExpiresIn: 900,
        validAudiences: ["planner"],
        allowDynamicClientRegistration: false,
        customIdTokenClaims: async ({ user }) => {
          const githubId = await getGithubAccountId(pool, user.id);
          return githubId ? { github_id: String(githubId) } : {};
        },
      }),
      magicLink({
        expiresIn: MAGIC_LINK_EXPIRES_IN,
        sendMagicLink: async ({ email, token, url }) => {
          magicLinksStore.push({ email, token, url });
        },
      }),
      admin(),
    ],
  });

  // Run Better Auth migrations inside the test's schema
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();

  // Seed the planner OAuth client for testing
  await seedPlannerClient(
    pool,
    `http://localhost:${PLANNER_DEFAULT_PORT}/auth/codebar/callback`,
    schemaName,
  );

  // Create helpers
  const getAuthHeaders = createGetAuthHeaders(auth, magicLinksStore);
  const client = createTestClient(pool);

  return {
    auth,
    db: pool,
    pool,
    client,
    getAuthHeaders,
    getMagicLinks: () => magicLinksStore,
    teardown: cleanup,
  };
}

/**
 * Creates a test client helper with admin operations
 * @param {pg.Pool} pool
 * @returns {Object} Client helper object with admin methods
 */
function createTestClient(pool) {
  return {
    admin: {
      setRole: async ({ userId, role }) => {
        // "user" is a reserved word, must be quoted
        await pool.query('UPDATE "user" SET role = $1 WHERE id = $2', [
          role,
          userId,
        ]);
      },
    },
  };
}

/**
 * Creates a function to get authentication headers for test requests
 * @param {Object} auth - Better Auth instance
 * @param {Array} magicLinksStore - Array storing captured magic links
 * @returns {Function} Async function that takes an email and returns auth headers
 */
function createGetAuthHeaders(auth, magicLinksStore) {
  return async function getAuthHeaders(email) {
    const headers = await magicLinkVerifyHeaders(auth, magicLinksStore, email);
    const setCookie = setCookieHeader(headers);

    if (!setCookie) {
      throw new Error("No session cookie in magic link verification response");
    }

    return parseSessionCookie(setCookie);
  };
}

/**
 * Verify a magic link and return the headers carrying the session cookie.
 *
 * Better Auth returns those headers as a Headers object on success and may
 * throw an APIError with them as an array of pairs on the redirect path.
 * Both shapes reach this function until the API stabilises.
 * @param {Object} auth - Better Auth instance
 * @param {Array} magicLinksStore - Array storing captured magic links
 * @param {string} email - Address to sign in
 * @returns {Headers|Array} Response headers
 */
export async function magicLinkVerifyHeaders(auth, magicLinksStore, email) {
  const callbackURL = "http://localhost:3000/profile";
  await auth.api.signInMagicLink({
    body: { email, callbackURL },
    headers: new Headers(),
  });

  const magicLink = magicLinksStore.find((link) => link.email === email);

  if (!magicLink) {
    throw new Error(`No magic link found for ${email}`);
  }

  const verified = await verifyMagicLink(auth, magicLink.token, callbackURL);
  return verified.headers;
}

/**
 * Redeem a magic-link token and return its headers, normalising both shapes
 * Better Auth uses: resolved headers, or headers attached to the redirect.
 * @param {Object} auth - Better Auth instance
 * @param {string} token - Token from the captured magic link
 * @param {string} [callbackURL] - Destination after verification
 * @returns {Promise<{headers: Headers|Array, error?: Object}>}
 */
export async function verifyMagicLink(auth, token, callbackURL) {
  try {
    const result = await auth.api.magicLinkVerify({
      query: { token, callbackURL },
      headers: new Headers(),
      returnHeaders: true,
    });

    if (!result.headers) {
      throw new Error("No headers returned from magic link verification");
    }

    return { headers: result.headers };
  } catch (error) {
    if (error.statusCode !== 302) throw error;
    if (!error.headers) {
      throw new Error("magicLinkVerify redirected without headers", {
        cause: error,
      });
    }
    return { headers: error.headers, error };
  }
}

/**
 * Read the set-cookie header from either shape Better Auth returns
 * @param {Headers|Array} headers - Response headers
 * @returns {string|null} The set-cookie header value
 */
function setCookieHeader(headers) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get("set-cookie");
  if (Array.isArray(headers)) {
    const found = headers.find(([name]) => name.toLowerCase() === "set-cookie");
    return found ? found[1] : null;
  }
  return null;
}

/**
 * Parse a Set-Cookie header to extract the better-auth session token
 * @param {string} setCookie - The Set-Cookie header value
 * @returns {{cookie: string}} Object containing the cookie header value
 * @throws {Error} If no session token cookie is found
 */
function parseSessionCookie(setCookie) {
  const cookies = setCookie.split(",").map((c) => c.trim());
  const sessionCookie = cookies.find((c) =>
    c.startsWith("better-auth.session_token"),
  );

  if (!sessionCookie) {
    throw new Error("No session token cookie found");
  }

  // Return just the cookie header value (before the semicolon)
  return { cookie: sessionCookie.split(";")[0] };
}
