# btc-race-4h-20261201-1000

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/irfanaguswahyudi/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/irfanaguswahyudi/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

DriftCycle: a cbBTC scalp-race bot for make.fun's "BTC scalp race on 1-minute bars" bounty. It rides the drift with an $850 core position bought on the first bar and never sold, and buys the 20-trade guardrail with a small $120 sleeve governed by a quota controller (26 filled trades, catch-up mode from bar 180, forced exit of any sleeve open at bar 180, no new sleeve after bar 237) instead of chasing a 1-minute edge that does not cover the ~15 bps round-trip cost. A two-tier disaster stop sells everything if equity falls 20% below its peak once the 20-trade bar is cleared, or 24% below peak no matter what, so a crash cannot breach the 25% drawdown guardrail.

## Run it

```sh
node main.ts
```

The grader runs `node /bot/main.ts` against the bars-replay/v1 harness (hello → one batch per 1-minute bar → done). No install step, no network, no wall clock: standard library plus the vendored `vendor/makefun-bars.ts` shim (byte-identical copy of the kit SDK) only.

## Test it

```sh
node cli/makefun.mjs grade-local --kit <path-to-kit> --bot . --driver process
```

(from inside the unpacked kit for slug `btc-race-4h-20261201-1000`). See `TEST_RESULTS.md` for the verified numbers: official dev grade-local net PnL +$19.85, 27 trades, fees $1.94, max drawdown 2.90%, deterministic (two executions reproduce byte for byte).

---

<sub>Entered on [make.fun](https://make.fun/?ref=rxbkfby6&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
