# token-launch-radar-v6

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Andri172/token-launch-radar-v6/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Andri172/token-launch-radar-v6/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Token Radar v6: 198 pre-token protocols ranked by fitted value ×
tested odds (AUC 0.849, WF ×1.58), 758 accounted, costed farm plans.**

A token-launch radar for the make.fun Token Radar competition
(`token-radar-01`), built fresh for v6 with clarity over density: a
light, spacious board that reads at a glance. It accounts for every one
of the sealed snapshot's 758 protocols exactly once and ranks the 198
pre-token protocols by an implied value whose every input is a snapshot
figure.

## Accounting

| Bucket | Count | Rule |
| --- | ---: | --- |
| Ranked pre-token | 198 | records no token, not a wrapped/staked/bridged/versioned product (15 own-chain rows tagged) |
| Already-token | 416 | a token is recorded — separated out, never ranked |
| Set aside | 144 | 133 copy products (wrapped/staked/bridge/CEX/exchange) + 11 versioned relistings, each with its reason |
| **Total** | **758** | each protocol in exactly one bucket |

All 40 watchlist slugs are inside the 198 ranked rows (40/40).

## Value model — every term held-out tested

```
implied value = value-if-launched × peer token odds
```

- **Value if launched** is a Huber-robust log-log size curve (market cap
  on TVL) fitted to 61 live-token peers whose recorded cap clears $5M
  (31 dead caps excluded, counted). Three specs compete — TVL only;
  + age/chains; + shrunk category offsets — and the kept spec
  (`log TVL + age + chains`) wins on **two held-out tests**: stratified
  5-fold CV (median error ×2.31) and a walk-forward test, fit the older
  half by listing date and judge the newer (×1.58), with the 10–90% band
  covering 75% held-out. The naive median mcap/TVL ratio scores CV
  ×3.37; refitting including dead caps, ×2.76 (sensitivity, not used).
- **Peer token odds** are an L2 logistic regression for "records a
  token" over all 758 protocols (λ chosen out-of-fold by Brier). The
  strongest evidence is the **family footprint**: sibling listings
  sharing a brand stem, slug stem, or rarest name word, and whether
  they record a token. Held-out 5-fold: **AUC 0.849, Brier 0.157**
  (base-rate Brier 0.248); peers-only AUC 0.867 / Brier 0.146. Removing
  the family terms drops held-out AUC to 0.803 and worsens Brier to
  0.180 — that is why they stay. Every rate feature is built from
  training rows only, so a held-out fold never leaks into its own odds.
  Cross-sectional odds, honestly labelled — not a launch-date forecast.
- **Uncertainty is printed**: 200 bootstrap refits of the value model
  (odds jittered on the logit scale) give each row a 10–90% rank range;
  the 10–90% residual band (×0.36–×5.91) gives its value range. Detail
  views show the value decomposition, the peer scatter against the
  61-protocol training cohort, spec table, odds weights with Fisher
  standard errors, and calibration.

No hardcoded protocol names anywhere in the model; names enter only
through generic features (brand stems, shared words, length, version
tail).

## Farm plans — costed, pro-rata, T-bill hurdle

Every ranked row gets a costed plan, not a slogan: category-specific
steps with gas and transaction count per step, the cheapest chain it
runs on (stated per-transaction gas), a capital tier ($500–$5,000 by
TVL), minutes of attention, carry at a 4.3% T-bill APR, and a pro-rata
expected share — 5% of implied value split over participating capital
assumed at 2% of TVL. Verdicts compare the expected share with the
all-in cost (gas + carry + time at $12/hour): **98 FARM / 66 WATCH /
34 SKIP**, each row showing net $/hour against the $12/hour hurdle.

## Dashboard

Light and readable: one integrity line, four evidence cards, then the
ranked table — eight columns, generous row height. Sortable by every
column; filter by search, category, chain, verdict, or watchlist-only;
click any row for its detail view. Views are hash-addressable, e.g.
`#detail=polymarket-international` or `#chain=Base&verdict=F&sort=net`.
The whole dashboard source (HTML + CSS + JS + generated `data.js`) fits
inside the 65,536-byte dossier cap with nothing truncated, and
references no network address.

## Run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

In the grader it reads `/input/snapshot.json` and writes `/output/`
(`board.json`, `dashboard/` including generated `data.js`,
`screenshots/`, `dossier.json` via `vendor/makefun-board.ts`). Node
standard library only; deterministic — the same snapshot produces
byte-identical output, and the program refuses to write a board that
fails its own gate checks (watchlist 40/40, accounting sum, ranks
1..198, monotone values, farm-step shape).

Implied value is this radar's own claim, not a price prediction and not
a promise that any token launches. "Records no token" is DefiLlama's
record, not proof none exists.
