import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("yesterday card hides Open when there is no scored call", () => {
  const card = readFileSync(new URL("../src/components/YesterdayBestCallCard.tsx", import.meta.url), "utf8");
  assert.match(card, /reveal\.status === "ready" && reveal\.best/);
});
