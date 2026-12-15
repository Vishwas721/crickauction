// Ball-by-ball T20 match engine for the post-auction tournament.
//
// Pure and deterministic: all randomness comes from a seeded generator kept in
// the match state, so a match can be saved after any over and resumed (or, in
// multiplayer, replayed on the server) with identical results.
//
// The batting side picks an intent each over (defend / normal / attack); the
// bowling side picks the bowler. Everything else is simulated from ratings,
// batting slots (opener / middle / finisher) and bowling type.

import { deriveSlots } from './squadStructure.js';
import { isOverseasPlayer } from './auctionDisplay.js';

export const MATCH_OVERS = 20;
export const MAX_OVERS_PER_BOWLER = 4;
export const INTENTS = ['defend', 'normal', 'attack'];

// ── RNG (mulberry32, state kept in the match) ─────────────────────────────────
export function seedFrom(text) {
  let h = 2166136261 >>> 0;
  for (const ch of String(text)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rand(m) {
  m.rng = (m.rng + 0x6D2B79F5) >>> 0;
  let t = m.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function pick(m, weights) {
  const total = weights.reduce((s, [, w]) => s + w, 0);
  let r = rand(m) * total;
  for (const [key, w] of weights) { r -= w; if (r <= 0) return key; }
  return weights[weights.length - 1][0];
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ── Player model ──────────────────────────────────────────────────────────────
// Ratings on the 70-99 scale; older modes (55-95) are mapped onto it.
function normRating(p) {
  const r = Number(p?.rating) || 70;
  return p?.ratingScale === 'v2' ? r : clamp(71.5 + (r - 55) / 1.6, 65, 99);
}

export function prepPlayer(p) {
  const R = normRating(p);
  const slots = deriveSlots(p);
  const traits = new Set((p.traits || []).map((t) => String(t).toLowerCase()));
  const s = p.stats || {};
  const isKeeper = p.role === 'Wicket-Keeper';
  let bat = R;
  let bowl = 0;
  let partTimeAR = false;
  if (p.role === 'Bowler') {
    bowl = R;
    bat = Math.max(55, R - 24);
  } else if (p.role === 'All-Rounder') {
    const m = Number(s.matches) || 0;
    if (m >= 8) {
      // Real numbers decide which half of an all-rounder is genuine: Dube
      // (6 wickets in 92 games, econ 10.8) is a part-timer, Narine a frontline spinner.
      const rpm = (Number(s.runs) || 0) / m;
      const wpm = (Number(s.wickets) || 0) / m;
      const econ = Number(s.econ) || 9;
      const sr = Number(s.sr) || 135;
      bat = clamp(R - 3 + clamp((rpm - 22) * 0.5, -14, 3) + clamp((sr - 140) / 6, -4, 3), R - 18, R + 1);
      bowl = clamp(R - 3 + clamp((wpm - 0.8) * 14, -16, 3) + clamp((8.3 - econ) * 2, -5, 3), R - 22, R + 1);
      partTimeAR = wpm < 0.25;
    } else { bat = R - 3; bowl = R - 3; }
  } else if (slots.bowl && !isKeeper) {
    bowl = R - 14; // batter who bowls a bit
  }
  let bowlType = slots.bowl || (bowl ? 'P' : null);
  if (!bowlType && !isKeeper) bowlType = 'S'; // part-time spin
  const sr = Number(s.sr) || 0;
  const econ = Number(s.econ) || 0;
  return {
    id: p.id,
    name: p.name,
    role: p.role,
    overseas: isOverseasPlayer(p),
    isKeeper,
    bat: Math.round(bat * 10) / 10,
    // Pure batters can still roll the arm over, badly.
    bowl: Math.round((bowl || (isKeeper ? 0 : 56)) * 10) / 10,
    bowlType: isKeeper && !bowl ? null : bowlType,
    partTime: !bowl || partTimeAR,
    slots: [...slots.bat],
    agg: sr ? clamp((sr - 138) / 28, -1, 1) : (p.role === 'Bowler' ? -0.4 : 0),
    ctl: econ && bowl ? clamp((8.4 - econ) / 1.3, -1, 1) : 0,
    paceHitter: traits.has('pace hitter'),
    spinBasher: traits.has('spin basher'),
    pp: traits.has('powerplay bowler'),
    death: traits.has('death specialist'),
    middle: traits.has('middle-overs enforcer'),
    rating: Math.round(R * 10) / 10,
  };
}

// Best XI (max 4 overseas, a keeper, 5+ real bowling options) and batting order.
export function pickXI(squad, overseasLimit = 4) {
  const pool = squad.map((p) => (p.bat != null ? p : prepPlayer(p)));
  const chosen = [];
  let os = 0;
  const take = (p) => { if (p && !chosen.includes(p)) { chosen.push(p); if (p.overseas) os += 1; } };
  const allowed = (p) => !chosen.includes(p) && (!p.overseas || os < overseasLimit);
  const value = (p) => Math.max(p.bat, p.partTime ? 0 : p.bowl + 1);

  take(pool.filter((p) => p.isKeeper && allowed(p)).sort((a, b) => b.bat - a.bat)[0]);
  const bowlers = pool.filter((p) => !p.partTime).sort((a, b) => b.bowl - a.bowl);
  for (const p of bowlers) {
    if (chosen.filter((c) => !c.partTime).length >= 5) break;
    if (allowed(p)) take(p);
  }
  const batters = pool.filter((p) => p.partTime || p.role === 'All-Rounder').sort((a, b) => b.bat - a.bat);
  for (const p of batters) {
    if (chosen.filter((c) => c.bat >= 74).length >= 6 || chosen.length >= 11) break;
    if (allowed(p)) take(p);
  }
  for (const p of [...pool].sort((a, b) => value(b) - value(a))) {
    if (chosen.length >= 11) break;
    if (allowed(p)) take(p);
  }
  for (const p of pool) { if (chosen.length >= 11) break; if (!chosen.includes(p)) take(p); }
  return { xi: chosen, battingOrder: battingOrderFor(chosen) };
}

export function battingOrderFor(xi) {
  const rank = (p) => (p.slots.includes('O') ? 0 : p.slots.includes('M') ? 1 : p.slots.includes('F') ? 2 : 3);
  const sorted = [...xi].sort((a, b) => rank(a) - rank(b) || b.bat - a.bat);
  // Never more than two specialist openers at the top; a third drops to #3.
  return sorted.map((p) => p.id);
}

// ── Match setup ───────────────────────────────────────────────────────────────
export function createMatch({ id, home, away, seed, overs = MATCH_OVERS, stage = 'league' }) {
  const side = (t) => ({
    teamId: t.teamId,
    name: t.name,
    isHuman: Boolean(t.isHuman),
    xi: t.xi.map((p) => (p.bat != null ? p : prepPlayer(p))),
    battingOrder: t.battingOrder?.length === t.xi.length ? [...t.battingOrder] : battingOrderFor(t.xi.map((p) => (p.bat != null ? p : prepPlayer(p)))),
  });
  return {
    id,
    stage,
    overs,
    rng: seedFrom(seed ?? id),
    teams: { [home.teamId]: side(home), [away.teamId]: side(away) },
    homeId: home.teamId,
    awayId: away.teamId,
    toss: null,
    innings: [],
    current: -1,
    status: 'toss',
    result: null,
  };
}

export function doToss(m) {
  const winner = rand(m) < 0.5 ? m.homeId : m.awayId;
  m.toss = { winner, decision: null };
  return winner;
}

export function aiTossDecision(m) {
  return rand(m) < 0.6 ? 'bowl' : 'bat';
}

export function setTossDecision(m, decision) {
  m.toss.decision = decision === 'bat' ? 'bat' : 'bowl';
  const other = m.toss.winner === m.homeId ? m.awayId : m.homeId;
  const battingFirst = m.toss.decision === 'bat' ? m.toss.winner : other;
  startInnings(m, battingFirst, battingFirst === m.homeId ? m.awayId : m.homeId, null);
}

function startInnings(m, battingId, bowlingId, target) {
  const order = [...m.teams[battingId].battingOrder];
  const inn = {
    battingId,
    bowlingId,
    target,
    runs: 0,
    wickets: 0,
    balls: 0,
    extras: 0,
    order,
    nextIdx: 2,
    strikerId: order[0],
    nonStrikerId: order[1],
    batters: {},
    bowlers: {},
    overs: [],
    fow: [],
    lastBowlerId: null,
    done: false,
  };
  order.slice(0, 2).forEach((pid) => { inn.batters[pid] = newBatter(); });
  m.innings.push(inn);
  m.current = m.innings.length - 1;
  m.status = 'live';
}
const newBatter = () => ({ runs: 0, balls: 0, fours: 0, sixes: 0, out: null });

export const currentInnings = (m) => m.innings[m.current];
export const playerOf = (m, teamId, pid) => m.teams[teamId].xi.find((p) => p.id === pid);
export const overNumber = (inn) => Math.floor(inn.balls / 6);

// Change the batting order for batters who have not come in yet.
export function setUpcomingOrder(m, teamId, upcomingIds) {
  const inn = currentInnings(m);
  if (!inn || inn.battingId !== teamId) { m.teams[teamId].battingOrder = [...upcomingIds]; return; }
  const fixed = inn.order.slice(0, inn.nextIdx);
  const rest = upcomingIds.filter((id) => !fixed.includes(id));
  if (rest.length + fixed.length !== inn.order.length) return;
  inn.order = [...fixed, ...rest];
}

// ── Bowling rules ─────────────────────────────────────────────────────────────
function quotaLeft(m, inn, p) {
  const used = Math.floor((inn.bowlers[p.id]?.balls || 0) / 6);
  return MAX_OVERS_PER_BOWLER - used;
}
// Can the remaining overs still be covered if `pid` bowls the next one?
function coverable(m, inn, pid) {
  const team = m.teams[inn.bowlingId];
  const remaining = m.overs - overNumber(inn) - 1;
  if (remaining <= 0) return true;
  let capacity = 0;
  for (const p of team.xi) {
    if (!p.bowlType) continue;
    let q = quotaLeft(m, inn, p) - (p.id === pid ? 1 : 0);
    const cap = p.id === pid ? Math.floor(remaining / 2) : Math.ceil(remaining / 2);
    capacity += Math.max(0, Math.min(q, cap));
  }
  return capacity >= remaining;
}

export function bowlerOptions(m) {
  const inn = currentInnings(m);
  return m.teams[inn.bowlingId].xi.map((p) => {
    let reason = null;
    if (!p.bowlType) reason = 'Keeper';
    else if (quotaLeft(m, inn, p) <= 0) reason = `${MAX_OVERS_PER_BOWLER} overs done`;
    else if (inn.lastBowlerId === p.id) reason = 'Bowled last over';
    else if (!coverable(m, inn, p.id)) reason = 'Others must bowl the rest';
    return { player: p, figures: inn.bowlers[p.id] || null, oversLeft: p.bowlType ? quotaLeft(m, inn, p) : 0, reason };
  });
}

// ── AI decisions ──────────────────────────────────────────────────────────────
const phaseOf = (over) => (over < 6 ? 'pp' : over < 15 ? 'mid' : 'death');

function bowlerFit(p, phase) {
  let s = p.bowl;
  if (phase === 'pp') s += (p.pp ? 3 : 0) + (p.bowlType === 'S' ? -2 : 1);
  if (phase === 'mid') s += (p.middle ? 3 : 0) + (p.bowlType === 'S' ? 2.5 : 0);
  if (phase === 'death') s += (p.death ? 4 : 0) + (p.bowlType === 'S' ? -2.5 : 0);
  return s;
}

export function aiBowler(m) {
  const inn = currentInnings(m);
  const over = overNumber(inn);
  const phase = phaseOf(over);
  const options = bowlerOptions(m).filter((o) => !o.reason);
  const deathOvers = Math.max(0, Math.min(5, m.overs - Math.max(over + 1, 15)));
  const deathRank = m.teams[inn.bowlingId].xi.filter((p) => p.bowlType).sort((a, b) => bowlerFit(b, 'death') - bowlerFit(a, 'death'));
  let best = null;
  let bestScore = -Infinity;
  for (const o of options) {
    const p = o.player;
    let score = bowlerFit(p, phase) + rand(m) * 2;
    const f = o.figures;
    if (f && f.balls >= 6) score -= Math.max(0, (f.runs / (f.balls / 6)) - 9) * 0.8; // getting hit
    // Keep the best death bowlers' overs for the end.
    if (phase !== 'death' && deathOvers > 0 && deathRank.indexOf(p) < 2 && o.oversLeft <= 2) score -= 6;
    if (score > bestScore) { bestScore = score; best = p; }
  }
  return best?.id || options[0]?.player.id;
}

export function aiIntent(m) {
  const inn = currentInnings(m);
  const over = overNumber(inn);
  const phase = phaseOf(over);
  const w = inn.wickets;
  const r = rand(m);
  if (inn.target != null) {
    const need = inn.target - inn.runs;
    const ballsLeft = m.overs * 6 - inn.balls;
    const rrr = (need / Math.max(1, ballsLeft)) * 6;
    if (rrr > 12.5) return 'attack';
    if (rrr > 10) return w <= 7 ? 'attack' : 'normal';
    if (rrr < 6.5) return w >= 6 ? 'defend' : 'normal';
    if (w >= 8) return 'defend';
    return phase === 'death' && r < 0.5 ? 'attack' : 'normal';
  }
  if (w >= 5 && over < 12) return 'defend';
  if (phase === 'pp') return w <= 1 && r < 0.6 ? 'attack' : 'normal';
  if (phase === 'mid') return w <= 3 && over >= 11 && r < 0.45 ? 'attack' : w >= 6 ? 'defend' : 'normal';
  return w <= 7 ? 'attack' : 'normal';
}

// ── Ball simulation ───────────────────────────────────────────────────────────
const INTENT_MOD = {
  defend: { bnd: 0.62, six: 0.5, wkt: 0.42, dot: 1.1, one: 1.18 },
  normal: { bnd: 1, six: 1, wkt: 1, dot: 1, one: 1 },
  attack: { bnd: 1.35, six: 1.5, wkt: 2.1, dot: 0.82, one: 0.92 },
};
const PHASE_MOD = {
  pp: { bnd: 1.15, six: 0.95, wkt: 0.95 },
  mid: { bnd: 0.9, six: 1.0, wkt: 0.95 },
  death: { bnd: 1.2, six: 1.35, wkt: 1.3 },
};

function battingFit(p, phase, position) {
  let s = 0;
  if (phase === 'pp') s += p.slots.includes('O') ? 2 : (position <= 3 ? 0 : -1);
  if (phase === 'mid') s += p.slots.includes('M') ? 1.5 : 0;
  if (phase === 'death') s += p.slots.includes('F') ? 3 : (p.slots.length === 1 && p.slots[0] === 'O' ? -2 : 0);
  return s;
}

function simulateBall(m, inn, intent) {
  const over = overNumber(inn);
  const phase = phaseOf(over);
  const batter = playerOf(m, inn.battingId, inn.strikerId);
  const bowler = playerOf(m, inn.bowlingId, inn.currentBowlerId);
  const stats = inn.batters[batter.id];
  const position = inn.order.indexOf(batter.id) + 1;

  if (rand(m) < 0.03 + (bowler.partTime ? 0.02 : 0) - bowler.ctl * 0.008) return { kind: 'wide', runs: 1 };

  const settle = stats.balls < 5 ? -4 : stats.balls > 18 ? 2 : 0;
  // Matchups: specialist hitters of pace or spin.
  const matchup = (batter.paceHitter && bowler.bowlType === 'P' ? 3 : 0) + (batter.spinBasher && bowler.bowlType === 'S' ? 3 : 0);
  const B = batter.bat + settle + battingFit(batter, phase, position) + matchup;
  const W = bowler.bowl + (bowlerFit(bowler, phase) - bowler.bowl) * 0.6;
  // Skill gap, damped so mismatches (part-timers, tail-enders) stay plausible.
  const d = 2.4 * Math.tanh((B - W) / 8 / 2.4);
  const im = INTENT_MOD[intent] || INTENT_MOD.normal;
  const pm = PHASE_MOD[phase];
  const aggr = batter.agg;

  const bnd = Math.exp(0.26 * d) * im.bnd * pm.bnd * (1 + 0.15 * aggr) * (1 - 0.1 * bowler.ctl);
  const weights = [
    ['W', 0.034 * Math.exp(-0.32 * d) * im.wkt * pm.wkt * (stats.balls < 5 ? 1.2 : 1)],
    [0, 0.34 * Math.exp(-0.12 * d) * im.dot * (1 + 0.1 * bowler.ctl)],
    [1, 0.37 * im.one],
    [2, 0.075],
    [3, 0.006],
    [4, 0.118 * bnd],
    [6, 0.053 * bnd * im.six * pm.six * (1 + 0.25 * aggr)],
  ];
  const outcome = pick(m, weights);
  if (outcome === 'W') {
    const spin = bowler.bowlType === 'S';
    const how = pick(m, [['caught', 60], ['bowled', 17], ['lbw', 12], ['run out', 7], ['stumped', spin ? 6 : 0]]);
    return { kind: 'wicket', runs: 0, how };
  }
  return { kind: 'runs', runs: outcome };
}

function fielderFor(m, inn, how) {
  const xi = m.teams[inn.bowlingId].xi;
  if (how === 'stumped') return xi.find((p) => p.isKeeper)?.id || null;
  if (how !== 'caught' && how !== 'run out') return null;
  const keeper = xi.find((p) => p.isKeeper);
  if (how === 'caught' && keeper && rand(m) < 0.22) return keeper.id;
  return xi[Math.floor(rand(m) * xi.length)].id;
}

const inningsOver = (m, inn) => inn.wickets >= 10 || inn.balls >= m.overs * 6 || (inn.target != null && inn.runs >= inn.target);

// Plays one over. `bowlerId` must be a legal option; `intent` one of INTENTS.
// Returns the list of ball events.
export function playOver(m, { intent = 'normal', bowlerId } = {}) {
  const inn = currentInnings(m);
  if (!inn || inn.done || m.status !== 'live') return [];
  const legal = bowlerOptions(m).find((o) => o.player.id === bowlerId && !o.reason);
  inn.currentBowlerId = legal ? bowlerId : aiBowler(m);
  const bowlerStats = (inn.bowlers[inn.currentBowlerId] ||= { balls: 0, runs: 0, wickets: 0, dots: 0, maidens: 0, wides: 0 });
  const overIdx = overNumber(inn);
  const record = { over: overIdx, bowlerId: inn.currentBowlerId, intent, balls: [], runs: 0, wickets: 0 };
  let legalBalls = 0;

  while (legalBalls < 6 && !inningsOver(m, inn)) {
    const strikerId = inn.strikerId;
    const ev = simulateBall(m, inn, intent);
    const ball = { batterId: strikerId, bowlerId: inn.currentBowlerId, n: `${overIdx}.${legalBalls + 1}`, ...ev };
    if (ev.kind === 'wide') {
      inn.runs += 1; inn.extras += 1; record.runs += 1;
      bowlerStats.runs += 1; bowlerStats.wides += 1;
      ball.n = `${overIdx}.${legalBalls}`;
      record.balls.push(ball);
      continue;
    }
    legalBalls += 1;
    inn.balls += 1;
    bowlerStats.balls += 1;
    const bs = inn.batters[strikerId];
    bs.balls += 1;
    if (ev.kind === 'wicket') {
      inn.wickets += 1;
      record.wickets += 1;
      if (ev.how !== 'run out') bowlerStats.wickets += 1;
      bowlerStats.dots += 1;
      ball.fielderId = fielderFor(m, inn, ev.how);
      bs.out = { how: ev.how, bowlerId: inn.currentBowlerId, fielderId: ball.fielderId };
      inn.fow.push({ wicket: inn.wickets, runs: inn.runs, ball: ball.n, batterId: strikerId });
      if (inn.wickets < 10 && inn.nextIdx < inn.order.length) {
        const nextId = inn.order[inn.nextIdx++];
        inn.batters[nextId] = newBatter();
        inn.strikerId = nextId;
        ball.newBatterId = nextId;
      }
    } else {
      const r = ev.runs;
      inn.runs += r; record.runs += r; bowlerStats.runs += r; bs.runs += r;
      if (r === 0) bowlerStats.dots += 1;
      if (r === 4) bs.fours += 1;
      if (r === 6) bs.sixes += 1;
      if (r % 2 === 1) [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
    }
    record.balls.push(ball);
  }
  if (legalBalls === 6) {
    if (record.runs === 0) bowlerStats.maidens += 1;
    [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
  }
  inn.lastBowlerId = inn.currentBowlerId;
  inn.overs.push(record);
  if (inningsOver(m, inn)) endInnings(m);
  return record.balls;
}

function endInnings(m) {
  const inn = currentInnings(m);
  inn.done = true;
  if (m.current === 0) {
    m.status = 'break';
  } else {
    finishMatch(m);
  }
}

export function startSecondInnings(m) {
  if (m.status !== 'break') return;
  const first = m.innings[0];
  startInnings(m, first.bowlingId, first.battingId, first.runs + 1);
}

const ballsUsed = (m, inn) => (inn.wickets >= 10 ? m.overs * 6 : inn.balls);

function finishMatch(m) {
  const [a, b] = m.innings;
  m.status = 'done';
  let winnerId = null;
  let margin = '';
  if (b.runs >= b.target) {
    winnerId = b.battingId;
    const left = 10 - b.wickets;
    margin = `${left} wicket${left === 1 ? '' : 's'}`;
  } else if (b.runs < a.runs) {
    winnerId = a.battingId;
    const by = a.runs - b.runs;
    margin = `${by} run${by === 1 ? '' : 's'}`;
  }
  let superOver = null;
  if (!winnerId) {
    superOver = playSuperOver(m);
    winnerId = superOver.winnerId;
    margin = 'Super Over';
  }
  m.result = {
    winnerId,
    loserId: winnerId === m.homeId ? m.awayId : m.homeId,
    margin,
    superOver,
    summary: {
      [a.battingId]: { runs: a.runs, wickets: a.wickets, balls: ballsUsed(m, a) },
      [b.battingId]: { runs: b.runs, wickets: b.wickets, balls: ballsUsed(m, b) },
    },
    potm: playerOfMatch(m, winnerId),
  };
}

function playSuperOver(m) {
  const [a, b] = m.innings;
  const score = (battingId, bowlingId, target) => {
    const bat = [...m.teams[battingId].xi].sort((x, y) => y.bat - x.bat).slice(0, 3);
    const bowler = [...m.teams[bowlingId].xi].filter((p) => p.bowlType).sort((x, y) => bowlerFit(y, 'death') - bowlerFit(x, 'death'))[0];
    let runs = 0; let wkts = 0; let striker = 0; let bnds = 0;
    for (let i = 0; i < 6 && wkts < 2 && (target == null || runs < target); i += 1) {
      const d = (bat[striker].bat - bowler.bowl) / 8;
      const o = pick(m, [['W', 0.08 * Math.exp(-0.4 * d)], [0, 0.25], [1, 0.3], [2, 0.1], [4, 0.17 * Math.exp(0.3 * d)], [6, 0.1 * Math.exp(0.3 * d)]]);
      if (o === 'W') { wkts += 1; striker = Math.min(wkts, 2); continue; }
      runs += o; if (o >= 4) bnds += 1;
    }
    return { runs, wkts, bnds };
  };
  const first = score(b.battingId, a.battingId, null);
  const second = score(a.battingId, b.battingId, first.runs + 1);
  let winnerId;
  if (second.runs > first.runs) winnerId = a.battingId;
  else if (second.runs < first.runs) winnerId = b.battingId;
  else winnerId = second.bnds >= first.bnds ? a.battingId : b.battingId;
  return { [b.battingId]: first, [a.battingId]: second, winnerId };
}

// Simple impact score: runs + strike-rate bonus, wickets + economy bonus.
export function matchImpact(m) {
  const impact = {};
  for (const inn of m.innings) {
    for (const [pid, s] of Object.entries(inn.batters)) {
      const sr = s.balls ? (s.runs / s.balls) * 100 : 0;
      impact[pid] = (impact[pid] || 0) + s.runs + (s.balls >= 8 ? (sr - 135) * 0.15 : 0);
    }
    for (const [pid, s] of Object.entries(inn.bowlers)) {
      const econ = s.balls ? s.runs / (s.balls / 6) : 0;
      impact[pid] = (impact[pid] || 0) + s.wickets * 22 + (s.balls >= 12 ? (8.5 - econ) * 4 : 0);
    }
  }
  return impact;
}

function playerOfMatch(m, winnerId) {
  const impact = matchImpact(m);
  const winners = new Set(m.teams[winnerId].xi.map((p) => p.id));
  let best = null;
  for (const [pid, v] of Object.entries(impact)) {
    const score = v + (winners.has(pid) ? 15 : 0);
    if (!best || score > best.score) best = { pid, score };
  }
  return best?.pid || null;
}

// Decide automatically for whichever sides are AI (or both, when `forceAll`).
export function autoDecision(m) {
  return { intent: aiIntent(m), bowlerId: aiBowler(m) };
}

// Play the rest of the match with AI decisions. Toss decided by AI too.
export function simulateMatch(m) {
  if (m.status === 'toss') {
    if (!m.toss) doToss(m);
    setTossDecision(m, aiTossDecision(m));
  }
  let guard = 0;
  while (m.status !== 'done' && guard < 100) {
    guard += 1;
    if (m.status === 'break') { startSecondInnings(m); continue; }
    playOver(m, autoDecision(m));
  }
  return m;
}

// ── Display helpers ───────────────────────────────────────────────────────────
export const oversText = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;

export function dismissalText(m, inn, out) {
  if (!out) return 'not out';
  const bowler = playerOf(m, inn.bowlingId, out.bowlerId)?.name || '';
  const fielder = out.fielderId ? playerOf(m, inn.bowlingId, out.fielderId)?.name : '';
  switch (out.how) {
    case 'caught': return out.fielderId === out.bowlerId ? `c & b ${bowler}` : `c ${fielder} b ${bowler}`;
    case 'bowled': return `b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'stumped': return `st ${fielder} b ${bowler}`;
    case 'run out': return `run out (${fielder})`;
    default: return out.how;
  }
}

const LINES = {
  0: ['dot ball, well bowled', 'defended solidly', 'beaten outside off!', 'straight to the fielder, no run'],
  1: ['pushed for a single', 'worked away for one', 'quick single taken'],
  2: ['driven into the gap, they come back for two', 'good running, two runs'],
  3: ['three runs, superb running'],
  4: ['FOUR! cracking shot', 'FOUR! races to the boundary', 'FOUR! threaded through the gap'],
  6: ['SIX! into the stands', 'SIX! massive hit', 'SIX! clean as you like'],
};

export function commentary(m, ball, inn) {
  const batter = playerOf(m, inn.battingId, ball.batterId)?.name || 'Batter';
  const bowler = playerOf(m, inn.bowlingId, ball.bowlerId)?.name || 'Bowler';
  const head = `${ball.n} ${bowler} to ${batter},`;
  if (ball.kind === 'wide') return `${head} wide`;
  if (ball.kind === 'wicket') {
    const s = inn.batters[ball.batterId];
    return `${head} OUT! ${dismissalText(m, inn, s?.out)} (${s?.runs ?? 0} off ${s?.balls ?? 0})`;
  }
  const options = LINES[ball.runs] || [`${ball.runs} runs`];
  const line = options[(ball.n.charCodeAt(ball.n.length - 1) + batter.length) % options.length];
  return `${head} ${line}`;
}
