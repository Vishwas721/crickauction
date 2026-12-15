import { localAuctionReducer, saveLocalSoloRoom, isLocalRoom } from './localAuctionEngine.js';
import { SERVER_LOCAL, withServerParam } from './auctionServers.js';

/**
 * Calculates adaptive reaction delays for bot bidding, matching cloud room dynamics.
 */
export function calculateBotDelay({
  currentBid = 0,
  timerMs = 10000,
  remainingMs = 10000,
  randomFn = Math.random,
}) {
  let delayMs = 400;
  const randMode = randomFn();

  if (currentBid === 0) {
    // Opening bid: bots that want the player jump in almost immediately.
    delayMs = 250 + randomFn() * 350;
  } else if (currentBid < 5) {
    // Early price stage: rapid back-and-forth.
    delayMs = 300 + randomFn() * 600;
  } else if (currentBid < 12) {
    // Building: mostly quick, sometimes a short think.
    delayMs = randMode < 0.8 ? 350 + randomFn() * 550 : 1000 + randomFn() * 1000;
  } else {
    // High price: mostly quick raises, some short thinks, the odd late snipe.
    if (randMode < 0.55) {
      delayMs = 400 + randomFn() * 600;
    } else if (randMode < 0.9) {
      delayMs = 1200 + randomFn() * 1300;
    } else {
      const targetRemainMs = timerMs * (0.15 + randomFn() * 0.15);
      delayMs = remainingMs > targetRemainMs
        ? remainingMs - targetRemainMs
        : 300 + randomFn() * 400;
    }
  }

  // Bound delay safely: minimum 300ms, maximum (remainingMs - 300ms)
  return Math.max(300, Math.min(delayMs, Math.max(300, remainingMs - 300)));
}

/**
 * Drives client-side solo auction bot bidding strictly by timestamps.
 * Provides React StrictMode safety by ensuring starting twice cancels
 * any previous interval and maintains at most one active interval.
 */
const MAX_BOT_RETRIES = 3;

export function createSoloBotLoop({
  getState,
  updateState,
  intervalMs = 1000,
  celebrate = false,
  pacing = false,
}) {
  let interval = null;
  let lastCycleKey = null;
  let scheduledBidAt = 0;
  let allBotsPassed = false;
  let retries = 0;

  function tick(now = Date.now()) {
    const state = typeof getState === 'function' ? getState() : null;
    const currentLot = state?.currentAuction || state?.currentLot;
    if (!state || state.status === 'completed' || currentLot?.status === 'paused') {
      return null;
    }

    // Celebration phase: wait until celebrationEndsAt expires before advancing
    if (currentLot && (currentLot.status === 'sold' || currentLot.status === 'unsold')) {
      const celebrationLimit = currentLot.celebrationEndsAt || currentLot.timerEndsAt || 0;
      if (now >= celebrationLimit) {
        updateState({ type: 'ADVANCE_LOT', now });
        return 'ADVANCE_LOT';
      }
      return 'CELEBRATING';
    }

    if (currentLot && currentLot.status === 'bidding') {
      if (now >= (currentLot.timerEndsAt || 0)) {
        updateState(celebrate ? { type: 'RESOLVE_LOT', now, celebrate: true } : { type: 'RESOLVE_LOT', now });
        return 'RESOLVE_LOT';
      }

      const remaining = (currentLot.timerEndsAt || 0) - now;

      // Pacing mode (organic reaction delays & sniping identical to normal auction)
      if (pacing) {
        const cycleKey = `${currentLot.playerId}_${currentLot.currentBid}_${currentLot.highBidderId}`;
        if (cycleKey !== lastCycleKey) {
          lastCycleKey = cycleKey;
          allBotsPassed = false;
          retries = 0;
          const timerMs = (state.settings?.bidTimer || 10) * 1000;
          if (remaining > 500) {
            const delay = calculateBotDelay({
              currentBid: currentLot.currentBid || 0,
              timerMs,
              remainingMs: remaining,
            });
            scheduledBidAt = now + delay;
          } else {
            scheduledBidAt = 0;
          }
        }

        if (!allBotsPassed && scheduledBidAt > 0 && now >= scheduledBidAt && remaining > 500) {
          const nextState = updateState({ type: 'BOT_BID', now });
          const updatedLot = nextState?.currentAuction || nextState?.currentLot;
          if (updatedLot && updatedLot.highBidderId !== currentLot.highBidderId) {
            return 'BOT_BID';
          }
          // Every bot hesitated this time. Look again shortly (bots that still
          // value the player can come back in); give up only after a few tries.
          retries += 1;
          if (retries <= MAX_BOT_RETRIES && remaining > 1500) {
            scheduledBidAt = now + 500 + Math.random() * 700;
          } else {
            allBotsPassed = true;
            scheduledBidAt = 0;
          }
        }

        return 'WAIT';
      }

      // Default deterministic tick (used by existing unit tests)
      if (remaining > 500) {
        updateState({ type: 'BOT_BID', now });
        return 'BOT_BID';
      }
    }
    return 'WAIT';
  }

  function start() {
    stop();
    interval = setInterval(() => {
      tick(Date.now());
    }, intervalMs);
    if (interval && interval.unref) {
      interval.unref();
    }
    return stop;
  }

  function stop() {
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
  }

  function isRunning() {
    return interval !== null;
  }

  return {
    start,
    stop,
    tick,
    isRunning,
  };
}

