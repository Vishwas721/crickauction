import { selectMatchmakingRoom } from '../src/lib/matchmaking.js';
import { rebuildAuctionStats } from './auctionStats.js';
export { AuctionRoomDO } from './AuctionRoomDO.js';
import { routeRoom } from './roomRoute.js';
import { verifyFirebaseClaims, verifyRoomToken } from './roomAuth.js';
import { isUserAdmin } from '../src/lib/adminAuth.js';
/**
 * Cloudflare Worker API for CrickAuction Directory & History
 * Database: Cloudflare D1 (SQLite)
 */

function isAllowedOrigin(origin) {
  if (!origin) return false;
  try {
    const { hostname } = new URL(origin);
    const host = hostname.toLowerCase();
    return (
      host === 'crickauction.in' ||
      host === 'crickauction.my-crickauction.workers.dev' ||
      host.endsWith('.crickauction.in') ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '[::1]' ||
      host.endsWith('.web.app') ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.vercel.app') ||
      host.endsWith('.pages.dev') ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      host.startsWith('172.')
    );
  } catch {
    return false;
  }
}

function getCorsHeaders(origin) {
  const allowed = isAllowedOrigin(origin);
  return {
    'Access-Control-Allow-Origin': allowed ? origin : 'https://crickauction.in',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-CrickAuction-Client',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function parseJsonField(val, fallback = null) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

// --- Rate Limiter (Sliding 60s Window per Client IP) ---
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
let lastRateLimitCleanup = Date.now();

function cleanupRateLimits(now) {
  if (now - lastRateLimitCleanup < 5 * 60 * 1000) return;
  lastRateLimitCleanup = now;
  for (const [key, entry] of rateLimitMap.entries()) {
    if (now > entry.resetAt) {
      rateLimitMap.delete(key);
    }
  }
}

function checkRateLimit(ip, category = 'read') {
  if (!ip) return { allowed: true };
  const now = Date.now();
  cleanupRateLimits(now);

  const key = `${category}:${ip}`;
  let entry = rateLimitMap.get(key);

  if (!entry || now > entry.resetAt) {
    entry = { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS };
    rateLimitMap.set(key, entry);
    return { allowed: true };
  }

  entry.count += 1;
  // Maximum operations per 60-second window per IP
  const maxLimit = category === 'write' ? 40 : 60;
  if (entry.count > maxLimit) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: false, retryAfter };
  }

  return { allowed: true };
}

