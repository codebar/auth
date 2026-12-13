import { test } from "tap";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { createMagicLinkSender } from "../../src/mail/magic-link-sender.js";

const session = {
  email: "user@codebar.io",
  url: "https://auth.codebar.io/api/auth/magic-link/verify?token=abc&callbackURL=%2Fprofile&errorCallbackURL=%2Flogin",
};

const unescape = (value) =>
  value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"');

// Build the production sender with a real SESv2 client whose HTTP handler
// captures the request and answers with a synthetic acceptance. No network.
const wireSender = () => {
  const captured = [];
  const info = [];
  const sender = createMagicLinkSender({
    env: {
      NODE_ENV: "production",
      MAIL_TRANSPORT: "ses",
      SES_REGION: "eu-west-1",
      SES_ACCESS_KEY_ID: "AKIDTEST",
      SES_SECRET_ACCESS_KEY: "test-secret",
    },
    logger: { log: (fields) => info.push(fields), error: () => {} },
    sesClientFactory: (config) =>
      new SESv2Client({
        ...config,
        requestHandler: {
          handle: async (request) => {
            captured.push(request);
            return {
              response: {
                statusCode: 200,
                headers: { "content-type": "application/json" },
                body: Buffer.from(JSON.stringify({ MessageId: "fake-ses-id" })),
              },
            };
          },
        },
      }),
  });

  return { sender, captured, info };
};

test("the production sender posts a signed SES v2 request", async (t) => {
  const { sender, captured, info } = wireSender();

  await sender(session);

  t.equal(captured.length, 1, "one request left the sender");
  const [request] = captured;
  t.equal(request.hostname, "email.eu-west-1.amazonaws.com", "SES API host");
  t.equal(request.path, "/v2/email/outbound-emails", "SES v2 send path");
  t.equal(request.method, "POST", "POST");
  t.match(
    request.headers.authorization,
    /^AWS4-HMAC-SHA256 /,
    "the request is signed",
  );
  t.same(
    info,
    [{ provider: "ses", messageId: "fake-ses-id" }],
    "the acceptance is recorded",
  );
});

test("the production sender sends the shared body with tracking disabled", async (t) => {
  const { sender, captured } = wireSender();

  await sender(session);

  const body = JSON.parse(new TextDecoder().decode(captured[0].body));
  const simple = body.Content.Simple;

  t.equal(body.FromEmailAddress, "auth-noreply@codebar.io", "sender");
  t.same(body.Destination, { ToAddresses: ["user@codebar.io"] }, "recipient");
  t.equal(simple.Subject.Charset, "UTF-8", "subject charset");
  t.equal(simple.Body.Text.Charset, "UTF-8", "text charset");
  t.equal(simple.Body.Html.Charset, "UTF-8", "HTML charset");
  t.ok(
    simple.Body.Text.Data.includes(session.url),
    "exact URL in the text part",
  );

  const href = simple.Body.Html.Data.match(/<a href="([^"]+)"/)?.[1];
  t.equal(unescape(href), session.url, "decoded anchor equals the URL");

  t.same(
    body.ConfigurationOverrides,
    {
      Tracking: {
        ClickTrackingEnabled: "DISABLED",
        OpenTrackingEnabled: "DISABLED",
      },
    },
    "tracking disabled on the wire",
  );
  t.equal(
    body.ConfigurationSetName,
    undefined,
    "no configuration set attached",
  );
  t.equal(body.Headers, undefined, "no custom headers added");
  t.equal(
    "Content" in simple && "Template" in simple.Content,
    false,
    "no template part",
  );
});