/**
 * Manages local solo state with lease-lock verification.
 * Refuses to write or dispatch updates when this tab does not hold the lease.
 */
export function createSoloStateManager({
  initialState,
  isLockHeldRef,
  onSave = saveLocalSoloRoom,
  onStateChange,
}) {
  let currentState = initialState;

  function updateState(action) {
    if (!isLockHeldRef || !isLockHeldRef.current) {
      if (currentState?.status !== 'completed') {
        console.warn('[solo] Refusing to update local solo state: lock is not held by this window.');
      }
      return null;
    }
    if (!currentState) return null;
    const next = localAuctionReducer(currentState, action);
    currentState = next;
    if (onSave) {
      onSave(next);
    }
    if (onStateChange) {
      onStateChange(next);
    }
    return next;
  }

  function getState() {
    return currentState;
  }

  return {
    updateState,
    getState,
  };
}

/**
 * Handles endAuction in device-local solo mode:
 * dispatches END_AUCTION, saves to local storage, and navigates to summary with ?server=local.
 * Makes zero Firebase RTDB, Firestore or Supabase calls itself; an optional
 * `onPersist` callback lets the caller copy the final stats to Supabase.
 */
export async function handleSoloEndAuction({
  roomId,
  server,
  isHost,
  updateLocalSoloState,
  saveLocalSoloRoom: saveFn = saveLocalSoloRoom,
  navigate,
  onCloudFallback,
  onPersist,
}) {
  const isLocal = isLocalRoom(roomId, server);
  if (!isHost && !isLocal) return { handled: false, reason: 'not_host' };

  if (isLocal) {
    const next = updateLocalSoloState ? updateLocalSoloState({ type: 'END_AUCTION', now: Date.now() }) : null;
    let synced = false;
    if (next && onPersist) {
      try {
        synced = Boolean(await onPersist(next));
      } catch (err) {
        console.warn('[solo] Failed to persist completed auction', err);
      }
    }
    if (next && saveFn) {
      saveFn(next, synced);
    }
    if (navigate) {
      navigate(withServerParam(`/summary/${roomId}`, SERVER_LOCAL));
    }
    return { handled: true, next, synced };
  }

  if (onCloudFallback) {
    return onCloudFallback();
  }
  return { handled: false };
}

/**
 * Handles sendMessage in device-local solo mode:
 * completely safe no-op with zero RTDB or Supabase calls.
 */
export async function handleSoloSendMessage({
  roomId,
  server,
  user,
  text,
  type = 'text',
  onCloudSend,
}) {
  if (!user) return { handled: false, reason: 'no_user' };

  if (isLocalRoom(roomId, server)) {
    return { handled: true, localNoOp: true };
  }

  if (onCloudSend) {
    return onCloudSend({ roomId, text, type, user });
  }
  return { handled: false };
}
