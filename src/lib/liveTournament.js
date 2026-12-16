// Multiplayer tournament, run by the room server after the auction.
//
// Rounds are played together: AI-only fixtures are simulated instantly, every
// fixture with a human team is played live. Each over the batting human picks
// an intent and the bowling human picks the bowler; when a timer runs out, or
// the manager is offline or has handed over to the AI captain, the AI decides.
// Pure functions over plain JSON so the room Durable Object can persist and
// broadcast the state.

import {
  INTENTS, aiBowler, aiIntent, aiTossDecision, bowlerOptions, currentInnings, doToss, playOver,
  setTossDecision, setUpcomingOrder, simulateMatch, startSecondInnings,
} from './matchEngine.js';
import {
  createFixtureMatch, createTournament, recordResult, setLineup, simulateFixture,
} from './tournament.js';

export const LIVE_TIMING = {
  decision: 25000, // time to pick an intent / bowler
  reveal: 3500, // clients animate the over ball by ball
  afk: 1500, // extra pause when no human is deciding
  toss: 20000,
  inningsBreak: 15000,
  result: 15000,
  roundBreak: 20000,
};

export function createLiveTournament({ id, auctionType, teams, humanUsers, seed, format = 'full' }) {
  const t = createTournament({ auctionId: id, auctionType, teams, humanTeamIds: Object.keys(humanUsers), seed, format });
  t.mode = 'live';
  t.humanTeamId = null;
  t.humanUsers = { ...humanUsers };
  t.matches = {};
  t.round = 0;
  t.nextRoundAt = null;
  return t;
}

const teamOfUser = (t, uid) => Object.keys(t.humanUsers).find((teamId) => t.humanUsers[teamId] === uid) || null;
const fixtureOf = (t, fid) => t.fixtures.find((f) => f.id === fid);
const hasHuman = (t, f) => Boolean(t.humanUsers[f.homeId] || t.humanUsers[f.awayId]);

// Is a human actually steering this team right now?
function controls(t, m, teamId, isOnline) {
  const uid = t.humanUsers[teamId];
  return Boolean(uid && isOnline(uid) && !m.ctl.auto[teamId]);
}

function nextWait(t, m, isOnline, now) {
  const anyHuman = [m.homeId, m.awayId].some((id) => controls(t, m, id, isOnline));
  return now + LIVE_TIMING.reveal + (anyHuman ? LIVE_TIMING.decision : LIVE_TIMING.afk);
}

export function beginRound(t, now) {
  const pending = t.fixtures.filter((f) => !f.result);
  if (!pending.length) { t.nextRoundAt = null; return; }
  const round = Math.min(...pending.map((f) => f.round));
  t.round = round;
  t.nextRoundAt = null;
  for (const f of pending.filter((x) => x.round === round)) {
    if (!hasHuman(t, f)) { simulateFixture(t, f); continue; }
    const m = createFixtureMatch(t, f);
    m.ctl = { deadline: now + LIVE_TIMING.toss, minAt: now, intent: null, bowlerId: null, toss: null, ready: {}, auto: {} };
    doToss(m);
    t.matches[f.id] = m;
  }
  afterResult(t, now);
}

function afterResult(t, now) {
  if (Object.keys(t.matches).length) return;
  if (t.stage === 'done') { t.nextRoundAt = null; return; }
  t.nextRoundAt = now + LIVE_TIMING.roundBreak;
}

function finishMatch(t, fid, now) {
  const m = t.matches[fid];
  recordResult(t, fixtureOf(t, fid), m);
  delete t.matches[fid];
  afterResult(t, now);
}

// Advance one live match as far as its decisions / deadlines allow.
function stepMatch(t, fid, now, isOnline) {
  const m = t.matches[fid];
  const c = m.ctl;
  const humansIn = [m.homeId, m.awayId].filter((id) => controls(t, m, id, isOnline));

  if (m.status === 'toss') {
    const winner = m.toss.winner;
    if (!c.toss && controls(t, m, winner, isOnline) && now < c.deadline) return false;
    setTossDecision(m, c.toss || aiTossDecision(m));
    c.toss = null;
    c.minAt = now;
    c.deadline = nextWait(t, m, isOnline, now) - LIVE_TIMING.reveal;
    return true;
  }

  if (m.status === 'live') {
    const inn = currentInnings(m);
    const bat = controls(t, m, inn.battingId, isOnline);
    const bowl = controls(t, m, inn.bowlingId, isOnline);
    const ready = (!bat || c.intent) && (!bowl || c.bowlerId);
    if (now < c.minAt || (!ready && now < c.deadline)) return false;
    const intent = (bat && c.intent) || aiIntent(m);
    const legal = bowl && c.bowlerId && bowlerOptions(m).some((o) => o.player.id === c.bowlerId && !o.reason);
    playOver(m, { intent, bowlerId: legal ? c.bowlerId : aiBowler(m) });
    c.intent = null;
    c.bowlerId = null;
    c.minAt = now + LIVE_TIMING.reveal;
    if (m.status === 'break') {
      for (const id of Object.keys(c.auto)) if (c.auto[id] === 'innings') delete c.auto[id];
      c.ready = {};
      c.deadline = now + LIVE_TIMING.reveal + LIVE_TIMING.inningsBreak;
    } else if (m.status === 'done') {
      c.ready = {};
      c.deadline = now + LIVE_TIMING.reveal + LIVE_TIMING.result;
    } else {
      c.deadline = nextWait(t, m, isOnline, now);
    }
    return true;
  }

  const allReady = humansIn.every((id) => c.ready[id]);
  if (m.status === 'break') {
    if (now < c.minAt || (!(allReady && humansIn.length) && now < c.deadline)) return false;
    startSecondInnings(m);
    c.ready = {};
    c.minAt = now;
    c.deadline = nextWait(t, m, isOnline, now) - LIVE_TIMING.reveal;
    return true;
  }

  if (m.status === 'done') {
    if (now < c.minAt || (!(allReady && humansIn.length) && now < c.deadline)) return false;
    finishMatch(t, fid, now);
    return true;
  }
  return false;
}