async function countLiveAuctions(db) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS active_count FROM auctions WHERE status = 'active'"
  ).first();
  return row.active_count;
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || request.headers.get('Referer') || '';
    const clientHeader = request.headers.get('X-CrickAuction-Client');

    const json = (data, status = 200, extraHeaders = {}) => {
      return new Response(JSON.stringify(data), {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...getCorsHeaders(origin),
          ...extraHeaders,
        },
      });
    };

    const withCors = (resp) => {
      const headers = new Headers(resp.headers);
      for (const [k, v] of Object.entries(getCorsHeaders(origin))) {
        headers.set(k, v);
      }
      return new Response(resp.body, { status: resp.status, headers });
    };

    // --- 0. CORS Preflight ---
    if (request.method === 'OPTIONS') {
      const allowed = isAllowedOrigin(origin);
      return new Response(null, {
        status: allowed ? 204 : 403,
        headers: {
          ...getCorsHeaders(origin),
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    // Health check endpoint
    if (request.method === 'GET' && (path === '' || path === '/api' || path === '/health')) {
      return json({ status: 'ok', service: 'crickauction-api', timestamp: Date.now() }, 200, {}, origin);
    }

    // --- Security Checks ---
    // 1. Origin Restriction: Reject browser requests from unauthorized origins on mutating endpoints
    const isPublicRead = request.method === 'GET' && (path === '/api/stats' || path === '/api/auction-stats' || path === '/api/public-rooms' || path.endsWith('/ai-rating'));
    if (origin && !isAllowedOrigin(origin) && !isPublicRead) {
      return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
        status: 403,
        headers: {
          'Content-Type': 'application/json',
          ...getCorsHeaders(origin),
        },
      });
    }

    // 2. Mutating Operations Protection: Require allowed origin or verified client header
    if (['POST', 'PATCH', 'DELETE'].includes(request.method)) {
      const isAllowed = isAllowedOrigin(origin) || clientHeader === 'crickauction-web';
      if (!isAllowed) {
        return new Response(JSON.stringify({ error: 'Unauthorized request source' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    // 3. Server-Side Rate Limiter (Per client IP)
    const clientIp =
      request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For') ||
      'unknown';
    const isMutation = ['POST', 'PATCH', 'DELETE'].includes(request.method);
    const isStatsRead = request.method === 'GET' && path === '/api/auction-stats';
    const rateLimit = checkRateLimit(clientIp, isMutation ? 'write' : isStatsRead ? 'auction-stats' : 'read');

    if (!rateLimit.allowed) {
      return new Response(
        JSON.stringify({
          error: `Rate limit exceeded: Too many requests. Please wait ${rateLimit.retryAfter}s before retrying.`,
          retryAfter: rateLimit.retryAfter,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(rateLimit.retryAfter),
            ...getCorsHeaders(origin),
          },
        },
      );
    }

    const route = /^\/(ws|api)\/room\/([A-Z0-9]{1,12})$/.exec(path);
    if (route) {
      try {
        return await routeRoom(request, env, route, json, withCors);
      } catch (err) {
        console.error('[room-route-error]', err);
        return json({ error: 'Room service unavailable. Please try again.' }, 500);
      }
    }

    try {

      const getLiveAuctionStats = async () => {
        const key = new Request(new URL('/api/stats?count=active', url.origin));
        const cached = await caches.default.match(key);
        if (cached) return withCors(cached);
        const activeCount = await countLiveAuctions(env.DB);
        const response = json({ activeCount }, 200, {
          'Cache-Control': 'public, max-age=30, s-maxage=120',
        });
        ctx.waitUntil(caches.default.put(key, response.clone()));
        return response;
      };

      if (request.method === 'GET' && path === '/api/auction-stats') {
        const key = new Request(new URL('/api/auction-stats', url.origin));
        const cached = await caches.default.match(key);
        if (cached) return withCors(cached);
        const snapshot = await env.DB.prepare('SELECT payload, updated_at FROM auction_stats_snapshot WHERE id = 1').first();
        const response = json({
          data: snapshot ? JSON.parse(snapshot.payload) : null,
          updatedAt: snapshot?.updated_at ?? null,
        }, 200, { 'Cache-Control': 'public, max-age=300, s-maxage=900' });
        ctx.waitUntil(caches.default.put(key, response.clone()));
        return response;
      }

      // --- 1. Public Rooms Directory & Stats Consolidated (Edge-Cached 15s) ---
      if (request.method === 'GET' && path === '/api/public-rooms') {
        const cache = caches.default;
        const cacheUrl = new URL(url.origin + '/api/public-rooms');
        const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
        let cached = await cache.match(cacheKey);
        if (cached) return withCors(cached);

        // Active waiting rooms created in the last 20 minutes with online admin/host
        const twentyMinutesAgo = Date.now() - 20 * 60 * 1000;
        const [roomsRes, stats] = await Promise.all([
          env.DB.prepare(
            `SELECT id, server, auction_type, squad_limit, overseas_limit, settings, players, host_online, created_at 
             FROM auctions 
             WHERE is_public = 1 AND status = 'waiting' AND host_online = 1 AND created_at >= ? 
             ORDER BY created_at DESC LIMIT 20`
          ).bind(twentyMinutesAgo).all(),
          getLiveAuctionStats().then(response => response.json()).catch(err => {
            console.error('[live-auction-count-error]', err);
            return {};
          }),
        ]);

        const formatted = (roomsRes.results || []).map((r) => {
          const players = parseJsonField(r.players, []);
          const settings = parseJsonField(r.settings, {});
          return {
            id: r.id,
            server: r.server || 'server-1',
            type: r.auction_type || 'mega',
            playerCount: Array.isArray(players) ? players.length : 1,
            maxPlayers: 10,
            hostName: Array.isArray(players) && players[0] ? players[0].name : 'Host',
            hostOnline: r.host_online !== 0,
            budget: settings.budget || 120,
            createdAt: r.created_at,
          };
        });

        const response = json({ data: formatted, ...stats }, 200, {
          'Cache-Control': 'public, max-age=20, s-maxage=30, stale-while-revalidate=60',
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      }

      // --- 1.1 Live auction count ---
      if (request.method === 'GET' && path === '/api/stats') {
        return await getLiveAuctionStats();
      }

      // --- 1.2 BGMI-Style Franchise-Aware Matchmaking ---
      if (request.method === 'POST' && path === '/api/matchmake') {
        const body = await request.json();
        const mode = body.mode || 'mega';
        const preferredTeam = body.preferredTeam ? String(body.preferredTeam).trim().toUpperCase() : null;
        const tenMinutesAgo = Date.now() - 10 * 60 * 1000;

        // Fetch all open public waiting rooms in the 10-min window before applying priority
        // so older rooms on other servers cannot crowd out higher-priority matches.
        const { results } = await env.DB.prepare(
          `SELECT id, server, auction_type, players, created_at
           FROM auctions
           WHERE is_public = 1 AND status = 'waiting' AND host_online = 1
             AND auction_type = ? AND created_at >= ?
           ORDER BY created_at ASC
           LIMIT 100`
        ).bind(mode, tenMinutesAgo).all();

        const rooms = (results || []).map(row => ({ ...row, server: 'server-1', players: parseJsonField(row.players, []) }));
        const match = selectMatchmakingRoom(rooms, { mode, preferredTeam });
        if (!match) return json({ action: 'create' });
        const { id: roomId, ...rest } = match;
        return json({ action: 'join', roomId, ...rest });
      }

      // --- 2.0 AI Squad Rating & Analysis (Cached in D1) ---
      if (path.endsWith('/ai-rating')) {
        const id = path.replace('/api/auctions/', '').replace('/ai-rating', '').trim();

        if (request.method === 'GET') {
          const existing = await env.DB.prepare(
            `SELECT ai_analysis FROM auctions WHERE id = ? LIMIT 1`
          ).bind(id).first();

          if (existing?.ai_analysis) {
            const parsed = parseJsonField(existing.ai_analysis, null);
            // Only serve cache if it has modern 0-100 score
            if (parsed && parsed.winner && parsed.winner.score !== undefined) {
              return json({
                success: true,
                cached: true,
                analysis: parsed,
              });
            }
          }
          return json({ success: true, cached: false, analysis: null });
        }

        if (request.method === 'POST') {
          if (!/^[A-Z0-9]{1,12}$/.test(id)) return json({ error: 'Invalid cloud auction code' }, 400);
          let uid;
          try {
            uid = await verifyRoomToken(request.headers.get('Authorization')?.replace(/^Bearer /, ''), env.FIREBASE_PROJECT_ID);
          } catch {
            return json({ error: 'Please sign in again.' }, 401);
          }
          const room = env.AUCTION_ROOMS.getByName(id);
          const leaseId = crypto.randomUUID();
          const updateLease = (type) => room.fetch(`https://room.internal/${id}`, {
            method: 'POST',
            headers: { 'X-Room-User': uid },
            body: JSON.stringify({ type, leaseId }),
          });
          const body = await request.json();
          const { mode = 'Mega Auction', teams = [], force = false } = body;
          if (!Array.isArray(teams) || teams.length === 0 || teams.length > 12) {
            return json({ error: 'Invalid teams payload for evaluation' }, 400);
          }
          const lease = await updateLease('acquire-ai');
          if (!lease.ok) return json(await lease.json(), lease.status);

          try {
            // Verify auction exists and inspect cached analysis + authoritative teams
            const existing = await env.DB.prepare(
              `SELECT id, ai_analysis, settings FROM auctions WHERE id = ? LIMIT 1`
            ).bind(id).first();

            if (!existing) {
              return json({ error: 'Auction not found' }, 404);
            }

            if (existing?.ai_analysis) {
              const parsed = parseJsonField(existing.ai_analysis, null);
              if (parsed && parsed.winner && parsed.winner.score !== undefined) {
                const ageMs = Date.now() - (parsed.generatedAt || 0);
                // 60-second cooldown per room prevents spamming or multiple concurrent member clicks
                if (!force || ageMs < 60 * 1000) {
                  return json({
                    success: true,
                    cached: true,
                    cooldown: Math.max(0, Math.ceil((60 * 1000 - ageMs) / 1000)),
                    analysis: parsed,
                  });
                }
              }
            }

            const storedSettings = parseJsonField(existing.settings, {});
            if (Array.isArray(storedSettings?.finalTeams) && storedSettings.finalTeams.length > 0) {
              const validTeamIds = new Set(storedSettings.finalTeams.map((ft) => String(ft.teamId || ft.team_id || '').toUpperCase()));
              const hasUnknownTeam = teams.some((t) => !validTeamIds.has(String(t.teamId || '').toUpperCase()));
              if (hasUnknownTeam) {
                return json({ error: 'Submitted teams do not match auction record' }, 400);
              }
            }

            if (!env.GROQ_API_KEY) {
              return json({ error: 'AI analysis service unconfigured' }, 503);
            }

            // Keep the model prompt small. Older clients may still send roster.
            const teamsContext = teams.map((t) => {
              const roster = Array.isArray(t.playerNames) ? t.playerNames.join(', ') :
                (t.roster || t.players || (t.topStars ? t.topStars.map(s => s.name).join(', ') : 'None'));
              return `- [${t.teamId || t.teamName}] ${t.teamName || t.teamId} (Spent ₹${t.spent || 0}Cr, ${t.playerCount || 0} players):\n  Roster: ${roster}`;
            }).join('\n');

            const prompt = `You are a world-class IPL cricket scout and analyst.
Analyze the complete squads for each franchise in the context of this game mode: ${mode}.
Evaluate every player's role, tactical specialization tags (e.g. Powerplay Bowler, Death Specialist, Middle-Overs Spinner, Finisher, Spin Basher, Powerplay Opener, Anchor), squad balance, phase coverage, and fit for this format.
Give each squad a rating from 0 to 100 based on their readiness to win this format, and a 1-2 line punchy squad review calling out key tactical strengths or phase gaps.

Teams:
${teamsContext}

Respond ONLY with valid JSON in this exact structure without markdown:
{
  "winner": {
    "teamId": "Team code inside brackets e.g. CSK",
    "score": 92,
    "badge": "e.g. Best Overall Squad",
    "title": "e.g. Tournament Favorites",
    "verdict": "1-2 punchy lines explaining why they won the auction in this mode."
  },
  "teams": [
    {
      "teamId": "Team code inside brackets e.g. CSK",
      "score": 92,
      "grade": "A+",
      "title": "e.g. Bowling Powerhouse",
      "verdict": "1-2 punchy lines on squad strengths and weaknesses in this mode."
    }
  ]
}`;

            try {
              const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                signal: AbortSignal.timeout(25000),
                headers: {
                  'Authorization': `Bearer ${env.GROQ_API_KEY}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  model: 'qwen/qwen3.8-27b',
                  messages: [
                    { role: 'system', content: 'You are an IPL cricket auction scout engine. You output strictly raw JSON matching the schema.' },
                    { role: 'user', content: prompt },
                  ],
                  response_format: { type: 'json_object' },
                  max_tokens: 800,
                  temperature: 0.5,
                }),
              });

              if (!groqRes.ok) {
                const errText = await groqRes.text();
                console.warn('[groq-error]', groqRes.status, errText);
                return json({ success: false, error: `AI rating error (${groqRes.status}): ${errText.slice(0, 300)}` }, 200);
              }

              const groqData = await groqRes.json();
              const rawContent = groqData.choices?.[0]?.message?.content || '{}';
              const parsed = parseJsonField(rawContent, null);

              if (parsed && parsed.winner) {
                parsed.generatedAt = Date.now();
                // Persist to D1 (upsert so local solo rooms without an existing record also persist)
                try {
                  await env.DB.prepare(
                    `INSERT INTO auctions (id, status, ai_analysis, created_at)
                     VALUES (?, 'completed', ?, unixepoch())
                     ON CONFLICT(id) DO UPDATE SET ai_analysis = excluded.ai_analysis`
                  ).bind(id, JSON.stringify(parsed)).run();
                } catch (dbErr) {
                  console.warn('[ai-d1-upsert-err]', dbErr);
                }

                return json({ success: true, cached: false, analysis: parsed });
              }

              return json({ success: false, error: 'Invalid analysis structure' }, 200);
            } catch (aiErr) {
              console.error('[ai-rating-error]', aiErr);
              return json({ success: false, error: aiErr.message || 'AI rating failed' }, 200);
            }
          } finally {
            await updateLease('release-ai').catch(error => console.warn('[ai-lease-release-error]', error));
          }
        }
      }

      // --- 2. Single Auction Lookup (Cached 10s) ---
      if (request.method === 'GET' && path.startsWith('/api/auctions/')) {
        const id = path.replace('/api/auctions/', '').trim();
        const row = await env.DB.prepare(
          `SELECT * FROM auctions WHERE id = ? LIMIT 1`
        ).bind(id).first();

        if (!row) {
          return json({ data: null }, 200, { 'Cache-Control': 'public, max-age=5' });
        }

        return json({
          data: {
            ...row,
            settings: parseJsonField(row.settings, {}),
            players: parseJsonField(row.players, []),
            banned_players: parseJsonField(row.banned_players, []),
          },
        }, 200, {
          'Cache-Control': 'public, max-age=10, s-maxage=15, stale-while-revalidate=30',
        });
      }

      const isAdminRoute = path === '/api/admin/auctions' || path === '/api/admin/reconcile-stats';
      if (isAdminRoute) {
        let claims;
        try {
          const bearer = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
          claims = await verifyFirebaseClaims(bearer, env.FIREBASE_PROJECT_ID);
        } catch {
          return json({ error: 'Please sign in again.' }, 401);
        }
        if (claims.email_verified !== true || !isUserAdmin(claims, env.ADMIN_EMAIL)) {
          return json({ error: 'Administrator access required.' }, 403);
        }
      }

      // --- 7. Get Teams for Auction ---
      if (request.method === 'GET' && path === '/api/teams') {
        const auctionId = url.searchParams.get('auctionId');
        if (!auctionId) return json({ data: [] });

        // Fast path: check if auction row has complete finalTeams embedded in settings
        const auctionRow = await env.DB.prepare(
          `SELECT settings FROM auctions WHERE id = ? LIMIT 1`
        ).bind(auctionId).first();

        const settings = parseJsonField(auctionRow?.settings, {});
        if (Array.isArray(settings?.finalTeams) && settings.finalTeams.length > 0) {
          const normalized = settings.finalTeams.map((t) => ({
            ...t,
            id: t.id,
            auction_id: t.auction_id || t.auctionId,
            auctionId: t.auctionId || t.auction_id,
            user_id: t.user_id || t.userId,
            userId: t.userId || t.user_id,
            team_id: t.team_id || t.teamId,
            teamId: t.teamId || t.team_id,
            team_name: t.team_name || t.teamName,
            teamName: t.teamName || t.team_name,
            budget_remaining: t.budget_remaining ?? t.budgetRemaining ?? null,
            budgetRemaining: t.budgetRemaining ?? t.budget_remaining ?? null,
            spent: t.spent ?? 0,
            squad: parseJsonField(t.squad, t.squad || []),
          }));
          return json({ data: normalized }, 200, {
            'Cache-Control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
          });
        }

        const { results } = await env.DB.prepare(
          `SELECT * FROM teams WHERE auction_id = ?`
        ).bind(auctionId).all();

        const formatted = (results || []).map((t) => ({
          ...t,
          auctionId: t.auction_id,
          userId: t.user_id,
          teamId: t.team_id,
          teamName: t.team_name,
          budgetRemaining: t.budget_remaining,
          squad: parseJsonField(t.squad, []),
        }));

        return json({ data: formatted }, 200, {
          'Cache-Control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
        });
      }

      // --- 8. User History (Private Cached 60s) ---
      if (request.method === 'GET' && path === '/api/history') {
        const userId = url.searchParams.get('userId');
        if (!userId) return json({ data: [] });

        const { results: teamRows } = await env.DB.prepare(
          `SELECT t.*, a.settings AS auction_settings, a.status AS auction_status, 
                  a.auction_type, a.overseas_limit, a.squad_limit, a.server AS auction_server,
                  a.ai_analysis AS auction_ai_analysis
           FROM teams t
           LEFT JOIN auctions a ON t.auction_id = a.id
           WHERE t.user_id = ?
           ORDER BY t.created_at DESC
           LIMIT 20`
        ).bind(userId).all();

        const formatted = (teamRows || []).map((t) => {
          const auctionSettings = parseJsonField(t.auction_settings, {});
          const isCompleted = t.auction_status === 'completed';
          const rawFinalTeams = isCompleted && Array.isArray(auctionSettings.finalTeams)
            ? auctionSettings.finalTeams.map((ft) => ({
                teamId: ft.team_id || ft.teamId,
                teamName: ft.team_name || ft.teamName,
                squad: parseJsonField(ft.squad, ft.squad || []),
              }))
            : null;
          const aiAnalysis = isCompleted ? parseJsonField(t.auction_ai_analysis, null) : null;

          return {
            id: t.id,
            roomId: t.auction_id,
            server: t.auction_server || auctionSettings.server || 'server-1',
            teamId: t.team_id,
            teamName: t.team_name,
            mode: t.auction_type || 'mega',
            status: t.auction_status || 'waiting',
            budgetRemaining: t.budget_remaining,
            spent: t.spent,
            overseasLimit: t.overseas_limit || 8,
            squadLimit: t.squad_limit || 25,
            squad: parseJsonField(t.squad, []),
            ...(rawFinalTeams ? { finalTeams: rawFinalTeams } : {}),
            ...(aiAnalysis ? { aiAnalysis } : {}),
            createdAt: t.created_at,
          };
        });

        return json({ data: formatted }, 200, {
          'Cache-Control': 'private, max-age=120, stale-while-revalidate=300',
        });
      }

      // --- 9. History Deletion Disabled (Career Stats & Badges are Permanent) ---
      if (request.method === 'DELETE' && path.startsWith('/api/teams/')) {
        return json({ error: 'Deleting auction history is disabled to preserve career ratings and badges.' }, 403);
      }

      // --- 10. Admin Auctions & Stats ---
      if (request.method === 'GET' && path === '/api/admin/auctions') {
        if (url.searchParams.get('status') === 'archived') {
          const list = await env.DB.prepare(
            "SELECT id, server, auction_type, status, created_at FROM auctions WHERE status = 'archived' ORDER BY created_at DESC"
          ).all();
          return json({ auctions: list.results || [] });
        }
        const [statsRes, listRes] = await env.DB.batch([
          env.DB.prepare(`SELECT status, COUNT(*) AS count FROM auctions GROUP BY status`),
          env.DB.prepare(`SELECT id, server, auction_type, status, created_at FROM auctions ORDER BY created_at DESC LIMIT 100`),
        ]);

        const counts = Object.fromEntries((statsRes.results || []).map(row => [row.status, row.count]));

        return json({
          totalCount: Object.values(counts).reduce((sum, count) => sum + count, 0),
          activeCount: counts.active ?? 0,
          completedCount: counts.completed ?? 0,
          auctions: listRes.results || [],
        });
      }

      // --- 10.1 Legacy admin refresh endpoint ---
      if (request.method === 'POST' && path === '/api/admin/reconcile-stats') {
        return json({ success: true, activeCount: await countLiveAuctions(env.DB) });
      }

      return json({ error: 'Endpoint not found' }, 404);
    } catch (err) {
      console.error('[worker-error]', err);
      return json({ error: err.message || 'Internal error' }, 500);
    }
  },

  // --- Cloudflare Cron Scheduled Trigger (Every day at 05:00 IST / 23:30 UTC) ---
  async scheduled(event, env, ctx) {
    if (event.cron !== '30 23 * * *') return;
    ctx.waitUntil(rebuildAuctionStats(env.DB, event.scheduledTime));
  },
};
