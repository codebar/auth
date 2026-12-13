import { test } from "tap";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import {
  createMagicLinkSender,
  defaultSesClientFactory,
} from "../../src/mail/magic-link-sender.js";
import { devMagicLinks } from "../../src/dev/magic-links.js";

const session = {
  email: "user@codebar.io",
  url: "https://auth.codebar.io/api/auth/magic-link/verify?token=abc&callbackURL=%2Fprofile",
};

const productionEnv = (overrides = {}) => ({
  NODE_ENV: "production",
  SES_REGION: "eu-west-1",
  SES_ACCESS_KEY_ID: "AKIDTEST",
  SES_SECRET_ACCESS_KEY: "test-secret",
  ...overrides,
});

const recorder = () => {
  const info = [];
  const errors = [];
  return {
    info,
    errors,
    logger: {
      log: (fields) => info.push(fields),
      error: (fields) => errors.push(fields),
    },
  };
};

test("the factory creates no client and no send happens in development", async (t) => {
  let created = 0;
  const { logger, info, errors } = recorder();
  const before = devMagicLinks.length;
  t.teardown(() => {
    devMagicLinks.length = before;
  });

  const sender = createMagicLinkSender({
    env: { NODE_ENV: "test" },
    logger,
    sesClientFactory: () => {
      created += 1;
      return { send: async () => t.fail("no send in development") };
    },
  });

  await sender(session);

  t.equal(created, 0, "the factory created no client");
  t.equal(info.length, 0, "no provider outcome recorded");
  t.equal(errors.length, 0, "no failure recorded");
  t.equal(devMagicLinks.length, before + 1, "the link is captured locally");
  t.equal(devMagicLinks.at(-1).email, session.email, "captured address");
});

test("an accepted SES send records the message identifier", async (t) => {
  let created = 0;
  const { logger, info } = recorder();
  const send = async () => {
    created += 1;
    return { MessageId: "ses-message-id" };
  };

  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: () => ({ send }),
  });

  await sender(session);
  await sender({ ...session, email: "second@codebar.io" });

  t.equal(created, 2, "both sends reached the client");
  t.same(
    info,
    [
      { provider: "ses", messageId: "ses-message-id" },
      { provider: "ses", messageId: "ses-message-id" },
    ],
    "provider and identifier are recorded",
  );
  t.equal(
    JSON.stringify(info).includes("user@codebar.io"),
    false,
    "the address stays out",
  );
  t.equal(JSON.stringify(info).includes("token="), false, "the link stays out");
});

test("one client is reused for the whole process", async (t) => {
  const configs = [];
  const { logger } = recorder();

  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: (config) => {
      configs.push(config);
      return { send: async () => ({ MessageId: "id" }) };
    },
  });

  await sender(session);
  await sender(session);

  t.equal(configs.length, 1, "the client is created once");
  t.equal(configs[0].region, "eu-west-1", "region comes from the environment");
  t.equal(
    configs[0].credentials.accessKeyId,
    "AKIDTEST",
    "credentials come from the environment",
  );
  t.equal(configs[0].maxAttempts, 2, "retries match the design");
});

test("a rejected send is sanitised and swallowed", async (t) => {
  const { logger, errors } = recorder();
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: () => ({
      send: async () => {
        const error = new Error("not authorized");
        error.name = "AccessDeniedException";
        error.$metadata = { httpStatusCode: 403 };
        throw error;
      },
    }),
  });

  await t.resolves(sender(session), "the sender never throws");

  t.same(
    errors,
    [{ provider: "ses", errorName: "AccessDeniedException", httpStatus: 403 }],
    "provider, error name and status are recorded",
  );
  t.equal(
    JSON.stringify(errors).includes("user@codebar.io"),
    false,
    "no address",
  );
  t.equal(JSON.stringify(errors).includes("token="), false, "no link");
  t.equal(
    JSON.stringify(errors).includes("test-secret"),
    false,
    "no credential",
  );
});

test("a stalled send is cut off by the deadline", async (t) => {
  const { logger, errors } = recorder();
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    deadlineMs: 25,
    sesClientFactory: () => ({ send: () => new Promise(() => {}) }),
  });

  const startedAt = Date.now();
  await sender(session);
  const elapsed = Date.now() - startedAt;

  t.equal(errors.length, 1, "exactly one failure is recorded");
  t.equal(errors[0].errorName, "TimeoutError", "the deadline is recorded");
  t.equal(errors[0].provider, "ses", "the provider is recorded");
  t.ok(elapsed < 500, "the send was abandoned in " + elapsed + "ms");
});

