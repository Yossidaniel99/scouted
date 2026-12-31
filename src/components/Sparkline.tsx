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
}: {
  values: number[];
  labels: string[];
  height?: number;
  origins?: Array<string | null>;
  reconstructionUntil?: string | null;
}) {
  const width = 640;
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((value, index) => {
    const x = (index / (values.length - 1)) * width;
    const y = height - 24 - ((value - min) / span) * (height - 48);
    return { x, y };
  });
  const line = coords.map((point) => `${point.x},${point.y}`).join(" ");
  const area = `0,${height} ${line} ${width},${height}`;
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
  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label="Price history"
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
        {split >= 0 && (
          <rect x="0" y="0" width={shadeX} height={height} fill="rgba(147,160,181,0.10)" />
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
      </svg>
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
