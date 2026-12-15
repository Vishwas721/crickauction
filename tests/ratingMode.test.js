import test from 'node:test';
import assert from 'node:assert/strict';
import { command, createRoom } from '../cloudflare/room.js';

test('rooms store the chosen rating mode; the host can change it in the lobby', () => {
  const room = createRoom('RATE1', 'host', { auctionType: 'sprint5', team: 'MI', ratingMode: 'prime' }, 1000);
  assert.equal(room.settings.ratingMode, 'prime');

  assert.equal(createRoom('RATE2', 'host', { auctionType: 'mega', team: 'MI', ratingMode: 'bogus' }, 1000).settings.ratingMode, 'current');
  assert.equal(createRoom('RATE3', 'host', { auctionType: 'mini', team: 'MI' }, 1000).settings.ratingMode, undefined);

  command(room, 'host', { type: 'ratingMode', mode: 'career' }, 2000);
  assert.equal(room.settings.ratingMode, 'career');
  assert.throws(() => command(room, 'host', { type: 'ratingMode', mode: 'legend' }, 2000));
  assert.throws(() => command(room, 'guest', { type: 'ratingMode', mode: 'current' }, 2000));
});
