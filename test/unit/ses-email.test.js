import { test } from "tap";
import { buildSesSendEmailInput } from "../../src/mail/ses-email.js";
import { magicLinkBody } from "../../src/app/utils/magic-link-email.js";

const message = {
  email: "user@codebar.io",
  url: "https://auth.codebar.io/api/auth/magic-link/verify?token=abc&callbackURL=%2Fprofile&errorCallbackURL=%2Flogin",
  fromEmail: "auth-noreply@codebar.io",
  subject: "Sign in to codebar",
};

const unescape = (value) =>
  value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"');

test("the SES input addresses the message", async (t) => {
  const input = buildSesSendEmailInput(message);

  t.equal(input.FromEmailAddress, "auth-noreply@codebar.io", "sender");
  t.same(
    input.Destination,
    { ToAddresses: ["user@codebar.io"] },
    "one recipient",
  );
  t.equal(input.Content.Simple.Subject.Data, message.subject, "subject");
  t.equal(input.Content.Simple.Subject.Charset, "UTF-8", "subject charset");
});

test("the SES input carries the exact URL in text and the unescaped URL in HTML", async (t) => {
  const input = buildSesSendEmailInput(message);
  const text = input.Content.Simple.Body.Text.Data;
  const html = input.Content.Simple.Body.Html.Data;

  t.ok(text.includes(message.url), "text part contains the URL unchanged");
  t.equal(input.Content.Simple.Body.Text.Charset, "UTF-8", "text charset");
  t.equal(input.Content.Simple.Body.Html.Charset, "UTF-8", "HTML charset");

  t.ok(html.includes("&amp;callbackURL="), "HTML keeps the escaped ampersand");
  const href = html.match(/<a href="([^"]+)"/)?.[1];
  t.ok(href, "HTML part has an anchor");
  t.equal(unescape(href), message.url, "unescaped anchor equals the URL");
});

test("the SES input disables click and open tracking", async (t) => {
  const input = buildSesSendEmailInput(message);

  t.same(
    input.ConfigurationOverrides,
    {
      Tracking: {
        ClickTrackingEnabled: "DISABLED",
        OpenTrackingEnabled: "DISABLED",
      },
    },
    "tracking is explicitly disabled",
  );
});

test("both transports render the same message body", async (t) => {
  const input = buildSesSendEmailInput(message);
  const body = magicLinkBody({ url: message.url });

  t.equal(input.Content.Simple.Body.Text.Data, body.text, "text matches");
  t.equal(input.Content.Simple.Body.Html.Data, body.html, "HTML matches");
});
