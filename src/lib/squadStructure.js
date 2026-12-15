// Squad structure penalties: punish squads built from big names instead of a
// real XI (five openers, no finisher, no spinner...). Values are on the legacy
// 55–95 scale; computeSquadDepartmentBalance scales them for v2 ratings.
import { SLOT_OVERRIDES } from '../data/playerSlots.js';

const has = (traits, ...names) => names.some((n) => traits.has(n));

const BAT_LABELS = { O: 'Opener', M: 'Middle order', F: 'Finisher' };

/** Badges for the lot card: batting slots, bowling type and the Optimal flag. */
export function slotBadges(player) {
  const { bat, bowl } = deriveSlots(player);
  const optimal = bat.has('O') && bat.has('M') && bat.has('F');
  const labels = optimal ? [] : ['O', 'M', 'F'].filter((k) => bat.has(k)).map((k) => BAT_LABELS[k]);
  if (bowl) labels.push(bowl === 'P' ? 'Pace' : 'Spin');
  return { optimal, labels };
}

/** Returns { bat: Set<'O'|'M'|'F'>, bowl: 'P'|'S'|null } for a player. */
export function deriveSlots(player = {}) {
  const override = SLOT_OVERRIDES[player.name];
  if (override) {
    const [bat, bowl] = override.split('/');
    return { bat: new Set(bat.replace('-', '').split('').filter(Boolean)), bowl: bowl === '-' ? null : bowl };
  }
  const traits = new Set((player.traits || []).map((t) => String(t).toLowerCase()));
  const bat = new Set();
  if (has(traits, 'powerplay opener')) bat.add('O');
  if (has(traits, 'middle-overs accelerator', 'middle-order utility', 'anchor', 'spin basher')) bat.add('M');
  if (has(traits, 'finisher')) bat.add('F');
  if (!bat.size && has(traits, 'pace hitter') && player.role !== 'Bowler') bat.add('M');
  let bowl = null;
  if (has(traits, 'wrist spinner', 'finger spinner', 'spin all-rounder')) bowl = 'S';
  else if (has(traits, 'express pace', 'death specialist', 'pace all-rounder') || player.role === 'Bowler') bowl = 'P';
  return { bat, bowl };
}

// Batting slots a lineup must fill; each entry lists the slot letters that fit.
const SPRINT_SLOTS = [['O'], ['M', 'F']];
const XI_SLOTS = [['O'], ['O'], ['M'], ['M'], ['M'], ['F']];
// Mega squads (18-25) need cover behind the XI, and stacking one role is
// still punished.
const MEGA_SLOTS = [['O'], ['O'], ['O'], ['M'], ['M'], ['M'], ['M'], ['F'], ['F']];

const RULES = {
  sprint5: { slots: SPRINT_SLOTS, maxOpeners: 2, minPace: 1, minSpin: 1, missing: { O: 2.0, M: 2.5, F: 2.5 }, perBowler: 2.0 },
  sprint11: { slots: XI_SLOTS, maxOpeners: 3, minPace: 3, minSpin: 2, missing: { O: 2.5, M: 2.5, F: 3.0 }, perBowler: 2.0 },
  mega: { slots: MEGA_SLOTS, maxOpeners: 4, minPace: 5, minSpin: 3, missing: { O: 2.0, M: 2.0, F: 2.5 }, perBowler: 1.5 },
};
const EXTRA_OPENER_PENALTY = 1.5;
const SLOT_NAMES = { O: 'opener', M: 'middle-order batter', F: 'finisher' };

// Maximum matching of players to slots (augmenting paths; squads are tiny).
function fillSlots(slots, players) {
  const slotOwner = new Array(slots.length).fill(-1);
  const tryAssign = (pi, seen) => {
    for (let si = 0; si < slots.length; si += 1) {
      if (seen[si] || !slots[si].some((letter) => players[pi].has(letter))) continue;
      seen[si] = true;
      if (slotOwner[si] === -1 || tryAssign(slotOwner[si], seen)) {
        slotOwner[si] = pi;
        return true;
      }
    }
    return false;
  };
  players.forEach((_, pi) => tryAssign(pi, new Array(slots.length).fill(false)));
  return slotOwner;
}

