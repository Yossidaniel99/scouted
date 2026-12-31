import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { runLockedJobsForTest, withBackgroundJob, backgroundJobState } = await import(
  "../src/lib/job-lock.ts"
);

test("background jobs never overlap", async () => {
  const seen = [];
  const result = await runLockedJobsForTest([
    {
      name: "refresh",
      work: async () => {
        seen.push("refresh");
        await new Promise((resolve) => setTimeout(resolve, 40));
      },
    },
    {
      name: "drain",
      work: async () => {
        seen.push("drain");
        await new Promise((resolve) => setTimeout(resolve, 10));
      },
    },
    {
      name: "recs",
      work: async () => {
        seen.push("recs");
      },
    },
  ]);
  assert.equal(result.overlapped, false);
  assert.deepEqual(result.order, [
    "refresh:start",
    "refresh:end",
    "drain:start",
    "drain:end",
    "recs:start",
    "recs:end",
  ]);
  assert.deepEqual(seen, ["refresh", "drain", "recs"]);
  assert.equal(backgroundJobState().active, null);
});

test("nested jobs reuse the outer lock", async () => {
  let innerRan = false;
  const outer = await withBackgroundJob("outer", async () => {
    const inner = await withBackgroundJob("inner", async () => {
      innerRan = true;
      return 7;
    });
    return inner.value;
  });
  assert.equal(outer.ran, true);
  assert.equal(outer.value, 7);
  assert.equal(innerRan, true);
});
