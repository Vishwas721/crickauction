import test from 'node:test';
import assert from 'node:assert/strict';
import { localAuctionReducer } from '../src/lib/localAuctionEngine.js';
import { auctionPlayerById } from '../src/lib/auctionRules.js';
import { currentInnings, bowlerOptions } from '../src/lib/matchEngine.js';
import * as L from '../src/lib/liveTournament.js';

function teams(n) {
  let s = localAuctionReducer(null, { type: 'INIT_AUCTION', roomId: 'LV', humanUser: { uid: 'h', displayName: 'Me', team: 'MI' }, auctionType: 'sprint11', seed: 5, now: 1 });
  s = localAuctionReducer(s, { type: 'FAST_FORWARD', now: 5 });
  return s.roomTeams.slice(0, n).map((t) => ({ teamId: t.teamId, name: t.teamId, squad: (t.squad || []).map((m) => auctionPlayerById(typeof m === 'string' ? m : m.id, s)).filter(Boolean) }));
}

// Drive the clock forward, ticking like the room alarm would.
function runUntil(t, clock, isOnline, done, actor = () => {}) {
  for (let i = 0; i < 20000 && !done(); i += 1) {
    actor(clock.now);
    const at = L.tournamentDeadline(t, clock.now);
    clock.now = Math.max(clock.now + 1, Math.min(at, clock.now + 30000));
    L.tickTournament(t, clock.now, isOnline);
  }
}

test('live tournament: all-offline humans still finish (AI decides on timeouts)', () => {
  const ts = teams(7);
  const humanUsers = { [ts[0].teamId]: 'u1', [ts[1].teamId]: 'u2', [ts[2].teamId]: 'u3' };
  const t = L.createLiveTournament({ id: 'LV1', auctionType: 'sprint11', teams: ts, humanUsers, seed: 1, format: 'quick' });
  const clock = { now: 1000 };
  L.beginRound(t, clock.now);
  runUntil(t, clock, () => false, () => t.stage === 'done');
  assert.equal(t.stage, 'done');
  assert.ok(t.champion);
  assert.equal(t.fixtures.filter((f) => f.stage === 'league').length, 21); // 7 teams single round-robin
  assert.deepEqual(t.fixtures.filter((f) => f.stage === 'playoff').map((f) => f.id), ['Q1', 'EL', 'Q2', 'F']);
});

test('live tournament: online humans make every decision and over waits for them', () => {
  const ts = teams(4);
  const humanUsers = { [ts[0].teamId]: 'u1', [ts[1].teamId]: 'u2' };
  const t = L.createLiveTournament({ id: 'LV2', auctionType: 'sprint11', teams: ts, humanUsers, seed: 2 });
  const clock = { now: 1000 };
  const online = () => true;
  L.beginRound(t, clock.now);
  const ctx = (uid) => ({ isHost: uid === 'u1', isOnline: online });
  let decisions = 0;
  let humanVsHuman = null;
  // Each manager answers instantly whenever asked.
  const actor = (now) => {
    for (const [fid, m] of Object.entries(t.matches)) {
      for (const [teamId, uid] of Object.entries(humanUsers)) {
        if (m.homeId !== teamId && m.awayId !== teamId) continue;
        if (m.homeId in humanUsers && m.awayId in humanUsers) humanVsHuman = fid;
        try {
          if (m.status === 'toss' && m.toss.winner === teamId) L.tournamentCommand(t, uid, { type: 't:toss', fixtureId: fid, decision: 'bat' }, now, ctx(uid));
          else if (m.status === 'live' && now >= m.ctl.minAt) {
            const inn = currentInnings(m);
            if (inn.battingId === teamId && !m.ctl.intent) { L.tournamentCommand(t, uid, { type: 't:decide', fixtureId: fid, choice: 'normal' }, now, ctx(uid)); decisions += 1; }
            else if (inn.bowlingId === teamId && !m.ctl.bowlerId) {
              const o = bowlerOptions(m).find((x) => !x.reason);
              L.tournamentCommand(t, uid, { type: 't:decide', fixtureId: fid, choice: o.player.id }, now, ctx(uid)); decisions += 1;
            }
          } else if (['break', 'done'].includes(m.status) && t.matches[fid] && !m.ctl.ready[teamId]) L.tournamentCommand(t, uid, { type: 't:ready', fixtureId: fid }, now, ctx(uid));
        } catch { /* state moved on */ }
      }
    }
  };
  runUntil(t, clock, online, () => t.stage === 'done', actor);
  assert.equal(t.stage, 'done');
  assert.ok(humanVsHuman, 'two humans met');
  assert.ok(decisions > 200, `decisions ${decisions}`);
  // 4 teams: home-and-away league (12) + final
  assert.equal(t.fixtures.length, 13);
});

test('live tournament: commands are validated', () => {
  const ts = teams(4);
  const humanUsers = { [ts[0].teamId]: 'u1', [ts[1].teamId]: 'u2' };
  const t = L.createLiveTournament({ id: 'LV3', auctionType: 'sprint11', teams: ts, humanUsers, seed: 3 });
  L.beginRound(t, 1000);
  const fid = Object.keys(t.matches)[0];
  const ctx = { isHost: false, isOnline: () => true };
  assert.throws(() => L.tournamentCommand(t, 'stranger', { type: 't:decide', fixtureId: fid, choice: 'attack' }, 1000, ctx));
  assert.throws(() => L.tournamentCommand(t, 'u1', { type: 't:next' }, 1000, ctx), /host/);
  assert.throws(() => L.tournamentCommand(t, 'u1', { type: 't:lineup', xiIds: ['x'] }, 1000, ctx));
  L.tournamentCommand(t, 'u1', { type: 't:simRound' }, 1000, { isHost: true, isOnline: () => true });
  assert.equal(Object.keys(t.matches).length, 0);
  assert.ok(t.nextRoundAt > 1000);
});

test('room server: host starts the friends tournament after the auction; alarms drive it', async () => {
  const { command, createRoom, alarmRoom, nextDeadline } = await import('../cloudflare/room.js');
  const r = createRoom('TOUR1', 'host', { auctionType: 'sprint11', team: 'MI', name: 'Host' }, 1000);
  command(r, 'u2', { type: 'join', team: 'CSK', name: 'Two' }, 1100);
  command(r, 'u3', { type: 'join', team: 'RCB', name: 'Three' }, 1200);
  assert.throws(() => command(r, 'host', { type: 't:start' }, 1300), /Finish the auction/);
  command(r, 'host', { type: 'start' }, 2000);
  command(r, 'host', { type: 'fastForward' }, 3000);
  assert.throws(() => command(r, 'u2', { type: 't:start' }, 4000), /host/);
  command(r, 'host', { type: 't:start' }, 4000);
  const t = r.tournament;
  assert.equal(Object.keys(t.teams).length, 3);
  assert.deepEqual(Object.values(t.humanUsers).sort(), ['host', 'u2', 'u3']);
  assert.equal(t.fixtures.filter((f) => f.stage === 'league').length, 6); // 3 teams home & away
  // Everyone offline: alarms alone must finish it.
  let now = 4000;
  for (let i = 0; i < 20000 && t.stage !== 'done'; i += 1) {
    const at = nextDeadline(r, now);
    now = Number.isFinite(at) ? Math.max(now + 1, at) : now + 1000;
    alarmRoom(r, now);
  }
  assert.equal(t.stage, 'done');
  assert.ok(['MI', 'CSK', 'RCB'].includes(t.champion));
});
