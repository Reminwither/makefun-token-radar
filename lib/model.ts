// The token radar's model: one sealed snapshot in, one ranked board out.
//
// Every genuine pre-token protocol (both gecko_id and symbol null) is scored, so the board is the
// pre-token universe and not a hand-picked list. Before ranking, the model mirrors the snapshot's
// watchlist rule and sets aside wrapped, staked and bridged products of tokens that already trade,
// exchange fronts and versioned duplicates; only the rule's TVL floor is left off, because the board
// ranks below it too. The watchlist is a floor, never a ceiling: every watchlist slug is ranked, and so
// is every other pre-token protocol the snapshot carries that the rule leaves in.
//
// Implied value follows only from the snapshot's own figures:
//
//   peer      = median(mcap_usd / tvl_usd) of the category's tokenised peers (mcap and tvl positive),
//               or the global median ratio when the category has fewer than three such peers
//   base      = tvl_usd * peer
//   momentum  = 1 + clamp(change_7d, -30, 30) / 200          (1 when change_7d is unreported)
//   maturity  = 0.80 under 90 days, 0.95 for 90-364 days, 1.05 for 1-3 years, 1.10 over 3 years,
//               0.95 when the listing date is unknown
//   breadth   = 1 + 0.02 * min(chains.length - 1, 10)
//   implied   = round(base * momentum * maturity * breadth)
//
// Rows are sorted by implied value (TVL descending, slug ascending on a tie) and the ranks are 1..N.
// Where rounding leaves two equal values, the lower row is nudged down one dollar at a time so the
// board is strictly decreasing. No protocol name is ever special-cased: one function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's fixed description, shown in the dashboard header and used by the stated model. */
export interface ModelInfo {
  version: string;
  statement: string;
  global_multiple: number;
  tokenised_peers: number;
  category_min_peers: number;
  momentum_cap: number;
  chain_step: number;
  chain_cap: number;
}

/** One row of board.json: a ranked pre-token protocol and everything the page shows about it. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_multiple: number;
  peer_multiple: number;
  peer_basis: string;
  momentum_factor: number;
  maturity_factor: number;
  chain_factor: number;
  watchlist: boolean;
  why: string[];
  farm_steps: string[];
}

/** The numbers the dashboard's stats strip shows. */
export interface RadarStats {
  ranked: number;
  watchlist_size: number;
  watchlist_covered: number;
  combined_implied_usd: number;
  median_category_multiple: number;
  tokenised_peers: number;
  categories: number;
  chains: number;
}

/** Everything the dashboard renders, derived from the snapshot and the board. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelInfo;
  stats: RadarStats;
  rows: BoardRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const MODEL_VERSION = 'peer-multiple-v2';
const CATEGORY_MIN_PEERS = 3;
const MOMENTUM_CAP = 30;
const CHAIN_CAP = 10;
const CHAIN_STEP = 0.02;

/**
 * The categories the snapshot's watchlist rule sets aside: a bridge carries another chain's token, and
 * the staking and exchange categories carry a wrapped, staked or fronted product of one that trades.
 */
const SET_ASIDE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** A trailing version marker: a space then V2, v2, 2.0, V12 and the like (not a bare number such as "Project 0"). */
const VERSION_MARKER = /\s(?:v\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/i;

/** A whole word wrapped, staked or staking in any case. */
const WRAPPED_STAKED = /\b(?:wrapped|staked|staking)\b/i;

/** An exchange's own entry, from the leading word of its name. */
const EXCHANGE_PREFIX = /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The median of a non-empty list; 0 for an empty one. Sorts a copy, never the caller's array. */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const a = values.slice().sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 === 1 ? a[mid]! : (a[mid - 1]! + a[mid]!) / 2;
}

/** The category key a protocol uses: its own name, or "Other" when DefiLlama names none. */
function categoryKey(category: string | null): string {
  return category === null || category === '' ? 'Other' : category;
}

/** A whole day count from `listed_at` to `as_of`, clamped at zero; null when either date is bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The maturity multiplier from the time a protocol has run without a token. */
export function maturityFactor(age: number | null): number {
  if (age === null) return 0.95;
  if (age < 90) return 0.8;
  if (age < 365) return 0.95;
  if (age <= 1095) return 1.05;
  return 1.1;
}

