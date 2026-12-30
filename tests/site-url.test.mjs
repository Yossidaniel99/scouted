import assert from "node:assert/strict";
import test from "node:test";

const { siteUrl, OPERATOR_CONTACT } = await import("../src/lib/legal.ts");

test("site URL falls back to exchangexi.com and strips a trailing slash", () => {
  const previous = process.env.SITE_URL;
  delete process.env.SITE_URL;
  assert.equal(siteUrl(), "https://exchangexi.com");
  process.env.SITE_URL = "https://preview.example/";
  assert.equal(siteUrl(), "https://preview.example");
  if (previous == null) delete process.env.SITE_URL;
  else process.env.SITE_URL = previous;
});

test("operator contact line names the owner and support address", () => {
  assert.equal(
    OPERATOR_CONTACT,
    "Exchange XI is operated by Yossi Daniel. Contact: support@exchangexi.com",
  );
  assert.equal(OPERATOR_CONTACT.includes("["), false);
});
