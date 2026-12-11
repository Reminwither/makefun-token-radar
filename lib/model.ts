// The token radar's model: one sealed snapshot in, one ranked board out.
//
// Every genuine pre-token protocol (both gecko_id and symbol null) is scored, so the board is the
// pre-token universe and not a hand-picked list. Before ranking, the model mirrors the snapshot's
// watchlist rule and sets aside wrapped, staked and bridged products of tokens that already trade,
// exchange fronts, versioned duplicates and cross-chain bridge fronts; only the rule's TVL floor is
// left off, because the board ranks below it too. Protocols recording a token are peers only: they set
// the multiples and never appear as rows. The watchlist is a floor, never a ceiling.
//
// Implied value follows only from the snapshot's own figures (peer-multiple-v3):
//
//   ratio      = winsorise(mcap_usd / tvl_usd, 0.005, 1.0) for a protocol whose token trades
//   peer       = exp((n*ln(categoryMedian) + 4*ln(globalMedian)) / (n + 4)), n the category's tokenised
//                peers; the global median when n is zero (log shrinkage, no small-sample cliff)
//   propensity = clamp(((tokenised + 8*globalRate) / (total + 8)) / globalRate, 0.35, 1.10)
//   momentum   = 1 + clamp(change_7d, -30, 30)/200 * tvl/(tvl + 50,000,000)   (1 when unreported)
//   maturity   = 0.90 when the age is unknown, else 0.80 + 0.30*(1 - exp(-ageDays/730))
//   breadth    = 1 + 0.08 * min(1, ln(max(1, chains)) / ln(16))
//   implied    = round(tvl * peer * propensity * momentum * maturity * breadth)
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
  global_token_rate: number;
  tokenised_peers: number;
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
  peer_count: number;
  propensity_factor: number;
  category_tokenised: number;
  category_total: number;
  momentum_factor: number;
  maturity_factor: number;
  chain_factor: number;
  watchlist: boolean;
  why: string[];
  farm_steps: string[];
  farm_total_cost: string;
  farm_total_time: string;
}

/** The numbers the dashboard's stats strip shows. */
export interface RadarStats {
  ranked: number;
  watchlist_size: number;
  watchlist_covered: number;
  combined_implied_usd: number;
  median_implied_usd: number;
  median_category_multiple: number;
  tokenised_peers: number;
  categories: number;
  chains: number;
}

/** One line of the exclusion ledger: what was set aside, and how many. */
export interface ExclusionLine {
  label: string;
  count: number;
}

/** One row of the methodology peer table: a board category and the peers that set its multiple. */
export interface PeerRow {
  category: string;
  peers: number;
  median: number | null;
  multiple: number;
  tokenised: number;
  total: number;
  propensity: number;
}

/** The model evidence the dashboard renders: global figures, exclusions and the peer table. */
export interface Methodology {
  global_multiple: number;
  global_token_rate: number;
  tokenised_peers: number;
  exclusions: ExclusionLine[];
  peer_table: PeerRow[];
}

/** Everything the dashboard renders, derived from the snapshot and the board. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelInfo;
  stats: RadarStats;
  methodology: Methodology;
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
const MODEL_VERSION = 'peer-multiple-v3';
const SHRINK_PRIOR = 4;
const WINSOR_MIN = 0.005;
const WINSOR_MAX = 1;
const PROPENSITY_PRIOR = 8;
const PROPENSITY_MIN = 0.35;
const PROPENSITY_MAX = 1.1;
const MOMENTUM_CAP = 30;
const MOMENTUM_DEPTH = 50_000_000;
const MATURITY_TAU = 730;
const BREADTH_CAP = 0.08;
const BREADTH_SCALE = Math.log(16);

/**
 * The categories the snapshot's watchlist rule sets aside: a bridge carries another chain's token, and
 * the staking and exchange categories carry a wrapped, staked or fronted product of one that trades.
 */
const SET_ASIDE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** The ledger's stable order for set-aside categories, whatever order the snapshot stores them in. */
const SET_ASIDE_ORDER = [
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
];

