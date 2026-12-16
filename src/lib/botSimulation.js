import { IPL_PLAYERS } from '../data/players.js';
import { findTeamById, getTeamBotName } from '../data/teams.js';
import { toFiniteNumber } from './auctionDisplay.js';
import { evaluateBotBid, marketForLot } from './botEngine.js';
import { ALL_PLAYERS, getPlayerByOrderIndex } from './auctionRules.js';

/**
 * Checks whether a room qualifies as a single-player solo room against bots.
 * A solo-bot room has:
 *  - Exactly 1 human player
 *  - At least 1 AI bot
 */
export function isSoloBotRoom(players) {
  if (!Array.isArray(players) || players.length === 0) return false;
  const humanCount = players.filter(
    (p) => !p.isBot && !String(p.id).startsWith('bot_'),
  ).length;
  const botCount = players.filter(
    (p) => p.isBot || String(p.id).startsWith('bot_'),
  ).length;
  return humanCount === 1 && botCount >= 1;
}

/**
 * Simulates a single player lot strictly among AI bots in-memory.
 * Returns the winning bot and final bid, or unsold if no bot bids.
 */
export function simulateBotLot({
  player,
  botTeams,
  currentBid = 0,
  highBidderId = '',
  highBidderName = '',
  highBidderTeamId = '',
  squadLimit = 25,
  overseasLimit = 8,
  initialBudget = 120.0,
  randomFn = Math.random,
  auctionType,
  market = null,
}) {
  if (!player || !Array.isArray(botTeams) || botTeams.length === 0) {
    return {
      isSold: false,
      winnerId: '',
      winnerName: 'No Bids',
      winnerTeamId: '',
      finalBid: 0,
    };
  }

  let runningBid = toFiniteNumber(currentBid, 0);
  let leadingBidderId = highBidderId || '';
  let leadingBidderName = highBidderName || '';
  let leadingTeamId = highBidderTeamId || '';

  // Enough steps for a star to reach 30+ Cr in 0.2-1 Cr increments
  let bidsPlaced = 0;
  let someoneBid = true;

  while (someoneBid && bidsPlaced < (initialBudget <= 10 ? 50 : 400)) {
    someoneBid = false;

    // Shuffle bots for fairness in tie-breaking
    const shuffled = [...botTeams].sort(() => randomFn() - 0.5);

    for (const botTeam of shuffled) {
      if (botTeam.userId === leadingBidderId) continue;

      const decision = evaluateBotBid({
        player,
        currentBid: runningBid,
        highBidderId: leadingBidderId,
        botTeam,
        squadLimit,
        overseasLimit,
        initialBudget,
        randomFn,
        auctionType,
        market,
      });

      if (decision && decision.shouldBid) {
        runningBid = decision.nextBid;
        leadingBidderId = decision.botUserId;
        leadingTeamId = decision.teamId;
        const teamObj = findTeamById(decision.teamId);
        leadingBidderName = botTeam.botName || botTeam.name || getTeamBotName(teamObj || decision.teamId);
        someoneBid = true;
        bidsPlaced++;
        break; // Next bid step
      }
    }
  }

  const isSold = Boolean(leadingBidderId && runningBid > 0);

  return {
    isSold,
    winnerId: leadingBidderId,
    winnerName: leadingBidderName,
    winnerTeamId: leadingTeamId,
    finalBid: runningBid,
  };
}

/**
 * Fast-forwards the remaining auction for bots.
 * If human is the leading bidder on the live lot, awards it to them first.
 * Then runs through remaining players in order until all lots are resolved.
 */