/**
 * @returns {{ adjustment: number, notes: Array<{ label: string, delta: number }> }}
 * adjustment is <= 0, on the legacy rating scale.
 */
export function computeStructurePenalties(players = [], auctionType = 'mega') {
  const rules = RULES[auctionType] || RULES.mega;
  const notes = [];
  const add = (label, delta) => notes.push({ label, delta: -delta });

  const slots = players.map(deriveSlots);
  const batting = slots.map((s) => s.bat).filter((bat) => bat.size > 0);

  // 1. Unfilled batting slots.
  const owners = fillSlots(rules.slots, batting);
  const missing = {};
  rules.slots.forEach((letters, si) => {
    if (owners[si] !== -1) return;
    const key = letters.length > 1 ? 'M' : letters[0];
    missing[key] = (missing[key] || 0) + 1;
  });
  for (const [key, count] of Object.entries(missing)) {
    const name = key === 'M' && rules === RULES.sprint5 ? 'middle-order batter or finisher' : SLOT_NAMES[key];
    add(count > 1 ? `Missing ${count} ${name}s` : `No ${name}`, rules.missing[key] * count);
  }

  // 2. Stacking pure openers.
  const openersOnly = slots.filter((s) => s.bat.size === 1 && s.bat.has('O')).length;
  if (openersOnly > rules.maxOpeners) {
    add(`Too many openers (${openersOnly})`, (openersOnly - rules.maxOpeners) * EXTRA_OPENER_PENALTY);
  }

  // 3. Pace and spin options.
  const pace = slots.filter((s) => s.bowl === 'P').length;
  const spin = slots.filter((s) => s.bowl === 'S').length;
  if (pace < rules.minPace) add(pace === 0 ? 'No pace bowler' : `Only ${pace} pacer${pace > 1 ? 's' : ''}`, (rules.minPace - pace) * rules.perBowler);
  if (spin < rules.minSpin) add(spin === 0 ? 'No spinner' : `Only ${spin} spinner`, (rules.minSpin - spin) * rules.perBowler);

  return { adjustment: notes.reduce((sum, n) => sum + n.delta, 0), notes };
}

// How much a bot should want this player given the slots its squad still
// needs. Mirrors the penalty rules so bots build proper XIs.
export function slotNeedMultiplier(player, squadPlayers = [], auctionType = 'mega', slotsLeft = 1) {
  const rules = RULES[auctionType] || RULES.mega;
  const me = deriveSlots(player);
  const squad = squadPlayers.map(deriveSlots);
  const batting = squad.map((s) => s.bat).filter((bat) => bat.size > 0);

  const owners = fillSlots(rules.slots, batting);
  const openSlots = rules.slots.filter((_, si) => owners[si] === -1);
  const fillsBatSlot = openSlots.some((letters) => letters.some((l) => me.bat.has(l)));
  const pace = squad.filter((s) => s.bowl === 'P').length;
  const spin = squad.filter((s) => s.bowl === 'S').length;
  const fillsBowl = (me.bowl === 'P' && pace < rules.minPace) || (me.bowl === 'S' && spin < rules.minSpin);
  const needKeeper = !squadPlayers.some((p) => p?.role === 'Wicket-Keeper');
  const fillsKeeper = needKeeper && player?.role === 'Wicket-Keeper';
  const unmet = openSlots.length + Math.max(0, rules.minPace - pace) + Math.max(0, rules.minSpin - spin) + (needKeeper ? 1 : 0);

  const pureOpener = me.bat.size === 1 && me.bat.has('O');
  const pureOpeners = squad.filter((s) => s.bat.size === 1 && s.bat.has('O')).length;
  if (pureOpener && pureOpeners >= rules.maxOpeners) return 0.4;

  if (fillsBatSlot || fillsBowl || fillsKeeper) {
    // The fuller the squad, the more a missing piece is worth.
    const late = squad.length >= slotsLeft; // squad at least half full
    return late && slotsLeft <= unmet + 1 ? 1.6 : squad.length >= 3 ? 1.3 : 1.12;
  }
  // Squad is running out of room and this player fixes nothing.
  if (unmet > 0 && slotsLeft <= unmet && squad.length >= slotsLeft) return 0.45;
  return squad.length >= 3 ? 0.88 : 1.0;
}
