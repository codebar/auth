export const SES_REGION = "eu-west-1";

// Check the mail settings a production boot needs. Outside production the
// service records links locally, and while SendGrid is the selected transport
// no SES setting is required. Throws one error that names every problem and no
// value, so a failed boot is a readable deploy log.
export const assertMailConfiguration = ({
  isProduction,
  transport,
  ses = {},
}) => {
  if (!isProduction || transport !== "ses") return;

  const problems = [];
  const value = (raw) => (typeof raw === "string" ? raw : "");
  for (const [name, raw] of [
    ["SES_REGION", ses.region],
    ["SES_ACCESS_KEY_ID", ses.accessKeyId],
    ["SES_SECRET_ACCESS_KEY", ses.secretAccessKey],
  ]) {
    if (value(raw) !== value(raw).trim()) {
      problems.push(`${name} has leading or trailing whitespace`);
    }
  }
  if (!ses.region) {
    problems.push("SES_REGION is not set");
  } else if (ses.region !== SES_REGION) {
    problems.push(`SES_REGION must be ${SES_REGION}, got ${ses.region}`);
  }
  if (!ses.accessKeyId) problems.push("SES_ACCESS_KEY_ID is not set");
  if (!ses.secretAccessKey) problems.push("SES_SECRET_ACCESS_KEY is not set");

  if (problems.length > 0) {
    throw new Error(
      `Mail configuration is invalid for MAIL_TRANSPORT=ses: ${problems.join("; ")}`,
    );
  }
};
