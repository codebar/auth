const VALID = new Set(["sendgrid", "ses"]);

// Resolve the mail transport. An empty value keeps SendGrid, so a deploy
// changes nothing until MAIL_TRANSPORT is set. An unknown value throws rather
// than silently selecting a provider.
export const mailTransport = (env = process.env) => {
  const value = (env.MAIL_TRANSPORT || "").trim().toLowerCase();
  if (value === "") return "sendgrid";
  if (!VALID.has(value)) {
    throw new Error(
      `MAIL_TRANSPORT must be "sendgrid" or "ses", got "${value}"`,
    );
  }
  return value;
};