/** The momentum multiplier from the protocol TVL's seven-day change, when it is reported. */
export function momentumFactor(change: number | null): number {
  if (change === null) return 1;
  return 1 + Math.min(MOMENTUM_CAP, Math.max(-MOMENTUM_CAP, change)) / 200;
}

/** The chain-breadth multiplier: 2% for each chain after the first, capped at ten extra chains. */
export function chainFactor(chainCount: number): number {
  return 1 + CHAIN_STEP * Math.max(0, Math.min(chainCount - 1, CHAIN_CAP));
}

/** A capital ratio a tokenised protocol trades at, or null when it records no usable token or TVL. */
function tokenRatio(p: SnapshotProtocol): number | null {
  if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) return null;
  return p.mcap_usd / p.tvl_usd;
}

/** The peer multiples: the global median ratio, and each category's median with its peer count. */
export interface PeerTable {
  global: number;
  byCategory: Map<string, { peers: number; multiple: number }>;
}

/**
 * The peer table: every protocol whose token trades (mcap and tvl both positive) contributes one
 * mcap/TVL ratio. A category with at least three such peers uses their median; any other category uses
 * the global median across every tokenised protocol.
 */
export function peerTable(snapshot: Snapshot): PeerTable {
  const all: number[] = [];
  const byCategoryRaw = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    const r = tokenRatio(p);
    if (r === null) continue;
    all.push(r);
    const key = categoryKey(p.category);
    const list = byCategoryRaw.get(key) ?? [];
    list.push(r);
    byCategoryRaw.set(key, list);
  }
  const global = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, { peers: number; multiple: number }>();
  for (const [key, ratios] of byCategoryRaw) {
    byCategory.set(key, { peers: ratios.length, multiple: ratios.length >= CATEGORY_MIN_PEERS ? median(ratios) : global });
  }
  return { global, byCategory };
}

/** Whether a protocol records no token at all: both identifiers are null. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * Whether the snapshot's watchlist rule sets a protocol aside: it is a bridge, a wrapped, staked or
 * bridged product of a token that already trades, an exchange's own entry, or a versioned duplicate.
 * The four conditions are the watchlist's own; only its TVL floor is not applied, so a genuine pre-token
 * protocol below the floor is still ranked.
 */