test("a failing client factory is recorded and swallowed", async (t) => {
  const { logger, errors } = recorder();
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: () => {
      throw new Error("bad config");
    },
  });

  await t.resolves(sender(session), "the sender never throws");

  t.same(
    errors,
    [{ provider: "ses", errorName: "Error" }],
    "the factory failure is recorded",
  );
});

test("a throwing failure logger is the only escape from the no-throw contract", async (t) => {
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger: {
      log: () => {},
      error: () => {
        throw new Error("logger failed");
      },
    },
    sesClientFactory: () => ({
      send: async () => {
        throw new Error("provider failed");
      },
    }),
  });

  await t.rejects(
    sender(session),
    /logger failed/,
    "a throwing error logger escapes",
  );
});

test("a pino-shaped logger records outcomes", async (t) => {
  const info = [];
  const logger = {
    info: (fields) => info.push(fields),
    error: () => t.fail("no failure expected"),
  };
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: () => ({ send: async () => ({ MessageId: "pino-id" }) }),
  });

  await sender(session);

  t.same(
    info,
    [{ provider: "ses", messageId: "pino-id" }],
    "info() receives the record",
  );
});

test("a client that returns no result still records an acceptance", async (t) => {
  const { logger, info, errors } = recorder();
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: () => ({ send: async () => undefined }),
  });

  await sender(session);

  t.equal(errors.length, 0, "no failure recorded");
  t.same(
    info,
    [{ provider: "ses", messageId: undefined }],
    "the acceptance is recorded without an id",
  );
});

test("the abort signal and the deadline are wired to the client", async (t) => {
  const { logger } = recorder();
  let received;
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: () => ({
      send: async (command, options) => {
        received = options?.abortSignal;
        return { MessageId: "id" };
      },
    }),
  });

  await sender(session);

  t.ok(
    received instanceof AbortSignal,
    "the SDK send receives the abort signal",
  );
  t.equal(received.aborted, false, "it is not aborted on a normal send");
});

test("a failure that quotes the recipient and the link records neither", async (t) => {
  const { logger, errors } = recorder();
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger,
    sesClientFactory: () => ({
      send: async () => {
        throw new Error(
          "failed for " +
            session.email +
            " at " +
            session.url +
            " with test-secret",
        );
      },
    }),
  });

  await sender(session);

  const record = JSON.stringify(errors);
  t.equal(record.includes(session.email), false, "no address");
  t.equal(record.includes("token="), false, "no link");
  t.equal(record.includes("test-secret"), false, "no credential");
});

test("the default client factory builds a configured SES client", async (t) => {
  const client = defaultSesClientFactory({
    region: "eu-west-1",
    credentials: { accessKeyId: "AKIDTEST", secretAccessKey: "test-secret" },
    maxAttempts: 2,
  });

  t.ok(client instanceof SESv2Client, "a real SESv2 client");
  t.equal(await client.config.region(), "eu-west-1", "region");
  t.equal(await client.config.maxAttempts(), 2, "retries");
  const credentials = await client.config.credentials();
  t.equal(credentials.accessKeyId, "AKIDTEST", "access key id");
  t.equal(credentials.secretAccessKey, "test-secret", "secret access key");
});

test("the message carries the fixed subject and the default sender", async (t) => {
  let input;
  const sender = createMagicLinkSender({
    env: productionEnv(),
    logger: recorder().logger,
    sesClientFactory: () => ({
      send: async (command) => {
        input = command.input;
        return { MessageId: "id" };
      },
    }),
  });

  await sender(session);

  t.equal(input.Content.Simple.Subject.Data, "Sign in to codebar", "subject");
  t.equal(input.FromEmailAddress, "auth-noreply@codebar.io", "default sender");
  t.equal(input.Destination.ToAddresses[0], session.email, "recipient");
});

test("MAGIC_LINK_FROM_EMAIL overrides the sender", async (t) => {
  let input;
  const sender = createMagicLinkSender({
    env: productionEnv({ MAGIC_LINK_FROM_EMAIL: "login@codebar.io" }),
    logger: recorder().logger,
    sesClientFactory: () => ({
      send: async (command) => {
        input = command.input;
        return { MessageId: "id" };
      },
    }),
  });

  await sender(session);

  t.equal(input.FromEmailAddress, "login@codebar.io", "configured sender");
});
