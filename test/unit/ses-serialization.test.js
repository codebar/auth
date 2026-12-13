import { test } from "tap";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { buildSesSendEmailInput } from "../../src/mail/ses-email.js";

const message = {
  email: "user@codebar.io",
  url: "https://auth.codebar.io/api/auth/magic-link/verify?token=abc&callbackURL=%2Fprofile&errorCallbackURL=%2Flogin",
  fromEmail: "auth-noreply@codebar.io",
  subject: "Sign in to codebar",
};

// Capture the fully built request with a fake HTTP handler, so nothing reaches
// the network. Synthetic static credentials keep signing deterministic.
const capturedRequest = async (command) => {
  let captured;
  const client = new SESv2Client({
    region: "eu-west-1",
    credentials: {
      accessKeyId: "AKIDTESTSESV2",
      secretAccessKey: "test-secret",
    },
    requestHandler: {
      handle: async (request) => {
        captured = request;
        throw new Error("captured");
      },
    },
  });

  await client.send(command).catch((error) => {
    if (error.message !== "captured") throw error;
  });

  return captured;
};

const bodyOf = (request) => JSON.parse(new TextDecoder().decode(request.body));

test("SendEmailCommand serializes to the SES v2 API", async (t) => {
  const request = await capturedRequest(
    new SendEmailCommand(buildSesSendEmailInput(message)),
  );

  t.equal(
    request.hostname,
    "email.eu-west-1.amazonaws.com",
    "API host, not the SMTP host",
  );
  t.equal(request.path, "/v2/email/outbound-emails", "SES v2 send path");
  t.equal(request.method, "POST", "POST");
  t.match(request.headers["content-type"], /application\/json/, "JSON body");
  t.match(
    request.headers.authorization,
    /^AWS4-HMAC-SHA256 /,
    "the request is signed before it reaches the handler",
  );
});

test("the serialized body carries the message and the tracking overrides", async (t) => {
  const request = await capturedRequest(
    new SendEmailCommand(buildSesSendEmailInput(message)),
  );
  const body = bodyOf(request);

  t.equal(
    body.FromEmailAddress,
    "auth-noreply@codebar.io",
    "sender on the wire",
  );
  t.same(
    body.Destination,
    { ToAddresses: ["user@codebar.io"] },
    "recipient on the wire",
  );
  t.equal(
    body.Content.Simple.Body.Text.Data.includes(message.url),
    true,
    "exact URL in the text part",
  );
  t.same(
    body.ConfigurationOverrides,
    {
      Tracking: {
        ClickTrackingEnabled: "DISABLED",
        OpenTrackingEnabled: "DISABLED",
      },
    },
    "tracking overrides on the wire",
  );
});
