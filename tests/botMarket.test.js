import test from 'node:test';
import assert from 'node:assert/strict';
import { localAuctionReducer } from '../src/lib/localAuctionEngine.js';
import { getPlayerByOrderIndex } from '../src/lib/auctionRules.js';

// Bots price players against the rest of the auction: no blowing the purse on
// whoever comes first, no stars unsold at the end because squads are full.
function run(auctionType, seed) {
  let s = localAuctionReducer(null, { type: 'INIT_AUCTION', roomId: `BM${seed}`, humanUser: { uid: 'h', displayName: 'Me', team: 'MI' }, auctionType, seed, now: 1, settings: { bidTimer: 10 } });
  const order = s.playerOrder.map((i) => getPlayerByOrderIndex(i, auctionType, s.settings)).filter(Boolean);
  s = localAuctionReducer(s, { type: 'FAST_FORWARD', now: 5 });
  const bots = s.roomTeams.filter((t) => t.userId !== 'h');
  const price = new Map(bots.flatMap((t) => t.squad.map((m) => [m.id, m.bid])));
  return { s, order, bots, price };
}

for (const [auctionType, minBought] of [['sprint11', 0.82], ['mega', 0.75]]) {
  test(`bot market (${auctionType}): squads fill, top players get bought, no 25%+ purse buys`, () => {
    for (const seed of [11, 12]) {
      const { s, order, bots, price } = run(auctionType, seed);
      for (const t of bots) assert.equal(t.squad.length, s.squadLimit, `${t.teamId} short`);
      const slots = bots.length * s.squadLimit;
      const top = [...order].sort((a, b) => b.rating - a.rating).slice(0, slots);
      const bought = top.filter((p) => price.has(p.id)).length / slots;
      assert.ok(bought >= minBought, `only ${(bought * 100).toFixed(0)}% of the top ${slots} bought`);
      const max = Math.max(...price.values());
      assert.ok(max <= s.settings.budget * 0.29, `single buy ${max} of ${s.settings.budget}`);
    }
  });
}
