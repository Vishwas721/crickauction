import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateBotDelay } from '../src/lib/soloAuctionSession.js';
import { getNextBidAmount, getPlayerPoolForMode } from '../src/lib/auctionRules.js';
import { openingTimerMs, modernSetIndex } from '../src/lib/modernPool.js';
import { computeBotValuation } from '../src/lib/botEngine.js';

test('bots open and raise early bids quickly', () => {
  for (let i = 0; i < 50; i += 1) {
    assert.ok(calculateBotDelay({ currentBid: 0, timerMs: 10000, remainingMs: 10000 }) <= 600);
    assert.ok(calculateBotDelay({ currentBid: 3, timerMs: 10000, remainingMs: 9000 }) <= 900);
  }
});

test('bid steps grow with the price', () => {
  assert.equal(getNextBidAmount({ basePrice: 2 }, 4), 4.2);
  assert.equal(getNextBidAmount({ basePrice: 2 }, 8), 8.25);
  assert.equal(getNextBidAmount({ basePrice: 2 }, 15), 15.5);
  assert.equal(getNextBidAmount({ basePrice: 2 }, 22), 23);
});

test('lower-set lots open with a 5s window; headline lots keep the full timer', () => {
  const pool = getPlayerPoolForMode('sprint11', { ratingMode: 'current' }).filter((p) => p.ratingScale === 'v2');
  const lower = pool.find((p) => modernSetIndex(p) >= 13);
  const headline = pool.find((p) => modernSetIndex(p) >= 1 && modernSetIndex(p) <= 12);
  assert.equal(openingTimerMs(lower, 'sprint11', 10000), 5000);
  assert.equal(openingTimerMs(headline, 'sprint11', 10000), 10000);
  assert.equal(openingTimerMs(lower, 'mini', 10000), 10000);
});

test('bots price stars and good youngsters by rating, not base price', () => {
  const pool = getPlayerPoolForMode('sprint11', { ratingMode: 'current' });
  const value = (name) => computeBotValuation({
    player: pool.find((p) => p.name === name),
    botTeam: { teamId: 'RR', squad: [], auctionId: 'T' },
    squadLimit: 11, budgetRemaining: 90, initialBudget: 90, auctionType: 'sprint11',
  });
  assert.ok(value('Virat Kohli') >= 18, `Kohli ${value('Virat Kohli')}`);
  assert.ok(value('Vaibhav Sooryavanshi') >= 18);
  assert.ok(value('Jitesh Sharma') >= 4);
});

test('jump bids (+1 / +2 Cr) are accepted in solo auctions', async () => {
  const { localAuctionReducer } = await import('../src/lib/localAuctionEngine.js');
  const { auctionPlayerById } = await import('../src/lib/auctionRules.js');
  let state = localAuctionReducer(null, { type: 'INIT_AUCTION', roomId: 'JUMP', humanUser: { uid: 'h', displayName: 'Me', team: 'MI' }, auctionType: 'sprint11', seed: 3, now: 1000 });
  const player = auctionPlayerById(state.currentAuction.playerId, state);
  state = localAuctionReducer(state, { type: 'PLACE_BID', bidderId: 'h', targetBid: player.basePrice + 1, expectedPlayerId: player.id, now: 1500 });
  assert.equal(state.currentAuction.currentBid, player.basePrice + 1);
  assert.equal(state.currentAuction.highBidderId, 'h');
});
