[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Reminwither/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Reminwither/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Launch Radar

A program and an offline dashboard for make.fun's token-radar-01 bounty. `main.ts` reads the sealed DefiLlama snapshot, sets aside wrapped, staked and bridged products of tokens that already trade, exchange fronts and versioned duplicates, ranks the genuine pre-token protocols that remain, writes `board.json`, emits the dashboard's `data.js`, copies the dashboard and screenshots, and builds `dossier.json` with the vendored dossier library.

**Model.** The radar first sets aside wrapped, staked and bridged products of tokens that already trade, exchange fronts and versioned duplicates — the same rule as the snapshot's watchlist, minus its TVL floor — and ranks only genuine pre-token protocols. A ranked protocol's implied value is its TVL times the median market-cap-to-TVL multiple of its category's tokenised peers (the global median when a category has fewer than three such peers), then adjusted multiplicatively for 7-day TVL momentum (clamped to ±30%, divided by 200), age since listing (0.80x under 90 days up to 1.10x over three years), and chain breadth (2% for each chain beyond the first, capped at ten). Ties in rounded value are nudged down one dollar so ranks 1..N are strictly decreasing.

**Board.** 198 protocols ranked, all 40 watchlist slugs covered, implied values from about $734M down to $739K, and a five-step farm plan per protocol with a stated cost and time.

**Dashboard.** Search, category, chain and sort controls; visible watchlist markers; a detail panel with the rank factors and numbered farm plan; URL state via `?q=`, `?category=`, `?slug=`; and no network resources.
