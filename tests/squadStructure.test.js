import test from 'node:test';
import assert from 'node:assert/strict';
import { IPL_PLAYERS } from '../src/data/players.js';
import { auctionPlayerById } from '../src/lib/auctionRules.js';
import { computeSquadDepartmentBalance } from '../src/lib/auctionDisplay.js';
import { computeStructurePenalties, deriveSlots, slotBadges } from '../src/lib/squadStructure.js';

const room = { auctionType: 'sprint11', settings: { ratingMode: 'current' } };
const squad = (names) => names.map((n) => auctionPlayerById(IPL_PLAYERS.find((p) => p.name === n).id, room));

const OPENER_STACK = squad(['Jos Buttler', 'Abhishek Sharma', 'Vaibhav Sooryavanshi', 'Priyansh Arya', 'Yashasvi Jaiswal',
  'Travis Head', 'Shubman Gill', 'Jasprit Bumrah', 'Kagiso Rabada', 'Jofra Archer', 'Bhuvneshwar Kumar']);
const BALANCED_CHEAPER = squad(['Prabhsimran Singh', 'Ryan Rickelton', 'Shreyas Iyer', 'Rajat Patidar', 'Dhruv Jurel',
  'Rinku Singh', 'Krunal Pandya', 'Varun Chakaravarthy', 'Noor Ahmad', 'Mohammed Siraj', 'Prasidh Krishna']);

test('slot overrides fix trait mistakes', () => {
  assert.deepEqual([...deriveSlots({ name: 'Suryakumar Yadav' }).bat], ['M']);
  assert.ok(deriveSlots({ name: 'Jos Buttler' }).bat.has('O'));
  assert.equal(deriveSlots({ name: 'Akeal Hosein', role: 'Bowler' }).bowl, 'S');
});

test('a squad of star openers is punished for missing middle order, finisher and spin', () => {
  const labels = computeStructurePenalties(OPENER_STACK, 'sprint11').notes.map((n) => n.label);
  assert.ok(labels.some((l) => l.startsWith('Too many openers')));
  assert.ok(labels.some((l) => l.includes('middle-order')));
  assert.ok(labels.includes('No finisher'));
  assert.ok(labels.some((l) => l.includes('spinner')));
});

test('a balanced cheaper XI beats a higher-rated opener stack', () => {
  const stack = computeSquadDepartmentBalance(OPENER_STACK, false, 'sprint11');
  const balanced = computeSquadDepartmentBalance(BALANCED_CHEAPER, false, 'sprint11');
  assert.ok(stack.rawAvgRating > balanced.rawAvgRating);
  assert.ok(balanced.balancedRating > stack.balancedRating);
  assert.ok(stack.balanceNotes.length >= 4);
});

test('sprint needs an opener, a middle/finisher bat, a pacer and a spinner', () => {
  const five = squad(['Vaibhav Sooryavanshi', 'Priyansh Arya', 'Abhishek Sharma', 'Jasprit Bumrah', 'Heinrich Klaasen']);
  const labels = computeStructurePenalties(five, 'sprint5').notes.map((n) => n.label);
  assert.ok(labels.some((l) => l.startsWith('Too many openers')));
  assert.ok(!labels.includes('No spinner'));
  const good = computeStructurePenalties(squad(['Shubman Gill', 'Heinrich Klaasen', 'Hardik Pandya', 'Rashid Khan', 'Jasprit Bumrah']), 'sprint5');
  assert.equal(good.notes.length, 0);
});

test('Optimal tag: Will Jacks can open, play in the middle and finish', () => {
  const jacks = slotBadges({ name: 'Will Jacks' });
  assert.equal(jacks.optimal, true);
  assert.deepEqual(jacks.labels, ['Spin']);
  assert.equal(slotBadges({ name: 'Virat Kohli' }).optimal, false);
  assert.deepEqual(slotBadges({ name: 'Virat Kohli' }).labels, ['Opener']);
});

test('mega: stacking openers is punished even in a big squad', () => {
  const megaRoom = { auctionType: 'mega', settings: { ratingMode: 'current' } };
  const mega = (names) => names.map((n) => auctionPlayerById(IPL_PLAYERS.find((p) => p.name === n).id, megaRoom));
  const core = ['Heinrich Klaasen', 'Suryakumar Yadav', 'Tilak Varma', 'Shreyas Iyer', 'Rinku Singh', 'Tim David',
    'Hardik Pandya', 'Axar Patel', 'Rashid Khan', 'Kuldeep Yadav', 'Varun Chakaravarthy', 'Jasprit Bumrah',
    'Arshdeep Singh', 'Kagiso Rabada', 'Jofra Archer', 'Bhuvneshwar Kumar'];
  const tenOpeners = ['Virat Kohli', 'Rohit Sharma', 'Shubman Gill', 'Vaibhav Sooryavanshi', 'Priyansh Arya',
    'Yashasvi Jaiswal', 'Travis Head', 'Phil Salt', 'Prabhsimran Singh', 'Ryan Rickelton'];
  const notes = computeStructurePenalties(mega([...core, ...tenOpeners]), 'mega').notes;
  const stack = notes.find((n) => n.label.startsWith('Too many openers'));
  assert.ok(stack && stack.delta <= -9, JSON.stringify(notes));
  const sensible = computeStructurePenalties(mega([...core, ...tenOpeners.slice(0, 4)]), 'mega').notes;
  assert.ok(!sensible.some((n) => n.label.startsWith('Too many openers')));
});
