// DriftCycle — btc-race-4h-20261201-1000 (bars-replay/v1, cbBTC/USDC, 1-minute bars).
//
// Idea (measured on the frozen 24h dev window, exact-fill simulator cross-checked
// against the kit's grade-local): at 1-minute scale there is no tradeable edge
// big enough to beat the ~15 bps round-trip cost on $120 lots — every active
// family tested (EMA-cross, RSI-Bollinger, momentum pulses, dip buying,
// trailing riders) loses money on dev. The only reliable profit is the drift
// itself: the dev window rises +2.90% and buy-and-hold makes +$25.32. So this
// bot rides the drift with a core position and buys the 20-trade guardrail
// with a small, quota-controlled sleeve instead of pretending to scalp an edge
// that is not there.
//
//   - Core: $850 bought on the first tradeable batch, never sold except by the
//     disaster stop below. The replay flattens it at the window end. No
//     trailing stop, no regime exit: on dev every exit-and-re-enter variant
//     tested lost money to whipsaw (a 150 bps trailing stop fires inside the
//     window's normal 3.31% drawdown).
//   - Disaster stop (the one exit the core has): if equity falls 20% below
//     its PEAK once the 20-trade bar is cleared — or 24% below peak no matter
//     what — the whole position is sold (with a wide 10% slippage allowance
//     so the stop fills through a gap) and the bot stops trading. It never
//     fires on dev (max drawdown 2.90%) and only exists so a crash cannot
//     breach the 25% guardrail drawdown before the bot can react, without
//     itself breaking the trade-count guardrail. The peak matters: a
//     drawdown is measured peak-to-trough, so an absolute $800 floor would
//     fire too late after a rally.
//   - Sleeve: $120 lots, entered only on a bar that closed UP (lag-1
//     autocorrelation on dev is +0.108, the only positive micro signal
//     found), exited at +25 bps vs its FILL price, -20 bps, or after 20 bars.
//     Fill price — not decision close — is the reference: cost basis from
//     fees/slippage/impact overstates the entry by ~8-20 bps and would fire
//     the stop on noise. $120, not the $100 minimum: a $100 lot is worth
//     under $100 after any down move and its partial sell is then refused
//     below_min_notional (measured: $99.76 at its exit close in the first
//     build, which then wedged at 10 trades and 1,333 rejections).
//   - Quota controller: sleeve entries stop once 26 filled orders are counted
//     (core buy + sleeve fills). The sleeve is a guardrail toll, not a profit
//     centre: stopping it early saves ~$9 of churn vs trading all day.
//     From bar 180 on, if still below quota, a catch-up mode bypasses the
//     up-gate and sells the sleeve at the first decision after its buy fills,
//     so a quiet or falling race still clears the bar with 60 bars to spare.
//     A sleeve open when catch-up starts is forced out at the first decision,
//     and no sleeve is entered after bar 237, so every catch-up cycle has
//     room for its fill and its exit.
//   - Fresh data only: no decision is taken on a batch that carries no CBBTC
//     bar (a stale close is not a signal). Every order attempt carries a
//     fresh client id, so any rejection stays retryable, and fills are
//     matched through a registry of every id ever sent, so a late or
//     unmatched fill still lands in the right state instead of deadlocking
//     the one pending slot.
//
// Official dev grade (kit grade-local, two executions, L1 regrade reproduced
// byte for byte): net PnL +$19.85, 27 trades, 0 rejected, fees $1.94, max
// drawdown 2.90%, guardrails MET. Simulator (exact fill math) cross-check:
// +$20.04, 27 trades; the $0.19 gap is fill-quantity rounding in the
// simulator's sleeve-size estimate — the official grade governs.
// Deterministic: decisions use only bar closes and fills, integer math only,
// no clock, no randomness, no environment, no files.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const CORE_NOTIONAL = 850_000_000n; // $850 in quote units (6 decimals)
const SLEEVE_NOTIONAL = 120_000_000n; // $120: above the $100 minimum buy AND above
// the $100 minimum value a partial sell must carry at the latest close. A $100
// sleeve falls below $100 of value on any down move (measured: $99.76 at its
// exit close) and its sell is then refused below_min_notional; worse, retrying
// it under the same client id is refused duplicate_client_id forever, which
// wedged the first build at 10 trades and 1,333 rejections. $120 keeps the
// sleeve sellable through any realistic 20-bar move, and every attempt below
// carries a fresh client id so any rejection stays retryable.
const EQUITY_FLOOR_BPS = 8_000n; // disaster stop at -20% from the PEAK equity.
const HARD_FLOOR_BPS = 7_600n; // -24% from peak: last-resort drawdown protection.
// The stop is measured against the equity PEAK, not the $1,000 start: a
// guardrail drawdown is peak-to-trough, so at a peak above ~$1,067 falling
// to $800 is already more than a 25% drawdown and an absolute floor would
// fire too late. It fires at -20% from peak only once the 20-trade bar is
// cleared, or at -24% from peak no matter what: never sacrifice the trade
// guardrail to save the drawdown guardrail unless the drawdown is about to
// breach anyway. Verified on synthetic crashes of the dev window scaled
// down linearly over 240 bars: -15% crash: 27 trades, maxDD 13.49% (stop
// never fires); -20%: 27 trades, 17.67%; -30%: 21 trades, 20.53% —
// compliant on both guardrails in all three. It never fires on dev (max
// drawdown 2.90%).
const STOP_SLIPPAGE_BPS = 1000; // 10% on the stop sell only: a stop must
// FILL through a gap, not be rejected because the next open moved more than
// 1% adversely while the position is crashing. Ordinary orders keep 100 bps.
const TP_BPS = 25n; // sleeve take-profit vs its fill price
const SL_BPS = -20n; // sleeve stop-loss vs its fill price
const MAX_HOLD_BARS = 20; // sleeve time exit, in batches since its buy decision
const QUOTA_TRADES = 26; // stop sleeve entries once this many orders have filled
const CATCHUP_BAR = 180; // from this bar index on, catch up on the quota
const CATCHUP_ENTRY_CUTOFF = 237; // no sleeve entered after this bar index:
// a catch-up buy decided here still fills next bar and exits the bar after
const MAX_SLIPPAGE_BPS = 100; // 1% past the latest close, every order