// Run everything that is due. Returns true when the state changed.
export function tickTournament(t, now, isOnline) {
  let changed = false;
  if (t.nextRoundAt && now >= t.nextRoundAt) { beginRound(t, now); changed = true; }
  for (const fid of Object.keys(t.matches)) {
    let guard = 0;
    while (t.matches[fid] && guard < 4 && stepMatch(t, fid, now, isOnline)) { changed = true; guard += 1; }
  }
  return changed;
}

// Next time the server must wake up: a reveal ending (decisions may already be
// in) or a decision timer running out. Never in the past, to avoid busy loops.
export function tournamentDeadline(t, now) {
  const future = (x) => (x && x > now ? x : Infinity);
  let at = future(t.nextRoundAt);
  for (const m of Object.values(t.matches || {})) at = Math.min(at, future(m.ctl.minAt), future(m.ctl.deadline));
  if (at === Infinity && (t.nextRoundAt || Object.keys(t.matches || {}).length)) at = now + 1000;
  return at;
}

const fail = (message) => { throw new Error(message); };

// Commands from managers (and the host). Returns true when the state changed.
export function tournamentCommand(t, uid, a, now, { isHost, isOnline }) {
  const myTeam = teamOfUser(t, uid);
  const m = a.fixtureId ? t.matches[a.fixtureId] : null;
  const inMatch = m && myTeam && (m.homeId === myTeam || m.awayId === myTeam);

  switch (a.type) {
    case 't:toss':
      if (!inMatch || m.status !== 'toss' || m.toss.winner !== myTeam) fail('Not your toss.');
      if (!['bat', 'bowl'].includes(a.decision)) fail('Invalid toss decision.');
      m.ctl.toss = a.decision;
      break;
    case 't:decide': {
      if (!inMatch || m.status !== 'live') fail('No decision needed right now.');
      const inn = currentInnings(m);
      if (inn.battingId === myTeam) {
        if (!INTENTS.includes(a.choice)) fail('Invalid batting approach.');
        m.ctl.intent = a.choice;
      } else {
        const option = bowlerOptions(m).find((o) => o.player.id === a.choice);
        if (!option || option.reason) fail(option?.reason || 'That bowler cannot bowl this over.');
        m.ctl.bowlerId = a.choice;
      }
      break;
    }
    case 't:ready':
      if (!inMatch || !['break', 'done'].includes(m.status)) fail('Nothing to continue.');
      m.ctl.ready[myTeam] = true;
      break;
    case 't:auto':
      if (!inMatch) fail('Not your match.');
      if (a.scope === 'off') delete m.ctl.auto[myTeam];
      else if (['innings', 'match'].includes(a.scope)) m.ctl.auto[myTeam] = a.scope;
      else fail('Invalid option.');
      break;
    case 't:order': {
      if (!inMatch || m.status !== 'live' || currentInnings(m).battingId !== myTeam) fail('You are not batting.');
      if (!Array.isArray(a.ids) || a.ids.length > 11) fail('Invalid batting order.');
      setUpcomingOrder(m, myTeam, a.ids.map(String));
      break;
    }
    case 't:lineup': {
      if (!myTeam) fail('You have no team in this tournament.');
      if (Object.values(t.matches).some((x) => x.homeId === myTeam || x.awayId === myTeam)) fail('Lineup is locked during your match.');
      if (!Array.isArray(a.xiIds) || !setLineup(t, myTeam, a.xiIds.map(String), (a.battingOrder || []).map(String))) fail('Invalid lineup.');
      return true;
    }
    case 't:next':
      if (!isHost) fail('Only the host can do that.');
      if (Object.keys(t.matches).length || t.stage === 'done') fail('Matches are still in progress.');
      beginRound(t, now);
      return true;
    case 't:simRound':
      if (!isHost) fail('Only the host can do that.');
      for (const fid of Object.keys(t.matches)) {
        simulateMatch(t.matches[fid]);
        finishMatch(t, fid, now);
      }
      return true;
    default:
      fail('Unknown tournament command.');
  }
  tickTournament(t, now, isOnline);
  return true;
}
