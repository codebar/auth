import { test } from "tap";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mailTransport } from "../../src/mail/mail-transport.js";

const MODULE = fileURLToPath(
  new URL("../../src/mail/mail-transport.js", import.meta.url),
);

test("mailTransport defaults to SendGrid", async (t) => {
  t.equal(mailTransport({}), "sendgrid", "unset");
  t.equal(mailTransport({ MAIL_TRANSPORT: "" }), "sendgrid", "empty");
  t.equal(mailTransport({ MAIL_TRANSPORT: "   " }), "sendgrid", "blank");
});

test("mailTransport accepts the two providers", async (t) => {
  t.equal(mailTransport({ MAIL_TRANSPORT: "sendgrid" }), "sendgrid");
  t.equal(mailTransport({ MAIL_TRANSPORT: "ses" }), "ses");
  t.equal(
    mailTransport({ MAIL_TRANSPORT: " SES " }),
    "ses",
    "trimmed and lowercased",
  );
});

test("mailTransport rejects an unknown value instead of choosing a provider", async (t) => {
  t.throws(
    () => mailTransport({ MAIL_TRANSPORT: "postmark" }),
    /MAIL_TRANSPORT must be "sendgrid" or "ses", got "postmark"/,
    "names the value",
  );
});

// A module-level resolution would throw here, before the export is usable, and
// no import-time side effect may reach the release command's import graph.
test("loading the module with an invalid value does not resolve the transport", async (t) => {
  const script = `process.env.MAIL_TRANSPORT = "postmark"; await import(${JSON.stringify(MODULE)}); console.log("loaded");`;

  const output = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      encoding: "utf8",
      timeout: 10000,
    },
  );

  t.match(
    output,
    /loaded/,
    "the module loads and only throws when the selector runs",
  );
});