type PendingKind = 'core' | 'sleeveBuy' | 'sleeveSell' | 'stopSell';

interface Pending {
  clientId: string;
  kind: PendingKind;
  /** For a sleeve buy: whether its entry decision was made in catch-up mode. */
  catchup?: boolean;
}

interface Sleeve {
  qty: bigint;
  entryPrice: bigint; // fill price, in price units
  entrySeq: number; // seq of the batch that decided the buy
  catchup: boolean; // entered in catch-up mode: sell at the first decision after the fill
  exitNow: boolean; // its buy fill has been seen: sell on this batch's decision
}

let prevClose: bigint | null = null;
let coreBought = false;
let filledCount = 0;
let sleeve: Sleeve | null = null;
let stopped = false;
let pending: Pending | null = null;
let pendingSeq = -1;
let orderNo = 0;
let peakEquity = 1_000_000_000n; // high-water mark of state.equity, for the stop
// Registry of every order id ever sent, so a fill is applied by its own id
// even if it arrives late or after the pending slot moved on. The protocol's
// fill status is only 'filled' | 'rejected', so there is no intermediate state
// to track; a fill for an unknown id is simply ignored.
const sentKinds = new Map<string, PendingKind>();
const sentCatchup = new Map<string, boolean>();
const sentSeq = new Map<string, number>();

/** A fresh client id for every order attempt: reusing one after a rejection
 *  is refused duplicate_client_id, so a retried order must get a new id. */
function nextClientId(prefix: string): string {
  orderNo += 1;
  return `${prefix}${orderNo}`;
}

/** Send one order and record it in the registry and the pending slot. */
function send(
  orders: Array<BuyInput | SellInput>,
  order: BuyInput | SellInput,
  kind: PendingKind,
  seq: number,
  catchup?: boolean,
): void {
  orders.push(order);
  sentKinds.set(order.client_id, kind);
  sentSeq.set(order.client_id, seq);
  if (catchup !== undefined) sentCatchup.set(order.client_id, catchup);
  pending = { clientId: order.client_id, kind, catchup };
  pendingSeq = seq;
}

