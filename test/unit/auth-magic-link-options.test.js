import { test } from "tap";
import { auth, db } from "../../src/auth.js";
import { MAGIC_LINK_EXPIRES_IN } from "../../src/config.js";

// Importing the production instance builds the plugin list. The pool opens no
// connection until a query runs, so this stays a unit test.
test("production magic-link options use the shared lifetime", async (t) => {
  t.teardown(async () => {
    await db.end();
  });

  const plugin = auth.options.plugins.find(
    (entry) => entry.options?.sendMagicLink,
  );

  t.ok(plugin, "the magic-link plugin is configured");
  t.equal(
    plugin.options.expiresIn,
    MAGIC_LINK_EXPIRES_IN,
    "the lifetime comes from MAGIC_LINK_EXPIRES_IN",
  );
});
