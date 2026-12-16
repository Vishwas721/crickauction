// Post-auction tournament: every team plays every other once (T20), then IPL
// playoffs (Qualifier 1, Eliminator, Qualifier 2, Final). The human plays their
// own matches over by over; every other match is simulated by the AI.

import {
  createMatch, simulateMatch, prepPlayer, pickXI, battingOrderFor, matchImpact,
  dismissalText, oversText, MATCH_OVERS,
} from './matchEngine.js';

export const TOURNAMENT_VERSION = 1;
export const XI_OVERSEAS_LIMIT = 4;
const STORAGE_PREFIX = 'crickauction_tournament_';

export const canPlayTournament = (auctionType) => !['sprint5', 'hundred'].includes(auctionType);

// ── Setup ─────────────────────────────────────────────────────────────────────
const REPLACEMENTS = [
  { role: 'Wicket-Keeper', traits: ['Middle-Order Utility'] },
  { role: 'Batsman', traits: ['Powerplay Opener'] },
  { role: 'Batsman', traits: ['Powerplay Opener'] },
  { role: 'Batsman', traits: ['Middle-Order Utility'] },
  { role: 'Batsman', traits: ['Finisher'] },
  { role: 'All-Rounder', traits: ['Pace All-Rounder'] },
  { role: 'All-Rounder', traits: ['Spin All-Rounder'] },
  { role: 'Bowler', traits: ['Powerplay Bowler'] },
  { role: 'Bowler', traits: ['Death Specialist'] },
  { role: 'Bowler', traits: ['Finger Spinner'] },
  { role: 'Bowler', traits: ['Wrist Spinner'] },
];

// Squads short of 11 (e.g. a manager who didn't buy enough) get local
// replacement players, chosen to cover whatever the squad is missing.
function fillSquad(teamId, squad) {
  const out = [...squad];
  let n = 0;
  const label = { Bowler: 'Bowler', 'Wicket-Keeper': 'Keeper', 'All-Rounder': 'All-Rounder', Batsman: 'Batter' };
  const add = (r) => {
    n += 1;
    out.push({
      id: `rep_${teamId}_${n}`,
      name: `${teamId} Replacement ${label[r.role]} ${n}`,
      role: r.role,
      rating: 72,
      ratingScale: 'v2',
      country: 'IND',
      type: 'Indian',
      traits: r.traits,
      isReplacement: true,
    });
  };
  const count = (...roles) => out.filter((p) => roles.includes(p.role)).length;
  if (out.length < 11 && !count('Wicket-Keeper')) add(REPLACEMENTS[0]);
  const bowl = REPLACEMENTS.filter((r) => r.role === 'Bowler' || r.role === 'All-Rounder');
  const bat = REPLACEMENTS.filter((r) => r.role === 'Batsman');
  for (let i = 0; out.length < 11 && count('Bowler', 'All-Rounder') < 5; i += 1) add(bowl[i % bowl.length]);
  for (let i = 0; out.length < 11 && count('Batsman', 'Wicket-Keeper') < 6; i += 1) add(bat[i % bat.length]);
  for (let i = 0; out.length < 11; i += 1) add(REPLACEMENTS[(i + 1) % REPLACEMENTS.length]);
  return out;
}

function roundRobin(ids) {
  const list = [...ids];
  if (list.length % 2) list.push(null);
  const rounds = [];
  const n = list.length;
  for (let r = 0; r < n - 1; r += 1) {
    const pairs = [];
    for (let i = 0; i < n / 2; i += 1) {
      const a = list[i];
      const b = list[n - 1 - i];
      if (a && b) pairs.push(r % 2 ? [b, a] : [a, b]);
    }
    rounds.push(pairs);
    list.splice(1, 0, list.pop());
  }
  return rounds;
}

