import { test } from "tap";
import {
  buildMagicLinkPayload,
  magicLinkBody,
} from "../../src/app/utils/magic-link-email.js";
import { MAGIC_LINK_EXPIRES_IN } from "../../src/config.js";

test("buildMagicLinkPayload disables SendGrid click tracking", async (t) => {
  const payload = buildMagicLinkPayload({
    email: "user@codebar.io",
    url: "https://auth.codebar.io/api/auth/magic-link/verify?token=abc",
    fromEmail: "auth-noreply@codebar.io",
    subject: "Sign in to codebar",
  });

  t.equal(payload.tracking_settings.click_tracking.enable, false);
  t.equal(payload.tracking_settings.open_tracking.enable, false);
});

test("buildMagicLinkPayload embeds the real URL in the plain-text body", async (t) => {
  const url = "https://auth.codebar.io/api/auth/magic-link/verify?token=xyz";
  const payload = buildMagicLinkPayload({
    email: "user@codebar.io",
    url,
    fromEmail: "auth-noreply@codebar.io",
    subject: "Sign in to codebar",
  });

  t.equal(payload.personalizations[0].to[0].email, "user@codebar.io");
  t.equal(payload.from.email, "auth-noreply@codebar.io");
  t.equal(payload.subject, "Sign in to codebar");
  t.equal(payload.content[0].type, "text/plain");
  t.ok(payload.content[0].value.includes(url));
});

test("buildMagicLinkPayload adds HTML part with escaped href", async (t) => {
  const url =
    "https://auth.codebar.io/api/auth/magic-link/verify?token=a+b&x=1";
  const payload = buildMagicLinkPayload({
    email: "user@codebar.io",
    url,
    fromEmail: "auth-noreply@codebar.io",
    subject: "Sign in to codebar",
  });

  const html = payload.content.find((c) => c.type === "text/html");
  t.ok(html, "has an HTML part");
  t.match(html.value, /<a href="/);
  t.match(html.value, /Sign in to codebar<\/a>/);

  // HTML-escaped href: & and + must be encoded so the link parses intact
  const escaped =
    "https://auth.codebar.io/api/auth/magic-link/verify?token=a+b&amp;x=1";
  t.ok(html.value.includes(escaped));
});

test("buildMagicLinkPayload pins the SendGrid message shape", async (t) => {
  const payload = buildMagicLinkPayload({
    email: "user@codebar.io",
    url: "https://auth.codebar.io/api/auth/magic-link/verify?token=abc",
    fromEmail: "auth-noreply@codebar.io",
    subject: "Sign in to codebar",
  });

  t.equal(payload.from.email, "auth-noreply@codebar.io", "sender");
  t.equal(payload.subject, "Sign in to codebar", "subject");
  t.same(
    payload.personalizations,
    [{ to: [{ email: "user@codebar.io" }] }],
    "single recipient",
  );
  t.same(
    payload.tracking_settings,
    { click_tracking: { enable: false }, open_tracking: { enable: false } },
    "both tracking flags off",
  );
  t.same(
    payload.content.map((part) => part.type),
    ["text/plain", "text/html"],
    "text part first, then HTML",
  );
});

test("the body copy derives from the configured lifetime", async (t) => {
  t.equal(MAGIC_LINK_EXPIRES_IN, 300, "the shipped lifetime is five minutes");

  const body = magicLinkBody({
    url: "https://auth.codebar.io/api/auth/magic-link/verify?token=abc",
  });

  t.match(body.text, /This link expires in 5 minutes\./, "text copy");
  t.match(body.html, /This link expires in 5 minutes\./, "HTML copy");
});

test("the SendGrid payload renders the shared body", async (t) => {
  const url =
    "https://auth.codebar.io/api/auth/magic-link/verify?token=abc&callbackURL=%2Fprofile";
  const payload = buildMagicLinkPayload({
    email: "user@codebar.io",
    url,
    fromEmail: "auth-noreply@codebar.io",
    subject: "Sign in to codebar",
  });
  const body = magicLinkBody({ url });

  t.same(
    payload.content,
    [
      { type: "text/plain", value: body.text },
      { type: "text/html", value: body.html },
    ],
    "content is the shared body, not a copy of it",
  );
});

test("the expiry sentence stays truthful for other lifetimes", async (t) => {
  const url = "https://auth.codebar.io/api/auth/magic-link/verify?token=abc";

  t.match(
    magicLinkBody({ url, expiresIn: 60 }).text,
    /This link expires in 1 minute\./,
    "one minute is singular",
  );
  t.match(
    magicLinkBody({ url, expiresIn: 90 }).text,
    /This link expires in 1 minute\./,
    "ninety seconds floors to one minute rather than overstating",
  );
  t.match(
    magicLinkBody({ url, expiresIn: 29 }).text,
    /This link expires in 29 seconds\./,
    "under a minute reads in seconds",
  );
});
