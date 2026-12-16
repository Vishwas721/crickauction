import test from 'node:test';
import assert from 'node:assert/strict';
import { localAuctionReducer } from '../src/lib/localAuctionEngine.js';
import { auctionPlayerById } from '../src/lib/auctionRules.js';
import * as E from '../src/lib/matchEngine.js';
import * as T from '../src/lib/tournament.js';

function auctionTeams(type = 'sprint11') {
  let s = localAuctionReducer(null, { type: 'INIT_AUCTION', roomId: 'TT', humanUser: { uid: 'h', displayName: 'Me', team: 'MI' }, auctionType: type, seed: 11, now: 1 });
  s = localAuctionReducer(s, { type: 'FAST_FORWARD', now: 5 });
  return s.roomTeams.map((t) => ({
    teamId: t.teamId,
    name: t.teamId,
    squad: (t.squad || []).map((m) => auctionPlayerById(typeof m === 'string' ? m : m.id, s)).filter(Boolean),
  }));
}

test('match engine: same seed gives the same match, scores look like T20', () => {
  const teams = auctionTeams().filter((t) => t.squad.length >= 11).map((t) => ({ ...t, ...E.pickXI(t.squad) }));
  const a = E.simulateMatch(E.createMatch({ id: 'X', home: teams[0], away: teams[1], seed: 'same' }));
  const b = E.simulateMatch(E.createMatch({ id: 'X', home: teams[0], away: teams[1], seed: 'same' }));
  assert.deepEqual(a.result, b.result);
  let total = 0;
  for (let i = 0; i < 60; i += 1) total += E.simulateMatch(E.createMatch({ id: `M${i}`, home: teams[i % 3], away: teams[3 + (i % 3)] })).innings[0].runs;
  const avg = total / 60;
  assert.ok(avg > 150 && avg < 225, `avg first innings ${avg}`);
});

test('match engine: bowling rules (4 overs max, no consecutive overs, all 20 coverable)', () => {
  const teams = auctionTeams().filter((t) => t.squad.length >= 11).map((t) => ({ ...t, ...E.pickXI(t.squad) }));
  for (let i = 0; i < 30; i += 1) {
    const m = E.simulateMatch(E.createMatch({ id: `B${i}`, home: teams[0], away: teams[2 + (i % 4)] }));
    for (const inn of m.innings) {
      for (const s of Object.values(inn.bowlers)) assert.ok(s.balls <= 24);
      inn.overs.forEach((o, k) => { if (k) assert.notEqual(o.bowlerId, inn.overs[k - 1].bowlerId); });
      if (inn.target == null && inn.wickets < 10) assert.equal(inn.balls, 120);
    }
  }
});

test('tournament: full league + playoffs produce a champion and stats', () => {
  const t = T.createTournament({ auctionId: 'TT', auctionType: 'sprint11', teams: auctionTeams(), humanTeamId: 'MI', seed: 1 });
  // Human squad was empty in this auction: it is filled with replacements.
  assert.equal(T.teamXI(t.teams.MI).length, 11);
  assert.equal(t.fixtures.length, 70); // IPL-style: 14 games each
  const perTeam = {};
  t.fixtures.forEach((f) => { perTeam[f.homeId] = (perTeam[f.homeId] || 0) + 1; perTeam[f.awayId] = (perTeam[f.awayId] || 0) + 1; });
  assert.ok(Object.values(perTeam).every((n) => n === 14));
  T.simulateUntilHumanMatch(t, { includeHuman: true });
  assert.equal(t.stage, 'done');
  assert.ok(t.champion);
  assert.deepEqual(t.fixtures.filter((f) => f.stage === 'playoff').map((f) => f.id), ['Q1', 'EL', 'Q2', 'F']);
  const table = T.standings(t);
  assert.equal(table.reduce((s, r) => s + r.points, 0), 140);
  assert.ok(T.leaders(t).runs[0].runs > 0);
  assert.ok(['champion', 'runner-up', 'eliminated'].includes(T.humanStatus(t)));
});

