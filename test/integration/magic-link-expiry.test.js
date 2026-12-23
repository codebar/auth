import { test } from "tap";
import sinon from "sinon";
import { getTestInstance, verifyMagicLink } from "../helpers/test-instance.js";

const requestLink = async (auth, email) => {
  await auth.api.signInMagicLink({
    body: { email, callbackURL: "/profile" },
    headers: new Headers(),
  });
};

const linkFor = (testInstance, email) =>
  testInstance.getMagicLinks().find((link) => link.email === email);

// The plugin treats a link as expired when `expiresAt < now`, so exactly five
// minutes must still sign in and one millisecond later must not. These two
// cases pin both edges; a lifetime of 291 or 301 seconds fails one of them.
test("a magic link redeems at exactly five minutes and not after", async (t) => {
  const testInstance = await getTestInstance(t);
  const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
  t.teardown(() => clock.restore());

  await requestLink(testInstance.auth, "on-time@example.com");
  const onTime = linkFor(testInstance, "on-time@example.com");

  clock.tick(300 * 1000);
  const accepted = await verifyMagicLink(
    testInstance.auth,
    onTime.token,
    "/profile",
  );

  t.ok(
    accepted.headers.get("set-cookie"),
    "a link used at five minutes still signs in",
  );
  t.notMatch(
    accepted.headers.get("location"),
    /INVALID_TOKEN/,
    "the accepted link redirects without an error",
  );

  await requestLink(testInstance.auth, "late@example.com");
  const late = linkFor(testInstance, "late@example.com");

  clock.tick(300 * 1000 + 1);
  const rejected = await verifyMagicLink(
    testInstance.auth,
    late.token,
    "/profile",
  );

  t.equal(
    rejected.headers.get("set-cookie"),
    null,
    "one millisecond past five minutes sets no session",
  );
  t.match(
    rejected.headers.get("location"),
    /error=INVALID_TOKEN/,
    "the refusal redirects with INVALID_TOKEN",
  );
});