export function isSetAsideProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) return true;
  if (VERSION_MARKER.test(p.name)) return true;
  if (WRAPPED_STAKED.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

// ---------------------------------------------------------------- farm plans

/** The farm-plan families. Every category present in the snapshot maps to one of them. */
export type FarmFamily = 'dex' | 'lending' | 'staking' | 'derivatives' | 'yield' | 'bridge' | 'cdp' | 'launchpad' | 'generic';

const FAMILY_OF: Record<string, FarmFamily> = {
  Dexs: 'dex',
  'Leveraged Farming': 'dex',
  Lending: 'lending',
  'Uncollateralized Lending': 'lending',
  'Collateral Markets': 'lending',
  'Liquid Staking': 'staking',
  'Liquid Restaking': 'staking',
  Restaking: 'staking',
  'Restaked BTC': 'staking',
  'Staking Pool': 'staking',
  'Anchor BTC': 'staking',
  'Decentralized BTC': 'staking',
  Derivatives: 'derivatives',
  'Basis Trading': 'derivatives',
  'Interest Rate Derivatives': 'derivatives',
  'Options Vault': 'derivatives',
  'Prediction Market': 'derivatives',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  'Risk Curators': 'yield',
  'Onchain Capital Allocator': 'yield',
  'Liquidity Manager': 'yield',
  Farm: 'yield',
  RWA: 'yield',
  Indexes: 'yield',
  Insurance: 'yield',
  Bridge: 'bridge',
  'Canonical Bridge': 'bridge',
  'Cross Chain Bridge': 'bridge',
  CDP: 'cdp',
  'CDP Manager': 'cdp',
  Launchpad: 'launchpad',
};

/** The family a category uses. Unknown categories fall back to the generic plan. */
export function familyOf(category: string | null): FarmFamily {
  if (category === null) return 'generic';
  return FAMILY_OF[category] ?? 'generic';
}

type StepBuilder = (name: string, chain: string) => string[];

/**
 * Five steps per family. Every step names the protocol and its main chain and gives one concrete
 * action: set up, use the product, provide capital, join the points programme, and follow the token
 * announcement. The texts are deliberately short enough to sit inside the gate's 20..600 characters.
 */
const TEMPLATES: Record<FarmFamily, StepBuilder> = {
  dex: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Supply a small amount of liquidity to ${name}'s deepest pool on ${chain}, for example a USDC pair, and read the fee tier and impermanent-loss range before adding more.`,
    `Make one swap or add one more liquidity position each week through ${name} on ${chain} so the wallet shows steady qualifying activity.`,
    `Open ${name}'s points, leaderboard or rewards page for ${chain} and join its programme if it lists one, using the same wallet you farm with.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and keep the position open until the protocol says the reward snapshot has passed.`,
  ],
  lending: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Supply a blue-chip asset such as USDC or ETH to ${name} on ${chain}, and note the supply rate and the collateral factor the market reports.`,
    `Borrow a small, safe amount against that collateral on ${name} and repay part of it each week so the wallet shows both supply and borrow activity.`,
    `Open ${name}'s points or rewards page for ${chain} and join its programme if it runs one, keeping the same wallet and the same position.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and keep the position healthy until the reward snapshot has passed.`,
  ],
  staking: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Stake a small amount of ${chain}'s native asset through ${name} and keep the liquid staking receipt token it issues in the same wallet.`,
    `Use the receipt in one more ${name} action on ${chain}, such as restaking it or supplying it to a partner pool, to widen your on-chain footprint.`,
    `Open ${name}'s points or rewards page for ${chain} and join its programme if it runs one, holding the receipt token through the season.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and keep the stake open until the protocol says the snapshot has passed.`,
  ],
  derivatives: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Deposit a small USDC margin balance into ${name} on ${chain} and open one low-leverage position to learn the interface before sizing up.`,
    `Trade or hedge a small size each week on ${name} and keep the margin funded so the wallet shows activity across more than one snapshot.`,
    `Open ${name}'s points, volume or rewards page for ${chain} and join its programme if it lists one, staying inside the risk limits you set.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and unwind the position only after the reward snapshot has passed.`,
  ],
  yield: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Deposit a small amount of USDC or ETH into ${name}'s main vault on ${chain}, and read the vault's fee and strategy before you commit more capital.`,
    `Add to or rebalance the position once a week on ${name} so the wallet shows repeated deposits and withdrawals across snapshots on ${chain}.`,
    `Open ${name}'s points or rewards page for ${chain} and join its programme if it runs one, keeping the vault shares in the same wallet.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and keep the position open until the protocol says the snapshot has passed.`,
  ],
  bridge: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Bridge a small amount of USDC to ${chain} through ${name}, and confirm the receiving address and the fee before you sign the transfer.`,
    `Use the bridged funds in one more ${name} action, such as a swap on ${chain} or a transfer back, so the wallet has volume on both sides.`,
    `Open ${name}'s points or rewards page for ${chain} and join its programme if it runs one, keeping a record of every bridge transaction.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and keep bridging small amounts until the reward snapshot has passed.`,
  ],
  cdp: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Open a ${name} vault on ${chain} by depositing collateral such as ETH or a liquid staking token, and mint only a small share of the allowed stablecoin.`,
    `Repay and adjust the vault once a week on ${name} to keep it healthy and to show repeated activity across the protocol's snapshots.`,
    `Open ${name}'s points or rewards page for ${chain} and join its programme if it runs one, keeping the vault above its minimum collateral ratio.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and keep the vault open until the reward snapshot has passed.`,
  ],
  launchpad: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Create a ${name} account on ${chain} and complete its identity or allowlist steps early, before any sale or points season opens.`,
    `Take part in one ${name} launch or quest on ${chain} with a small allocation, and keep the transaction receipt as proof of participation.`,
    `Open ${name}'s points or rewards page for ${chain} and join its programme if it runs one, using the same allowlisted wallet throughout.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and take part in each season until the reward snapshot has passed.`,
  ],
  generic: (name, chain) => [
    `Create a self-custody wallet on ${chain} funded only with the capital you plan to farm, and bookmark ${name}'s official app before you connect it.`,
    `Try ${name}'s main product on ${chain} with a small amount, such as a deposit, a swap or a mint, and keep the transaction receipt.`,
    `Repeat one qualifying action each week on ${name} so the wallet stays active across the protocol's snapshots on ${chain}.`,
    `Open ${name}'s points or rewards page for ${chain} and join its programme if it runs one, using the same wallet you farm with.`,
    `Follow ${name}'s official channels for a token or airdrop announcement, and keep the position open until the reward snapshot has passed.`,
  ],
};