export function simulateRemainingAuction({
  auctionType,
  playerOrder = [],
  currentPlayerIndex = 0,
  currentLive = null,
  humanUserId = '',
  humanTeamId = '',
  teams = [],
  settings = {},
  squadLimit = 25,
  overseasLimit = 8,
  randomFn = Math.random,
}) {
  const initialBudget = toFiniteNumber(settings.budget, 120.0);

  // Deep clone teams to simulate in-memory without mutating inputs
  const simulatedTeams = teams.map((t) => ({
    ...t,
    squad: Array.isArray(t.squad) ? [...t.squad] : [],
    budgetRemaining: toFiniteNumber(t.budgetRemaining, initialBudget),
    spent: toFiniteNumber(t.spent, 0),
  }));

  const getTeam = (uid) => simulatedTeams.find((t) => t.userId === uid);

  // Track all already-owned players across all squads to prevent double-drafting
  const alreadyOwnedIds = new Set();
  simulatedTeams.forEach((t) => {
    (t.squad || []).forEach((p) => {
      const pid = typeof p === 'string' ? p : p?.id;
      if (pid) alreadyOwnedIds.add(pid);
    });
  });

  const mode = auctionType ?? (initialBudget <= 10 ? 'hundred' : 'mega');
  // 1. Resolve current live lot if active
  if (currentLive && currentLive.status === 'bidding' && currentLive.playerId) {
    const indexed = getPlayerByOrderIndex(playerOrder[currentPlayerIndex], mode, settings);
    const livePlayer = indexed?.id === currentLive.playerId ? indexed : ALL_PLAYERS.find((p) => p.id === currentLive.playerId);
    if (livePlayer && !alreadyOwnedIds.has(livePlayer.id)) {
      // If human is leading bidder, award to human!
      if (currentLive.highBidderId === humanUserId) {
        const hTeam = getTeam(humanUserId);
        if (hTeam) {
          hTeam.squad.push({
            id: livePlayer.id,
            name: livePlayer.name,
            role: livePlayer.role,
            bid: currentLive.currentBid,
            team: humanTeamId,
          });
          alreadyOwnedIds.add(livePlayer.id);
          hTeam.spent = toFiniteNumber(hTeam.spent, 0) + currentLive.currentBid;
          hTeam.budgetRemaining = Math.max(0, toFiniteNumber(hTeam.budgetRemaining, initialBudget) - currentLive.currentBid);
        }
      } else {
        // Let bots finish bidding on this lot
        const botTeams = simulatedTeams.filter((t) => t.userId !== humanUserId);
        const lotRes = simulateBotLot({
          player: livePlayer,
          auctionType: mode,
          market: marketForLot({ playerOrder, currentIndex: currentPlayerIndex, auctionType: mode, settings, teams: simulatedTeams, squadLimit, initialBudget }),
          botTeams,
          currentBid: currentLive.currentBid || 0,
          highBidderId: currentLive.highBidderId || '',
          highBidderName: currentLive.highBidderName || '',
          highBidderTeamId: currentLive.highBidderTeamId || '',
          squadLimit,
          overseasLimit,
          initialBudget,
          randomFn,
        });

        if (lotRes.isSold) {
          const wTeam = getTeam(lotRes.winnerId);
          if (wTeam) {
            wTeam.squad.push({
              id: livePlayer.id,
              name: livePlayer.name,
              role: livePlayer.role,
              bid: lotRes.finalBid,
              team: lotRes.winnerTeamId,
            });
            alreadyOwnedIds.add(livePlayer.id);
            wTeam.spent = toFiniteNumber(wTeam.spent, 0) + lotRes.finalBid;
            wTeam.budgetRemaining = Math.max(0, toFiniteNumber(wTeam.budgetRemaining, initialBudget) - lotRes.finalBid);
          }
        }
      }
    }
  }

  // 2. Iterate remaining player order
  for (let pos = currentPlayerIndex + 1; pos < playerOrder.length; pos += 1) {
    const player = getPlayerByOrderIndex(playerOrder[pos], mode, settings);
    if (!player || alreadyOwnedIds.has(player.id)) continue;

    const botTeams = simulatedTeams.filter((t) => t.userId !== humanUserId);
    const lotRes = simulateBotLot({
      player,
      auctionType: mode,
      market: marketForLot({ playerOrder, currentIndex: pos, auctionType: mode, settings, teams: simulatedTeams, squadLimit, initialBudget }),
      botTeams,
      currentBid: 0,
      highBidderId: '',
      highBidderName: '',
      highBidderTeamId: '',
      squadLimit,
      overseasLimit,
      initialBudget,
      randomFn,
    });

    if (lotRes.isSold) {
      const wTeam = getTeam(lotRes.winnerId);
      if (wTeam) {
        wTeam.squad.push({
          id: player.id,
          name: player.name,
          role: player.role,
          bid: lotRes.finalBid,
          team: lotRes.winnerTeamId,
        });
        alreadyOwnedIds.add(player.id);
        wTeam.spent = toFiniteNumber(wTeam.spent, 0) + lotRes.finalBid;
        wTeam.budgetRemaining = Math.max(0, toFiniteNumber(wTeam.budgetRemaining, initialBudget) - lotRes.finalBid);
      }
    }
  }

  return {
    simulatedTeams,
    fastForwarded: true,
  };
}

