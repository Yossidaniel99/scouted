import Link from "next/link";
import { CURRENT_PERFORMANCE, MODEL_COEF, MODEL_META } from "@/lib/valuation";

export const dynamic = "force-dynamic";

export default function MethodologyPage() {
  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <Link href="/market" className="muted" style={{ fontSize: 13 }}>
        ← Back to Market
      </Link>

      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Valuation Methodology</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          Exchange XI {MODEL_META.version} · calibrated {MODEL_META.calibrationDate} ·
          play-money game priced transparently against the house.
        </p>
      </div>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>1. How pricing &amp; trading work</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Every player has a public <strong>Exchange XI Value (V)</strong> computed
          solely from real football data sourced from API-Football (no invented stats,
          no simulated random drift, and no peer-to-peer orderbook). Users trade
          play-money shares against the house at the current published price.
          In-app buying and selling do <strong>not</strong> move player prices (no
          demand factor), preventing coordinated price manipulation.
        </p>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          <strong>Coin scale:</strong> 1 coin ≈ €1M-equivalent in our calibrated transfer
          model. Prices are play-money model estimates, never official transfer fees or
          financial advice.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>2. Exchange XI Value (V) — Log-Linear Model</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Because player transfer values are heavily right-skewed, the model works in
          natural log space and converts back to coins using Duan&apos;s smearing factor
          ({MODEL_META.duanSmearing}×):
        </p>
        <pre
          style={{
            margin: 0,
            padding: 12,
            borderRadius: 10,
            background: "rgba(255,255,255,0.04)",
            overflowX: "auto",
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >{`ln(V_raw) = ${MODEL_COEF.intercept}
          + (${MODEL_COEF.ageDev}) * ageDev + (${MODEL_COEF.ageDev2}) * ageDev² + (${MODEL_COEF.ageOver29}) * max(0, age - 29)/5
          + posOffset[GK: ${MODEL_COEF.pos_GK}, DF: ${MODEL_COEF.pos_DF}, MF: 0, FW: +${MODEL_COEF.pos_FW}]
          + ${MODEL_COEF.leagueStrengthDev} * (leagueStrength - 1.0)
          + ${MODEL_COEF.clubStrength} * clubStrength
          + ${MODEL_COEF.logWeightedMin} * ln(1 + minutesShare * leagueStrength * 10)
          + ${MODEL_COEF.ratingDev} * (shrunkRating - 6.8)
          + ${MODEL_COEF.posProd} * posAdjProduction
          + ${MODEL_COEF.progression} * progressionTrend
          + currentPerformanceAdjustment

V = clamp(exp(ln(V_raw)) * ${MODEL_META.duanSmearing} * teenDamp, leagueFloor, posCeiling)`}</pre>
        <ul className="muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>
          <li><strong>Age curve and current performance:</strong> transfer fees include future resale value, so the fitted age curve falls steeply after its peak (about 23.5). For older players, the model blends that estimate in log space with the same model evaluated at peak age. The current-performance weight ranges from {CURRENT_PERFORMANCE.minWeight * 100}% to {CURRENT_PERFORMANCE.maxWeight * 100}% according to demonstrated output: the larger of (shrunk rating − 6.75) / 0.50 and position-adjusted production / 0.70, bounded between 0 and 1. Both inputs are shrunk for low minutes. Players at or below peak age are unchanged.</li>
          <li><strong>League strength:</strong> Premier League 1.15, La Liga 1.08, Serie A 1.02, Bundesliga 1.02, Ligue 1 0.92; other leagues 0.85.</li>
          <li><strong>Club strength:</strong> 50% normalized league rank + 50% points-per-game from live 2026 standings.</li>
          <li><strong>Shrinkage for low minutes:</strong> ratings shrink toward 6.75 (prior weight 360 min) and goals/assists per 90 shrink toward 0 (prior weight 450 min) so short cameos cannot produce extreme values.</li>
          <li><strong>Progression trend:</strong> compares last-5-match rating and minutes share against the player&apos;s season baseline (applied only with ≥ 3 recent played matches).</li>
          <li><strong>Sanity layer:</strong> teenagers (≤ 19) with under 35% minutes share are damped; values are bounded by league floors (0.8–1.5 coins) and position ceilings (GK 95, DF 130, MF 185, FW 210; ×0.85 in Ligue 1).</li>
        </ul>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>3. Calibration, Honest Error Metrics &amp; Known Limitations</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Coefficients were calibrated via Ridge regression on{" "}
          <strong>{MODEL_META.calibrationSample} real fee-paying transfers</strong>{" "}
          (2022–2026, loans/free/unknown fees excluded) parsed from API-Football{" "}
          <code>/transfers</code> across Europe&apos;s top 5 leagues ({MODEL_META.coveragePct}%
          coverage of {MODEL_META.calibrationUniverse.toLocaleString()} players with 2026 stats).
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: 10,
          }}
        >
          <MetricTile label="Calibration sample" value={`${MODEL_META.calibrationSample} fees`} />
          <MetricTile label="5-fold CV R² (log)" value={MODEL_META.cvR2Log.toFixed(3)} />
          <MetricTile label="5-fold CV MdAPE" value={`${MODEL_META.cvMdapePct}%`} />
          <MetricTile label={MODEL_META.version + " Constrained R² (log)"} value={MODEL_META.publishedR2Log.toFixed(3)} />
          <MetricTile label={MODEL_META.version + " Constrained MdAPE"} value={`${MODEL_META.publishedMdapePct}%`} />
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
          Version 1.1 validation used 701 reconstructed fee-paying transfers (fees ≥ €0.2M),
          using age at transfer and excluding recent-match progression. On the same sample,
          v1.0 had 5-fold CV R² 0.204 and MdAPE 60.4%; its published coefficients had
          in-sample R² 0.224 and MdAPE 60.0%. The transfer-fee target itself discounts older
          players, so matching historical fees is not a complete measure of current playing value.
        </p>
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
          <strong>Why error is higher than academic papers:</strong> published studies
          achieve 80–90% R² by using <em>remaining contract length</em> (unavailable in
          API-Football), <em>national-team caps</em> (not fetched in v1), multi-year
          minute histories, and/or fitting against Transfermarkt estimates. Historical
          transfer fees from 1–4 years ago also reflect a player&apos;s past club and role.
          We publish these numbers openly rather than overstating precision.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>4. Daily Target, Price Updates &amp; Anti-Front-Running</strong>
        <pre
          style={{
            margin: 0,
            padding: 12,
            borderRadius: 10,
            background: "rgba(255,255,255,0.04)",
            overflowX: "auto",
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >{`Target:      T   = V × P(form) × N(news)
Daily price: P_t = clamp(T, P_{t-1} × 0.94, P_{t-1} × 1.06)`}</pre>
        <ul className="muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>
          <li><strong>P(form) (±10% cap):</strong> position-aware multiplier from the player&apos;s last 5 played matches (average rating vs 6.8, goals/90, assists/90, minutes share vs 0.70, and cards).</li>
          <li><strong>N(news) (±6% cap):</strong> sourced headlines only (BBC Sport, The Guardian, ESPN RSS with source, date, and link), decaying with a 3-day half-life. If no strict match exists, N = 1.00.</li>
          <li><strong>Daily price &amp; ±6% cap:</strong> every player moves directly to T. The only exception is the ±6% daily limit. With model v1.1, all previously valued players received a single reset to their model target, recorded in price history with the before and after prices.</li>
          <li><strong>Atomic updates:</strong> all player prices are computed together and published in a single database transaction at scheduled refreshes (~08:00 and ~20:00 Israel time, plus post-match).</li>
          <li><strong>Inactive players:</strong> players who leave Europe&apos;s top 5 leagues become sell-only so existing holders can always exit.</li>
        </ul>
      </section>
    </div>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        padding: "10px 12px",
        borderRadius: 10,
        background: "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.06)",
      }}
    >
      <div className="muted" style={{ fontSize: 11 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 800, marginTop: 2 }}>{value}</div>
    </div>
  );
}
