import { test } from "tap";
import { magicLinkBody } from "../../src/app/utils/magic-link-email.js";
import { MAGIC_LINK_EXPIRES_IN } from "../../src/config.js";

const url =
  "https://auth.codebar.io/api/auth/magic-link/verify?token=abc&callbackURL=%2Fprofile&errorCallbackURL=%2Flogin";

const unescape = (value) =>
  value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"');

test("the text part carries the exact URL", async (t) => {
  const body = magicLinkBody({ url });

  t.ok(body.text.includes(url), "URL unchanged, including its parameters");
  t.match(
    body.text,
    /^Click the link below to sign in to codebar:/,
    "opening line",
  );
});

test("the HTML part escapes the URL and parses back to it", async (t) => {
  const body = magicLinkBody({ url });

  t.ok(body.html.includes("&amp;callbackURL="), "ampersands are escaped");
  const href = body.html.match(/<a href="([^"]+)"/)?.[1];
  t.ok(href, "the button has an href");
  t.equal(unescape(href), url, "unescaping the href gives the URL back");
  t.match(body.html, /Sign in to codebar<\/a>/, "button label");
});

test("a quote in the URL is escaped so it cannot break the href", async (t) => {
  const quoted = 'https://auth.codebar.io/verify?token=a"b';
  const body = magicLinkBody({ url: quoted });

  t.ok(body.html.includes("&quot;"), "the quote is escaped");
  const href = body.html.match(/<a href="([^"]+)"/)?.[1];
  t.equal(unescape(href), quoted, "the anchor still round-trips");
});

test("the copy derives from the configured lifetime", async (t) => {
  t.equal(MAGIC_LINK_EXPIRES_IN, 300, "the shipped lifetime is five minutes");

  const body = magicLinkBody({ url });
  t.match(body.text, /This link expires in 5 minutes\./, "text copy");
  t.match(body.html, /This link expires in 5 minutes\./, "HTML copy");
});

test("the expiry sentence stays truthful for other lifetimes", async (t) => {
  t.match(
    magicLinkBody({ url, expiresIn: 60 }).text,
    /This link expires in 1 minute\./,
    "one minute is singular",
  );
  t.match(
    magicLinkBody({ url, expiresIn: 90 }).text,
    /This link expires in 1 minute\./,
    "ninety seconds floors rather than overstating",
  );
  t.match(
    magicLinkBody({ url, expiresIn: 29 }).text,
    /This link expires in 29 seconds\./,
    "under a minute reads in seconds",
  );
});
