[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/vasm-696/btc-ledger-trade-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/vasm-696/btc-ledger-trade-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger — selective trend follower

A bot for the make.fun BTC Ledger bounty (`btc-ledger/v1`): start with 1 BTC,
trade ETH/SOL/RAY quoted in BTC on 15-minute candles for 288 steps, 0.3% fee
per trade, minimum trade 20% of total holdings, score = final BTC ×
(1 − worst drawdown). An entry with no filled trade ranks below every traded
entry.

## Strategy

`main.ts` (Node, no imports) speaks the line protocol and keeps its own
ledger (cash, quantities, pending orders filling at the next candle's open).

- **Entry:** buy 30% of total holdings only when price > EMA32, EMA12 > EMA32,
  and the 32-step (8h) return exceeds +1.3%. At most two positions at once.
- **Exit:** sell the whole position when EMA12 < EMA32, the 32-step return
  falls below −1.0%, or price falls 3.5% from its highest close since entry.
  Then a 12-step cooldown before re-entering that asset.
- **Risk guards:** if equity draws down more than 3% from its peak, exit and
  pause new entries for 48 steps. If no signal has traded by step 240, make
  one minimal qualifying round trip (buy 20% ETH, sell next candle) instead
  of finishing untraded.
- Otherwise hold BTC. No leverage, no shorting, fully deterministic.

The design is deliberately selective: with a 0.3% fee per trade and a score
that taxes drawdown on top of the loss, churn is expensive, so the bot only
trades confirmed multi-hour trends and otherwise sits in BTC.

## Local results (practice window)

Graded locally with the kit CLI (`grade-local --driver process --worktree`)
on the practice window (2026-12-01 → 2026-12-04, 288 steps):

- Score: **1.038643533404 BTC** (1,038,643,533,404 pBTC)
- Final BTC: 1.057474886065 BTC
- Worst drawdown: 1.7807%
- Trades: 10 (ETH 1, SOL 3, RAY 6), fees ≈ 0.0109 BTC

## Stress tests

An independent simulator (verified to reproduce the grade-local score
exactly) was used for robustness checks rather than parameter fitting:

- **Double fees (0.6%/trade):** score 1.02742 BTC — still above 1.
- **Parameter perturbations** (entry threshold 1.0%/1.6%, trailing stop
  2.5%/4.5%, EMA spans 8/16 and 24/40, position size 20%/40%): scores range
  1.0217–1.0405 BTC, all above 1, no cliff at the chosen parameters.
- **Sub-windows:** each 96-step third run standalone scores 0.9839 / 0.9896 /
  1.0466 — the practice gain came mostly from the final day's alt-vs-BTC
  rally, and the flat/down thirds lose only ~1–1.6%, which is the intended
  profile: small bleed in chop, participation in a real trend.

## Files

- `main.ts` — the bot (entrypoint)
- `STRATEGY.md` — how the bot decides
- `LICENSE` — MIT
