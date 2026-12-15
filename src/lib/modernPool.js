// Modern IPL pool used by the Mega, Classic 11 and Sprint modes.
//
// - Ratings come from src/data/modernRatings.js in three versions (current,
//   career, prime); the room's settings.ratingMode picks one.
// - The Marquee set holds only seven IPL icons. Everyone else is spread across
//   role sets so stars keep turning up through the auction instead of all
//   arriving (and deciding the result) in the first few lots.
import { IPL_PLAYERS } from '../data/players.js';
import { DEFAULT_RATING_MODE, MODERN_RATINGS, RATING_MODES } from '../data/modernRatings.js';

export const MODERN_AUCTION_TYPES = ['mega', 'sprint5', 'sprint11'];
export const isModernAuctionType = (auctionType) => MODERN_AUCTION_TYPES.includes(auctionType || 'mega');

export const MARQUEE_PLAYERS = [
  'Virat Kohli', 'Rohit Sharma', 'Jasprit Bumrah', 'Ravindra Jadeja',
  'Sunil Narine', 'Rashid Khan', 'Suryakumar Yadav',
];

export const normalizeRatingMode = (mode) => (RATING_MODES.includes(mode) ? mode : DEFAULT_RATING_MODE);

const MODE_INDEX = { prime: 0, career: 1, current: 2 };
const isModernEntry = (p) => p.set !== 'Legends' && Boolean(MODERN_RATINGS[p.name]);

// One pool per rating mode. Indices match IPL_PLAYERS so stored playerOrder
// values stay valid whichever mode a room uses.
const POOLS = Object.fromEntries(RATING_MODES.map((mode) => [mode, IPL_PLAYERS.map((p) => {
  if (!isModernEntry(p)) return p;
  const [prime, career, current] = MODERN_RATINGS[p.name];
  return {
    ...p,
    rating: MODERN_RATINGS[p.name][MODE_INDEX[mode]],
    ratings: { prime, career, current },
    ratingMode: mode,
    ratingScale: 'v2',
  };
})]));

export const getModernPool = (settings) => POOLS[normalizeRatingMode(settings?.ratingMode)];

const BY_ID = Object.fromEntries(RATING_MODES.map((mode) => {
  const map = new Map();
  POOLS[mode].forEach((p) => { if (!map.has(p.id)) map.set(p.id, p); });
  return [mode, map];
}));

export const modernPlayerById = (id, settings) => BY_ID[normalizeRatingMode(settings?.ratingMode)].get(id);

// ── Set layout ────────────────────────────────────────────────────────────
// Marquee (7 icons), then rounds of role sets. Each role's players are ranked
// by career rating; the top ~45% ("headline") are snake-dealt across the first
// HEADLINE_ROUNDS rounds so every set mixes stars with regulars, and the rest
// fill DEPTH_ROUNDS later rounds.
const ROLE_GROUPS = ['Batters & wicket-keepers', 'Bowlers', 'All-rounders'];
const HEADLINE_ROUNDS = 4;
const DEPTH_ROUNDS = 3;
const HEADLINE_SHARE = 0.45;
const roleGroup = (p) => (p.role === 'Bowler' ? 1 : p.role === 'All-Rounder' ? 2 : 0);

export const modernSetNames = ['Marquee', ...Array.from(
  { length: HEADLINE_ROUNDS + DEPTH_ROUNDS },
  (_, round) => ROLE_GROUPS.map((role) => `Set ${round + 1} · ${role}`),
).flat()];

const SET_BY_NAME = (() => {
  const map = new Map();
  const marquee = new Set(MARQUEE_PLAYERS);
  const byRole = ROLE_GROUPS.map(() => []);
  for (const p of IPL_PLAYERS) {
    if (!isModernEntry(p) || map.has(p.name)) continue;
    if (marquee.has(p.name)) map.set(p.name, 0);
    else byRole[roleGroup(p)].push(p);
  }
  const snake = (list, rounds, firstRound, group) => list.forEach((p, i) => {
    const lap = Math.floor(i / rounds);
    const pos = i % rounds;
    const round = firstRound + (lap % 2 === 0 ? pos : rounds - 1 - pos);
    map.set(p.name, 1 + round * ROLE_GROUPS.length + group);
  });
  byRole.forEach((list, group) => {
    const ranked = [...list].sort((a, b) => MODERN_RATINGS[b.name][1] - MODERN_RATINGS[a.name][1]
      || a.name.localeCompare(b.name));
    const cut = Math.round(ranked.length * HEADLINE_SHARE);
    snake(ranked.slice(0, cut), HEADLINE_ROUNDS, 0, group);
    snake(ranked.slice(cut), DEPTH_ROUNDS, HEADLINE_ROUNDS, group);
  });
  return map;
})();

const LAST_SET = modernSetNames.length - 1;
export function modernSetIndex(player) {
  return SET_BY_NAME.get(player?.name) ?? LAST_SET;
}

export function generateModernOrder(shuffle) {
  const sets = modernSetNames.map(() => []);
  IPL_PLAYERS.forEach((p, index) => {
    if (isModernEntry(p)) sets[modernSetIndex(p)].push(index);
  });
  return sets.flatMap(shuffle);
}

// Bot and trade valuation code was tuned for the old 55–95 scale (78 = an
// average starter). Map v2 ratings back onto that scale for those formulas.
export function valuationRating(player, fallback = 75) {
  const rating = Number(player?.rating);
  if (!Number.isFinite(rating) || rating <= 0) return fallback;
  if (player?.ratingScale !== 'v2') return rating;
  return Math.min(97, Math.max(50, 55 + (rating - 71.5) * 1.6));
}

// Lower sets (5-7) are mostly depth players nobody bids on; open them with a
// shorter window. Any bid extends the timer as usual.
export const LOWER_SET_OPEN_MS = 5000;
export function openingTimerMs(player, auctionType, bidTimerMs) {
  if (!isModernAuctionType(auctionType) || player?.ratingScale !== 'v2') return bidTimerMs;
  return modernSetIndex(player) >= 1 + HEADLINE_ROUNDS * ROLE_GROUPS.length
    ? Math.min(bidTimerMs, LOWER_SET_OPEN_MS)
    : bidTimerMs;
}
