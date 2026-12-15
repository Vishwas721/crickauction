import test from 'node:test';
import assert from 'node:assert/strict';
import { command, createRoom } from '../cloudflare/room.js';

function humansRoom(type = 'sprint11', isPublic = false) {
  const r = createRoom('FFWD1', 'host', { auctionType: type, team: 'MI', name: 'Host', isPublic }, 1000);
  command(r, 'u2', { type: 'join', team: 'CSK', name: 'Two' }, 1100);
  command(r, 'u3', { type: 'join', team: 'RCB', name: 'Three' }, 1200);
  command(r, 'host', { type: 'start' }, 2000);
  return r;
}

test('private room host can fast-forward: AI drafts full squads for every human team', () => {
  const r = humansRoom();
  command(r, 'u2', { type: 'bid', expectedPlayerId: r.currentAuction.playerId }, 2500);
  assert.throws(() => command(r, 'u2', { type: 'fastForward' }, 3000), /host/i);
  command(r, 'host', { type: 'fastForward' }, 3000);
  assert.equal(r.status, 'completed');
  assert.equal(r.roomTeams.length, 3);
  for (const t of r.roomTeams) assert.equal(t.squad.length, 11, t.teamId);
  const ids = r.roomTeams.flatMap((t) => t.squad.map((s) => (typeof s === 'string' ? s : s.id)));
  assert.equal(new Set(ids).size, ids.length, 'no player bought twice');
  assert.ok(r.roomTeams.every((t) => t.budgetRemaining >= 0));
});

test('fast forward is not allowed in public rooms', () => {
  const r = humansRoom('sprint11', true);
  assert.throws(() => command(r, 'host', { type: 'fastForward' }, 3000), /private/i);
});