export function createTournament({ auctionId, auctionType, teams, humanTeamId, humanTeamIds = null, seed = Date.now(), format = 'full' }) {
  const t = {
    version: TOURNAMENT_VERSION,
    id: auctionId,
    auctionType,
    humanTeamId,
    seed: String(seed),
    overs: MATCH_OVERS,
    createdAt: Date.now(),
    teams: {},
    order: teams.map((x) => x.teamId),
    fixtures: [],
    stage: 'league',
    live: null,
    liveFixtureId: null,
    stats: {},
    champion: null,
  };
  for (const team of teams) {
    const squad = fillSquad(team.teamId, team.squad.filter(Boolean)).map((p) => ({ ...prepPlayer(p), isReplacement: Boolean(p.isReplacement) }));
    const { xi, battingOrder } = pickXI(squad, XI_OVERSEAS_LIMIT);
    t.teams[team.teamId] = {
      teamId: team.teamId,
      name: team.name || team.teamId,
      color: team.color || 'bg-slate-600',
      textColor: team.textColor || 'text-white',
      logo: team.logo || null,
      manager: team.manager || '',
      isHuman: humanTeamIds ? humanTeamIds.includes(team.teamId) : team.teamId === humanTeamId,
      squad,
      xiIds: xi.map((p) => p.id),
      battingOrder,
    };
  }
  t.format = format === 'quick' ? 'quick' : 'full';
  leagueFixtures(t.order, t.format).forEach(([homeId, awayId, round]) => {
    t.fixtures.push({ id: `L${t.fixtures.length + 1}`, stage: 'league', round, homeId, awayId, result: null });
  });
  return t;
}

// League games per team. Full (IPL-style): home and away, capped at 14 games
// like the real IPL; with 9-10 teams each side meets its nearest rivals only
// once (10 teams: 5 opponents twice + 4 once = 14). Quick: everyone once
// (home and away for 5 or fewer teams, so the league isn't over in 2-3 games).
export function leagueGamesPerTeam(n, format = 'full') {
  if (format === 'quick') return n <= 5 ? 2 * (n - 1) : n - 1;
  return Math.min(2 * (n - 1), 14);
}

function leagueFixtures(order, format) {
  const n = order.length;
  const first = roundRobin(order).flat();
  let pairs = first;
  if (leagueGamesPerTeam(n, format) > n - 1) {
    const once = 2 * (n - 1) - leagueGamesPerTeam(n, format); // opponents met only once
    const dist = (a, b) => { const d = Math.abs(order.indexOf(a) - order.indexOf(b)); return Math.min(d, n - d); };
    pairs = [...first, ...first.filter(([a, b]) => dist(a, b) > once / 2).map(([a, b]) => [b, a])];
  }
  // Pack into rounds: nobody plays twice in a round, a return game always
  // comes after the first meeting.
  const busy = [];
  const firstMeeting = new Map();
  return pairs.map(([a, b]) => {
    const key = [a, b].sort().join('|');
    let round = (firstMeeting.get(key) || 0) + 1;
    while (busy[round]?.has(a) || busy[round]?.has(b)) round += 1;
    (busy[round] ||= new Set()).add(a).add(b);
    if (!firstMeeting.has(key)) firstMeeting.set(key, round);
    return [a, b, round];
  }).sort((x, y) => x[2] - y[2]);
}

// ── Lineups ───────────────────────────────────────────────────────────────────
export function lineupProblems(team, xiIds) {
  const problems = [];
  const players = xiIds.map((id) => team.squad.find((p) => p.id === id)).filter(Boolean);
  if (players.length !== 11 || new Set(xiIds).size !== 11) problems.push('Pick exactly 11 players.');
  const os = players.filter((p) => p.overseas).length;
  if (os > XI_OVERSEAS_LIMIT) problems.push(`Max ${XI_OVERSEAS_LIMIT} overseas players (you have ${os}).`);
  return problems;
}

export function lineupWarnings(team, xiIds) {
  const players = xiIds.map((id) => team.squad.find((p) => p.id === id)).filter(Boolean);
  const warnings = [];
  if (!players.some((p) => p.isKeeper)) warnings.push('No wicket-keeper in the XI.');
  const bowlers = players.filter((p) => !p.partTime).length;
  if (bowlers < 5) warnings.push(`Only ${bowlers} real bowling options: part-timers will have to bowl.`);
  return warnings;
}

