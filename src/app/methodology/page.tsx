import Link from "next/link";
import { MODEL_COEF, MODEL_META } from "@/lib/valuation";
import { INDEX_METHOD, readIndexSnapshot } from "@/lib/exchange-index";
import { formatPct } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function MethodologyPage() {
  const index = await readIndexSnapshot();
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
          solely from real football data from a licensed football data provider (no invented stats,
          no simulated random drift, and no peer-to-peer orderbook). Users trade
          play-money shares against the house at the current published price.
          One share is the player&apos;s full published price. You can buy or sell a
          fraction of a share, the same way a real brokerage fills a cash amount.
          The minimum order is €1,000. In-app buying and selling do <strong>not</strong> move
          player prices (no demand factor), preventing coordinated price manipulation.
        </p>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          <strong>Play-money euros:</strong> the ledger stores coins, and the app displays
          them as play-money euros where 1 coin = €1M of Exchange XI value. A share priced
          at 171.17 coins is shown as €171M. A new wallet starts at 10 coins, shown as
          €10M. Lists use 3 significant figures, including amounts under €1M such as €8.5K.
          Hover a price, or open the trade panel, to see the precise euro amount. These
          figures are Exchange XI play money, not official transfer fees or financial advice.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>2. Exchange XI Value (V) — Log-Linear Model</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Because player transfer values are heavily right-skewed, the model works in
          natural log space and converts back to the internal coin scale using Duan&apos;s smearing factor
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
          <li><strong>Multi-season baseline:</strong> minutes share, rating, and goals/assists per 90 used in V are a weighted blend of the current 2026 season (50%), 2025 (30%) and 2024 (20%). Missing seasons are dropped and the remaining weights are renormalized. Each season&apos;s minutes share uses that season&apos;s own team matches, so an injury or rotation in the current season does not erase earlier output. Daily movement still comes from current-season form (last 5 matches) and sourced news.</li>
          <li><strong>Age curve:</strong> version 1.2 is fitted on stats from the season before each transfer, and the fitted age curve declines from age 17 rather than peaking near 23.5. The v1.1 post-peak blend is therefore not applied: with a positive age-squared coefficient it would pull older players toward teenage values.</li>
          <li><strong>League strength:</strong> Premier League 1.15, La Liga 1.08, Serie A 1.02, Bundesliga 1.02, Ligue 1 0.92 stay at the published v1.2 coefficients. Primeira Liga, Championship, Eredivisie and Belgian Pro League start from the existing other-league prior of 0.85. After those squads and transfers from a licensed football data provider are synced in production, a calibration job fits each extra league&apos;s strength on fee-paying transfers whose last completed season before the transfer was in that league. The fit holds the v1.2 coefficients fixed, searches strength from 0.45 to 1.10, and shrinks toward 0.85 with weight n/(n+30). Production fits marked complete are Primeira Liga 0.761, Championship 0.775, Eredivisie 0.774 and Belgian Pro League 0.783. The fitted values are stored in Postgres and summarised at <code>/healthz?details=1</code>. Extra leagues stay hidden and unpriced until EXTRA_LEAGUES_ENABLED is turned on after that report is reviewed.</li>
          <li><strong>Club strength:</strong> 50% normalized league rank + 50% points-per-game from live standings. Split tables are flattened and re-ranked across every club in the league by points, then goal difference.</li>
          <li><strong>Shrinkage for low minutes:</strong> ratings shrink toward 6.75 (prior weight 360 min) and goals/assists per 90 shrink toward 0 (prior weight 450 min) so short cameos cannot produce extreme values.</li>
          <li><strong>Progression trend:</strong> compares last-5-match rating and minutes share against the player&apos;s season baseline (applied only with ≥ 3 recent played matches).</li>
          <li><strong>Sanity layer:</strong> teenagers (≤ 19) with under 35% minutes share are damped; values are bounded by league floors (€500K–€1.5M) and position ceilings (GK €95M, DF €130M, MF €185M, FW €210M), scaled by league (Ligue 1 ×0.85, Primeira Liga ×0.75, Championship ×0.72, Eredivisie ×0.70, Belgian Pro League ×0.68).</li>
        </ul>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>3. Calibration, Honest Error Metrics &amp; Known Limitations</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Coefficients were calibrated via Ridge regression on{" "}
          <strong>{MODEL_META.calibrationSample} real fee-paying transfers</strong>{" "}
          (latest fee ≥ €0.2M per player, 2022–2026, loans/free/unknown fees excluded) parsed from the licensed football data provider. Each fee is matched to the player&apos;s domestic top-5 stats from the
          last fully completed season before the transfer, plus the two seasons before that, blended 50/30/20.
          Using the last completed season avoids counting matches played after the transfer.
          Version 1.1 instead matched fees to 2026 stats.
          Extra-league strengths are not taken from Transfermarkt or UEFA coefficients. They are fitted in production from transfer fees supplied by a licensed football data provider, point-in-time, with no use of matches played after the transfer. Until that report exists, extra leagues keep the 0.85 prior and are not priced. The original 800-fee sample remains the published CV baseline (R² 0.495, MdAPE 52.6%). Top-5 prices stay on the v1.2 targets.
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
          Before/after, same reconstruction and 5-fold split (seed 42), rating coefficient fixed at +0.25:
          matching fees to 2026 stats (n=702) gave CV R² 0.214, RMSE 1.123 and MdAPE 58.7%.
          Point-in-time stats from the last completed season before the transfer (n=805) gave CV R² 0.483,
          RMSE 0.930 and MdAPE 50.6%. The 50/30/20 multi-season point-in-time features used by v1.2 (n=800)
          gave CV R² 0.495, RMSE 0.902 and MdAPE 52.6%. Multi-season improves R² and RMSE versus the single
          prior season, and is slightly worse on median absolute percentage error (52.6% vs 50.6%).
          On the 418 players present in both the 2026-stat and point-in-time samples, CV R² rose from 0.222 to 0.426
          and MdAPE fell from 54.5% to 49.2%. Samples differ because point-in-time matching recovers players
          who are no longer in the 2026 top-5 stats. The published v1.1 figures were CV R² 0.202 and MdAPE 60.1%
          on 701 fees. The transfer-fee target itself discounts older players, so matching historical fees is not
          a complete measure of current playing value.
        </p>
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
          <strong>Why error is higher than academic papers:</strong> published studies
          achieve 80–90% R² by using <em>remaining contract length</em> (unavailable in
          the licensed feed), <em>national-team caps</em> (not fetched in v1), multi-year
          minute histories, and/or fitting against Transfermarkt estimates. Historical
          transfer fees from 1–4 years ago also reflect a player&apos;s past club and role.
          We publish these numbers openly rather than overstating precision.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
                <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
          <strong>Age curve:</strong> the fitted curve falls from age 17 because transfer fees include resale value. A plateau from 23 to 27, with the post-27 decline kept, was tested on the same point-in-time sample. It lowered 5-fold CV R² from 0.494 to 0.416 and raised MdAPE from 50.3% to 55.2%, so v1.2 keeps the fitted age curve. Capping the teen premium at age 21 changed CV R² only to 0.483, and Yamal still reached the forward ceiling.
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
          <li><strong>Daily price &amp; ±6% cap:</strong> every player moves directly to T. The only exception is the ±6% daily limit. Before launch, a model-version change resets every price once to the new target, and the reset is recorded in price history. This is controlled by PRELAUNCH_RESET_ON_MODEL_CHANGE, which defaults to true until launch. After launch the flag is set to false: a new model is not applied as a one-day jump. The published target moves linearly from the price at the version change to the new model target over 10 days, and the daily ±6% cap still applies. The rollout is the same for every player.</li>
          <li><strong>Reset days are not market moves:</strong> a model reset rebaselines the published price. The reset day itself prints 0% daily change. Earlier published prices from a previous model stay in history, but they are not plotted on the current chart and they are not rescaled. The 10-day post-launch phase-in is different: those capped daily steps are real published prices, so they appear in the % change, sparkline, and chart.</li>
          <li><strong>Pre-launch history is a model reconstruction:</strong> live published prices start at launch. Before that, Exchange XI replays the current valuation model day by day over real stored match ratings, minutes, goals, assists, season stats, age, transfers, and standings available on each date. Missing inputs carry the previous stored value. Nothing is invented, and no random noise is added. The reconstructed series uses the same ±6% daily cap and is joined to the first live price; if the raw replay ends more than 6% away from the first live price, the whole reconstructed series is multiplied by one constant factor so its last day equals that live price. Every day is scaled equally, so the relative day-to-day moves driven by real match data stay the same and no slide or jump is added near the join. The factor is stored with each reconstructed point. These points are stored separately from live prices, drawn as a dashed pre-launch segment, and are not trades or market prices. Biggest risers and 7-day changes may use this reconstructed window. Daily % stays on live published prices.</li>
          <li><strong>Atomic updates:</strong> all player prices are computed together and published in a single database transaction at scheduled refreshes (~08:00 and ~20:00 Israel time, plus post-match).</li>
          <li><strong>Inactive players:</strong> players who leave the visible tradeable leagues become sell-only so existing holders can always exit. Extra leagues are synced in the background while EXTRA_LEAGUES_ENABLED is false, but they are not listed, priced, or buyable. Promotion and relegation are applied from current standings.</li>
        </ul>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>5. Collectible card</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Player cards use an original Exchange XI frame. The corner number labelled AVG is the player&apos;s
          recent average match rating. It shows a dash unless the player has at least 3 played matches
          among the last 5 and at least 180 minutes in those matches. Frame tiers follow Exchange XI Value:
          bronze under €15M, silver from €15M, gold from €40M, and icon from €100M.
          Stat tiles are minutes, goals, assists, and season rating.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Form rankings</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Top rated and the Recent Rating sort only include players with at least 3 played matches
          among their last 5, and at least 180 minutes across those matches. A high average from one
          or two cameos is not treated as recent form.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>6. Career value chart — model estimate, back-calculated</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Each player page stores a career series in Postgres. For every senior season with stored
          senior-season minutes, Exchange XI recomputes V with the current v1.3 formula using that
          season&apos;s stats, the same 50/30/20 multi-season baseline when earlier seasons exist, age on
          the season-end date, and historical standings when they have been fetched. Last-5 form and news
          are omitted for historical seasons because those match logs are not stored. Seasons with no
          minutes stay blank: the chart does not interpolate or invent values.
        </p>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Points dated before live trading are labelled <strong>model estimate, back-calculated</strong> and
          drawn as a dashed grey series. Live daily trading prices are a separate solid series. Published
          transfer fees, when the fee is a published number, appear as gold markers. Range buttons switch
          between 1M, 1Y, and Career.
        </p>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Historical stats are backfilled from the licensed football data provider under the same daily cap as the rest of the app.
          The job keeps 800 requests in reserve for the regular 08:00 / 20:00 refresh and post-match pulls,
          prioritises higher-priced and more-traded players, and resumes from stored progress. Pages read
          the stored series; they do not recompute career values on request.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>7. Exchange XI Index</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          The Exchange XI Index is a transparent equal-weight benchmark over the visible tradeable valued universe. Extra leagues stay out of the index until EXTRA_LEAGUES_ENABLED is turned on.
          It is not a trader and it is not investable. The first stored day is rebased to 100. Each later day
          multiplies the previous level by the average price relative of every valued player that has a stored
          price on both days:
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
        >{`I_0 = 100
I_t = I_{t-1} × mean(P_{i,t} / P_{i,t-1})
      for valued players i priced on both t-1 and t
Method: ${INDEX_METHOD}`}</pre>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Current level {index.level.toFixed(2)}
          {index.rebaseDate ? ` · rebased on ${index.rebaseDate}` : ""}
          {` · ${formatPct(index.returnPct)} since rebase`}. Daily closes are stored in Postgres from
          published prices. In-app trades, including labeled bot trades, do not enter the formula.
        </p>
      </section>

      <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>8. Labeled bot traders</strong>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          About 300 computer-controlled rivals trade play money so the board is competitive from day one.
          Every bot is marked BOT. They are not people, they are excluded from human user counts, and they
          cannot sign in. Each bot starts with 10 coins (€10M) and trades only after that, at the
          same published prices and fractional share limits as humans. Strategies differ (wonderkid hunter, blue-chip,
          momentum, contrarian, value, league specialist, form chaser) with randomized parameters. Bot trades
          do not move prices and do not count toward traded volume. Each bot trades 1–2 times per Asia/Jerusalem day. While EXTRA_LEAGUES_ENABLED is false, bots trade only the visible top 5 leagues. After the flag is turned on, bots trade the 9 visible leagues: the top 5 plus Portugal, Netherlands, Belgium and the English Championship. Set BOTS_ENABLED=false to disable them.
        </p>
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