/** A readable ledger label for each set-aside category. */
const SET_ASIDE_LABELS: Record<string, string> = {
  CEX: 'CEX fronts set aside',
  Bridge: 'Bridge products set aside',
  'Canonical Bridge': 'Canonical Bridge products set aside',
  'Cross Chain Bridge': 'Cross Chain Bridge products set aside',
  'Liquid Staking': 'Liquid Staking products set aside',
  'Liquid Restaking': 'Liquid Restaking products set aside',
  'Restaked BTC': 'Restaked BTC products set aside',
};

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

/** The smooth maturity multiplier from the time a protocol has run without a token. */
export function maturityFactor(age: number | null): number {
  if (age === null) return 0.9;
  return 0.8 + 0.3 * (1 - Math.exp(-age / MATURITY_TAU));
}

/** The momentum multiplier, damped for small TVL so a thin protocol's swing cannot dominate. */
export function momentumFactor(change: number | null, tvl: number): number {
  if (change === null) return 1;
  const depth = tvl / (tvl + MOMENTUM_DEPTH);
  return 1 + (Math.min(MOMENTUM_CAP, Math.max(-MOMENTUM_CAP, change)) / 200) * depth;
}

/** The chain-breadth multiplier: up to 8%, scaled by log(chains) over log(16). */
export function chainFactor(chainCount: number): number {
  const scaled = Math.log(Math.max(1, chainCount)) / BREADTH_SCALE;
  return 1 + BREADTH_CAP * Math.min(1, scaled);
}

/** A capital ratio a tokenised protocol trades at, or null when it records no usable token or TVL. */
function tokenRatio(p: SnapshotProtocol): number | null {
  if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) return null;
  return p.mcap_usd / p.tvl_usd;
}

/** A ratio clamped to the winsorising bounds before it can enter a median. */
function winsorised(ratio: number): number {
  return Math.min(WINSOR_MAX, Math.max(WINSOR_MIN, ratio));
}

/** One category's peer evidence: tokenised peers, their raw median, and the shrunk multiple. */
export interface PeerStat {
  peers: number;
  median: number | null;
  multiple: number;
}

/** The peer multiples: the global median ratio, and each category's shrunk multiple. */
export interface PeerTable {
  global: number;
  byCategory: Map<string, PeerStat>;
}

/**
 * The peer table: every protocol whose token trades (mcap and tvl both positive) contributes one
 * winsorised mcap/TVL ratio. A category's multiple is its raw median shrunk toward the global median in
 * log space with a prior of four peers, so a thin category moves toward the global rather than jumping
 * to it; a category with no tokenised peers uses the global median.
 */
export function peerTable(snapshot: Snapshot): PeerTable {
  const all: number[] = [];
  const byCategoryRaw = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    const r = tokenRatio(p);
    if (r === null) continue;
    const w = winsorised(r);
    all.push(w);
    const key = categoryKey(p.category);
    const list = byCategoryRaw.get(key) ?? [];
    list.push(w);
    byCategoryRaw.set(key, list);
  }
  const global = all.length > 0 ? median(all) : 0.2;
  const logGlobal = Math.log(global);
  const byCategory = new Map<string, PeerStat>();
  for (const [key, ratios] of byCategoryRaw) {
    const n = ratios.length;
    const raw = median(ratios);
    const multiple = n > 0
      ? Math.exp((n * Math.log(raw) + SHRINK_PRIOR * logGlobal) / (n + SHRINK_PRIOR))
      : global;
    byCategory.set(key, { peers: n, median: n > 0 ? raw : null, multiple });
  }
  return { global, byCategory };
}

/** A category's tokenisation share and its propensity factor. */
export interface CategoryStat {
  total: number;
  tokenised: number;
  propensity: number;
}

/** The snapshot-wide token rate and each category's shrunk propensity factor. */
export interface Tokenisation {
  globalRate: number;
  byCategory: Map<string, CategoryStat>;
}

/**
 * Tokenisation propensity, from the snapshot itself: a category's share of protocols recording a token
 * (gecko_id or symbol), shrunk toward the global share with a prior of eight protocols, divided by the
 * global share and clamped to [0.35, 1.10]. A category that rarely tokenises is discounted, never
 * excluded; a category that tokenises more than the snapshot average is lifted at most 10%.
 */
