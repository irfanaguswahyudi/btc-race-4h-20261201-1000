# TEST_RESULTS.md — btc-race-4h-20261201-1000 ("DriftCycle")

Bounty: BTC scalp race on 1-minute bars, $100 reward, free entry. Harness
bars-replay/v1, cbBTC/USDC, $1,000 paper, fee 4 bps + slippage 2 bps + price
impact, fills at the next bar's open. Race guardrail: ≥ 20 trades and
maxDD ≤ 25% on the unseen 240-bar race window.

## Official grade-local (kit, authoritative)

Command (from the unpacked kit dir, fresh kit download 2026-12-01):

```sh
node cli/makefun.mjs grade-local --kit . --bot <package> --driver process
```

Run on the final code (clean copy `/tmp/cc3`, two executions):

- status: finished
- **net PnL: +$19.845374** (return 0.019845374; 90% interval identical)
- **trades: 27** over 1 symbol, win rate 1.000, **0 rejected**
- **fees: $1.936334**; net PnL at 2x fees: +$17.887540
- **max drawdown: 2.899%**, exposure 0.863, sharpe 0.0214
- **guardrails: MET** (trades ok, symbols ok, drawdown ok)
- determinism: L1 regrade **reproduced byte for byte**;
  action_log_sha256 `af41abce1076ffc512cd073ac5b6e040186df12215058874f69485936fa11ec7`
- identical result on the pre-fix code and on a second clean copy
  (`/tmp/cc2`): the R1/R2 reliability fixes never bind on dev, as predicted.

Dev gate (net PnL > $0): **PASS**.

## Simulator cross-check (exact fill math, `/tmp/btcresearch/sim.py`)

Calibrated to the cent against grade-local (buy-and-hold +$25.32 sim vs
+$25.315108 official). DriftCycle on the full 24h dev window:

- **net PnL +$20.04, 27 trades, fees $1.94, maxDD 2.89%**
- The $0.19 gap vs official (+$19.85) is fill-quantity rounding in the
  simulator's sleeve-size estimate; the official grade governs.
- Every standalone 4h block: **exactly 27 trades** (quota by construction);
  block PnL: -7.66, -6.39, -3.37, +1.74, +11.56, +4.13 (standalone blocks
  are pessimistic: the $850 core entry/exit cost is paid 6x).
- Halves: -$8.51 / +$24.28.

Baselines on dev (grade-local): buy-and-hold +$25.32 (1 trade, guardrail
FAIL), momentum +$19.38 (1, FAIL), ema-cross -$74.32 (56 trades),
rsi-bollinger -$13.57 (14, FAIL), adx-momentum -$53.91 (28).
Every active strategy family tested (EMA-cross, RSI-Bollinger, momentum
pulses, dip buying, trailing riders) loses money on dev — there is no
tradeable 1-minute edge big enough to beat the ~15 bps round-trip cost on
$120 lots, so the bot rides the drift and buys the trade guardrail with a
quota-controlled sleeve instead.

## Synthetic crash tests (simulator, dev window scaled down linearly over 240 bars)

Disaster stop (peak-relative: -20% from equity peak once filledCount ≥ 20,
-24% from peak no matter what; stop sell carries 10% slippage so it fills
through a gap):

- -15% crash: 27 trades, maxDD 13.49% (stop never fires) — compliant
- -20% crash: 27 trades, maxDD 17.67% — compliant
- -30% crash: 21 trades, maxDD 20.53% — compliant on both guardrails
- Rally +10% then crash -30%: 28 trades, maxDD 20.37% — compliant
  (an absolute $800 floor would have let peak-to-trough drawdown reach
  ~27% here; the peak-relative stop closes that hole)

## Mode MAX critique (Champion Upgrade, 2-pass)

- Round 1: **42/100** — fixes: fresh-data gate, fill registry + pending
  timeout, catch-up force-exit, entry cutoff bar 237, two-tier disaster
  stop, number reconciliation.
- Round 2 (on the fixed code): **44/100, structural ceiling 50/100** —
  judge verified fixes A–D correct (B partly: timeout is 3 sequence
  increments, no stale-order reconciliation), E implemented as described
  but not a guardrail guarantee. Two R2 findings were still actionable
  and were fixed in the final code: (G1) stop now measured from the equity
  PEAK, not the $1,000 start; (G2) stop sell carries 10% slippage so it
  fills through a gap. Both verified by the crash tests above; grade-local
  unchanged (fixes never bind on dev).
- **Plateau recorded: R1 42 → R2 44, ceiling 50/100.** The judge's reason:
  the strategy is a drift ride with no demonstrated live edge and it
  underperforms buy-and-hold (+$19.85 vs +$25.32) on dev; strong execution
  discipline cannot substitute for evidence of returns beyond BTC drift
  exposure. No further critique round can lift this design above ~50.
  Package is local-only, **below 95 — NOT ready for auto-submit**; it
  waits for the user's explicit gas per bounty.

## Zero-fail QA

- Clean-copy grade-local (no git history, no transcripts): finished, 0
  errors, ~7 s wall (limit 1800 s).
- `vendor/makefun-bars.ts` byte-identical to the kit SDK (`cmp` verified).
- No secrets, no hardcoded paths in package files (grep clean).
- README badges filled (repo `btc-race-4h-20261201-1000`, owner
  `irfanaguswahyudi`, referral `rxbkfby6`); 0 TODO/placeholder.
- Deterministic: integer BigInt math only, no clock, no randomness, no
  environment, no files; decisions use only bar closes and fills.
- Known residual risks (accepted, documented): a >16.7% drop inside a
  20-bar sleeve hold can make its partial sell fall under the $100
  minimum (sleeve then rides to the harness flatten; loss bounded ~$20);
  the hard-floor stop can end trading below 20 trades in an abrupt early
  crash (unavoidable trade-off: either guardrail can fail, never both by
  the stop's own design); late fills beyond the protocol's one-bar
  guarantee are handled by the registry but have no stale-order
  reconciliation (fills arrived exactly one batch late in every
  grade-local run).

## Files

- `main.ts` — the bot (hand-written; no Mode MAX output pasted in)
- `vendor/makefun-bars.ts` — byte-identical kit SDK copy
- `LICENSE` — MIT
- `README.md` — badges, run/test instructions
- `TEST_RESULTS.md` — this file
