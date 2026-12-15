import { computeStructurePenalties } from './squadStructure.js';
export function getActivityResultPlayer(message, players) {
  if (['sold_card', 'sold', 'unsold'].includes(message.type) && message.metadata?.playerId) {
    return players.find(player => player.id === message.metadata.playerId);
  }
  // Solo and multiplayer rooms both store unsold results as plain log text.
  if ((message.type === 'log' || message.type === 'unsold') && message.text?.endsWith(' UNSOLD')) {
    const name = message.text.slice(0, -' UNSOLD'.length);
    return players.find(player => player.name === name);
  }
}

/**
 * Small, dependency-free helpers shared by auction screens.
 *
 * These functions deliberately distinguish "missing" from a real numeric zero.
 * Financial values are never coerced to a default when the value is genuinely 0.
 */

/**
 * Convert a value to a finite number, or return `fallback` when it is missing
 * or invalid. A genuine numeric 0 (or "0") is preserved.
 */
export const toFiniteNumber = (value, fallback = 0) => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string' && value.trim() === '') return fallback;

  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  // Normalise -0 so callers and tests can rely on a single zero value.
  return numeric === 0 ? 0 : numeric;
};

/**
 * Round a numeric value to two decimal places (e.g. for purse and bid calculations).
 */
export const r2 = (value) => {
  const num = toFiniteNumber(value, 0);
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

/**
 * Round a numeric value to four decimal places (e.g. £0.0325M = £32.5k in The Hundred).
 */
export const r4 = (value) => {
  const num = toFiniteNumber(value, 0);
  return Math.round((num + Number.EPSILON) * 10000) / 10000;
};

/**
 * Canonical overseas rule for Crick Auction:
 * - For The Hundred (`hundred` mode / `set === 'Hundred'`), only "ENG" is domestic.
 * - For all IPL modes, only "IND" is domestic.
 * Missing, empty, or any other country value is overseas.
 */
export const isOverseasPlayer = (player, auctionType = null) => {
  const domesticCountry =
    auctionType === 'hundred' || player?.set === 'Hundred' ? 'ENG' : 'IND';
  return player?.country !== domesticCountry;
};

const lookupPlayer = (id, playerIndex) => {
  if (!playerIndex) return null;
  if (typeof playerIndex.get === 'function') return playerIndex.get(id) ?? null;
  if (Array.isArray(playerIndex)) {
    return playerIndex.find((player) => player?.id === id) ?? null;
  }
  return playerIndex[id] ?? null;
};

/**
 * Resolve a saved squad entry (string id or { id, bid }) against the canonical
 * player list. If the canonical record cannot be found, the entry itself is
 * returned so its own country (if any) can be used.
 */
export const resolveSquadPlayer = (entry, playerIndex) => {
  if (entry === null || entry === undefined) return null;
  if (typeof entry === 'string') return lookupPlayer(entry, playerIndex);
  if (typeof entry !== 'object') return null;

  if (entry.id) {
    return lookupPlayer(entry.id, playerIndex) ?? entry;
  }

  return entry;
};

/**
 * Count overseas players in a saved squad. Unresolvable entries have no
 * country, so the canonical rule counts them as overseas.
 */
export const countOverseas = (squad, playerIndex, auctionType = null) => {
  if (!Array.isArray(squad)) return 0;

  return squad.reduce((count, entry) => {
    if (entry === null || entry === undefined) return count;
    return count + (isOverseasPlayer(resolveSquadPlayer(entry, playerIndex), auctionType) ? 1 : 0);
  }, 0);
};

/**
 * Format a crore value for display. Returns an em dash for missing or invalid
 * values; a genuine zero is shown as 0.00 (or 0.0 with digits = 1).
 */
export const formatCrores = (value, digits = 2) => {
  const numeric = toFiniteNumber(value, null);
  return numeric === null ? '—' : numeric.toFixed(digits);
};

/**
 * Format a purse/bid value with the appropriate currency unit for the mode
 * (£M for The Hundred, ₹ Cr for IPL modes).
 */
export const formatPurse = (value, auctionType = null, digits = 2) => {
  const numeric = toFiniteNumber(value, null);
  if (numeric === null) return '—';
  if (auctionType === 'hundred') {
    if (numeric === 0 || Math.abs(numeric) >= 1) {
      return `£${numeric.toFixed(digits)}M`;
    }
    const k = r4(numeric * 1000);
    const kText = Math.abs(k - Math.round(k)) < 0.01 ? String(Math.round(k)) : String(Number(k.toFixed(1)));
    return `£${kText}k`;
  }
  return `₹${numeric.toFixed(digits)} Cr`;
};

/**
 * Compute how much a team has spent. Prefer an explicitly stored `spent` value
 * (including 0), otherwise derive it from budget minus remaining budget.
 * Returns null when there is not enough information.
 */
export const computeTeamSpent = ({ budget, budgetRemaining, spent } = {}) => {
  const storedSpent = toFiniteNumber(spent, null);
  if (storedSpent !== null) return Math.max(0, storedSpent);

  const remaining = toFiniteNumber(budgetRemaining, null);
  if (remaining === null) return null;

  const totalBudget = toFiniteNumber(budget, 120);
  return Math.max(0, totalBudget - remaining);
};

/**
 * Frozen remaining time for a paused lot. A server-side host-disconnect pause
 * stores pausedAt instead of remainingMs, so derive it from timerEndsAt.
 */
export const pausedRemainingMs = (live) => {
  if (!live) return 0;
  if (live.remainingMs != null) return Math.max(0, toFiniteNumber(live.remainingMs, 0));
  if (live.pausedAt != null) {
    return Math.max(0, toFiniteNumber(live.timerEndsAt, 0) - toFiniteNumber(live.pausedAt, 0));
  }
  return 0;
};

/**
 * Clamp a countdown to the configured timer range.
 */
export const clampTimer = (secondsLeft, totalSeconds) => {
  const total = toFiniteNumber(totalSeconds, 0);
  if (total <= 0) return 0;

  const seconds = toFiniteNumber(secondsLeft, 0);
  return Math.min(total, Math.max(0, seconds));
};

/**
 * Convert a countdown into a 0-100 progress percentage.
 */
export const timerProgress = (secondsLeft, totalSeconds) => {
  const total = toFiniteNumber(totalSeconds, 0);
  if (total <= 0) return 0;

  return (clampTimer(secondsLeft, total) / total) * 100;
};

/**
 * Decide whether a scroll container should follow new content. Used by chat so
 * a user reading older messages is not pulled back to the bottom.
 */
export const shouldStickToBottom = (
  scrollHeight,
  scrollTop,
  clientHeight,
  threshold = 48,
) => {
  const height = toFiniteNumber(scrollHeight, 0);
  const top = toFiniteNumber(scrollTop, 0);
  const viewport = toFiniteNumber(clientHeight, 0);

  return height - top - viewport <= threshold;
};

const NATIONALITY_JERSEY_COLORS = {
  IND: { primary: '#1d5fd6', shade: '#1648ad', accent: '#fbaf5d', text: '#fde4b4' },
  AUS: { primary: '#eab308', shade: '#ca8a04', accent: '#15803d', text: '#052e16' },
  ENG: { primary: '#b91c1c', shade: '#991b1b', accent: '#1e3a8a', text: '#ffffff' },
  SA: { primary: '#15803d', shade: '#166534', accent: '#facc15', text: '#fef08a' },
  RSA: { primary: '#15803d', shade: '#166534', accent: '#facc15', text: '#fef08a' },
  NZ: { primary: '#3f3f46', shade: '#27272a', accent: '#cbd5e1', text: '#f8fafc' },
  WI: { primary: '#7f1d1d', shade: '#631717', accent: '#fbbf24', text: '#fef3c7' },
  SL: { primary: '#1e3a8a', shade: '#172554', accent: '#facc15', text: '#fde047' },
  AFG: { primary: '#1d4ed8', shade: '#1e40af', accent: '#dc2626', text: '#ffffff' },
  BAN: { primary: '#166534', shade: '#14532d', accent: '#dc2626', text: '#ffffff' },
  PAK: { primary: '#15803d', shade: '#14532d', accent: '#bef264', text: '#ffffff' },
  IRE: { primary: '#059669', shade: '#047857', accent: '#1e293b', text: '#ffffff' },
  ZIM: { primary: '#dc2626', shade: '#b91c1c', accent: '#facc15', text: '#ffffff' },
  NED: { primary: '#ea580c', shade: '#c2410c', accent: '#1e3a8a', text: '#ffffff' },
  SCO: { primary: '#312e81', shade: '#1e1b4b', accent: '#e2e8f0', text: '#ffffff' },
  USA: { primary: '#142953', shade: '#091733', accent: '#ef4444', text: '#ffffff' },
  DEFAULT: { primary: '#2563eb', shade: '#1d4ed8', accent: '#94a3b8', text: '#f8fafc' },
};

const SHORT_JERSEY_NAMES = {
  'bhuvneshwar kumar': 'BHUVI',
  'ravichandran ashwin': 'ASHWIN',
  'rahmanullah gurbaz': 'GURBAZ',
  'naveen-ul-haq': 'NAVEEN',
  'lakshmipathy balaji': 'BALAJI',
  'tillakaratne dilshan': 'DILSHAN',
  'subramaniam badrinath': 'BADRI',
  'prabhsimran singh': 'PRABH',
  'ramakrishna ghosh': 'GHOSH',
  'yashvardhan dalal': 'DALAL',
  'r.s.ambrish': 'AMBRISH',
  'gurkeerat singh mann': 'MANN',
};

/**
 * Generate a client-side SVG cricket jersey avatar using nationality colors and player first/short name.
 * Zero external network calls (eliminates external dicebear dependencies).
 */
const COUNTRY_TO_CODE = {
  INDIA: 'IND', AUSTRALIA: 'AUS', ENGLAND: 'ENG', 'SOUTH AFRICA': 'SA',
  'NEW ZEALAND': 'NZ', 'WEST INDIES': 'WI', 'SRI LANKA': 'SL',
  BANGLADESH: 'BAN', AFGHANISTAN: 'AFG', ZIMBABWE: 'ZIM', IRELAND: 'IRE',
  SCOTLAND: 'SCO', NETHERLANDS: 'NED', NEPAL: 'NEP', UAE: 'UAE',
};

export const getPlayerAvatar = (name = 'Player', country = '') => {
  const cleanName = typeof name === 'string' && name.trim() ? name.trim() : 'Player';
  const parts = cleanName.split(/\s+/).filter(Boolean);
  const first = parts[0] || 'Player';
  const last = parts[parts.length - 1] || first;
  const shortMapped = SHORT_JERSEY_NAMES[cleanName.toLowerCase()];
  const rawLabel = shortMapped || (first.length > 9 && last.length <= 9 ? last : first);
  const label = rawLabel.slice(0, 9).toUpperCase();
  const printWidth = Math.min(41, label.length * 6.4);
  const printName = label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

  const rawCode = typeof country === 'string' ? country.trim().toUpperCase() : '';
  const code = COUNTRY_TO_CODE[rawCode] || rawCode;
  const kit = NATIONALITY_JERSEY_COLORS[code] || NATIONALITY_JERSEY_COLORS.DEFAULT;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">
    <defs>
      <linearGradient id="folds">
        <stop stop-opacity=".45"/><stop offset=".12" stop-color="white" stop-opacity=".11"/>
        <stop offset=".2" stop-opacity=".12"/><stop offset=".45" stop-color="white" stop-opacity=".06"/>
        <stop offset=".72" stop-opacity=".09"/><stop offset=".85" stop-color="white" stop-opacity=".09"/>
        <stop offset="1" stop-opacity=".5"/>
      </linearGradient>
      <pattern id="mesh" width="1.6" height="1.8" patternUnits="userSpaceOnUse">
        <path d="M0 0h.6M.8 .9h.6" stroke-opacity=".16" stroke="black" stroke-width=".5"/>
      </pattern>
      <path id="body" d="M39 12Q29 14 24 18L25 43Q28 57 24 87Q50 91 76 87Q72 57 75 43L76 18L61 12Z"/>
      <g id="side">
        <path d="M36 13L23 18Q19 20 6 39L21 49L26 42Q25 24 36 13" fill="${kit.primary}"/>
        <path d="M36 13L23 18Q19 20 6 39L21 49L26 42Q25 24 36 13" fill="url(#folds)"/>
        <path d="M7 37L22 47M22 20L34 15" stroke="${kit.accent}" stroke-width="2.5"/>
        <path d="M18 29L26 42L32 52L26 48L26 69L29 84L24 87L25 41Z" fill="${kit.shade}" opacity=".65"/>
        <path d="M9 35L23 44" fill="none" stroke="white" stroke-opacity=".35" stroke-width=".5"/>
      </g>
    </defs>
    <use xlink:href="#body" fill="${kit.primary}"/>
    <use xlink:href="#body" fill="url(#folds)"/>
    <use xlink:href="#side"/><use xlink:href="#side" transform="translate(100 0) scale(-1 1)"/>
    <path d="M25 85Q50 89 75 85" stroke="black" opacity=".32" stroke-width=".6" stroke-dasharray="1 .5" fill="none"/>
    <use xlink:href="#body" fill="url(#mesh)"/>
    <path d="M38 12Q50 8 62 12Q50 27 38 12" fill="${kit.shade}"/>
    <path d="M38 12Q50 27 62 12" fill="none" stroke="${kit.accent}" stroke-width="3"/>
    <text x="50" y="44" text-anchor="middle" font-family="Impact, Haettenschweiler, 'Arial Black', sans-serif" font-weight="normal" font-size="${label.length > 7 ? 10 : 12}" letter-spacing=".55" textLength="${printWidth}" lengthAdjust="spacingAndGlyphs" fill="${kit.text}" stroke="#000" stroke-opacity=".25" stroke-width=".55" paint-order="stroke">${printName}</text>
  </svg>`.replace(/\n\s*/g, '');  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

/**
 * Compute team balance adjusted rating (0-99) for a squad based on player data.
 * Penalizes one-dimensional / batting-heavy squads lacking bowling options or keepers,
 * rewarding balanced, well-rounded sides so a balanced team wins.
 */
export const computeSquadDepartmentBalance = (playersWithInfo = [], isDisqualified = false, auctionType = 'mega') => {
  if (isDisqualified || playersWithInfo.length === 0) {
    return {
      rawAvgRating: 0,
      balancedRating: 0,
      balanceScore: 0,
      balanceAdjustment: 0,
      balanceVerdict: isDisqualified ? 'Disqualified' : 'Empty',
      balanceNotes: [],
    };
  }

  const isSprint5 = auctionType === 'sprint5';
  const coreSize = isSprint5 ? 5 : 11;
  const maxOsInXI = isSprint5 ? 2 : 4;
  const modeHint = auctionType === 'hundred' ? 'hundred' : null;
  const ratedPlayers = playersWithInfo
    .filter((p) => typeof p.rating === 'number' && p.rating > 0)
    .sort((a, b) => b.rating - a.rating);

  // Respect Playing XI overseas cap (max 4 overseas in XI, 2 in 5-Player Sprint)
  const corePlayers = [];
  const deferredOs = [];
  let coreOsCount = 0;
  for (const p of ratedPlayers) {
    if (corePlayers.length >= coreSize) break;
    if (isOverseasPlayer(p, modeHint)) {
      if (coreOsCount < maxOsInXI) {
        corePlayers.push(p);
        coreOsCount++;
      } else {
        deferredOs.push(p);
      }
    } else {
      corePlayers.push(p);
    }
  }
  while (corePlayers.length < coreSize && deferredOs.length > 0) {
    corePlayers.push(deferredOs.shift());
  }

  const rawAvgRating = corePlayers.length > 0
    ? Number((corePlayers.reduce((sum, p) => sum + p.rating, 0) / corePlayers.length).toFixed(2))
    : 70;
  // v2 ratings (modern pool) use a narrower 70-99 band; shrink the balance
  // adjustments by the same ratio so they keep their old weight vs quality.
  const adjustmentScale = playersWithInfo.some((p) => p?.ratingScale === 'v2') ? 0.67 : 1;
  const benchCount = Math.max(0, ratedPlayers.length - coreSize);
  const benchBonus = Number(Math.min(1.2, benchCount * 0.12).toFixed(2));

  const bats = playersWithInfo.filter((p) => p.role === 'Batsman');
  const bowls = playersWithInfo.filter((p) => p.role === 'Bowler');
  const ars = playersWithInfo.filter((p) => p.role === 'All-Rounder');
  const wks = playersWithInfo.filter((p) => p.role === 'Wicket-Keeper');

  const calcAvg = (list) => {
    const rated = list.filter((p) => typeof p.rating === 'number' && p.rating > 0);
    return rated.length > 0
      ? Number((rated.reduce((sum, p) => sum + p.rating, 0) / rated.length).toFixed(1))
      : null;
  };

  const batAvg = calcAvg(bats);
  const bowlAvg = calcAvg(bowls);
  const arAvg = calcAvg(ars);
  const wkAvg = calcAvg(wks);

  const bowlingOptions = bowls.length + ars.length;
  const battingOptions = bats.length + wks.length + ars.length;
  const keeperCount = wks.length;

  let balanceAdjustment = benchBonus;
  const balanceNotes = [];
  const penalize = (amount, label) => {
    balanceAdjustment -= amount;
    balanceNotes.push({ label, delta: -amount });
  };

  // 1. Wicketkeeper requirement (a viable cricket XI must have a keeper)
  if (keeperCount === 0) {
    penalize(4.0, 'No wicket-keeper');
  } else {
    balanceAdjustment += 0.5;
  }

  // 2. Bowling attack depth (scaled for 5-Player Sprint vs full XI formats)
  const bowlingLabel = `Only ${bowlingOptions} bowling option${bowlingOptions === 1 ? '' : 's'}`;
  if (isSprint5) {
    if (bowlingOptions === 0) penalize(10.0, 'No bowlers');
    else if (bowlingOptions === 1) penalize(3.5, bowlingLabel);
    else if (bowlingOptions === 2) balanceAdjustment += 1.0;
    else balanceAdjustment += 2.0;
  } else {
    if (bowlingOptions === 0) {
      penalize(12.0, 'No bowlers');
    } else if (bowlingOptions === 1) {
      penalize(8.0, bowlingLabel);
    } else if (bowlingOptions === 2) {
      penalize(5.0, bowlingLabel);
    } else if (bowlingOptions === 3) {
      penalize(2.0, bowlingLabel);
    } else if (bowlingOptions >= 5) {
      balanceAdjustment += 2.0;
    } else if (bowlingOptions >= 4) {
      balanceAdjustment += 1.0;
    }
  }

  // 3. Batting depth
  if (isSprint5) {
    if (battingOptions < 3) penalize(5.0, 'Too few batters');
    else if (battingOptions >= 4) balanceAdjustment += 1.0;
  } else {
    if (battingOptions < 4) {
      penalize(6.0, 'Too few batters');
    } else if (battingOptions >= 6) {
      balanceAdjustment += 1.0;
    }
  }

  // 4. All-Rounder flexibility
  if (isSprint5) {
    if (ars.length >= 1) balanceAdjustment += 1.5;
  } else if (ars.length >= 2) {
    balanceAdjustment += 1.5;
  } else if (ars.length === 1) {
    balanceAdjustment += 0.5;
  }

  // 5. Batting vs Bowling department parity
  const batUnitAvg = calcAvg([...bats, ...wks]) ?? rawAvgRating;
  const bowlUnitAvg = bowlAvg ?? (arAvg ? arAvg * 0.9 : 60);
  const parityGap = Math.abs(batUnitAvg - bowlUnitAvg) / adjustmentScale;
  if (parityGap > 8) {
    penalize(Number(((parityGap - 8) * 0.35).toFixed(1)), 'Batting and bowling quality lopsided');
  }

  // 6. Tactical phase coverage (Powerplay, Middle-Overs Spin, Death Bowling, Finishing)
  const allTraits = new Set();
  for (const p of playersWithInfo) {
    if (Array.isArray(p?.traits)) {
      for (const tr of p.traits) allTraits.add(tr);
    }
  }
  const tacticalCoverage = {
    hasDeathBowler: allTraits.has('Death Specialist'),
    hasPowerplayBowler: allTraits.has('Powerplay Bowler'),
    hasSpinner: allTraits.has('Wrist Spinner') || allTraits.has('Finger Spinner') || allTraits.has('Spin All-Rounder'),
    hasFinisher: allTraits.has('Finisher'),
    hasOpener: allTraits.has('Powerplay Opener'),
    hasMiddleAccelerator: allTraits.has('Middle-Overs Accelerator') || allTraits.has('Spin Basher'),
  };
  // Modern (v2) squads get the stricter structure checks below, which replace
  // the old finisher / spinner / middle-order trait bonuses.
  const strictStructure = adjustmentScale < 1;
  if (allTraits.size > 0) {
    if (tacticalCoverage.hasDeathBowler) balanceAdjustment += 0.5;
    if (tacticalCoverage.hasPowerplayBowler) balanceAdjustment += 0.5;
    if (!strictStructure) {
      if (tacticalCoverage.hasSpinner) balanceAdjustment += 0.5;
      if (tacticalCoverage.hasFinisher) balanceAdjustment += 0.5;
      if (tacticalCoverage.hasMiddleAccelerator) balanceAdjustment += 0.5;
    }
    if (playersWithInfo.length >= 8) {
      if (!tacticalCoverage.hasDeathBowler) penalize(1.0, 'No death-overs specialist');
      if (!strictStructure && !tacticalCoverage.hasFinisher) balanceAdjustment -= 0.5;
    }
  }

  // 7. Squad structure: openers vs middle order vs finishers, pace vs spin.
  if (strictStructure) {
    for (const note of computeStructurePenalties(playersWithInfo, auctionType).notes) {
      penalize(-note.delta, note.label);
    }
  }

  balanceAdjustment *= adjustmentScale;
  const calculatedScore = Number((rawAvgRating + balanceAdjustment).toFixed(2));
  const balancedRating = Math.min(99, Math.max(45, calculatedScore));

  return {
    rawAvgRating,
    balancedRating,
    balanceScore: balancedRating,
    balanceAdjustment: Number(balanceAdjustment.toFixed(2)),
    balanceVerdict: balanceAdjustment >= 0 ? 'Well-Balanced' : 'Imbalanced',
    balanceNotes: balanceNotes.map((n) => ({ label: n.label, delta: Number((n.delta * adjustmentScale).toFixed(2)) })),
    batAvg,
    bowlAvg,
    arAvg,
    wkAvg,
    batCount: bats.length,
    bowlCount: bowls.length,
    arCount: ars.length,
    wkCount: wks.length,
    tacticalCoverage,
  };
};