export function tokenisation(snapshot: Snapshot): Tokenisation {
  let total = 0;
  let tokenised = 0;
  const raw = new Map<string, { total: number; tokenised: number }>();
  for (const p of snapshot.protocols) {
    const hasToken = p.gecko_id !== null || p.symbol !== null;
    total++;
    if (hasToken) tokenised++;
    const key = categoryKey(p.category);
    const entry = raw.get(key) ?? { total: 0, tokenised: 0 };
    entry.total++;
    if (hasToken) entry.tokenised++;
    raw.set(key, entry);
  }
  const globalRate = total > 0 && tokenised > 0 ? tokenised / total : 1;
  const byCategory = new Map<string, CategoryStat>();
  for (const [key, entry] of raw) {
    const shrunk = (entry.tokenised + PROPENSITY_PRIOR * globalRate) / (entry.total + PROPENSITY_PRIOR);
    const factor = Math.min(PROPENSITY_MAX, Math.max(PROPENSITY_MIN, shrunk / globalRate));
    byCategory.set(key, { total: entry.total, tokenised: entry.tokenised, propensity: factor });
  }
  return { globalRate, byCategory };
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

/** Steps 2 and 3 by family: use the product, then keep it active. Steps 1, 4 and 5 are built below. */
type CoreBuilder = (name: string, chain: string) => [string, string];

const CORE: Record<FarmFamily, CoreBuilder> = {
  dex: (name, chain) => [
    `Supply a small amount of liquidity to ${name}'s deepest pool on ${chain}, for example a USDC pair, and read the fee tier and impermanent-loss range before adding more.`,
    `Make one swap or add one more liquidity position each week through ${name} on ${chain} so the wallet shows steady qualifying activity.`,
  ],
  lending: (name, chain) => [
    `Supply a blue-chip asset such as USDC or ETH to ${name} on ${chain}, and note the supply rate and the collateral factor the market reports.`,
    `Borrow a small, safe amount against that collateral on ${name} and repay part of it each week so the wallet shows both supply and borrow activity.`,
  ],
  staking: (name, chain) => [
    `Stake a small amount of ${chain}'s native asset through ${name} and keep the liquid staking receipt token it issues in the same wallet.`,
    `Use the receipt in one more ${name} action on ${chain}, such as restaking it or supplying it to a partner pool, to widen your on-chain footprint.`,
  ],
  derivatives: (name, chain) => [
    `Deposit a small USDC margin balance into ${name} on ${chain} and open one low-leverage position to learn the interface before sizing up.`,
    `Trade or hedge a small size each week on ${name} and keep the margin funded so the wallet shows activity across more than one snapshot.`,
  ],
  yield: (name, chain) => [
    `Deposit a small amount of USDC or ETH into ${name}'s main vault on ${chain}, and read the vault's fee and strategy before you commit more capital.`,
    `Add to or rebalance the position once a week on ${name} so the wallet shows repeated deposits and withdrawals across snapshots on ${chain}.`,
  ],
  bridge: (name, chain) => [
    `Bridge a small amount of USDC to ${chain} through ${name}, and confirm the receiving address and the fee before you sign the transfer.`,
    `Use the bridged funds in one more ${name} action, such as a swap on ${chain} or a transfer back, so the wallet has volume on both sides.`,
  ],
  cdp: (name, chain) => [
    `Open a ${name} vault on ${chain} by depositing collateral such as ETH or a liquid staking token, and mint only a small share of the allowed stablecoin.`,
    `Repay and adjust the vault once a week on ${name} to keep it healthy and to show repeated activity across the protocol's snapshots.`,
  ],
  launchpad: (name, chain) => [
    `Create a ${name} account on ${chain} and complete its identity or allowlist steps early, before any sale or points season opens.`,
    `Take part in one ${name} launch or quest on ${chain} with a small allocation, and keep the transaction receipt as proof of participation.`,
  ],
  generic: (name, chain) => [
    `Try ${name}'s main product on ${chain} with a small amount, such as a deposit, a swap or a mint, and keep the transaction receipt.`,
    `Repeat one qualifying action each week on ${name} so the wallet stays active across the protocol's snapshots on ${chain}.`,
  ],
};

/** A family-flavoured verb for step 1, so the opening action differs by product type. */
const FAMILY_ACTION: Record<FarmFamily, string> = {
  dex: 'provide liquidity',
  lending: 'supply and borrow',
  staking: 'stake and restake',
  derivatives: 'trade or hedge',
  yield: 'deposit into a vault',
  bridge: 'bridge and route',
  cdp: 'open and manage a vault',
  launchpad: 'take part in launches',
  generic: 'use the product',
};

/** The category-specific risk sentence; a family fallback covers every other category. */
const RISK_BY_CATEGORY: Record<string, string> = {
  RWA: 'KYC and eligibility checks plus redemption windows come before any deposit',
  CDP: 'keep collateral at least 50% above the liquidation threshold and set a price alert',
  'CDP Manager': 'keep collateral at least 50% above the liquidation threshold and set a price alert',
  Derivatives: 'check the funding rate sign, use isolated margin, and keep the liquidation price at least 40% away',
  'Basis Trading': 'check the funding rate sign, use isolated margin, and keep the liquidation price at least 40% away',
  'Risk Curators': 'read which underlying markets the vault allocates to, its curator fee, and its withdrawal queue',
  'Onchain Capital Allocator': 'read which underlying markets the vault allocates to, its curator fee, and its withdrawal queue',
  Chain: 'this may never tokenise, so treat usage as the product rather than a farm',
  Payments: 'this may never tokenise, so treat usage as the product rather than a farm',
  'Stablecoin Wrapper': 'watch the peg and redemption terms, because depeg risk is the position risk',
  Lending: 'rates move fast, so check borrow caps and utilisation',
  Dexs: 'impermanent loss hits volatile pairs, so prefer stable pairs for a points farm',
  Restaking: 'slashing risk and the unbonding lockup are the real costs',
  'Staking Pool': 'slashing risk and the unbonding lockup are the real costs',
  Yield: 'read the strategy and the lockup terms before committing',
  'Yield Aggregator': 'read the strategy and the lockup terms before committing',
  'Liquidity Manager': 'read the strategy and the lockup terms before committing',
  Insurance: 'check what the cover actually pays and the claims history',
  CeDeFi: 'counterparty and custody risk sit behind the yield',
  'Prediction Market': 'check jurisdiction restrictions before trading',
};

const RISK_BY_FAMILY: Record<FarmFamily, string> = {
  dex: 'impermanent loss and contract risk apply, so start with a small position',
  lending: 'rates and liquidation risk move fast, so start with a small position',
  staking: 'slashing and unbonding risk apply, so start with a small position',
  derivatives: 'funding and liquidation risk apply, so start with a small position',
  yield: 'strategy and lockup risk apply, so start with a small position',
  bridge: 'bridge and contract risk apply, so start with a small position',
  cdp: 'liquidation risk applies, so keep the vault well collateralised',
  launchpad: 'allocation and lockup risk apply, so start with a small position',
  generic: 'contract risk is real, so start with a small position and verify the app',
};

/** The category risk sentence, capitalised, falling back to the family's concrete risk. */
function riskSentence(category: string | null): string {
  const note = RISK_BY_CATEGORY[categoryKey(category)] ?? RISK_BY_FAMILY[familyOf(category)];
  return `${note.charAt(0).toUpperCase()}${note.slice(1)}.`;
}

/** The chain tiers the gas estimates follow. */
type GasKind = 'ethereum' | 'l2' | 'solana' | 'bitcoin' | 'other';

const L2_CHAINS = new Set([
  'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Mantle', 'Ink', 'Starknet', 'xDai', 'Morph',
  'Linea', 'Scroll', 'zkSync Era', 'Blast', 'Taiko', 'Unichain',
]);

function gasKind(chain: string): GasKind {
  if (chain === 'Ethereum') return 'ethereum';
  if (chain === 'Solana') return 'solana';
  if (chain === 'Bitcoin') return 'bitcoin';
  if (L2_CHAINS.has(chain)) return 'l2';
  return 'other';
}

interface GasTier {
  setup: string;
  weekly: string;
  setupMin: number;
}

/** The setup and weekly gas wording for a chain tier. Ethereum never claims "under $3 of gas". */
function gasTier(chain: string): GasTier {
  switch (gasKind(chain)) {
    case 'ethereum':
      return { setup: '$15-40 of gas at typical mainnet prices', weekly: '$8-25 of gas a week', setupMin: 45 };
    case 'l2':
      return { setup: 'under $1 of gas', weekly: 'under $1 of gas a week', setupMin: 30 };
    case 'solana':
      return { setup: 'under $0.05 of gas', weekly: 'under $0.05 of gas a week', setupMin: 30 };
    case 'bitcoin':
      return { setup: '$2-15 of network fees', weekly: '$2-15 of network fees a week', setupMin: 40 };
    default:
      return { setup: '$0.10-2 of gas', weekly: '$0.10-2 of gas a week', setupMin: 35 };
  }
}

/** The funding route for step 1, named by chain tier. */
function fundingRoute(chain: string, capital: string): string {
  switch (gasKind(chain)) {
    case 'ethereum':
      return `bridge ${capital} of stablecoins to Ethereum and keep a gas buffer for mainnet fees`;
    case 'l2':
      return `bridge ${capital} of stablecoins to ${chain} and keep a small gas balance`;
    case 'solana':
      return `buy SOL for fees and fund ${capital} of stablecoins on Solana`;
    case 'bitcoin':
      return `move ${capital} of BTC on Bitcoin and keep a fee buffer`;
    default:
      return `fund ${capital} of stablecoins on ${chain} and keep a gas balance`;
  }
}

/** The gas a season's worth of hold days implies for a chain tier. */
function gasSeason(chain: string, hold: number): string {
  const weeks = Math.max(1, Math.ceil(hold / 7));
  switch (gasKind(chain)) {
    case 'ethereum':
      return `$${15 + 8 * weeks}-${40 + 25 * weeks} of gas`;
    case 'bitcoin':
      return `$${2 + 2 * weeks}-${15 + 15 * weeks} of network fees`;
    case 'l2':
      return `under $${weeks + 1} of gas`;
    case 'solana':
      return `under $${(0.05 * (weeks + 1)).toFixed(2)} of gas`;
    default: {
      const low = (0.1 + 0.1 * weeks).toFixed(2);
      const high = (2 + 2 * weeks).toFixed(2);
      return `$${low}-${high} of gas`;
    }
  }
}

/** A step trimmed to the gate's 20..600 characters; too-long text is cut, too-short text padded. */
export function fitStep(text: string): string {
  let s = text.replace(/\s+/g, ' ').trim();
  if (s.length > 600) s = `${s.slice(0, 596).trimEnd()}...`;
  if (s.length < 20) s = `${s} Check the protocol's official page for details.`.trim();
  return s;
}

/** How much capital one farm position needs, scaled to the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 1_000;
  if (tvl >= 250_000_000) return 500;
  if (tvl >= 100_000_000) return 250;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

/** How long to keep a position open, from the protocol's age: younger protocols need longer. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** A protocol's five farm steps plus the season's total cost and time. */
export interface FarmPlan {
  steps: string[];
  total_cost: string;
  total_time: string;
}

/**
 * Five steps: fund a wallet sized to the protocol's TVL on its chain tier, use the product with a
 * category-specific risk, keep it active, register the farming wallet in the points programme, and hold
 * through the snapshot. The totals are computed from capital, gas tier and hold days.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null): FarmPlan {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const category = categoryKey(p.category);
  const family = familyOf(p.category);
  const capital = capitalFor(p.tvl_usd);
  const capitalText = `$${capital.toLocaleString('en-US')}`;
  const hold = holdDaysFor(age);
  const gas = gasTier(chain);
  const route = fundingRoute(chain, capitalText);
  const [core2, core3] = CORE[family](p.name, chain);
  const steps = [
    `Set up a self-custody ${chain} wallet for ${p.name} with about ${capitalText} of capital: ${route}. Bookmark the official app before you ${FAMILY_ACTION[family]}.`,
    `${core2} ${riskSentence(p.category)}`,
    core3,
    `In ${p.name}'s official ${chain} app, register or link the ${capitalText} wallet you use for this ${category} farm in the protocol's points or rewards programme before depositing, and check the leaderboard weekly that the balance is counting; if no programme is live, the dated on-chain record is the entry ticket, so keep one wallet.`,
    `Follow ${p.name}'s official ${chain} channels for a token or airdrop announcement, and keep this ${category} position open for about ${hold} days until the protocol says the reward snapshot has passed.`,
  ];
  const costs = [
    `Cost: ${gas.setup}. Time: 10 minutes.`,
    `Cost: about ${capitalText} of capital at work. Time: 15 minutes.`,
    `Cost: ${gas.weekly}. Time: 10 minutes a week.`,
    `Cost: free to join, and never pay to claim. Time: ${hold} days.`,
    `Cost: free. Time: 5 minutes, then check weekly.`,
  ];
  return {
    steps: steps.map((text, i) => fitStep(`${text} ${costs[i]!}`)),
    total_cost: `About ${capitalText} of capital at work plus ${gasSeason(chain, hold)} across the season`,
    total_time: `About ${gas.setupMin} minutes to set up, then 10 minutes a week for about ${hold} days`,
  };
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
  const tokens = tokenisation(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const scored = rankableProtocols(snapshot).map((p) => {
    const key = categoryKey(p.category);
    const peer = peers.byCategory.get(key);
    const multiple = peer?.multiple ?? peers.global;
    const peerCount = peer?.peers ?? 0;
    const rawMedian = peer?.median ?? null;
    const category = tokens.byCategory.get(key);
    const propensity = category?.propensity ?? 1;
    const tokenised = category?.tokenised ?? 0;
    const total = category?.total ?? 0;
    const peerBasis = peerCount > 0
      ? `${fmtMult(rawMedian!)} median across ${peerCount} tokenised ${key} peer${peerCount === 1 ? '' : 's'}, shrunk to ${fmtMult(multiple)}`
      : `no tokenised ${key} peers, global median ${fmtMult(peers.global)}`;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const momentum = momentumFactor(p.change_7d, p.tvl_usd);
    const maturity = maturityFactor(age);
    const breadth = chainFactor(p.chains.length);
    const raw = p.tvl_usd * multiple * propensity * momentum * maturity * breadth;
    const implied = Math.max(1, Math.round(raw));
    const tokenPct = total > 0 ? Math.round((tokenised / total) * 100) : 0;
    const globalPct = Math.round(tokens.globalRate * 100);
    let propensityWhy = `Tokenisation propensity ${tokenised}/${total} (${tokenPct}%) vs ${globalPct}% globally → ${fmtMult(propensity)}`;
    if (propensity < 0.6) propensityWhy += ', intermediated TVL discounted';
    const why = [
      `Peer multiple ${fmtMult(multiple)} — ${peerBasis}.`,
      `${propensityWhy}.`,
      p.change_7d === null
        ? 'Momentum not reported → no 7-day adjustment (1.000x).'
        : `Momentum ${fmtPct(p.change_7d)} over 7 days, damped by TVL depth and capped at ±${MOMENTUM_CAP}% → ${fmtMult(momentum)}.`,
      age === null
        ? `Maturity ${fmtMult(maturity)}, listing date unknown.`
        : `Maturity ${fmtAge(age)} since listing → ${fmtMult(maturity)}.`,
      `Breadth across ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'} → ${fmtMult(breadth)}.`,
    ];
    return {
      p,
      implied,
      multiple,
      peerBasis,
      peerCount,
      propensity,
      tokenised,
      total,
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

  return scored.map((s, i) => {
    const plan = farmPlan(s.p, s.age);
    return {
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
      peer_count: s.peerCount,
      propensity_factor: round4(s.propensity),
      category_tokenised: s.tokenised,
      category_total: s.total,
      momentum_factor: round4(s.momentum),
      maturity_factor: round4(s.maturity),
      chain_factor: round4(s.breadth),
      watchlist: watchlist.has(s.p.slug),
      why: s.why,
      farm_steps: plan.steps,
      farm_total_cost: plan.total_cost,
      farm_total_time: plan.total_time,
    };
  });
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const peers = peerTable(snapshot);
  const tokens = tokenisation(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const covered = snapshot.watchlist.filter((slug) => board.some((r) => r.slug === slug)).length;
  const combined = board.reduce((sum, r) => sum + r.implied_value_usd, 0);
  const medianImplied = median(board.map((r) => r.implied_value_usd));
  const categoryMultiples = new Map<string, number>();
  for (const r of board) {
    const key = categoryKey(r.category);
    if (!categoryMultiples.has(key)) categoryMultiples.set(key, r.peer_multiple);
  }
  const chains = new Set<string>();
  for (const r of board) for (const c of r.chains) chains.add(c);

  const tokenisedPeers = snapshot.protocols.filter((p) => tokenRatio(p) !== null).length;
  const tokenRecording = snapshot.protocols.filter((p) => p.gecko_id !== null || p.symbol !== null).length;

  const model: ModelInfo = {
    version: MODEL_VERSION,
    statement:
      `The radar sets aside wrapped, staked and bridged products of tokens that already trade, exchange fronts, ` +
      `versioned duplicates and cross-chain bridge fronts, then ranks only genuine pre-token protocols; protocols ` +
      `recording a token are peers only, never rows. Each category multiple winsorises every market-cap-to-TVL ` +
      `ratio to [0.005, 1.0] and shrinks the category median toward the global median with a prior of ` +
      `${SHRINK_PRIOR} peers, so a thin category moves toward the global instead of falling off a cliff. A ` +
      `tokenisation-propensity factor, the category's shrunk token rate over the global rate clamped to ` +
      `[0.35, 1.10], discounts categories whose TVL is intermediated and double-counted. The result is TVL ` +
      `times that multiple times propensity, damped 7-day momentum, smooth maturity and breadth capped at +8%.`,
    global_multiple: round4(peers.global),
    global_token_rate: round4(tokens.globalRate),
    tokenised_peers: tokenisedPeers,
    momentum_cap: MOMENTUM_CAP,
    chain_step: BREADTH_CAP,
    chain_cap: 16,
  };

  // The exclusion ledger: tokenised peers first, then each set-aside category present among pre-token
  // protocols, then the remaining name rules, then what the board actually ranks.
  const preToken = snapshot.protocols.filter(isPreToken);
  const catCounts = new Map<string, number>();
  const rest: SnapshotProtocol[] = [];
  for (const p of preToken) {
    if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) {
      catCounts.set(p.category, (catCounts.get(p.category) ?? 0) + 1);
    } else {
      rest.push(p);
    }
  }
  const exclusions: ExclusionLine[] = [{ label: 'protocols recording a token (peers only)', count: tokenRecording }];
  for (const category of SET_ASIDE_ORDER) {
    const count = catCounts.get(category);
    if (count !== undefined) exclusions.push({ label: SET_ASIDE_LABELS[category] ?? `${category} set aside`, count });
  }
  let versioned = 0;
  let wrapped = 0;
  let exchange = 0;
  for (const p of rest) {
    if (VERSION_MARKER.test(p.name)) versioned++;
    else if (WRAPPED_STAKED.test(p.name)) wrapped++;
    else if (EXCHANGE_PREFIX.test(p.name)) exchange++;
  }
  exclusions.push({ label: 'versioned duplicates set aside', count: versioned });
  exclusions.push({ label: 'wrapped or staked names set aside', count: wrapped });
  exclusions.push({ label: 'exchange-prefixed names set aside', count: exchange });
  exclusions.push({ label: 'ranked', count: board.length });

  // The peer table only covers categories the board actually shows.
  const boardCategories = new Set(board.map((r) => categoryKey(r.category)));
  const peerRows: PeerRow[] = [];
  for (const category of boardCategories) {
    const peer = peers.byCategory.get(category);
    const token = tokens.byCategory.get(category);
    peerRows.push({
      category,
      peers: peer?.peers ?? 0,
      median: peer?.median ?? null,
      multiple: round4(peer?.multiple ?? peers.global),
      tokenised: token?.tokenised ?? 0,
      total: token?.total ?? 0,
      propensity: round4(token?.propensity ?? 1),
    });
  }
  peerRows.sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));

  const methodology: Methodology = {
    global_multiple: round4(peers.global),
    global_token_rate: round4(tokens.globalRate),
    tokenised_peers: tokenisedPeers,
    exclusions,
    peer_table: peerRows,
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
      median_implied_usd: medianImplied,
      median_category_multiple: round4(median([...categoryMultiples.values()])),
      tokenised_peers: tokenisedPeers,
      categories: categoryMultiples.size,
      chains: chains.size,
    },
    methodology,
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
    if (!Array.isArray(steps) || steps.length !== 5) return `${r.slug} has ${Array.isArray(steps) ? steps.length : 0} farm steps`;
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
