import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { buildMagicLinkPayload } from "../app/utils/magic-link-email.js";
import { devMagicLinks } from "../dev/magic-links.js";
import { mailTransport } from "./mail-transport.js";
import { SES_REGION } from "./config.js";
import { buildSesSendEmailInput } from "./ses-email.js";

const SENDGRID_URL = "https://api.sendgrid.com/v3/mail/send";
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

const recordAccepted = (logger, outcome) => {
  (logger.log ?? logger.info)?.call(logger, {
    provider: outcome.provider,
    messageId: outcome.messageId,
  });
};

const recordFailure = (logger, provider, error) => {
  (logger.error ?? logger.warn)?.call(logger, {
    provider,
    errorName: error?.name,
    httpStatus: error?.httpStatus ?? error?.$metadata?.httpStatusCode,
  });
};

/**
 * Build the magic-link sender used by the plugin. The non-production branch
 * records links locally; every production failure is logged with the provider
 * and the outcome and then swallowed, so the route keeps its uniform success
 * response and never reveals whether an account exists.
 */
export const createMagicLinkSender = ({
  env = process.env,
  fromEmail = env.MAGIC_LINK_FROM_EMAIL || "auth-noreply@codebar.io",
  deadlineMs = DEFAULT_DEADLINE_MS,
  logger = console,
  fetchImpl = fetch,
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

  const sendWithSendgrid = async (session, signal) => {
    const apiKey = env.SENDGRID_API_KEY;
    if (!apiKey) {
      const error = new Error("SENDGRID_API_KEY is not set");
      error.name = "MissingSendGridKey";
      throw error;
    }

    const response = await fetchImpl(SENDGRID_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        buildMagicLinkPayload({ ...session, fromEmail, subject: SUBJECT }),
      ),
      signal,
    });

    if (!response.ok) {
      // Read the body so the connection is released, without logging it: the
      // response can quote the recipient address.
      await response.text?.().catch(() => {});
      const error = new Error(`SendGrid responded ${response.status}`);
      error.name = "SendGridError";
      error.httpStatus = response.status;
      throw error;
    }

    return {
      provider: "sendgrid",
      messageId: response.headers?.get?.("x-message-id") ?? undefined,
    };
  };

  const sendWithSes = async (session, signal) => {
    const result = await ses().send(
      new SendEmailCommand(
        buildSesSendEmailInput({ ...session, fromEmail, subject: SUBJECT }),
      ),
      { abortSignal: signal },
    );

    return { provider: "ses", messageId: result?.MessageId };
  };

  const resolveTransport = () => {
    try {
      return mailTransport(env);
    } catch (error) {
      recordFailure(logger, "unknown", error);
      return null;
    }
  };

  const deliver = async (session, transport) => {
    const send = transport === "ses" ? sendWithSes : sendWithSendgrid;
    const outcome = await withDeadline(deadlineMs, (signal) =>
      send(session, signal),
    );
    recordAccepted(logger, outcome);
  };

  return async (session) => {
    if (env.NODE_ENV !== "production") {
      recordDevelopmentLink(session);
      return;
    }

    const transport = resolveTransport();
    if (!transport) return;

    try {
      await deliver(session, transport);
    } catch (error) {
      recordFailure(logger, transport, error);
    }
  };
};
