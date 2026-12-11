// BTC Ledger bot: selective trend-following in ETH/SOL/RAY quoted in BTC.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line per asset on stdin,
// exactly one JSON decision line on stdout per candle, flushed immediately.
// Prices are integer strings in pBTC (1e-12 BTC) per whole unit.
//
// Strategy (deliberately selective, because every trade pays 0.3% and the
// score is final BTC x (1 - worst drawdown), so churn and deep drawdowns are
// taxed twice):
//   * Track EMA12 / EMA32 of the BTC-quoted close and the 32-step (8h) return.
//   * Buy 30% of total holdings only when all of: price > EMA32,
//     EMA12 > EMA32, and the 32-step return exceeds +1.3%. At most two
//     positions at once.
//   * Sell the whole position when EMA12 < EMA32, the 32-step return falls
//     below -1.0%, or price falls 3.5% from its highest close since entry
//     (trailing stop). Then cool down 12 steps before re-entering that asset.
//   * Otherwise hold BTC. No leverage, no shorting, deterministic.
//   * Risk guards: if equity draws down more than 3% from its peak, exit any
//     position and pause new entries for 48 steps (the score taxes drawdown
//     on top of the loss itself). And an entry with no filled trade takes no
//     prize, so if no signal has traded by step 240 the bot makes one minimal
//     qualifying round trip (buy 20% ETH, sell it on the next candle) rather
//     than finish untraded.
//
// The bot keeps its own ledger (cash, quantities, pending orders filling at
// the next candle's open with the 0.3% fee) so position/exposure decisions
// use real holdings rather than guesses. One file, no imports.

const STEP_MS = 15 * 60_000;
const FEE = 0.003;
const FAST = 12, SLOW = 32, MOM = 32;
const MOM_BUY = 0.013;
const MOM_SELL = -0.010;
const TRAIL = 0.035;
const BUY_PCT = 30;
const MAX_POSITIONS = 2;
const COOLDOWN = 12;
const MAX_DRAWDOWN = 0.03; // equity circuit breaker
const HALT_STEPS = 48;
const QUALIFY_STEP = 240; // make one minimal trade if still untraded by here
const HOLD = '{"action":"hold"}\n';

type Pending = {
  action: string;
  pct: number;
  equityAtDecision: number;
  closeAtDecision: number;
  t: number;
} | null;

type AssetState = {
  closes: number[];
  emaFast: number | null;
  emaSlow: number | null;
  peak: number;
  cooldownUntil: number;
  qty: number;
  latestClose: number | null;
  pending: Pending;
  steps: number;
  qualifying: boolean; // this position exists only to register a filled trade
};

const assets = new Map<string, AssetState>();
let cash = 1.0; // BTC
let trades = 0;
let peakEquity = 1.0;
let haltUntilStep = -1;

function newAsset(): AssetState {
  return {
    closes: [], emaFast: null, emaSlow: null, peak: 0, cooldownUntil: -1,
    qty: 0, latestClose: null, pending: null, steps: 0, qualifying: false,
  };
}

function equity(): number {
  let total = cash;
  for (const a of assets.values()) {
    if (a.qty > 0 && a.latestClose !== null) total += a.qty * a.latestClose;
  }
  return total;
}

// An order decided on the previous candle fills at this candle's open.
function fillPending(st: AssetState, t: number, openPrice: number): void {
  if (st.pending === null) return;
  const p = st.pending;
  st.pending = null;
  if (t !== p.t + STEP_MS) { st.qualifying = false; return; } // rejected
  if (p.action === 'buy') {
    const spend = p.equityAtDecision * p.pct / 100;
    if (spend <= cash && openPrice > 0) {
      cash -= spend;
      st.qty += spend * (1 - FEE) / openPrice;
      st.peak = p.closeAtDecision;
      trades += 1;
    }
  } else {
    const qty = Math.min(st.qty, p.equityAtDecision * p.pct / 100 / p.closeAtDecision);
    if (qty > 0) {
      st.qty -= qty;
      cash += qty * openPrice * (1 - FEE);
      trades += 1;
      if (st.qty <= 1e-15) {
        st.qty = 0;
        st.cooldownUntil = st.steps + COOLDOWN;
      }
    }
  }
}

function decide(line: string): string {
  let c: any;
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const asset = c.asset, t = c.t;
  if (typeof asset !== 'string' || !Number.isInteger(t)) return HOLD;
  const openPrice = Number(c.open) / 1e12;
  const close = Number(c.close) / 1e12;
  if (!Number.isFinite(openPrice) || !Number.isFinite(close) || openPrice <= 0 || close <= 0) {
    return HOLD;
  }

  let st = assets.get(asset);
  if (st === undefined) {
    st = newAsset();
    assets.set(asset, st);
  }
  fillPending(st, t, openPrice);
  st.steps += 1;
  st.latestClose = close;
  st.closes.push(close);
  if (st.closes.length > MOM + 2) st.closes.splice(0, st.closes.length - (MOM + 2));
  const kf = 2 / (FAST + 1), ks = 2 / (SLOW + 1);
  st.emaFast = st.emaFast === null ? close : close * kf + st.emaFast * (1 - kf);
  st.emaSlow = st.emaSlow === null ? close : close * ks + st.emaSlow * (1 - ks);

  const eq = equity();
  peakEquity = Math.max(peakEquity, eq);
  const drawnDown = eq < peakEquity * (1 - MAX_DRAWDOWN);
  if (drawnDown) haltUntilStep = Math.max(haltUntilStep, st.steps + HALT_STEPS);

  if (st.closes.length <= MOM) return HOLD;
  const mom = close / st.closes[st.closes.length - 1 - MOM] - 1;

  if (st.qty > 0) {
    st.peak = Math.max(st.peak, close);
    if (st.qualifying || drawnDown
        || st.emaFast < st.emaSlow || mom < MOM_SELL || close < st.peak * (1 - TRAIL)) {
      st.qualifying = false;
      st.pending = { action: 'sell', pct: 100, equityAtDecision: eq, closeAtDecision: close, t };
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD;
  }

  let held = 0, reserved = 0;
  for (const a of assets.values()) {
    if (a.qty > 0) held += 1;
    if (a.pending !== null && a.pending.action === 'buy') {
      reserved += a.pending.equityAtDecision * a.pending.pct / 100;
    }
  }
  const freeCash = cash - reserved;
  // Qualifying fallback: never finish with zero filled trades (that ranks
  // below every traded entry). One minimal ETH round trip, sold next candle.
  if (trades === 0 && held === 0 && reserved === 0 && asset === 'ETH'
      && st.steps >= QUALIFY_STEP && eq > 0 && freeCash >= 0.2 * eq) {
    st.qualifying = true;
    st.pending = { action: 'buy', pct: 20, equityAtDecision: eq, closeAtDecision: close, t };
    return '{"action":"buy","pct":20}\n';
  }
  if (held < MAX_POSITIONS && st.steps > st.cooldownUntil && st.steps > haltUntilStep
      && close > st.emaSlow && st.emaFast > st.emaSlow
      && mom > MOM_BUY && eq > 0) {
    const pct = Math.min(BUY_PCT, Math.floor(100 * freeCash / eq));
    if (pct >= 20) {
      st.pending = { action: 'buy', pct, equityAtDecision: eq, closeAtDecision: close, t };
      return `{"action":"buy","pct":${pct}}\n`;
    }
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
