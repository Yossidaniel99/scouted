import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";
process.env.DB_DISK_LIMIT_BYTES = "1000";

const { slimReconstructionSeries } = await import("../src/lib/reconstruction-slim.ts");
const { dbDiskLimitBytes, STORAGE_PAUSE_FRACTION } = await import("../src/lib/storage-guard.ts");

test("reconstruction slim keeps the last 35 days and one point per older ISO week", () => {
  const points = [];
  for (let i = 0; i < 80; i += 1) {
    const date = new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10);
    points.push({ date, price: 10 + i });
  }
  const slim = slimReconstructionSeries(points);
  const last = points[points.length - 1].date;
  const cutoffDate = new Date(`${last}T00:00:00Z`);
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 35);
  const cutoff = cutoffDate.toISOString().slice(0, 10);
  const recent = slim.filter((point) => point.date >= cutoff);
  const older = slim.filter((point) => point.date < cutoff);
  assert.equal(recent.length, points.filter((point) => point.date >= cutoff).length);
  assert.ok(older.length < points.filter((point) => point.date < cutoff).length);
  assert.equal(slim[slim.length - 1].date, last);
  const weekKeys = older.map((point) => {
    const cursor = new Date(`${point.date}T00:00:00Z`);
    const day = cursor.getUTCDay() || 7;
    cursor.setUTCDate(cursor.getUTCDate() - day + 1);
    return cursor.toISOString().slice(0, 10);
  });
  assert.equal(new Set(weekKeys).size, weekKeys.length);
});

test("disk limit defaults and pause threshold are configurable", () => {
  assert.equal(dbDiskLimitBytes(), 1000);
  assert.equal(STORAGE_PAUSE_FRACTION, 0.75);
});