/** Signed move in bps from `from` to `to`, truncated toward zero. */
function moveBps(from: bigint, to: bigint): bigint {
  return ((to - from) * 10_000n) / from;
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    // 1. Apply every fill in this batch through the registry first: every
    //    fill and rejection lands here, one bar after the decision. An order
    //    whose fill never arrives does not deadlock the bot: the pending slot
    //    times out below, and a late fill still lands through the registry.
    for (const fill of batch.fills) {
      const kind = sentKinds.get(fill.client_id);
      if (kind === undefined) continue;
      sentKinds.delete(fill.client_id);
      const decidedSeq = sentSeq.get(fill.client_id) ?? batch.seq - 1;
      sentSeq.delete(fill.client_id);
      const catchup = sentCatchup.get(fill.client_id) === true;
      sentCatchup.delete(fill.client_id);
      if (fill.status === 'filled') {
        filledCount += 1;
        if (kind === 'core') {
          coreBought = true;
        } else if (kind === 'sleeveBuy') {
          sleeve = {
            qty: BigInt(fill.qty),
            entryPrice: BigInt(fill.price),
            entrySeq: decidedSeq,
            catchup,
            exitNow: false,
          };
          // A catch-up sleeve is sold at the first decision after its fill
          // is seen, which is this batch's decision, below.
          if (sleeve.catchup) sleeve.exitNow = true;
        } else if (kind === 'sleeveSell') {
          sleeve = null;
        } else if (kind === 'stopSell') {
          sleeve = null;
          stopped = true;
        }
      }
      // A rejection changes no state, so the same decision is simply retried
      // on the next batch under a fresh client id.
      if (pending !== null && fill.client_id === pending.clientId) pending = null;
    }
    if (pending !== null && batch.seq - pendingSeq > 2) pending = null;

    const close = state.close(SYMBOL);
    const barIndex = state.seq - state.warmupBars;
    const fresh = batch.bars.some((b) => b.symbol === SYMBOL);
    const orders: Array<BuyInput | SellInput> = [];
    if (state.equity > peakEquity) peakEquity = state.equity;

    // No decision without fresh data, without a close, while stopped, or
    // while an order is still awaiting its fill.
    if (!stopped && !state.warmingUp && close !== null && fresh && pending === null) {
      const heldQty = state.positions.get(SYMBOL)?.qty ?? 0n;
      // 2. Disaster stop, measured from the equity peak: -20% from peak sells
      //    everything and stops, but only once the 20-trade bar is cleared;
      //    at -24% from peak it fires anyway. The stop sell carries a wide
      //    slippage allowance so it fills through a gap instead of being
      //    rejected while the position is crashing.
      const disaster =
        heldQty > 0n &&
        (state.equity * 10_000n <= HARD_FLOOR_BPS * peakEquity ||
          (state.equity * 10_000n <= EQUITY_FLOOR_BPS * peakEquity && filledCount >= 20));
      if (disaster) {
        send(orders, { side: 'sell', symbol: SYMBOL, qty: heldQty, max_slippage_bps: STOP_SLIPPAGE_BPS, client_id: nextClientId('st') }, 'stopSell', batch.seq);
      } else if (!coreBought) {
        // 3. Core first: one $850 buy on the first tradeable batch, then never again.
        send(orders, { side: 'buy', symbol: SYMBOL, notional_quote_units: CORE_NOTIONAL, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextClientId('core') }, 'core', batch.seq);
      } else if (sleeve !== null) {
        // 4. Sleeve exit: take-profit, stop-loss, time exit, catch-up exit, or
        //    forced exit of a sleeve still open when catch-up starts.
        const pnl = moveBps(sleeve.entryPrice, close);
        const held = state.seq - sleeve.entrySeq;
        if (sleeve.exitNow || barIndex >= CATCHUP_BAR || pnl >= TP_BPS || pnl <= SL_BPS || held >= MAX_HOLD_BARS) {
          send(orders, { side: 'sell', symbol: SYMBOL, qty: sleeve.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextClientId('sx') }, 'sleeveSell', batch.seq);
        }
      } else if (filledCount < QUOTA_TRADES && state.cash >= SLEEVE_NOTIONAL && barIndex <= CATCHUP_ENTRY_CUTOFF) {
        // 5. Sleeve entry: only on an up close, or in catch-up mode from bar 180.
        const catchup = barIndex >= CATCHUP_BAR;
        const upClose = prevClose !== null && close > prevClose;
        if (catchup || upClose) {
          send(orders, { side: 'buy', symbol: SYMBOL, notional_quote_units: SLEEVE_NOTIONAL, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextClientId('sb') }, 'sleeveBuy', batch.seq, catchup);
        }
      }
    }

    if (fresh) prevClose = close;
    return orders;
  },
});
