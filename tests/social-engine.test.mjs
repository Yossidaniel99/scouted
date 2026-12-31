import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";
process.env.SITE_URL = "https://exchangexi.com";

const { twitterWeightedLength, tweetFits, tweetCopyIssues } = await import("../src/lib/social/tweet.ts");
const { renderCandidatesFromFacts, renderIfYouBought } = await import("../src/lib/social/templates.ts");
const { applyDedupe } = await import("../src/lib/social/dedupe.ts");
const { FIXTURE_FACTS, EMPTY_FACTS, RECON_BOUGHT_FACTS, FIXTURE_DATE } = await import(
  "../src/lib/social/fixtures.ts"
);
const { listSocialCandidates } = await import("../src/lib/social/candidates.ts");
const { recordSocialPost } = await import("../src/lib/social/data.ts");

test("tweet URLs count as 23 weighted characters", () => {
  const text = "Trade free → https://exchangexi.com/player/haaland?utm_source=x&utm_campaign=in_form";
  const withoutUrl = "Trade free → ";
  assert.equal(twitterWeightedLength(text), twitterWeightedLength(withoutUrl) + 23);
  assert.equal(tweetFits("a".repeat(280)), true);
  assert.equal(tweetFits("a".repeat(281)), false);
});

test("every fixture template stays within 280 weighted characters and copy rules", () => {
  const candidates = renderCandidatesFromFacts(FIXTURE_FACTS);
  const ids = candidates.map((item) => item.template_id).sort();
  assert.deepEqual(ids, [
    "daily_movers",
    "if_you_bought",
    "in_form",
    "market_stat",
    "milestone",
    "poll_buy_sell",
    "post_match",
    "weekly_leaderboard",
    "wonderkid",
  ]);
  for (const item of candidates) {
    assert.equal(tweetFits(item.text), true, `${item.template_id} is ${twitterWeightedLength(item.text)}`);
    assert.deepEqual(tweetCopyIssues(item.text), [], item.template_id);
    assert.match(item.text, /football/i);
    assert.doesNotMatch(item.text, /soccer/i);
    assert.equal(item.image_url.startsWith("https://exchangexi.com/api/social/card/"), true);
    assert.match(item.link, /utm_source=x/);
    assert.match(item.link, new RegExp(`utm_campaign=${item.template_id}`));
    if (item.template_id === "poll_buy_sell") {
      assert.equal(item.text.includes("http"), false);
      assert.deepEqual(item.poll_options, ["Buy", "Sell"]);
    } else {
      assert.equal(item.text.includes(item.link), true);
    }
    assert.ok(item.source_facts && typeof item.source_facts === "object");
  }
});

test("reconstruction windows are labeled as model price, never user returns", () => {
  const item = renderIfYouBought(
    RECON_BOUGHT_FACTS.date,
    RECON_BOUGHT_FACTS.dataAsOf,
    RECON_BOUGHT_FACTS.bought,
  );
  assert.ok(item);
  assert.match(item.text, /model price/i);
  assert.doesNotMatch(item.text, /if you'd bought/i);
  assert.doesNotMatch(item.text, /you'd be/i);
  assert.match(item.text, /model price/i);
  assert.equal(item.source_facts.includes_reconstruction, true);
});

test("no-data facts produce no candidates", () => {
  assert.deepEqual(renderCandidatesFromFacts(EMPTY_FACTS), []);
});

test("dedupe drops a player posted within 3 days and a template at its daily cap", () => {
  const ranked = renderCandidatesFromFacts(FIXTURE_FACTS);
  const yamal = ranked.find((item) => item.template_id === "in_form");
  assert.ok(yamal);
  const afterPlayer = applyDedupe(
    ranked,
    [{ template_id: "wonderkid", entity_id: "yamal", post_date: "2026-12-29", status: "posted" }],
    FIXTURE_DATE,
  );
  assert.equal(
    afterPlayer.some((item) => item.player_ids.includes("yamal")),
    false,
  );

  const afterCap = applyDedupe(
    ranked,
    [{ template_id: "daily_movers", entity_id: "market:2026-12-31", post_date: FIXTURE_DATE, status: "posted" }],
    FIXTURE_DATE,
  );
  assert.equal(
    afterCap.some((item) => item.template_id === "daily_movers"),
    false,
  );
});

test("empty database yields no social candidates", async () => {
  const payload = await listSocialCandidates(FIXTURE_DATE, new Date("2026-12-31T12:00:00Z"));
  assert.equal(payload.date, FIXTURE_DATE);
  assert.deepEqual(payload.candidates, []);
});

test("recording a posted tweet feeds the candidate cooldown", async () => {
  await recordSocialPost({
    templateId: "in_form",
    entityId: "yamal",
    date: FIXTURE_DATE,
    text: "fixture post",
    tweetId: "1234567890",
  });
  const payload = await listSocialCandidates(FIXTURE_DATE, new Date("2026-12-31T12:00:00Z"));
  assert.equal(
    payload.candidates.some((item) => item.player_ids.includes("yamal")),
    false,
  );
});