export function setLineup(t, teamId, xiIds, battingOrder) {
  const team = t.teams[teamId];
  if (lineupProblems(team, xiIds).length) return false;
  const order = (battingOrder || []).filter((id) => xiIds.includes(id));
  team.xiIds = [...xiIds];
  team.battingOrder = order.length === 11 ? order : battingOrderFor(xiIds.map((id) => team.squad.find((p) => p.id === id)));
  return true;
}

export const teamXI = (team) => team.xiIds.map((id) => team.squad.find((p) => p.id === id)).filter(Boolean);

// ── Fixtures ──────────────────────────────────────────────────────────────────
export const nextFixture = (t) => t.fixtures.find((f) => !f.result) || null;
export const involvesHuman = (t, f) => f && (f.homeId === t.humanTeamId || f.awayId === t.humanTeamId);
export const fixtureById = (t, id) => t.fixtures.find((f) => f.id === id);

function matchSide(t, teamId) {
  const team = t.teams[teamId];
  return { teamId, name: team.name, isHuman: team.isHuman, xi: teamXI(team), battingOrder: team.battingOrder };
}

export function createFixtureMatch(t, f) {
  return createMatch({
    id: f.id,
    stage: f.stage,
    home: matchSide(t, f.homeId),
    away: matchSide(t, f.awayId),
    seed: `${t.seed}:${f.id}`,
    overs: t.overs,
  });
}

// Start the human's next match (the caller has simulated everything before it).
export function startLiveMatch(t) {
  const f = nextFixture(t);
  if (!f || !involvesHuman(t, f)) return null;
  t.live = createFixtureMatch(t, f);
  t.liveFixtureId = f.id;
  return t.live;
}

export function finishLiveMatch(t) {
  if (!t.live || t.live.status !== 'done') return false;
  const f = fixtureById(t, t.liveFixtureId);
  recordResult(t, f, t.live);
  t.live = null;
  t.liveFixtureId = null;
  finishRound(t, f.round);
  return true;
}

// Solo: once your game is done, the rest of its round is played too, so the
// table always shows everyone on the same number of games.
function finishRound(t, round) {
  for (const f of t.fixtures) if (!f.result && f.round === round && !involvesHuman(t, f)) simulateFixture(t, f);
}

export function simulateFixture(t, f) {
  const m = simulateMatch(createFixtureMatch(t, f));
  recordResult(t, f, m);
  return m;
}

// Simulate every AI match up to the human's next one (or to the end if the
// human is out). Returns the simulated fixtures.
export function simulateUntilHumanMatch(t, { includeHuman = false } = {}) {
  const done = [];
  let f = nextFixture(t);
  while (f && (includeHuman || !involvesHuman(t, f))) {
    simulateFixture(t, f);
    done.push(f);
    f = nextFixture(t);
  }
  return done;
}

// Auto-play the human's own next match (no tactics), e.g. "Sim this match".
export function simulateHumanMatch(t) {
  const f = nextFixture(t);
  if (!f || !involvesHuman(t, f)) return null;
  t.live = null;
  t.liveFixtureId = null;
  const m = simulateFixture(t, f);
  finishRound(t, f.round);
  return m;
}

// ── Results & stats ───────────────────────────────────────────────────────────
export function matchScorecard(m) {
  return m.innings.map((inn) => ({
    battingId: inn.battingId,
    bowlingId: inn.bowlingId,
    runs: inn.runs,
    wickets: inn.wickets,
    balls: inn.balls,
    extras: inn.extras,
    batting: inn.order.filter((pid) => inn.batters[pid]).map((pid) => {
      const s = inn.batters[pid];
      return { pid, runs: s.runs, balls: s.balls, fours: s.fours, sixes: s.sixes, out: s.out ? dismissalText(m, inn, s.out) : 'not out' };
    }),
    dnb: inn.order.filter((pid) => !inn.batters[pid]),
    bowling: Object.entries(inn.bowlers).map(([pid, s]) => ({ pid, overs: oversText(s.balls), maidens: s.maidens, runs: s.runs, wickets: s.wickets, balls: s.balls })),
    fow: inn.fow.map((f) => `${f.runs}-${f.wicket} (${f.ball})`),
  }));
}