/** A step trimmed to the gate's 20..600 characters; too-long text is cut, too-short text padded. */
export function fitStep(text: string): string {
  let s = text.replace(/\s+/g, ' ').trim();
  if (s.length > 600) s = `${s.slice(0, 596).trimEnd()}...`;
  if (s.length < 20) s = `${s} Check the protocol's official page for details.`.trim();
  return s;
}

/** How much capital one farm position needs, scaled to the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 250;
  if (tvl >= 1_000_000_000) return 150;
  if (tvl >= 100_000_000) return 100;
  return 50;
}

/** How long to keep a position open, from the protocol's age: younger protocols need longer. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** A protocol's five farm steps, from its category, name and main chain, each with a cost and a time. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const costs = [
    { cost: 'under $3 of gas', time: '10 minutes' },
    { cost: `about $${capital} of capital and $5 of gas`, time: '15 minutes to set up' },
    { cost: 'about $2-5 of gas a week', time: '10 minutes a week' },
    { cost: 'free to join, and never pay to claim', time: `${hold} days` },
    { cost: 'free', time: '5 minutes, then check weekly' },
  ];
  return TEMPLATES[familyOf(p.category)](p.name, chain).map((text, i) => {
    const c = costs[i]!;
    return fitStep(`${text} Cost: ${c.cost}. Time: ${c.time}.`);
  });
}

// ---------------------------------------------------------------- the board

const fmtPct = (n: number): string => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
const fmtMult = (n: number): string => `${n.toFixed(3)}x`;
const fmtAge = (days: number): string => (days >= 730 ? `${(days / 365).toFixed(1)}y` : `${Math.round(days)}d`);

/**
 * The protocols the board ranks: every genuine pre-token protocol, minus the wrapped, staked, bridged,
 * exchange-front and versioned entries the watchlist rule sets aside, plus any watchlist slug for safety.
 */
function rankableProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const watchlist = new Set(snapshot.watchlist);
  return snapshot.protocols.filter(
    (p) => (isPreToken(p) || watchlist.has(p.slug)) && !isSetAsideProduct(p),
  );
}

