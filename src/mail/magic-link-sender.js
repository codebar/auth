import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { devMagicLinks } from "../dev/magic-links.js";
import { SES_REGION } from "./config.js";
import { buildSesSendEmailInput } from "./ses-email.js";

const SUBJECT = "Sign in to codebar";
const DEFAULT_DEADLINE_MS = 5000;
const SES_MAX_ATTEMPTS = 2;

// Exported so a test can exercise construction without network access.
export const defaultSesClientFactory = (config) => new SESv2Client(config);

// Bound the whole send, retry cooldown included. maxAttempts limits attempts;
// it does not end a stalled one. The operation runs inside a promise so a
// synchronous throw cannot skip the timer cleanup.
const withDeadline = (deadlineMs, operation) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);

  const run = async () => operation(controller.signal);
  const timeout = new Promise((resolve, reject) => {
    controller.signal.addEventListener("abort", () => {
      const error = new Error(`mail send exceeded ${deadlineMs}ms`);
      error.name = "TimeoutError";
      reject(error);
    });
  });

  return Promise.race([run(), timeout]).finally(() => clearTimeout(timer));
};

const recordDevelopmentLink = (session) => {
  console.log(`Magic Link for ${session.email}: ${session.url}`);
  devMagicLinks.push({
    email: session.email,
    url: session.url,
    createdAt: new Date().toISOString(),
  });
};

const recordAccepted = (logger, messageId) => {
  (logger.log ?? logger.info)?.call(logger, { provider: "ses", messageId });
};

const recordFailure = (logger, error) => {
  (logger.error ?? logger.warn)?.call(logger, {
    provider: "ses",
    errorName: error?.name,
    httpStatus: error?.$metadata?.httpStatusCode,
  });
};

/**
 * Build the magic-link sender used by the plugin. The non-production branch
 * records links locally. Every production failure is logged with the provider
 * and the outcome, then swallowed, so the route keeps its uniform success
 * response and never reveals whether an account exists.
 */
export const createMagicLinkSender = ({
  env = process.env,
  fromEmail = env.MAGIC_LINK_FROM_EMAIL || "auth-noreply@codebar.io",
  deadlineMs = DEFAULT_DEADLINE_MS,
  logger = console,
  sesClientFactory = defaultSesClientFactory,
} = {}) => {
  let sesClient;

  const ses = () => {
    if (!sesClient) {
      sesClient = sesClientFactory({
        region: SES_REGION,
        credentials: {
          accessKeyId: env.SES_ACCESS_KEY_ID,
          secretAccessKey: env.SES_SECRET_ACCESS_KEY,
        },
        maxAttempts: SES_MAX_ATTEMPTS,
      });
    }
    return sesClient;
  };

  const sendWithSes = async (session, signal) => {
    const result = await ses().send(
      new SendEmailCommand(
        buildSesSendEmailInput({ ...session, fromEmail, subject: SUBJECT }),
      ),
      { abortSignal: signal },
    );

    return result?.MessageId;
  };

  const deliver = async (session) => {
    const messageId = await withDeadline(deadlineMs, (signal) =>
      sendWithSes(session, signal),
    );
    recordAccepted(logger, messageId);
  };

  return async (session) => {
    if (env.NODE_ENV !== "production") {
      recordDevelopmentLink(session);
      return;
    }

    try {
      await deliver(session);
    } catch (error) {
      recordFailure(logger, error);
    }
  };
};
