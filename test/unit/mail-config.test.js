import { test } from "tap";
import { assertMailConfiguration, SES_REGION } from "../../src/mail/config.js";

const complete = {
  region: SES_REGION,
  accessKeyId: "AKIDTEST",
  secretAccessKey: "test-secret",
};

test("outside production no SES setting is required", async (t) => {
  t.doesNotThrow(
    () => assertMailConfiguration({ isProduction: false, ses: {} }),
    "development and test runs capture links locally",
  );
});

test("production names every missing setting in one error", async (t) => {
  const error = t.throws(() =>
    assertMailConfiguration({ isProduction: true, ses: {} }),
  );

  t.match(error.message, /SES_REGION is not set/, "region");
  t.match(error.message, /SES_ACCESS_KEY_ID is not set/, "access key");
  t.match(error.message, /SES_SECRET_ACCESS_KEY is not set/, "secret");
});

test("a single missing setting is named on its own", async (t) => {
  const error = t.throws(() =>
    assertMailConfiguration({
      isProduction: true,
      ses: { ...complete, secretAccessKey: undefined },
    }),
  );

  t.match(error.message, /SES_SECRET_ACCESS_KEY is not set/);
  t.notMatch(
    error.message,
    /SES_REGION is not set/,
    "the present setting is not reported",
  );
});

test("a region other than eu-west-1 is refused", async (t) => {
  const error = t.throws(() =>
    assertMailConfiguration({
      isProduction: true,
      ses: { ...complete, region: "us-east-1" },
    }),
  );

  t.match(error.message, /SES_REGION must be eu-west-1, got us-east-1/);
});

test("a padded credential is refused before the first send", async (t) => {
  const error = t.throws(() =>
    assertMailConfiguration({
      isProduction: true,
      ses: { ...complete, secretAccessKey: "test-secret\n" },
    }),
  );

  t.match(
    error.message,
    /SES_SECRET_ACCESS_KEY has leading or trailing whitespace/,
  );
});

test("empty strings count as missing", async (t) => {
  const error = t.throws(() =>
    assertMailConfiguration({
      isProduction: true,
      ses: { region: "", accessKeyId: "", secretAccessKey: "" },
    }),
  );

  t.match(error.message, /SES_REGION is not set/);
  t.match(error.message, /SES_ACCESS_KEY_ID is not set/);
  t.match(error.message, /SES_SECRET_ACCESS_KEY is not set/);
});

test("the default ses object is tolerated", async (t) => {
  t.throws(
    () => assertMailConfiguration({ isProduction: true }),
    /SES_REGION is not set/,
    "a caller that passes nothing gets the full list",
  );
});

test("no secret value reaches the message", async (t) => {
  const error = t.throws(() =>
    assertMailConfiguration({
      isProduction: true,
      ses: {
        ...complete,
        accessKeyId: "AKIDSECRETVALUE",
        secretAccessKey: undefined,
      },
    }),
  );

  t.notMatch(error.message, /AKIDSECRETVALUE/, "access key value");
  t.notMatch(error.message, /test-secret/, "secret value");
});

test("a complete configuration passes", async (t) => {
  t.doesNotThrow(() =>
    assertMailConfiguration({ isProduction: true, ses: complete }),
  );
});