function bumpStats(t, m) {
  const impact = matchImpact(m);
  const names = {};
  for (const side of Object.values(m.teams)) for (const p of side.xi) names[p.id] = { name: p.name, teamId: side.teamId };
  const st = (pid) => (t.stats[pid] ||= {
    pid, name: names[pid].name, teamId: names[pid].teamId, matches: 0, runs: 0, balls: 0, fours: 0, sixes: 0,
    outs: 0, hs: 0, hsNotOut: false, fifties: 0, hundreds: 0, wickets: 0, bBalls: 0, bRuns: 0, best: null, impact: 0,
  });
  for (const pid of Object.keys(names)) { st(pid).matches += 1; st(pid).impact += impact[pid] || 0; }
  for (const inn of m.innings) {
    for (const [pid, b] of Object.entries(inn.batters)) {
      const s = st(pid);
      s.runs += b.runs; s.balls += b.balls; s.fours += b.fours; s.sixes += b.sixes;
      if (b.out) s.outs += 1;
      if (b.runs > s.hs || (b.runs === s.hs && !b.out)) { s.hs = b.runs; s.hsNotOut = !b.out; }
      if (b.runs >= 100) s.hundreds += 1; else if (b.runs >= 50) s.fifties += 1;
    }
    for (const [pid, b] of Object.entries(inn.bowlers)) {
      const s = st(pid);
      s.wickets += b.wickets; s.bBalls += b.balls; s.bRuns += b.runs;
      if (!s.best || b.wickets > s.best.w || (b.wickets === s.best.w && b.runs < s.best.r)) s.best = { w: b.wickets, r: b.runs };
    }
  }
}

export function recordResult(t, f, m) {
  f.result = {
    winnerId: m.result.winnerId,
    loserId: m.result.loserId,
    margin: m.result.margin,
    superOver: Boolean(m.result.superOver),
    summary: m.result.summary,
    potm: m.result.potm,
    potmName: Object.values(m.teams).flatMap((s) => s.xi).find((p) => p.id === m.result.potm)?.name || '',
    tossWinner: m.toss?.winner,
    tossDecision: m.toss?.decision,
    scorecard: matchScorecard(m),
  };
  bumpStats(t, m);
  advanceStage(t);
}

// ── Table & playoffs ──────────────────────────────────────────────────────────
export function standings(t) {
  const rows = Object.fromEntries(t.order.map((id) => [id, {
    teamId: id, played: 0, won: 0, lost: 0, points: 0, runsFor: 0, ballsFor: 0, runsAgainst: 0, ballsAgainst: 0, form: [],
  }]));
  for (const f of t.fixtures) {
    if (f.stage !== 'league' || !f.result) continue;
    for (const id of [f.homeId, f.awayId]) {
      const other = id === f.homeId ? f.awayId : f.homeId;
      const r = rows[id];
      const mine = f.result.summary[id];
      const theirs = f.result.summary[other];
      r.played += 1;
      r.runsFor += mine.runs; r.ballsFor += mine.balls;
      r.runsAgainst += theirs.runs; r.ballsAgainst += theirs.balls;
      const won = f.result.winnerId === id;
      if (won) { r.won += 1; r.points += 2; } else r.lost += 1;
      r.form.push(won ? 'W' : 'L');
    }
  }
  return Object.values(rows).map((r) => ({
    ...r,
    form: r.form.slice(-5),
    nrr: (r.ballsFor ? (r.runsFor / r.ballsFor) * 6 : 0) - (r.ballsAgainst ? (r.runsAgainst / r.ballsAgainst) * 6 : 0),
  })).sort((a, b) => b.points - a.points || b.nrr - a.nrr || b.won - a.won);
}

const PLAYOFF_LABELS = { Q1: 'Qualifier 1', EL: 'Eliminator', Q2: 'Qualifier 2', F: 'Final' };
export const stageLabel = (f) => (f.stage === 'league' ? `Match ${f.id.slice(1)}` : PLAYOFF_LABELS[f.id]);

