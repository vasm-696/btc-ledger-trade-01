# Strategy

The bot trades ETH, SOL and RAY quoted in BTC, starting from 1 BTC, and
otherwise holds BTC. It is a selective trend follower:

- It tracks EMA12 and EMA32 of each asset's BTC-quoted close and the
  32-step (8-hour) return.
- It buys 30% of total holdings only when price is above EMA32, EMA12 is
  above EMA32, and the 32-step return exceeds +1.3% — a confirmed
  multi-hour uptrend against BTC, strong enough to clear the 0.3% fee
  with room to spare. At most two positions are held at once.
- It sells a whole position when EMA12 falls below EMA32, the 32-step
  return falls below −1.0%, or price falls 3.5% from its highest close
  since entry (trailing stop). After selling, it waits 12 steps before
  re-entering that asset, to avoid whipsaw churn.
- If total equity draws down more than 3% from its peak, it exits any
  position and pauses new entries for 48 steps, because the score
  (final BTC × (1 − worst drawdown)) taxes drawdown twice.
- If no signal has produced a filled trade by step 240, it makes one
  minimal qualifying round trip (buy 20% ETH, sell on the next candle),
  since an untraded entry ranks below every traded one.

The bot keeps its own ledger of cash, quantities and pending orders
(filling at the next candle's open with the 0.3% fee), so sizing and
exposure decisions use actual holdings. It is deterministic, uses no
network and no randomness, and holds BTC whenever no asset shows a
confirmed trend.
