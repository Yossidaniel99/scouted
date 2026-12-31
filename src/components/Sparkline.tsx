"use client";

import { useState } from "react";
import { formatPlayMoney } from "@/lib/format";

export function Sparkline({
  values,
  width = 88,
  height = 32,
  changePct,
}: {
  values: number[];
  width?: number;
  height?: number;
  changePct?: number;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * width;
    const y = height - ((value - min) / span) * (height - 4) - 2;
    return `${x},${y}`;
  });
  const tone =
    changePct == null
      ? values[values.length - 1]! >= values[0]!
        ? "up"
        : "down"
      : changePct > 0
        ? "up"
        : changePct < 0
          ? "down"
          : "flat";
  const stroke = tone === "up" ? "var(--up)" : tone === "down" ? "var(--down)" : "var(--muted)";
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={points.join(" ")}
      />
    </svg>
  );
}

export function PriceChart({
  values,
  labels,
  height = 220,
  origins,
  reconstructionUntil,
  dates,
  valueKind = "number",
}: {
  values: number[];
  labels: string[];
  height?: number;
  origins?: Array<string | null>;
  reconstructionUntil?: string | null;
  dates?: string[];
  valueKind?: "number" | "play";
}) {
  const width = 640;
  const [active, setActive] = useState<number | null>(null);
  const [tooltipLeft, setTooltipLeft] = useState(0);
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const padLeft = 64;
  const plotWidth = width - padLeft;
  const coords = values.map((value, index) => {
    const x = padLeft + (index / (values.length - 1)) * plotWidth;
    const y = height - 24 - ((value - min) / span) * (height - 48);
    return { x, y };
  });
  const line = coords.map((point) => `${point.x},${point.y}`).join(" ");
  const area = `${padLeft},${height} ${line} ${width},${height}`;
  const up = values[values.length - 1] >= values[0];
  const color = up ? "#3dd68c" : "#ff6b7a";
  let split = -1;
  if (origins && origins.length === values.length) {
    for (let i = 0; i < origins.length; i += 1) {
      if (origins[i] === "model_reconstruction") split = i;
    }
  }
  const reconLine =
    split >= 0 ? coords.slice(0, split + 1).map((point) => `${point.x},${point.y}`).join(" ") : "";
  const liveLine =
    split >= 0
      ? coords.slice(Math.max(0, split)).map((point) => `${point.x},${point.y}`).join(" ")
      : line;
  const shadeX = split >= 0 ? coords[split]!.x : 0;
  const pointDates = dates && dates.length === values.length ? dates : labels.length === values.length ? labels : [];
  const formatValue = (value: number) =>
    valueKind === "play" ? formatPlayMoney(value) : value.toFixed(2);

  // The SVG keeps its aspect ratio, so on wide screens the drawing is letterboxed.
  // Convert pointer positions through the actual screen transform.
  const selectPoint = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const matrix = svg.getScreenCTM();
    const x =
      matrix && matrix.a !== 0
        ? (clientX - matrix.e) / matrix.a
        : ((clientX - rect.left) / rect.width) * width;
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < coords.length; i += 1) {
      const dist = Math.abs(coords[i]!.x - x);
      if (dist < bestDist) {
        best = i;
        bestDist = dist;
      }
    }
    const pointX = coords[best]!.x;
    const screenX =
      matrix && matrix.a !== 0
        ? matrix.a * pointX + matrix.e
        : rect.left + (pointX / width) * rect.width;
    setActive(best);
    setTooltipLeft(((screenX - rect.left) / rect.width) * 100);
  };

  const activePoint = active != null ? coords[active] : null;
  const activeDate = active != null ? pointDates[active] ?? "" : "";
  const activeOrigin = active != null ? origins?.[active] ?? null : null;

  return (
    <div style={{ position: "relative" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label="Price history"
        style={{ touchAction: "pan-y", cursor: "crosshair" }}
        onPointerMove={(event) => {
          selectPoint(event.clientX, event.currentTarget);
        }}
        onPointerDown={(event) => {
          selectPoint(event.clientX, event.currentTarget);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setActive(null);
        }}
      >
        <title>
          {reconstructionUntil
            ? `Pre-launch, model reconstruction through ${reconstructionUntil}. Live prices after that.`
            : "Price history"}
        </title>
        <defs>
          <linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <text x="4" y="18" fill="var(--muted)" fontSize="15">
          {formatValue(max)}
        </text>
        <text x="4" y={height - 28} fill="var(--muted)" fontSize="15">
          {formatValue(min)}
        </text>
        {split >= 0 && (
          <rect x={padLeft} y="0" width={Math.max(0, shadeX - padLeft)} height={height} fill="rgba(147,160,181,0.10)" />
        )}
        <polygon points={area} fill="url(#chartFill)" />
        {split >= 0 && reconLine && (
          <polyline
            fill="none"
            stroke="#93a0b5"
            strokeWidth="2.5"
            strokeDasharray="6 5"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={reconLine}
          />
        )}
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={liveLine}
        />
        {activePoint && (
          <>
            <line
              x1={activePoint.x}
              x2={activePoint.x}
              y1="8"
              y2={height - 20}
              stroke="rgba(255,255,255,0.25)"
              strokeWidth="1"
            />
            <circle cx={activePoint.x} cy={activePoint.y} r="4" fill={color} stroke="#07080b" strokeWidth="1.5" />
          </>
        )}
      </svg>
      {active != null && activePoint && (
        <div
          style={{
            position: "absolute",
            left: `${tooltipLeft}%`,
            top: 8,
            transform: tooltipLeft < 25 ? "translateX(0)" : tooltipLeft > 75 ? "translateX(-100%)" : "translateX(-50%)",
            background: "rgba(7,8,11,0.92)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 8,
            padding: "6px 8px",
            fontSize: 12,
            pointerEvents: "none",
            whiteSpace: "nowrap",
            zIndex: 2,
          }}
        >
          <div>{activeDate || "Price"}</div>
          <div style={{ fontWeight: 700 }}>{formatValue(values[active]!)}</div>
          {activeOrigin === "model_reconstruction" && (
            <div className="muted">model reconstruction</div>
          )}
        </div>
      )}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          color: "var(--muted)",
          fontSize: 12,
        }}
      >
        <span>{labels[0]}</span>
        <span>{labels[labels.length - 1]}</span>
      </div>
    </div>
  );
}