// 6+ teams: IPL top-4 playoffs. 2-5 teams: the top two meet in a final.
export const playoffFormat = (t) => (t.order.length >= 6 ? 'ipl' : 'final');
const PLAYOFF_ROUND = { Q1: 1, EL: 1, Q2: 2, F: 3 };

function addPlayoff(t, id, homeId, awayId) {
  if (fixtureById(t, id)) return;
  const leagueRounds = Math.max(...t.fixtures.filter((f) => f.stage === 'league').map((f) => f.round));
  const round = leagueRounds + (playoffFormat(t) === 'final' ? 1 : PLAYOFF_ROUND[id]);
  t.fixtures.push({ id, stage: 'playoff', round, homeId, awayId, result: null });
}

function advanceStage(t) {
  const league = t.fixtures.filter((f) => f.stage === 'league');
  if (league.some((f) => !f.result)) return;
  if (playoffFormat(t) === 'final') {
    if (t.stage === 'league') {
      t.table = standings(t);
      const [a, b] = t.table;
      if (b) addPlayoff(t, 'F', a.teamId, b.teamId);
    }
  } else {
    if (t.stage === 'league') {
      const [a, b, c, d] = standings(t);
      t.table = standings(t);
      addPlayoff(t, 'Q1', a.teamId, b.teamId);
      addPlayoff(t, 'EL', c.teamId, d.teamId);
    }
    const q1 = fixtureById(t, 'Q1');
    const el = fixtureById(t, 'EL');
    if (q1?.result && el?.result) addPlayoff(t, 'Q2', q1.result.loserId, el.result.winnerId);
    const q2 = fixtureById(t, 'Q2');
    if (q1?.result && q2?.result) addPlayoff(t, 'F', q1.result.winnerId, q2.result.winnerId);
  }
  t.stage = 'playoffs';
  const final = fixtureById(t, 'F');
  if (final?.result) { t.stage = 'done'; t.champion = final.result.winnerId; }
}

// Where the human stands: 'alive', 'eliminated' or 'champion' / 'runner-up'.
export function humanStatus(t) {
  const h = t.humanTeamId;
  if (t.stage === 'league') return 'alive';
  if (t.champion) return t.champion === h ? 'champion' : (fixtureById(t, 'F')?.result?.loserId === h ? 'runner-up' : 'eliminated');
  const playoffs = t.fixtures.filter((f) => f.stage === 'playoff');
  if (playoffs.some((f) => !f.result && (f.homeId === h || f.awayId === h))) return 'alive';
  const table = t.table || standings(t);
  const top = table.slice(0, playoffFormat(t) === 'final' ? 2 : 4).map((r) => r.teamId);
  if (!top.includes(h)) return 'eliminated';
  const lostEl = fixtureById(t, 'EL')?.result?.loserId === h;
  const lostQ2 = fixtureById(t, 'Q2')?.result?.loserId === h;
  return lostEl || lostQ2 ? 'eliminated' : 'alive';
}

// ── Leaderboards ──────────────────────────────────────────────────────────────
export function leaders(t) {
  const all = Object.values(t.stats);
  const econ = (s) => (s.bBalls ? s.bRuns / (s.bBalls / 6) : 99);
  return {
    runs: [...all].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 10),
    wickets: [...all].filter((s) => s.bBalls).sort((a, b) => b.wickets - a.wickets || econ(a) - econ(b)).slice(0, 10),
    sixes: [...all].sort((a, b) => b.sixes - a.sixes).slice(0, 5),
    mvp: [...all].sort((a, b) => b.impact - a.impact).slice(0, 10),
  };
}

// ── Persistence ───────────────────────────────────────────────────────────────
export function loadTournament(id) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + id);
    const t = raw ? JSON.parse(raw) : null;
    return t?.version === TOURNAMENT_VERSION ? t : null;
  } catch {
    return null;
  }
}

export function saveTournament(t) {
  try { localStorage.setItem(STORAGE_PREFIX + t.id, JSON.stringify(t)); return true; } catch { return false; }
}

export function deleteTournament(id) {
  try { localStorage.removeItem(STORAGE_PREFIX + id); } catch { /* ignore */ }
}
