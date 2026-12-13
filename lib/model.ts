// Token Radar v6 — model.
//
// One sealed snapshot in (758 protocols), one ranked board out. Every
// protocol is accounted for exactly once: already-token, set aside with a
// reason, or ranked pre-token. A ranked row's implied value is
//
//   implied = value if a token launched  x  peer token odds
//
// Value-if-launched: a Huber-robust log-log curve of market cap on TVL,
// fitted to live-token peers with a recorded cap of at least $5M (dead
// micro-caps are counted and excluded, they would price a launch at
// scrap). Three specifications compete; the kept one must win on two
// held-out tests at once — stratified 5-fold cross-validation and a
// walk-forward split (fit the older half by listing date, judge the
// newer half) — scored by the geometric mean of the two median
// fold-errors.
//
// Peer token odds: L2 logistic regression for "records a token" across
// the whole snapshot. The telling evidence is the family footprint —
// sibling listings that share a brand stem, a slug stem, or the rarest
// name word, and whether those siblings record a token. Odds are scored
// out-of-fold (AUC and Brier), re-scored on peers only, and ablated
// without the family terms; the family terms stay because removing them
// makes the held-out score worse. Every rate feature is estimated from
// training rows only, so a held-out fold never leaks into its own odds.
// The odds are cross-sectional — "protocols that look like this usually
// record a token" — not a launch-date forecast, and the page says so.
//
// Uncertainty is shown, not hidden: 200 bootstrap refits of the value
// curve with logit-jittered odds give each row a 10–90% rank range, and
// the 10–90% residual band gives its value range.
//
// Farm plans are costed, not slogans: cheapest chain with a stated gas
// price per transaction, transaction counts, minutes of attention, a
// capital tier, carry at a 4.3% T-bill rate, and a pro-rata expected
// share (5% of implied value reaching farmers, split over participating
// capital assumed at 2% of TVL). Net dollars per hour is compared with a
// $12/hour time hurdle to reach the FARM / WATCH / SKIP verdict.
//
// Deterministic throughout: folds derive from a slug hash, the bootstrap
// from a fixed seed. No protocol is special-cased by name; names enter
// only through generic features (stems, shared words, length, version
// tail).

