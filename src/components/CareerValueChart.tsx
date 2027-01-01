"use client";

import { useMemo, useState } from "react";
import { formatPlayMoney } from "@/lib/format";

export type CareerChartPoint = { date: string; value: number; season?: number };
export type CareerTransferMarker = {
  date: string;
  feeMillions: number | null;
  feeText: string | null;
  fromTeam: string | null;
  toTeam: string | null;
};

type RangeId = "1M" | "1Y" | "Career";

function shiftDate(iso: string, days: number): string {
  const cursor = new Date(`${iso}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export function CareerValueChart({
  estimates,
  live,
  transfers,
  asOf,
  backfillStatus,
}: {
  estimates: CareerChartPoint[];
  live: Array<CareerChartPoint & { origin?: string }>;
  transfers: CareerTransferMarker[];
  asOf: string;
  backfillStatus?: string | null;
}) {
  const [range, setRange] = useState<RangeId>("Career");
  const cutoff =
    range === "1M" ? shiftDate(asOf, -31) : range === "1Y" ? shiftDate(asOf, -365) : "0000-01-01";

  const visibleEstimates = estimates.filter((point) => point.date >= cutoff);
  const visibleLive = live.filter((point) => point.date >= cutoff);
  const visibleTransfers = transfers.filter((marker) => marker.date >= cutoff);

  const series = useMemo(() => {
    const dates = [
      ...visibleEstimates.map((p) => p.date),
      ...visibleLive.map((p) => p.date),
    ].sort();
    return { start: dates[0] ?? asOf, end: dates[dates.length - 1] ?? asOf };
  }, [visibleEstimates, visibleLive, asOf]);

  const values = [...visibleEstimates, ...visibleLive].map((p) => p.value);
  const feeValues = visibleTransfers
    .map((marker) => marker.feeMillions)
    .filter((value): value is number => value != null);
  const allValues = [...values, ...feeValues];

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong>Career value</strong>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            Pre-launch points are a model estimate, back-calculated. Live trading prices start at launch.
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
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
      </div>

      {allValues.length < 1 ? (
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          Career history is not stored for this player yet. Missing seasons stay blank until
          historical stats are backfilled.
        </p>
      ) : (
        <ChartSvg
          estimates={visibleEstimates}
          live={visibleLive}
          transfers={visibleTransfers}
          start={series.start}
          end={series.end}
          min={Math.min(...allValues)}
          max={Math.max(...allValues)}
        />
      )}

      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12 }} className="muted">
        <span>
          <i style={{ display: "inline-block", width: 18, height: 0, borderTop: "2px dashed #93a0b5", marginRight: 6 }} />
          Model estimate, back-calculated
        </span>
        <span>
          <i style={{ display: "inline-block", width: 18, height: 0, borderTop: "2px solid #c8f542", marginRight: 6 }} />
          Live trading price
        </span>
        <span>
          <i style={{ display: "inline-block", width: 8, height: 8, borderRadius: 99, background: "#f0c14a", marginRight: 6 }} />
          Transfer fee
        </span>
      </div>
      {backfillStatus && backfillStatus !== "complete" && (
        <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45 }}>
          Full career backfill is still in progress for this player. Gaps are seasons without stored stats.
        </p>
      )}
    </div>
  );
}

function ChartSvg({
  estimates,
  live,
  transfers,
  start,
  end,
  min,
  max,
}: {
  estimates: CareerChartPoint[];
  live: CareerChartPoint[];
  transfers: CareerTransferMarker[];
  start: string;
  end: string;
  min: number;
  max: number;
}) {
  const width = 640;
  const height = 240;
  const padX = 8;
  const padTop = 16;
  const padBot = 28;
  const span = max - min || 1;
  const t0 = Date.parse(`${start}T00:00:00Z`);
  const t1 = Date.parse(`${end}T00:00:00Z`);
  const tSpan = Math.max(1, t1 - t0);

  const xy = (date: string, value: number) => {
    const t = Date.parse(`${date}T00:00:00Z`);
    const x = padX + ((t - t0) / tSpan) * (width - padX * 2);
    const y = height - padBot - ((value - min) / span) * (height - padTop - padBot);
    return { x, y };
  };

  const line = (points: CareerChartPoint[]) =>
    points
      .map((point) => {
        const { x, y } = xy(point.date, point.value);
        return `${x},${y}`;
      })
      .join(" ");

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="240" role="img" aria-label="Career value chart">
        {estimates.slice(1).map((point, index) => {
          const prev = estimates[index]!;
          const consecutive =
            prev.season != null && point.season != null
              ? point.season === prev.season + 1
              : true;
          if (!consecutive) return null;
          const a = xy(prev.date, prev.value);
          const b = xy(point.date, point.value);
          return (
            <line
              key={`seg-${prev.date}-${point.date}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#93a0b5"
              strokeWidth="2.5"
              strokeDasharray="6 5"
            />
          );
        })}
        {estimates.map((point) => {
          const { x, y } = xy(point.date, point.value);
          return <circle key={`e-${point.date}`} cx={x} cy={y} r="3" fill="#93a0b5" />;
        })}
        {live.length >= 2 && (
          <polyline
            fill="none"
            stroke="#c8f542"
            strokeWidth="3"
            strokeLinejoin="round"
            points={line(live)}
          />
        )}
        {live.length === 1 && (
          <circle cx={xy(live[0]!.date, live[0]!.value).x} cy={xy(live[0]!.date, live[0]!.value).y} r="3.5" fill="#c8f542" />
        )}
        {transfers.map((marker) => {
          if (marker.feeMillions == null) return null;
          const { x, y } = xy(marker.date, marker.feeMillions);
          return (
            <g key={`t-${marker.date}-${marker.toTeam ?? ""}`}>
              <circle cx={x} cy={y} r="5" fill="#f0c14a" stroke="#07080b" strokeWidth="1.5" />
            </g>
          );
        })}
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", color: "var(--muted)", fontSize: 12 }}>
        <span>{start}</span>
        <span>{end}</span>
      </div>
      {transfers.length > 0 && (
        <ul className="muted" style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12, lineHeight: 1.5 }}>
          {transfers
            .slice(-8)
            .map((marker) => (
              <li key={`${marker.date}-${marker.toTeam}`}>
                {marker.date}: {marker.fromTeam ?? "Unknown"} → {marker.toTeam ?? "Unknown"}
                {marker.feeMillions != null
                  ? " · fee " + formatPlayMoney(marker.feeMillions) + (marker.feeText ? " (" + marker.feeText + ")" : "")
                  : marker.feeText
                    ? " · " + marker.feeText
                    : ""}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
