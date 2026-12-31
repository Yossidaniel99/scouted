"use client";

import { useMemo, useState } from "react";
import { PriceChart } from "./Sparkline";

type RangeId = "1M" | "1Y" | "Career";

function shiftDate(iso: string, days: number): string {
  const cursor = new Date(`${iso}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

function downsample<T>(points: T[], maxPoints: number): T[] {
  if (points.length <= maxPoints || maxPoints < 3) return points;
  const out: T[] = [];
  const last = points.length - 1;
  const inner = maxPoints - 2;
  out.push(points[0]!);
  for (let i = 1; i <= inner; i += 1) {
    const idx = Math.round((i * last) / (inner + 1));
    const point = points[idx]!;
    if (out[out.length - 1] !== point) out.push(point);
  }
  if (out[out.length - 1] !== points[last]) out.push(points[last]!);
  return out;
}

export function SharePriceChart({
  dates,
  values,
  origins,
  reconstructionUntil,
}: {
  dates: string[];
  values: number[];
  origins: Array<string | null>;
  reconstructionUntil: string | null;
}) {
  const asOf = dates[dates.length - 1] ?? "";
  const [range, setRange] = useState<RangeId>("1Y");
  const cutoff = range === "1M" ? shiftDate(asOf, -31) : range === "1Y" ? shiftDate(asOf, -365) : "0000-01-01";

  const visible = useMemo(() => {
    const rows = dates
      .map((date, index) => ({
        date,
        value: values[index] ?? 0,
        origin: origins[index] ?? null,
      }))
      .filter((row) => row.date >= cutoff);
    return downsample(rows, range === "1M" ? 40 : 160);
  }, [cutoff, dates, origins, range, values]);

  if (visible.length < 2) return null;
  const reconUntil =
    reconstructionUntil && visible.some((row) => row.origin === "model_reconstruction")
      ? reconstructionUntil
      : null;

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
        {(["1M", "1Y", "Career"] as RangeId[]).map((id) => (
          <button
            key={id}
            type="button"
            className="chip"
            data-active={range === id}
            onClick={() => setRange(id)}
          >
            {id}
          </button>
        ))}
      </div>
      <PriceChart
        key={range}
        values={visible.map((row) => row.value)}
        labels={[visible[0]?.date ?? "", visible[visible.length - 1]?.date ?? ""]}
        dates={visible.map((row) => row.date)}
        origins={visible.map((row) => row.origin)}
        reconstructionUntil={reconUntil}
        valueKind="play"
      />
      {reconUntil && (
        <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45 }}>
          Dashed segment: pre-launch, model reconstruction. These are not trades or published
          market prices. Live trading prices start after the reconstruction joins the current quote.
        </p>
      )}
    </div>
  );
}