/**
 * The ranked board: every pre-token protocol scored by the peer-multiple model, sorted by implied value
 * (TVL descending, slug ascending on a tie), ranks 1..N, strictly decreasing implied values.
 */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const peers = peerTable(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const scored = rankableProtocols(snapshot).map((p) => {
    const key = categoryKey(p.category);
    const peer = peers.byCategory.get(key);
    const multiple = peer?.multiple ?? peers.global;
    const peerCount = peer?.peers ?? 0;
    const peerBasis = peerCount >= CATEGORY_MIN_PEERS
      ? `median of ${peerCount} tokenised ${key} peers`
      : `global median (${peerCount} tokenised ${key} peer${peerCount === 1 ? '' : 's'})`;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const momentum = momentumFactor(p.change_7d);
    const maturity = maturityFactor(age);
    const breadth = chainFactor(p.chains.length);
    const raw = p.tvl_usd * multiple * momentum * maturity * breadth;
    const implied = Math.max(1, Math.round(raw));
    const why = [
      `Peer multiple ${fmtMult(multiple)} — ${peerBasis}.`,
      p.change_7d === null
        ? 'Momentum not reported — no 7-day adjustment (1.000x).'
        : `Momentum ${fmtPct(p.change_7d)} over 7 days, capped at ±${MOMENTUM_CAP}% → ${fmtMult(momentum)}.`,
      age === null
        ? `Maturity listing date unknown → ${fmtMult(maturity)}.`
        : `Maturity ${fmtAge(age)} since listing → ${fmtMult(maturity)}.`,
      `Chain breadth ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'} → ${fmtMult(breadth)}.`,
    ];
    return {
      p,
      implied,
      multiple,
      peerBasis,
      momentum,
      maturity,
      breadth,
      age,
      why,
    };
  });

  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  for (let i = 1; i < scored.length; i++) {
    if (scored[i]!.implied >= scored[i - 1]!.implied) scored[i]!.implied = scored[i - 1]!.implied - 1;
  }

  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    age_days: s.age,
    implied_value_usd: s.implied,
    implied_multiple: round4(s.p.tvl_usd > 0 ? s.implied / s.p.tvl_usd : 0),
    peer_multiple: round4(s.multiple),
    peer_basis: s.peerBasis,
    momentum_factor: round4(s.momentum),
    maturity_factor: round4(s.maturity),
    chain_factor: round4(s.breadth),
    watchlist: watchlist.has(s.p.slug),
    why: s.why,
    farm_steps: farmSteps(s.p, s.age),
  }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const peers = peerTable(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const covered = snapshot.watchlist.filter((slug) => board.some((r) => r.slug === slug)).length;
  const combined = board.reduce((sum, r) => sum + r.implied_value_usd, 0);
  const categoryMultiples = new Map<string, number>();
  for (const r of board) {
    const key = categoryKey(r.category);
    if (!categoryMultiples.has(key)) categoryMultiples.set(key, r.peer_multiple);
  }
  const chains = new Set<string>();
  for (const r of board) for (const c of r.chains) chains.add(c);

  const model: ModelInfo = {
    version: MODEL_VERSION,
    statement:
      `The radar first sets aside wrapped, staked and bridged products of tokens that already trade, ` +
      `exchange fronts and versioned duplicates — the same rule as the snapshot's watchlist, minus its ` +
      `TVL floor — and ranks only genuine pre-token protocols. Each is valued at its TVL times the median ` +
      `market-cap-to-TVL multiple of its category's tokenised peers (the global median when a category ` +
      `has fewer than ${CATEGORY_MIN_PEERS}). Three adjustments follow: 7-day TVL momentum, clamped to ` +
      `±${MOMENTUM_CAP}% and divided by 200; age since listing, from 0.80x under 90 days to 1.10x over ` +
      `three years; and chain breadth, ${CHAIN_STEP * 100}% for each chain beyond the first, capped at ${CHAIN_CAP}.`,
    global_multiple: round4(peers.global),
    tokenised_peers: snapshot.protocols.filter((p) => tokenRatio(p) !== null).length,
    category_min_peers: CATEGORY_MIN_PEERS,
    momentum_cap: MOMENTUM_CAP,
    chain_step: CHAIN_STEP,
    chain_cap: CHAIN_CAP,
  };

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    stats: {
      ranked: board.length,
      watchlist_size: snapshot.watchlist.length,
      watchlist_covered: covered,
      combined_implied_usd: combined,
      median_category_multiple: round4(median([...categoryMultiples.values()])),
      tokenised_peers: model.tokenised_peers,
      categories: categoryMultiples.size,
      chains: chains.size,
    },
    rows: board,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- input and output

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/**
 * Why a board is not one the gate will take, or null: size, coverage, ranks, order, implied values and
 * farm steps. This is the model's own check; main.ts prints the result of every run.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside the gate's 100..4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `${r.slug} appears twice`;
    seen.add(r.slug);
    if (typeof r.name !== 'string' || r.name.trim() === '') return `${r.slug} has no name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
    if (board[i]!.implied_value_usd === board[i - 1]!.implied_value_usd) return `rows ${i} and ${i + 1} share implied value $${board[i]!.implied_value_usd}`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `${r.slug} has ${Array.isArray(steps) ? steps.length : 0} farm steps`;
    for (const raw of steps) {
      const s = typeof raw === 'string' ? raw.trim() : '';
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