test('tournament: human plays live match over by over', () => {
  const t = T.createTournament({ auctionId: 'TL', auctionType: 'sprint11', teams: auctionTeams(), humanTeamId: 'CSK', seed: 2 });
  T.simulateUntilHumanMatch(t);
  const m = T.startLiveMatch(t);
  assert.ok(m);
  E.doToss(m);
  E.setTossDecision(m, 'bat');
  while (m.status !== 'done') {
    if (m.status === 'break') { E.startSecondInnings(m); continue; }
    const inn = E.currentInnings(m);
    const humanBats = inn.battingId === 'CSK';
    const options = E.bowlerOptions(m).filter((o) => !o.reason);
    E.playOver(m, { intent: humanBats ? 'attack' : E.aiIntent(m), bowlerId: humanBats ? E.aiBowler(m) : options[0].player.id });
  }
  assert.ok(T.finishLiveMatch(t));
  assert.ok(t.fixtures.some((f) => f.result && (f.homeId === 'CSK' || f.awayId === 'CSK')));
});

test('tournament: lineup rules', () => {
  const t = T.createTournament({ auctionId: 'TX', auctionType: 'mega', teams: auctionTeams('mega'), humanTeamId: 'CSK', seed: 3 });
  const team = t.teams.CSK;
  assert.ok(team.squad.length > 11);
  const overseas = team.squad.filter((p) => p.overseas).map((p) => p.id);
  if (overseas.length >= 5) {
    const xi = [...overseas.slice(0, 5), ...team.squad.filter((p) => !p.overseas).slice(0, 6).map((p) => p.id)];
    assert.ok(T.lineupProblems(team, xi).length > 0);
    assert.equal(T.setLineup(t, 'CSK', xi), false);
  }
  assert.deepEqual(T.lineupProblems(team, team.xiIds), []);
});

test('tournament: format scales with the number of teams', () => {
  const all = auctionTeams();
  for (const [n, format] of [2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((k) => [[k, 'full'], [k, 'quick']])) {
    const teams = all.slice(0, n);
    const t = T.createTournament({ auctionId: `N${n}`, auctionType: 'sprint11', teams, humanTeamId: teams[0].teamId, seed: n, format });
    const games = {};
    t.fixtures.forEach((f) => { games[f.homeId] = (games[f.homeId] || 0) + 1; games[f.awayId] = (games[f.awayId] || 0) + 1; });
    const perTeam = T.leagueGamesPerTeam(n, format);
    if (format === 'full') assert.equal(perTeam, Math.min(2 * (n - 1), 14));
    assert.ok(Object.values(games).every((g) => g === perTeam), `n=${n} ${format}`);
    T.simulateUntilHumanMatch(t, { includeHuman: true });
    assert.equal(t.stage, 'done', `n=${n}`);
    const playoffs = t.fixtures.filter((f) => f.stage === 'playoff').map((f) => f.id);
    assert.deepEqual(playoffs, n >= 6 ? ['Q1', 'EL', 'Q2', 'F'] : ['F'], `n=${n}`);
    assert.ok(t.champion);
  }
});

// Mirrors the solo Play tab: at every point there must be a button that moves
// the tournament forward (regression: stuck after your 9th league match).
test('solo tournament never dead-ends after your own matches', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const t = T.createTournament({ auctionId: `S${seed}`, auctionType: 'sprint11', teams: auctionTeams(), humanTeamId: 'CSK', seed });
    for (let step = 0; step < 200 && !t.champion; step += 1) {
      const before = t.fixtures.filter((f) => f.result).length + t.fixtures.length;
      const status = T.humanStatus(t);
      const humanNext = t.fixtures.find((f) => !f.result && T.involvesHuman(t, f));
      if (status === 'eliminated') T.simulateUntilHumanMatch(t, { includeHuman: true }); // "Simulate to the final"
      else if (humanNext) { T.simulateUntilHumanMatch(t); T.simulateHumanMatch(t); } // "Quick sim"
      else if (T.nextFixture(t)) T.simulateUntilHumanMatch(t); // "Simulate the other matches"
      else assert.fail(`seed ${seed}: no button available (stage ${t.stage}, status ${status})`);
      assert.ok(t.fixtures.filter((f) => f.result).length + t.fixtures.length > before, `seed ${seed}: no progress at step ${step}`);
    }
    assert.ok(t.champion, `seed ${seed}`);
  }
});

test('solo: after your match the rest of the round is played, so the table stays level', () => {
  const t = T.createTournament({ auctionId: 'LVL', auctionType: 'sprint11', teams: auctionTeams(), humanTeamId: 'CSK', seed: 4 });
  for (let i = 0; i < 5; i += 1) {
    T.simulateUntilHumanMatch(t);
    T.simulateHumanMatch(t);
    const played = new Set(T.standings(t).map((r) => r.played));
    assert.equal(played.size, 1, `uneven table after my game ${i + 1}: ${[...played]}`);
  }
});