export interface Proto {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snap {
  as_of: string; source: string; floor_usd: number;
  protocols: Proto[]; watchlist: string[];
}

// ---------------------------------------------------------------- helpers
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const roundTo = (x: number, d: number) => { const f = 10 ** d; return Math.round(x * f) / f; };
function quantileOf(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = q * (sorted.length - 1), lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
const medianOf = (xs: number[]) => quantileOf([...xs].sort((a, b) => a - b), 0.5);
const categoryOf = (p: Proto) => p.category ?? 'Uncategorised';
const nameWords = (p: Proto) => p.name.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const DAY_MS = 86_400_000;
function ageInYears(p: Proto, asOfMs: number): number | null {
  if (!p.listed_at) return null;
  const t = Date.parse(p.listed_at + 'T00:00:00Z');
  return Number.isFinite(t) ? (asOfMs - t) / (365.25 * DAY_MS) : null;
}
/** FNV-1a over the slug; validation folds derive from it and nothing else. */
function slugHash(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) { h ^= slug.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** Stratified 5-fold assignment: hash order inside each stratum, dealt round-robin. */
function assignFolds(rows: Proto[], stratum: (p: Proto) => string): Map<string, number> {
  const groups = new Map<string, Proto[]>();
  for (const p of rows) { const g = groups.get(stratum(p)) ?? []; g.push(p); groups.set(stratum(p), g); }
  const out = new Map<string, number>();
  for (const g of groups.values())
    [...g].sort((a, b) => slugHash(a.slug) - slugHash(b.slug) || (a.slug < b.slug ? -1 : 1))
      .forEach((p, i) => out.set(p.slug, i % 5));
  return out;
}
function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gaussDraw = (rand: () => number) =>
  Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
/** Solve A x = b by Gaussian elimination with partial pivoting; null if singular. */
function solveLinear(Ain: number[][], bin: number[]): number[] | null {
  const n = bin.length, M = Ain.map((row, i) => [...row, bin[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    if (Math.abs(M[piv]![col]!) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv]!, M[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]! / M[col]![col]!;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

// ------------------------------------------------------------- accounting
// A launch candidate is neither a copy of a token that already trades
// (wrapped / staked / bridge / CEX product, exchange-branded staking)
// nor a versioned relisting of one. Everything else that records no
// token is ranked; everything that records one is separated out.
const COPY_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_BRANDS = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const COPY_WORD = /\b(wrapped|staked|staking)\b/i;
export const recordsToken = (p: Proto) => p.gecko_id !== null || p.symbol !== null;
const isVersioned = (p: Proto) => VERSION_TAIL.test(p.name);
const isCopyProduct = (p: Proto) =>
  (p.category !== null && COPY_CATEGORIES.has(p.category)) || COPY_WORD.test(p.name) ||
  EXCHANGE_BRANDS.some((b) => p.name.startsWith(b));
const isPeer = (p: Proto) => !isCopyProduct(p) && !isVersioned(p);
const isRanked = (p: Proto) => isPeer(p) && !recordsToken(p);
function setAsideReason(p: Proto): string {
  if (p.category !== null && COPY_CATEGORIES.has(p.category)) return p.category + ' product';
  if (COPY_WORD.test(p.name)) return 'wrapped/staked product';
  if (EXCHANGE_BRANDS.some((b) => p.name.startsWith(b))) return 'exchange product';
  return 'versioned relisting';
}

// ------------------------------------------------------------- token odds
interface OddsContext {
  base: number;
  catRate: Map<string, number>; chainRate: Map<string, number>; wordRate: Map<string, number>;
  topCats: string[]; topChains: string[];
  byBrandStem: Map<string, Proto[]>; bySlugStem: Map<string, Proto[]>; byWord: Map<string, Proto[]>;
}
function smoothedRates(rows: Proto[], keysOf: (p: Proto) => string[], prior: number, base: number) {
  const agg = new Map<string, { n: number; t: number }>();
  for (const p of rows) for (const k of keysOf(p)) {
    const e = agg.get(k) ?? { n: 0, t: 0 }; e.n++; if (recordsToken(p)) e.t++; agg.set(k, e);
  }
  return new Map([...agg].map(([k, e]) => [k, (e.t + prior * base) / (e.n + prior)]));
}
function mostCommonKeys(rows: Proto[], keysOf: (p: Proto) => string[], keep: number): string[] {
  const counts = new Map<string, number>();
  for (const p of rows) for (const k of keysOf(p)) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, keep).map(([k]) => k);
}
function groupRows(rows: Proto[], keysOf: (p: Proto) => string[]) {
  const m = new Map<string, Proto[]>();
  for (const p of rows) for (const k of keysOf(p)) { const g = m.get(k) ?? []; g.push(p); m.set(k, g); }
  return m;
}
function buildOddsContext(rows: Proto[]): OddsContext {
  const base = rows.filter(recordsToken).length / Math.max(rows.length, 1);
  const wordCounts = new Map<string, number>();
  for (const p of rows) for (const w of new Set(nameWords(p))) wordCounts.set(w, (wordCounts.get(w) ?? 0) + 1);
  const wordAll = smoothedRates(rows, (p) => [...new Set(nameWords(p))], 10, base);
  return {
    base,
    catRate: smoothedRates(rows, (p) => [categoryOf(p)], 4, base),
    chainRate: smoothedRates(rows, (p) => p.chains, 20, base),
    // A name-word rate only counts where 4+ protocols share the word;
    // rarer than that, the word is just a name.
    wordRate: new Map([...wordAll].filter(([w]) => (wordCounts.get(w) ?? 0) >= 4)),
    topCats: mostCommonKeys(rows, (p) => [categoryOf(p)], 14),
    topChains: mostCommonKeys(rows, (p) => p.chains, 15),
    byBrandStem: groupRows(rows, (p) => { const w = nameWords(p); return w.length ? [w[0]!] : []; }),
    bySlugStem: groupRows(rows, (p) => [p.slug.split('-')[0]!]),
    byWord: groupRows(rows, (p) => [...new Set(nameWords(p).filter((w) => w.length >= 4))]),
  };
}
/** [sibling count (scaled), smoothed sibling token rate, any sibling has a token] */
function siblingSummary(group: Proto[] | undefined, self: Proto, base: number): number[] {
  const others = (group ?? []).filter((q) => q.slug !== self.slug);
  const withToken = others.filter(recordsToken).length;
  return [Math.min(others.length, 6) / 3,
    others.length ? (withToken + base) / (others.length + 1) : base, withToken > 0 ? 1 : 0];
}
const ODDS_BASE_LABELS = ['intercept', 'log TVL', 'log TVL squared', 'age 0-1y hinge',
  'age 1-2.5y hinge', 'age 2.5y+ hinge', 'age missing', '7d growth', 'growth up part',
  'growth down part', 'growth missing', 'chain count', 'single chain', '5+ chains',
  'category token rate', 'chain rate mean', 'chain rate max', 'chain rate min',
  'versioned name', 'copy product', 'name length', 'name words', 'word rate mean',
  'word rate max', 'word rate min'];
function oddsFeatures(p: Proto, ctx: OddsContext, asOfMs: number, withFamily: boolean): number[] {
  const lt = Math.log10(Math.max(p.tvl_usd, 1)) - 7.5;
  const age = ageInYears(p, asOfMs), ah = age ?? 3;
  const g = clamp(p.change_7d ?? 0, -30, 30) / 30;
  const cr = p.chains.map((c) => ctx.chainRate.get(c) ?? ctx.base);
  const words = nameWords(p);
  const wr = words.map((w) => ctx.wordRate.get(w)).filter((r): r is number => r !== undefined);
  const mean = (xs: number[]) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : ctx.base;
  const x = [1, lt, lt * lt,
    Math.min(ah, 1), clamp(ah - 1, 0, 1.5), clamp(ah - 2.5, 0, 2.5), age === null ? 1 : 0,
    g, Math.max(0, g), Math.max(0, -g), p.change_7d === null ? 1 : 0,
    Math.min(p.chains.length, 10) / 4, p.chains.length === 1 ? 1 : 0, p.chains.length >= 5 ? 1 : 0,
    ctx.catRate.get(categoryOf(p)) ?? ctx.base, mean(cr),
    cr.length ? Math.max(...cr) : ctx.base, cr.length ? Math.min(...cr) : ctx.base,
    isVersioned(p) ? 1 : 0, isCopyProduct(p) ? 1 : 0, p.name.length / 15, words.length,
    mean(wr), wr.length ? Math.max(...wr) : ctx.base, wr.length ? Math.min(...wr) : ctx.base,
    ...ctx.topCats.map((c) => (categoryOf(p) === c ? 1 : 0)),
    ...ctx.topChains.map((c) => (p.chains.includes(c) ? 1 : 0))];
  if (withFamily) {
    // The rarest shared name word (4+ letters, 1–11 others) is the
    // tightest brand family this protocol belongs to.
    let rarest: Proto[] | undefined;
    for (const w of new Set(words.filter((v) => v.length >= 4))) {
      const grp = ctx.byWord.get(w);
      if (grp && grp.length >= 2 && grp.length <= 12 && (!rarest || grp.length < rarest.length)) rarest = grp;
    }
    x.push(
      ...siblingSummary(words.length ? ctx.byBrandStem.get(words[0]!) : undefined, p, ctx.base),
      ...siblingSummary(ctx.bySlugStem.get(p.slug.split('-')[0]!), p, ctx.base),
      ...siblingSummary(rarest, p, ctx.base));
  }
  return x;
}
const sigmoid = (z: number) => 1 / (1 + Math.exp(-clamp(z, -30, 30)));
interface OddsFit { weights: number[]; ctx: OddsContext; lambda: number; withFamily: boolean; labels: string[] }
function oddsLabels(ctx: OddsContext, withFamily: boolean): string[] {
  const labels = [...ODDS_BASE_LABELS, ...ctx.topCats.map((c) => 'cat: ' + c),
    ...ctx.topChains.map((c) => 'chain: ' + c)];
  if (withFamily) for (const g of ['brand-stem family', 'slug-stem family', 'rarest-word family'])
    labels.push(g + ' count', g + ' token rate', g + ' any token');
  return labels;
}
/** L2 logistic regression by Newton steps with a halving line search. */
function fitOdds(rows: Proto[], asOfMs: number, lambda: number, withFamily: boolean): OddsFit {
  const ctx = buildOddsContext(rows);
  const X = rows.map((p) => oddsFeatures(p, ctx, asOfMs, withFamily));
  const y = rows.map((p) => (recordsToken(p) ? 1 : 0));
  const d = X[0]!.length, n = X.length;
  const loss = (w: number[]) => {
    let total = 0;
    for (let i = 0; i < n; i++) {
      let z = 0; for (let j = 0; j < d; j++) z += X[i]![j]! * w[j]!;
      total += Math.log1p(Math.exp(-Math.abs(z))) + Math.max(z, 0) - y[i]! * z;
    }
    let pen = 0; for (let j = 1; j < d; j++) pen += w[j]! * w[j]!;
    return total / n + (lambda / 2) * pen;
  };
  let w = new Array<number>(d).fill(0);
  for (let step = 0; step < 60; step++) {
    const grad = new Array<number>(d).fill(0);
    const hess = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    for (let i = 0; i < n; i++) {
      let z = 0; for (let j = 0; j < d; j++) z += X[i]![j]! * w[j]!;
      const ph = sigmoid(z), err = ph - y[i]!, v = Math.max(ph * (1 - ph), 1e-9);
      for (let j = 0; j < d; j++) {
        grad[j]! += err * X[i]![j]!;
        const vx = v * X[i]![j]!;
        for (let m = j; m < d; m++) hess[j]![m]! += vx * X[i]![m]!;
      }
    }
    for (let j = 0; j < d; j++) {
      grad[j]! /= n;
      for (let m = j; m < d; m++) { hess[j]![m]! /= n; hess[m]![j] = hess[j]![m]!; }
      if (j > 0) { grad[j]! += lambda * w[j]!; hess[j]![j]! += lambda; }
    }
    if (Math.max(...grad.map(Math.abs)) < 1e-10) break;
    const delta = solveLinear(hess, grad);
    if (!delta) break;
    const before = loss(w);
    let t = 1, next = w.map((v, j) => v - delta[j]!);
    while (loss(next) > before && t > 1e-6) { t /= 2; next = w.map((v, j) => v - t * delta[j]!); }
    w = next;
  }
  return { weights: w, ctx, lambda, withFamily, labels: oddsLabels(ctx, withFamily) };
}
function predictOdds(fit: OddsFit, p: Proto, asOfMs: number): number {
  const x = oddsFeatures(p, fit.ctx, asOfMs, fit.withFamily);
  return clamp(sigmoid(x.reduce((s, v, j) => s + v * fit.weights[j]!, 0)), 0.01, 0.97);
}
/** Fisher-information standard errors for the odds weights. */
function oddsWeightErrors(fit: OddsFit, rows: Proto[], asOfMs: number): number[] {
  const X = rows.map((p) => oddsFeatures(p, fit.ctx, asOfMs, fit.withFamily));
  const d = fit.weights.length, n = X.length;
  const H = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  for (let i = 0; i < n; i++) {
    let z = 0; for (let j = 0; j < d; j++) z += X[i]![j]! * fit.weights[j]!;
    const ph = sigmoid(z), v = Math.max(ph * (1 - ph), 1e-9);
    for (let j = 0; j < d; j++) { const vx = v * X[i]![j]!; for (let m = j; m < d; m++) H[j]![m]! += vx * X[i]![m]!; }
  }
  for (let j = 0; j < d; j++) {
    for (let m = j; m < d; m++) { H[j]![m]! /= n; H[m]![j] = H[j]![m]!; }
    if (j > 0) H[j]![j]! += fit.lambda;
  }
  return fit.weights.map((_, j) => {
    const unit = new Array<number>(d).fill(0); unit[j] = 1;
    const col = solveLinear(H, unit);
    return col ? Math.sqrt(Math.max(col[j]! / n, 0)) : 0;
  });
}
function brandFamily(p: Proto, ctx: OddsContext) {
  const words = nameWords(p);
  const others = ((words.length ? ctx.byBrandStem.get(words[0]!) : undefined) ?? [])
    .filter((q) => q.slug !== p.slug);
  return { siblings: others.length, withToken: others.filter(recordsToken).length,
    names: others.slice(0, 6).map((q) => q.name) };
}

// --------------------------------------------------------- value if launched
type ValueSpec = 'tvl' | 'tvl_age_chains' | 'tvl_age_chains_cat';
const CAP_FLOOR = 5_000_000;
const valueTrainingSet = (snap: Snap) =>
  snap.protocols.filter((p) => isPeer(p) && p.mcap_usd !== null && p.mcap_usd >= CAP_FLOOR);
const deadCapSet = (snap: Snap) =>
  snap.protocols.filter((p) => isPeer(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.mcap_usd < CAP_FLOOR);
const VALUE_LABELS: Record<ValueSpec, string[]> = {
  tvl: ['intercept', 'log TVL'],
  tvl_age_chains: ['intercept', 'log TVL', 'age (capped)', 'age missing', 'chain count'],
  tvl_age_chains_cat: ['intercept', 'log TVL', 'age (capped)', 'age missing', 'chain count'],
};
function valueFeatures(p: Proto, spec: ValueSpec, asOfMs: number): number[] {
  const row = [1, Math.log(Math.max(p.tvl_usd, 1)) - 18];
  if (spec !== 'tvl') {
    const age = ageInYears(p, asOfMs);
    row.push(age === null ? 0.7 : Math.min(age, 6) / 3, age === null ? 1 : 0,
      Math.min(p.chains.length, 10) / 4);
  }
  return row;
}
interface ValueFit {
  spec: ValueSpec; coef: number[]; catOffset: Map<string, number>;
  bandLo: number; bandHi: number; trainN: number;
}
function predictLogValue(fit: ValueFit, p: Proto, asOfMs: number): number {
  const base = valueFeatures(p, fit.spec, asOfMs).reduce((s, x, j) => s + x * fit.coef[j]!, 0);
  return base + (fit.catOffset.get(categoryOf(p)) ?? 0);
}
/** Huber IRLS with a small ridge: wild caps get capped pull on the curve. */
function fitValueCurve(train: Proto[], spec: ValueSpec, asOfMs: number): ValueFit {
  const X = train.map((p) => valueFeatures(p, spec, asOfMs));
  const y = train.map((p) => Math.log(p.mcap_usd!));
  const d = X[0]!.length;
  let coef = new Array<number>(d).fill(0);
  for (let iter = 0; iter < 40; iter++) {
    const resid = y.map((v, i) => v - X[i]!.reduce((s, x, j) => s + x * coef[j]!, 0));
    const centre = medianOf(resid);
    const scale = Math.max(1.4826 * medianOf(resid.map((r) => Math.abs(r - centre))), 1e-6);
    const k = 1.345 * scale;
    const A = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const rhs = new Array<number>(d).fill(0);
    for (let i = 0; i < train.length; i++) {
      const r = Math.abs(resid[i]!), wgt = iter === 0 ? 1 : r <= k ? 1 : k / r;
      for (let j = 0; j < d; j++) {
        rhs[j]! += wgt * X[i]![j]! * y[i]!;
        for (let m = 0; m < d; m++) A[j]![m]! += wgt * X[i]![j]! * X[i]![m]!;
      }
    }
    for (let j = 1; j < d; j++) A[j]![j]! += 1;
    const next = solveLinear(A, rhs);
    if (!next) break;
    const moved = Math.max(...next.map((v, j) => Math.abs(v - coef[j]!)));
    coef = next;
    if (moved < 1e-12) break;
  }
  const catOffset = new Map<string, number>();
  if (spec === 'tvl_age_chains_cat') {
    const agg = new Map<string, number[]>();
    train.forEach((p, i) => {
      const resid = y[i]! - X[i]!.reduce((s, x, j) => s + x * coef[j]!, 0);
      const list = agg.get(categoryOf(p)) ?? []; list.push(resid); agg.set(categoryOf(p), list);
    });
    for (const [cat, rs] of agg)
      if (rs.length >= 3)
        catOffset.set(cat, (rs.length / (rs.length + 8)) * (rs.reduce((s, r) => s + r, 0) / rs.length));
  }
  const fit: ValueFit = { spec, coef, catOffset, bandLo: 0, bandHi: 0, trainN: train.length };
  const finalResid = train.map((p, i) => y[i]! - predictLogValue(fit, p, asOfMs)).sort((a, b) => a - b);
  fit.bandLo = quantileOf(finalResid, 0.1);
  fit.bandHi = quantileOf(finalResid, 0.9);
  return fit;
}

// --------------------------------------------------------------- validation
function aucScore(labels: number[], scores: number[]): number {
  const order = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(scores.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    for (let k = i; k <= j; k++) ranks[order[k]![1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  const pos = labels.filter((v) => v === 1).length, neg = labels.length - pos;
  if (!pos || !neg) return 0.5;
  const rankSum = labels.reduce((s, v, idx) => s + (v === 1 ? ranks[idx]! : 0), 0);
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}
/** Out-of-fold odds for every protocol: each fold is scored by a model
 *  whose rates and weights never saw that fold. */
function oddsOutOfFold(snap: Snap, asOfMs: number, lambda: number, withFamily: boolean): number[] {
  const rows = snap.protocols;
  const folds = assignFolds(rows, (p) => (recordsToken(p) ? 'token' : 'none'));
  const pred = new Array<number>(rows.length).fill(0);
  for (let f = 0; f < 5; f++) {
    const fit = fitOdds(rows.filter((p) => folds.get(p.slug) !== f), asOfMs, lambda, withFamily);
    rows.forEach((p, i) => { if (folds.get(p.slug) === f) pred[i] = predictOdds(fit, p, asOfMs); });
  }
  return pred;
}
function capQuartileStratum(rows: Proto[]): (p: Proto) => string {
  const sorted = [...rows].sort((a, b) => Math.log(a.mcap_usd!) - Math.log(b.mcap_usd!));
  const q = new Map(sorted.map((p, i) => [p.slug, Math.min(3, Math.floor((4 * i) / sorted.length))]));
  return (p) => 'q' + (q.get(p.slug) ?? 0);
}
function valueCrossValidation(train: Proto[], spec: ValueSpec, asOfMs: number) {
  const folds = assignFolds(train, capQuartileStratum(train));
  const absErr: number[] = []; let inside = 0, judged = 0;
  for (let f = 0; f < 5; f++) {
    const fit = fitValueCurve(train.filter((p) => folds.get(p.slug) !== f), spec, asOfMs);
    for (const p of train.filter((q) => folds.get(q.slug) === f)) {
      const actual = Math.log(p.mcap_usd!), pred = predictLogValue(fit, p, asOfMs);
      absErr.push(Math.abs(actual - pred));
      if (actual >= pred + fit.bandLo && actual <= pred + fit.bandHi) inside++;
      judged++;
    }
  }
  return { cvX: Math.exp(medianOf(absErr)), coverage: judged ? inside / judged : 0 };
}
function valueWalkForward(train: Proto[], spec: ValueSpec, asOfMs: number): number {
  const dated = train.filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const fit = fitValueCurve(dated.slice(0, half), spec, asOfMs);
  return Math.exp(medianOf(dated.slice(half).map((p) =>
    Math.abs(Math.log(p.mcap_usd!) - predictLogValue(fit, p, asOfMs)))));
}

export interface Metrics {
  oddsAuc: number; oddsBrier: number; oddsBaseBrier: number;
  oddsPeerAuc: number; oddsPeerBrier: number; oddsLambda: number;
  aucNoFamily: number; brierNoFamily: number;
  calibration: { predicted: number; observed: number; n: number }[];
  specs: { spec: ValueSpec; label: string; cvX: number; wfX: number; coverage: number }[];
  specUsed: ValueSpec; cvX: number; wfX: number; naiveCvX: number;
  bandCoverage: number; allPeerCvX: number;
  coef: number[]; coefSe: number[]; coefLabels: string[];
  bandMult: [number, number];
  oddsWeights: { label: string; w: number; se: number }[];
}
function computeMetrics(snap: Snap, asOfMs: number) {
  const labels = snap.protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const baseRate = labels.reduce((s, v) => s + v, 0) / labels.length;
  const brierOf = (pred: number[]) =>
    pred.reduce((s, p, i) => s + (p - labels[i]!) ** 2, 0) / pred.length;
  // The penalty strength is itself chosen out-of-fold, by Brier score.
  let bestLambda = 0.01, bestBrier = Infinity, bestPred: number[] = [];
  for (const lambda of [0.001, 0.003, 0.01, 0.03]) {
    const pred = oddsOutOfFold(snap, asOfMs, lambda, true);
    const b = brierOf(pred);
    if (b < bestBrier) { bestBrier = b; bestLambda = lambda; bestPred = pred; }
  }
  const peerIdx = snap.protocols.map((p, i) => (isPeer(p) ? i : -1)).filter((i) => i >= 0);
  const noFamily = oddsOutOfFold(snap, asOfMs, bestLambda, false);
  const calibration: Metrics['calibration'] = [];
  for (let bin = 0; bin < 5; bin++) {
    const members = bestPred.map((p, i) => [p, labels[i]!] as const)
      .filter(([p]) => p >= bin / 5 && (bin === 4 ? p <= 1 : p < (bin + 1) / 5));
    if (members.length) calibration.push({
      predicted: roundTo(members.reduce((s, [p]) => s + p, 0) / members.length, 3),
      observed: roundTo(members.reduce((s, [, v]) => s + v, 0) / members.length, 3),
      n: members.length,
    });
  }
  const train = valueTrainingSet(snap);
  const specLabels: Record<ValueSpec, string> = {
    tvl: 'log TVL only', tvl_age_chains: 'log TVL + age + chains',
    tvl_age_chains_cat: '+ category offsets',
  };
  const specs = (Object.keys(specLabels) as ValueSpec[]).map((spec) => {
    const { cvX, coverage } = valueCrossValidation(train, spec, asOfMs);
    return { spec, label: specLabels[spec], cvX: roundTo(cvX, 3),
      wfX: roundTo(valueWalkForward(train, spec, asOfMs), 3), coverage: roundTo(coverage, 3) };
  });
  // Both-tests rule: keep the spec with the lowest geometric mean of its
  // cross-validation and walk-forward median fold-errors.
  let used = specs[0]!;
  for (const c of specs.slice(1))
    if (Math.sqrt(c.cvX * c.wfX) < Math.sqrt(used.cvX * used.wfX)) used = c;
  const valueFit = fitValueCurve(train, used.spec, asOfMs);
  // Naive yardstick: the median mcap/TVL ratio, judged the same way.
  const naiveFolds = assignFolds(train, capQuartileStratum(train));
  const naiveErr: number[] = [];
  for (let f = 0; f < 5; f++) {
    const tr = train.filter((p) => naiveFolds.get(p.slug) !== f);
    const ratio = medianOf(tr.map((p) => p.mcap_usd! / Math.max(p.tvl_usd, 1)));
    for (const p of train.filter((q) => naiveFolds.get(q.slug) === f))
      naiveErr.push(Math.abs(Math.log(p.mcap_usd!) - Math.log(ratio * p.tvl_usd)));
  }
  const allPeers = snap.protocols.filter((p) => isPeer(p) && p.mcap_usd !== null && p.mcap_usd > 0);
  const oddsFit = fitOdds(snap.protocols, asOfMs, bestLambda, true);
  const ses = oddsWeightErrors(oddsFit, snap.protocols, asOfMs);
  const metrics: Metrics = {
    oddsAuc: roundTo(aucScore(labels, bestPred), 3), oddsBrier: roundTo(bestBrier, 4),
    oddsBaseBrier: roundTo(labels.reduce((s, v) => s + (baseRate - v) ** 2, 0) / labels.length, 4),
    oddsPeerAuc: roundTo(aucScore(peerIdx.map((i) => labels[i]!), peerIdx.map((i) => bestPred[i]!)), 3),
    oddsPeerBrier: roundTo(peerIdx.reduce((s, i) => s + (bestPred[i]! - labels[i]!) ** 2, 0) / peerIdx.length, 4),
    oddsLambda: bestLambda,
    aucNoFamily: roundTo(aucScore(labels, noFamily), 3), brierNoFamily: roundTo(brierOf(noFamily), 4),
    calibration, specs, specUsed: used.spec, cvX: used.cvX, wfX: used.wfX,
    naiveCvX: roundTo(Math.exp(medianOf(naiveErr)), 3), bandCoverage: used.coverage,
    allPeerCvX: roundTo(valueCrossValidation(allPeers, used.spec, asOfMs).cvX, 3),
    coef: valueFit.coef.map((c) => roundTo(c, 4)), coefSe: [], coefLabels: VALUE_LABELS[used.spec],
    bandMult: [roundTo(Math.exp(valueFit.bandLo), 3), roundTo(Math.exp(valueFit.bandHi), 3)],
    oddsWeights: oddsFit.weights.map((w, j) => ({ label: oddsFit.labels[j]!, w: roundTo(w, 3), se: roundTo(ses[j]!, 3) })),
  };
  return { metrics, oddsFit, valueFit };
}

// --------------------------------------------------------------- farm plans
// Each plan states its chain, gas price, transaction count, minutes and
// capital, then prices the whole thing: gas + T-bill carry on the capital
// + attention at the $12/hour hurdle, against a pro-rata expected share
// of the implied value. FARM when the expected share covers the all-in
// cost three times over, WATCH when it covers it once, SKIP below that.
const GAS_USD_PER_TX: Record<string, number> = {
  Ethereum: 4.5, Bitcoin: 3.0, Tron: 1.2, Avalanche: 0.4, Arbitrum: 0.35,
  Binance: 0.3, Optimism: 0.3, Base: 0.25, Linea: 0.2, Scroll: 0.2,
  'zkSync Era': 0.2, Mantle: 0.15, Plasma: 0.1, 'Hyperliquid L1': 0.1,
  Polygon: 0.05, Monad: 0.05, Berachain: 0.05, Sonic: 0.04, Sui: 0.03,
  Solana: 0.02, xDai: 0.02,
};
export const TBILL_APR = 0.043;
export const TIME_HURDLE_USD = 12;
function cheapestChain(p: Proto): { chain: string; gas: number } {
  const usable = p.chains.filter((c) => c !== 'Bitcoin' || p.chains.length === 1);
  const pool = usable.length ? usable : ['Ethereum'];
  let best = pool[0]!;
  for (const c of pool) if ((GAS_USD_PER_TX[c] ?? 0.5) < (GAS_USD_PER_TX[best] ?? 0.5)) best = c;
  return { chain: best, gas: GAS_USD_PER_TX[best] ?? 0.5 };
}
/** Own-chain row: one of its listed chains carries its own brand stem. */
function ownChainOf(p: Proto): string | null {
  const stem = p.slug.split('-')[0]!.toLowerCase();
  const first = nameWords(p)[0] ?? '';
  for (const c of p.chains) {
    const cWords = c.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    if (cWords.includes(stem) || (first.length >= 4 && cWords.includes(first))) return c;
  }
  return null;
}
interface Playbook { position: string; activity: string; hygiene: string;
  txPerWeek: number; minPerWeek: number; weeks: number }
const PLAYBOOKS: Record<string, Playbook> = {
  Dexs: { position: 'Provide {capital} of liquidity to a major pair (stable/stable or ETH/stable) on {chain}; obscure pairs can cost more in impermanent loss than any allocation returns.',
    activity: 'Trade through the pool two or three times a week on {chain} and leave the LP position standing between rebalances.',
    hygiene: 'Review the fee tier weekly; below roughly 2% APR in fees, the position is not paying for its lock-up risk.',
    txPerWeek: 3, minPerWeek: 25, weeks: 12 },
  Lending: { position: 'Supply {capital} of stablecoins (or ETH, where that is the deep market) on {chain} and keep it supplied; a standing supplied balance is what lending launches have rewarded.',
    activity: 'Borrow a little against the supply, under 25% loan-to-value, and repay within the week so the account shows both sides of the market.',
    hygiene: 'Keep the health factor above 2.0 and set a price alert; a liquidation destroys capital and history in one move.',
    txPerWeek: 2, minPerWeek: 20, weeks: 12 },
  Yield: { position: 'Put {capital} into the flagship vault on {chain}, choosing the longest track record rather than the loudest headline APY.',
    activity: 'Compound or top up once a week and otherwise leave the deposit alone; vault programmes weight duration over churn.',
    hygiene: 'Read the strategy breakdown monthly; if the vault rotates into something you would not hold directly, exit to the base asset.',
    txPerWeek: 1, minPerWeek: 15, weeks: 12 },
  'Yield Aggregator': { position: 'Deposit {capital} in the aggregator vault on {chain} whose underlying strategy you can name and verify, not the top-APY listing.',
    activity: 'Add about 2% of the position each week, so the record shows continuing participation rather than a single deposit.',
    hygiene: 'Watch the vault share price weekly; a falling share price means the strategy is losing money whatever the points say.',
    txPerWeek: 1, minPerWeek: 15, weeks: 12 },
  RWA: { position: 'Allocate {capital} to the tokenised treasury or credit product on {chain} only after confirming the redemption terms and the issuer of record.',
    activity: 'Hold through a full yield distribution cycle and reinvest the distribution instead of withdrawing it.',
    hygiene: 'Check the collateral report monthly; with RWA the risk is issuer and custody risk, not only contract risk.',
    txPerWeek: 1, minPerWeek: 20, weeks: 16 },
  'Risk Curators': { position: 'Deposit {capital} in a curated vault on {chain} and write down the curator and its markets; you are farming the curator layer, not the market underneath.',
    activity: 'Stay deposited through at least one curator reallocation and log what changed; duration is the signal here.',
    hygiene: 'A curator reaching into a sub-$5M market or a single borrower is an exit trigger, not a footnote.',
    txPerWeek: 1, minPerWeek: 20, weeks: 12 },
  Derivatives: { position: 'Fund a margin account on {chain} with {capital} and trade small, hedged size; the aim is a genuine volume history, not directional profit.',
    activity: 'Place three to five small trades a week, delta-neutral where possible, keeping total fees under 1% of capital a month.',
    hygiene: 'Never put more than 5% of the account behind one position; a blown account ends the farm and the history together.',
    txPerWeek: 4, minPerWeek: 40, weeks: 10 },
  CDP: { position: 'Mint the stablecoin against {capital} of collateral on {chain} at 200% or better collateralisation, then hold the minted stable or provide it as liquidity.',
    activity: 'Put the minted stable to work in one venue on {chain} and top up collateral whenever the ratio drifts down.',
    hygiene: 'Watch the peg and the collateral ratio weekly; a depeg or a sliding ratio is an immediate unwind signal.',
    txPerWeek: 2, minPerWeek: 20, weeks: 12 },
  'Basis Trading': { position: 'Run the delta-neutral basis trade with {capital} on {chain}: long spot or LP, short the perp, sized so funding is the return.',
    activity: 'Rebalance the hedge weekly and log the funding; two straight negative-funding weeks means pause, not push.',
    hygiene: 'Keep a margin buffer above 30% on the short leg; one liquidation leaves naked directional exposure.',
    txPerWeek: 2, minPerWeek: 35, weeks: 10 },
  'Onchain Capital Allocator': { position: 'Deposit {capital} in the allocator strategy on {chain} after reading which venues it routes to; the allocation history is the product.',
    activity: 'Leave the deposit through two rebalancing cycles and add one small top-up a month.',
    hygiene: 'Compare realised yield with plain holding each month; if the allocator trails, the complexity is unpaid.',
    txPerWeek: 1, minPerWeek: 15, weeks: 12 },
  'Liquidity Manager': { position: 'Place {capital} in a managed concentrated-liquidity vault on {chain} in a major pair; the manager pays the rebalance gas.',
    activity: 'Check weekly that the position is in range and fees are accruing; move only after two out-of-range checks in a row.',
    hygiene: 'Compare fees with simply holding the pair; trailing holding by more than 3% means withdraw.',
    txPerWeek: 1, minPerWeek: 15, weeks: 12 },
  'Leveraged Farming': { position: 'Open a leveraged farm position with {capital} on {chain} at no more than 2x, in a stable or ETH pair only.',
    activity: 'Harvest and compound weekly; deleverage one notch if the borrow rate passes the farm yield.',
    hygiene: 'Set a hard exit if the position value falls 15% from entry, whatever the points promise.',
    txPerWeek: 2, minPerWeek: 30, weeks: 8 },
  Restaking: { position: 'Restake {capital} of ETH or its liquid staking token through the protocol on {chain}, choosing operators with a public record.',
    activity: 'Delegate, then leave it alone: restaking rewards weight duration, and operator churn adds risk without signal.',
    hygiene: 'Read the slashing terms for every service your stake secures; opt out of any you cannot state plainly.',
    txPerWeek: 1, minPerWeek: 15, weeks: 16 },
  'Staking Pool': { position: 'Stake {capital} in the pool on {chain} and keep the receipt token in the same wallet; splitting wallets dilutes the record.',
    activity: 'Claim and restake rewards monthly rather than weekly, keeping gas under 1% of the position.',
    hygiene: 'Confirm the unstaking queue before depositing; an exit longer than 14 days means halve the size.',
    txPerWeek: 1, minPerWeek: 10, weeks: 16 },
  Chain: { position: 'Bridge {capital} onto the chain and use its flagship applications: one DEX position and one lending supply, split evenly.',
    activity: 'Make three to five genuine transactions a week across two or more applications; chain farms reward breadth.',
    hygiene: 'Keep only the farming amount on this chain and the rest somewhere you trust more; bridge risk is real.',
    txPerWeek: 4, minPerWeek: 30, weeks: 12 },
  'Cross Chain Bridge': { position: 'Bridge {capital} across the protocol between its two deepest routes, then put the arrived funds to work instead of bridging straight back.',
    activity: 'Make one genuine bridge transfer every two weeks in alternating directions, sized so fees stay under 0.5%.',
    hygiene: 'Never leave funds sitting in the bridge contract, and verify addresses from official links only.',
    txPerWeek: 1, minPerWeek: 15, weeks: 12 },
};
const DEFAULT_PLAYBOOK: Playbook = {
  position: 'Deposit or supply {capital} into the core product on {chain}, in the deepest market available, and keep it there.',
  activity: 'Use the product genuinely once or twice a week — a top-up, a trade, a claim — so the history shows continuing use.',
  hygiene: 'Re-check monthly: if TVL halves or the team goes silent, withdraw first and ask questions afterwards.',
  txPerWeek: 2, minPerWeek: 20, weeks: 12,
};
const money = (x: number) =>
  x >= 1000 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + x.toFixed(x < 10 ? 2 : 0);
export interface FarmPlan {
  steps: string[]; stepTx: number[]; stepGasUsd: number[]; stepMinutes: number[];
  capitalUsd: number; chain: string; gasPerTx: number; txTotal: number;
  gasUsd: number; minutes: number; carryUsd: number; costUsd: number;
  expectedUsd: number; sharePct: number; netPerHour: number;
  verdict: 'FARM' | 'WATCH' | 'SKIP'; weeks: number;
}
function buildFarmPlan(p: Proto, implied: number, odds: number): FarmPlan {
  const { chain, gas } = cheapestChain(p);
  const play = PLAYBOOKS[categoryOf(p)] ?? DEFAULT_PLAYBOOK;
  const capital = p.tvl_usd >= 1e9 ? 5000 : p.tvl_usd >= 2.5e8 ? 2500 : p.tvl_usd >= 5e7 ? 1000 : 500;
  const setupTx = 3, weeklyTx = play.txPerWeek * play.weeks, reviewTx = 1;
  const txTotal = setupTx + weeklyTx + reviewTx;
  const gasUsd = txTotal * gas;
  const minutes = 60 + play.minPerWeek * play.weeks + 20;
  const carry = capital * TBILL_APR * (play.weeks / 52);
  const cost = gasUsd + carry + (minutes / 60) * TIME_HURDLE_USD;
  const expected = implied * 0.05 * (capital / (0.02 * Math.max(p.tvl_usd, 1)));
  const verdict: FarmPlan['verdict'] = expected >= 3 * cost ? 'FARM' : expected >= cost ? 'WATCH' : 'SKIP';
  const netPerHour = (expected - gasUsd - carry) / (minutes / 60);
  const fill = (t: string) => t.replaceAll('{capital}', money(capital)).replaceAll('{chain}', chain);
  const growthNote = p.change_7d === null
    ? 'The snapshot reports no 7-day TVL change: start at half tier until two weekly readings exist, then decide on the full position.'
    : p.change_7d < -10
      ? `TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in the snapshot week: stage the entry in two halves a week apart and stop if it falls another 10%.`
      : p.change_7d > 15
        ? `TVL jumped ${p.change_7d.toFixed(1)}% in the snapshot week: enter at the full tier now, since late capital usually earns a smaller share.`
        : `TVL moved ${p.change_7d.toFixed(1)}% in the snapshot week, a calm reading: enter at the full tier in one deposit.`;
  const steps = [
    `Set up on ${chain}, the cheapest of its ${p.chains.length} listed chain${p.chains.length === 1 ? '' : 's'} at an estimated ${money(gas)} of gas per transaction: ${setupTx} setup transactions (fund, approve, first deposit), about ${money(setupTx * gas)} of gas and 60 minutes.`,
    fill(play.position) + ` Capital tier ${money(capital)} for a ${money(p.tvl_usd)} TVL protocol; carry at the 4.3% T-bill rate over ${play.weeks} weeks is ${money(carry)}.`,
    fill(play.activity) + ` That is ${play.txPerWeek} transaction${play.txPerWeek === 1 ? '' : 's'} a week for ${play.weeks} weeks (${weeklyTx} in all, about ${money(weeklyTx * gas)} of gas, ${play.minPerWeek} minutes a week).`,
    play.hygiene,
    growthNote,
    `Review at week ${play.weeks} (1 transaction, 20 minutes): all-in cost about ${money(cost)} — ${money(gasUsd)} of gas for ${txTotal} transactions, ${money(carry)} of T-bill carry, and ${(minutes / 60).toFixed(1)} hours at the $12/hour hurdle. At ${(odds * 100).toFixed(0)}% peer token odds the pro-rata expected share is ${money(expected)}, net ${money(netPerHour)}/hour against the $12/hour hurdle — verdict ${verdict}; renew only if TVL and odds still support it.`,
  ];
  return {
    steps, stepTx: [setupTx, 0, weeklyTx, 0, 0, reviewTx],
    stepGasUsd: [setupTx * gas, 0, weeklyTx * gas, 0, 0, reviewTx * gas],
    stepMinutes: [60, 0, play.minPerWeek * play.weeks, 0, 0, 20],
    capitalUsd: capital, chain, gasPerTx: gas, txTotal,
    gasUsd: roundTo(gasUsd, 2), minutes, carryUsd: roundTo(carry, 2), costUsd: roundTo(cost, 2),
    expectedUsd: roundTo(expected, 2),
    sharePct: roundTo(100 * capital / (0.02 * Math.max(p.tvl_usd, 1)), 4),
    netPerHour: roundTo(netPerHour, 2), verdict, weeks: play.weeks,
  };
}

// ------------------------------------------------------------------- board
export interface Row {
  rank: number; slug: string; name: string; category: string; chains: string[];
  ownChain: string | null; tvlUsd: number; change7d: number | null;
  ageDays: number | null; watchlist: boolean;
  odds: number; conditionalUsd: number; sizeCurveUsd: number; adjustMult: number;
  impliedUsd: number; bandLoUsd: number; bandHiUsd: number;
  rankLo: number; rankHi: number;
  familySiblings: number; familyWithToken: number; familyNames: string[];
  catTokenRate: number; farm: FarmPlan;
}
export interface Radar {
  asOf: string; total: number; ranked: number; alreadyToken: number; setAside: number;
  asideCopy: number; asideVersioned: number; peers: number; peerToken: number;
  valueTrainN: number; valueDeadN: number; watchCovered: number; watchTotal: number;
  ownChainRows: number; verdictCounts: Record<string, number>;
  metrics: Metrics; rows: Row[];
  cohort: { name: string; category: string; tvl: number; mcap: number }[];
  tokenExamples: string[]; setAsideExamples: string[];
}
/** 200 bootstrap refits of the value curve on resampled training rows,
 *  odds jittered on the logit scale (sd 0.35): 10–90% rank ranges per
 *  row and standard errors for the curve coefficients. */
function bootstrapRanks(ranked: Proto[], train: Proto[], spec: ValueSpec,
  oddsBySlug: Map<string, number>, asOfMs: number) {
  const rand = seededRng(20261114), draws = 200;
  const rankSamples = new Map<string, number[]>(ranked.map((p) => [p.slug, []]));
  const coefSamples: number[][] = [];
  for (let draw = 0; draw < draws; draw++) {
    const resample = Array.from({ length: train.length },
      () => train[Math.floor(rand() * train.length)]!);
    const fit = fitValueCurve(resample, spec, asOfMs);
    coefSamples.push(fit.coef);
    const scored = ranked.map((p) => {
      const o = oddsBySlug.get(p.slug)!;
      const jittered = sigmoid(Math.log(o / (1 - o)) + 0.35 * gaussDraw(rand));
      return { slug: p.slug, implied: Math.exp(predictLogValue(fit, p, asOfMs)) * jittered };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
    scored.forEach((s, i) => rankSamples.get(s.slug)!.push(i + 1));
  }
  const ranges = new Map<string, [number, number]>();
  for (const [slug, samples] of rankSamples) {
    const sorted = [...samples].sort((a, b) => a - b);
    ranges.set(slug, [Math.round(quantileOf(sorted, 0.1)), Math.round(quantileOf(sorted, 0.9))]);
  }
  const coefSe = coefSamples[0]!.map((_, j) => {
    const xs = coefSamples.map((c) => c[j]!);
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    return roundTo(Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1)), 4);
  });
  return { ranges, coefSe };
}

export function buildRadar(snap: Snap): Radar {
  const asOfMs = Date.parse(snap.as_of + 'T00:00:00Z');
  const { metrics, oddsFit, valueFit } = computeMetrics(snap, asOfMs);
  const train = valueTrainingSet(snap);
  const rankedProtos = snap.protocols.filter(isRanked);
  const oddsBySlug = new Map(rankedProtos.map((p) => [p.slug, predictOdds(oddsFit, p, asOfMs)]));
  const { ranges, coefSe } = bootstrapRanks(rankedProtos, train, valueFit.spec, oddsBySlug, asOfMs);
  metrics.coefSe = coefSe;
  const watch = new Set(snap.watchlist);

  const scored = rankedProtos.map((p) => {
    const odds = oddsBySlug.get(p.slug)!;
    const conditional = Math.exp(predictLogValue(valueFit, p, asOfMs));
    const implied = Math.max(1, Math.round(conditional * odds));
    return { p, odds, conditional, implied };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: Row[] = scored.map((s, i) => {
    const sizeCurve = Math.exp(valueFit.coef[0]! +
      valueFit.coef[1]! * (Math.log(Math.max(s.p.tvl_usd, 1)) - 18));
    const fam = brandFamily(s.p, oddsFit.ctx);
    const age = ageInYears(s.p, asOfMs);
    const range = ranges.get(s.p.slug)!;
    return {
      rank: i + 1, slug: s.p.slug, name: s.p.name, category: categoryOf(s.p),
      chains: s.p.chains, ownChain: ownChainOf(s.p), tvlUsd: s.p.tvl_usd,
      change7d: s.p.change_7d, ageDays: age === null ? null : Math.max(0, Math.round(age * 365.25)),
      watchlist: watch.has(s.p.slug), odds: roundTo(s.odds, 4),
      conditionalUsd: Math.round(s.conditional), sizeCurveUsd: Math.round(sizeCurve),
      adjustMult: roundTo(s.conditional / sizeCurve, 3), impliedUsd: s.implied,
      bandLoUsd: Math.max(1, Math.round(s.implied * Math.exp(valueFit.bandLo))),
      bandHiUsd: Math.round(s.implied * Math.exp(valueFit.bandHi)),
      rankLo: range[0], rankHi: range[1],
      familySiblings: fam.siblings, familyWithToken: fam.withToken, familyNames: fam.names,
      catTokenRate: roundTo(oddsFit.ctx.catRate.get(categoryOf(s.p)) ?? oddsFit.ctx.base, 3),
      farm: buildFarmPlan(s.p, s.implied, s.odds),
    };
  });

  let already = 0, asideCopy = 0, asideVersioned = 0, peers = 0, peerToken = 0;
  for (const p of snap.protocols) {
    if (isPeer(p)) { peers++; if (recordsToken(p)) peerToken++; }
    if (recordsToken(p)) already++;
    else if (isRanked(p)) { /* ranked lane */ }
    else if (isVersioned(p)) asideVersioned++;
    else asideCopy++;
  }
  const verdictCounts: Record<string, number> = { FARM: 0, WATCH: 0, SKIP: 0 };
  for (const r of rows) verdictCounts[r.farm.verdict]!++;
  const byTvlDesc = (a: Proto, b: Proto) => b.tvl_usd - a.tvl_usd;
  return {
    asOf: snap.as_of, total: snap.protocols.length, ranked: rows.length,
    alreadyToken: already, setAside: asideCopy + asideVersioned,
    asideCopy, asideVersioned, peers, peerToken,
    valueTrainN: train.length, valueDeadN: deadCapSet(snap).length,
    watchCovered: rows.filter((r) => r.watchlist).length, watchTotal: snap.watchlist.length,
    ownChainRows: rows.filter((r) => r.ownChain).length, verdictCounts, metrics, rows,
    cohort: train.map((p) => ({ name: p.name, category: categoryOf(p), tvl: p.tvl_usd, mcap: p.mcap_usd! }))
      .sort((a, b) => b.mcap - a.mcap),
    tokenExamples: snap.protocols.filter(recordsToken).sort(byTvlDesc).slice(0, 6)
      .map((p) => p.name + (p.symbol ? ' (' + p.symbol + ')' : '')),
    setAsideExamples: snap.protocols.filter((p) => !recordsToken(p) && !isRanked(p)).sort(byTvlDesc)
      .slice(0, 6).map((p) => p.name + ' — ' + setAsideReason(p)),
  };
}
