import ServerSwitcher from '../components/ServerSwitcher';
import { MEGA2025_TEAM_CONFIG } from "../data/mega2025Players";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useNavigate, Link } from "react-router-dom";
import { CareerPathStage, CricketGridStage, HigherOrLowerStage, OddOneOutStage } from "../features/mini-games/shared/components/MiniGameArt";

function AuctionStatsLink() {
  return (
    <div className="mx-auto mt-4 w-full max-w-3xl px-4 text-center">
      <Link to="/stats" className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-white/10 bg-white/5 px-5 text-xs font-black uppercase tracking-wider text-white transition-colors hover:bg-white/10 sm:w-auto">
        Auction Stats
      </Link>
    </div>
  );
}
import { useAuth } from "../contexts/AuthContext";
import { useAuction } from "../contexts/AuctionContext";
import {
  fetchUserHistory,
  fetchPlatformStats,
  getPublicRooms,
} from "../lib/directoryApi";
import { generateRoomCode, normalizeRoomCode, generateSoloRoomCode } from "../lib/roomCodes";
import {
  DEFAULT_AUCTION_SERVER,
  AUCTION_SERVERS,
  SERVER_LOCAL,
  getServerMeta,
  normalizeServer,
  withServerParam,
} from "../lib/auctionServers";
import { localAuctionReducer, saveLocalSoloRoom, listLocalSoloRooms } from "../lib/localAuctionEngine";
import { IPL_PLAYERS } from "../data/players";
import { TEAMS, getTeamsForMode, findTeamById } from "../data/teams";
import { ALL_PLAYERS } from "../lib/auctionRules";
import { formatPurse, getPlayerAvatar } from "../lib/auctionDisplay";
import {
  Zap,
  Loader2,
  Users,
  Trophy,
  Crown,
  ChevronRight,
  ChevronDown,
  Check,
  Star,
  Bot,
  Sparkles,
  Wifi,
  Plane,
  Globe,
  History,
  RefreshCw,
  Clock,
  Plus,
  Cloud,
  Shield,
  ArrowLeftRight,
  ArrowRight,
} from "lucide-react";
import { calculateCustomTeamState } from "../data/retentions";
import { applyTradeToTeams } from "../lib/tradeEngine";
import TradeModal from "../components/TradeModal";
import Navbar from "../components/Navbar";
import AuctionActivityFeed from "../components/AuctionActivityFeed";
import Footer from "../components/Footer";
import CommunitySection from "../components/community/CommunitySection";
import CommunityBanner from "../components/community/CommunityBanner";
import PanelSurface from "../components/PanelSurface";
import { AuctionMobileBannerAd } from "../components/AdSlot";
import useDocumentTitle from "../hooks/useDocumentTitle";
import RatingModePicker from "../components/RatingModePicker";
import { isModernAuctionType } from "../lib/modernPool";
import {
  computeTeamSpent,
  countOverseas,
  formatCrores,
  isOverseasPlayer,
  toFiniteNumber,
} from "../lib/auctionDisplay";

/** Device-local solo saves shaped like the cloud history rows. */
const buildLocalHistorySessions = (userId) =>
  listLocalSoloRooms()
    .filter(({ state }) => {
      if (!state || !state.id) return false;
      if (!userId) return true;
      return (
        !state.hostId ||
        state.hostId === userId ||
        String(state.hostId).startsWith("guest_") ||
        (state.players || []).some((p) => p?.id === userId)
      );
    })
    .map(({ state, savedAt }) => {
      const teams = state.roomTeams || state.teams || [];
      const humanTeam =
        teams.find((t) => t.userId === state.hostId) ||
        teams.find((t) => !String(t.userId || "").startsWith("bot_")) ||
        teams[0];
      const totalBudget = toFiniteNumber(state.settings?.budget, 120);
      const squad = (humanTeam?.squad || [])
        .map((entry) => {
          const pid = typeof entry === "string" ? entry : entry.id;
          const info = ALL_PLAYERS.find((p) => p.id === pid);
          return {
            id: pid,
            name: info?.name || pid,
            role: info?.role || "Player",
            image: info?.image || "",
            country: info?.country,
            type: info?.type,
            bid: typeof entry === "string" ? null : (entry.bid ?? null),
          };
        })
        .filter((p) => p.id);

      return {
        id: `local_${state.id}`,
        roomId: state.id,
        server: SERVER_LOCAL,
        teamId: humanTeam?.teamId || "",
        teamName: humanTeam?.teamName || "Manager",
        mode: state.auctionType || "mega",
        status: state.status || "active",
        budgetRemaining: humanTeam?.budgetRemaining ?? null,
        spent: computeTeamSpent({
          budget: totalBudget,
          budgetRemaining: humanTeam?.budgetRemaining,
          spent: humanTeam?.spent,
        }),
        overseasLimit: toFiniteNumber(state.overseasLimit, 8),
        squadLimit: toFiniteNumber(state.squadLimit, 25),
        squad,
        date: new Date(savedAt || Date.now()).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
        isLocal: true,
      };
    });

/** Local copy wins so an in-progress solo save stays resumable. */
const mergeHistorySessions = (localSessions, remoteSessions) => {
  const localRoomIds = new Set(localSessions.map((s) => s.roomId));
  return [
    ...localSessions,
    ...(remoteSessions || []).filter((s) => !localRoomIds.has(s.roomId)),
  ];
};

const isSessionLocal = (session) =>
  Boolean(
    session?.isLocal ||
    session?.server === SERVER_LOCAL ||
    normalizeServer(session?.server) === SERVER_LOCAL ||
    String(session?.id || "").startsWith("local_") ||
    String(session?.roomId || "").startsWith("SOLO-")
  );

const LEAGUE_CONFIG = [
  { id: "ipl", label: "IPL", sublabel: "10 Teams", defaultMode: "mini" },
  { id: "hundred", label: "The Hundred", sublabel: "8 UK Teams", badge: "NEW", defaultMode: "hundred" },
];

const AUCTION_MODE_CONFIG = [
  {
    id: "mini",
    league: "ipl",
    group: "full",
    title: "Mini 2027",
    mobileTitle: "IPL 2027 Mini",
    tag: "OFFICIAL",
    icon: Shield,
    format: "106 Pool",
    budget: "₹130 Cr Cap",
    badgeLabel: "Official Retentions & Open Pool",
    summaryTitle: (team, purse) => `${team} 2027 Starting Purse: ₹${purse} Cr`,
    summarySubtitle: (retainedCount) =>
      `${retainedCount} Retained • ${25 - retainedCount} Open Slots • Max 8 Overseas • ₹130 Cr Cap`,
  },
  {
    id: "mega",
    league: "ipl",
    group: "full",
    title: "Mega",
    mobileTitle: "Mega Auction",
    tag: "FULL SQUAD",
    icon: Trophy,
    format: "25 Players",
    budget: "₹120 Cr",
    badgeLabel: "Full Roster Auction",
    summaryTitle: () => "Full Franchise Mega Auction • ₹120.00 Cr Budget",
    summarySubtitle: () =>
      "25 Squad Limit • Max 8 Overseas • Full Modern Player Pool",
  },
  {
    id: "mega2025",
    league: "ipl",
    group: "full",
    title: "IPL 2025",
    mobileTitle: "IPL 2025 Mega",
    tag: "2025",
    icon: Trophy,
    format: "25 Players",
    budget: "₹120 Cr",
    badgeLabel: "Official 2025 Retentions",
    summaryTitle: () => "TATA IPL 2025 Mega Auction • Official Retentions",
    summarySubtitle: () =>
      "574-Player Official List • Official 2025 Starting Purses",
  },
  {
    id: "sprint11",
    league: "ipl",
    group: "quick",
    title: "Classic",
    mobileTitle: "11-Player Classic",
    tag: "PLAYING XI",
    icon: Star,
    format: "11 Players",
    budget: "₹90 Cr",
    badgeLabel: "Playing XI Format",
    summaryTitle: () => "11-Player Match XI Auction • ₹90.00 Cr Budget",
    summarySubtitle: () =>
      "11 Playing XI Limit • Max 4 Overseas • Standard Match Strategy",
  },
  {
    id: "sprint5",
    league: "ipl",
    group: "quick",
    title: "Sprint",
    mobileTitle: "5-Player Sprint",
    tag: "BLITZ",
    icon: Zap,
    format: "5 Players",
    budget: "₹60 Cr",
    badgeLabel: "Blitz Shootout",
    summaryTitle: () => "5-Player Blitz Shootout • ₹60.00 Cr Budget",
    summarySubtitle: () =>
      "5 Squad Limit • Max 2 Overseas • Quick 10-Minute High Stakes",
  },
  {
    id: "legends",
    league: "ipl",
    group: "quick",
    title: "Legends",
    mobileTitle: "All-Time Legends",
    tag: "RETRO",
    icon: Crown,
    format: "11 Players",
    budget: "₹100 Cr",
    badgeLabel: "4 Structured Sets • 2011 + Icons",
    summaryTitle: () => "All-Time Legends Auction • ₹100.00 Cr Budget",
    summarySubtitle: () =>
      "11 Squad Limit • Marquee, Batters, All-Rounders & Bowlers • 2011 + Hall of Fame",
  },
  {
    id: "vintage",
    league: "ipl",
    group: "full",
    title: "2018 Vintage",
    mobileTitle: "2018 Mega Auction",
    tag: "2018",
    icon: Crown,
    format: "25 Players",
    budget: "₹120 Cr",
    badgeLabel: "596-Player 2018 Pool",
    summaryTitle: () => "2018 Vintage Mega Auction • ₹120.00 Cr Budget",
    summarySubtitle: () =>
      "25 Squad Limit • Max 8 Overseas • Official 2018 Set Order + Retained Stars",
  },
  {
    id: "hundred",
    league: "hundred",
    title: "The Hundred",
    mobileTitle: "The Hundred UK",
    tag: "UK 100",
    icon: Shield,
    format: "16 Players",
    budget: "£2.05M Cap",
    badgeLabel: "8 UK Franchises • Max 4 Overseas",
    summaryTitle: () => "The Hundred Auction • £2.05M Salary Cap",
    summarySubtitle: () =>
      "16 Squad Limit • Max 4 Overseas • 8 Official UK Franchises",
  },
];

function LandingHero() {
  return (
    <div className="relative mb-5 px-2 text-center sm:mb-7">
      <h1 className="font-pixel text-[clamp(1.75rem,6.6vw,4rem)] uppercase leading-[1.08] tracking-tight">
        Cricket <span className="text-emerald-200">Auction</span>
      </h1>
      <p className="mx-auto mt-2.5 max-w-[340px] text-balance text-[13px] leading-relaxed text-slate-400 sm:max-w-3xl sm:text-wrap sm:text-base">
        Play a free IPL auction game with friends, join a public room or bid solo against AI.
      </p>
    </div>
  );
}

const MINI_GAME_PROMOS = [
  {
    to: '/mini-games/cricket-grid',
    title: 'Cricket Grid',
    description: 'Match IPL franchises, nationalities & stats in a 3×3 puzzle with 9 guesses.',
    preview: <CricketGridStage />,
  },
  {
    to: '/mini-games/higher-or-lower',
    title: 'Higher or Lower',
    description: 'Beat the 10s timer by guessing which cricketer has higher IPL sixes, runs, or wickets.',
    preview: <HigherOrLowerStage />,
  },
  {
    to: '/mini-games/career-path',
    title: 'Career Path',
    description: 'Name the IPL cricketer from their franchise journey and progressive clues.',
    preview: <CareerPathStage />,
  },
  {
    to: '/mini-games/odd-one-out',
    title: 'Odd One Out',
    description: '4 players, 1 franchise. Spot the cricketer who never played for that team in 10s.',
    preview: <OddOneOutStage />,
  },
];

function MiniGamesPromoSection() {
  return (
    <section
      aria-labelledby="mini-games-promo-heading"
      className="relative z-10 mx-auto my-10 w-full max-w-6xl sm:my-14"
    >
      <div className="mb-5 flex items-end justify-between gap-3 px-1">
        <h2 id="mini-games-promo-heading" className="font-pixel text-2xl uppercase tracking-tight sm:text-3xl">
          Solo <span className="text-emerald-200">mini games</span>
        </h2>
        <Link
          to="/mini-games"
          className="text-xs font-bold uppercase tracking-wider text-slate-400 transition-colors hover:text-white"
        >
          All Games →
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:gap-6">
        {MINI_GAME_PROMOS.map((game) => (
          <Link
            key={game.to}
            to={game.to}
            className="group flex flex-col justify-between rounded-3xl border border-white/10 bg-[#0c0d10] p-4 transition-colors hover:border-white/25 active:scale-[0.99] sm:p-5"
          >
            <div>
              {game.preview}
              <div className="mt-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-pixel text-base uppercase tracking-tight text-white sm:text-lg">
                    {game.title}
                  </h3>
                  <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-pixel text-[7px] uppercase tracking-widest text-emerald-300">
                    NEW
                  </span>
                </div>
                <span className="rounded-xl bg-white px-3.5 py-1.5 font-pixel text-[9px] uppercase tracking-wider text-black transition-colors group-hover:bg-slate-200">
                  Play
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400 sm:text-sm">
                {game.description}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

const landingBackground = {
  background: 'radial-gradient(ellipse 65% 480px at 50% 440px, rgb(255 255 255 / 5%), transparent), #080808',
};

const LandingPage = () => {
  useDocumentTitle();

  const [selectedTeam, setSelectedTeam] = useState("MI");
  const [activeTab, setActiveTab] = useState("new");
  const browseRequested = useRef(false);
  const roomCodeLabel = useRef(null);
  useEffect(() => {
    if (activeTab !== "join" || !browseRequested.current) return;
    browseRequested.current = false;
    roomCodeLabel.current?.focus({ preventScroll: true });
    roomCodeLabel.current?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [activeTab]);
  const [publicRooms, setPublicRooms] = useState(null);
  const [publicRoomsLoading, setPublicRoomsLoading] = useState(true);
  const [publicRoomMode, setPublicRoomMode] = useState("");
  const loadPublicRooms = useCallback(async (force = false) => {
    setPublicRoomsLoading(true);
    try {
      setPublicRooms(await getPublicRooms(force));
    } finally {
      setPublicRoomsLoading(false);
    }
  }, []);
  useEffect(() => {
    if (activeTab === "join") void loadPublicRooms();
  }, [activeTab, loadPublicRooms]);
  const visiblePublicRooms = (publicRooms || []).filter(room => !publicRoomMode || room.type === publicRoomMode);
  const [auctionType, setAuctionType] = useState("mini");
  const [ratingMode, setRatingMode] = useState("current");
  const activeLeague = useMemo(
    () => AUCTION_MODE_CONFIG.find((m) => m.id === auctionType)?.league || "ipl",
    [auctionType],
  );
  const displayedTeams = useMemo(() => getTeamsForMode(auctionType), [auctionType]);
  const displayedModes = useMemo(
    () => AUCTION_MODE_CONFIG.filter((m) => m.league === activeLeague),
    [activeLeague],
  );
  const handleSelectMode = (modeId) => {
    setAuctionType(modeId);
    const nextTeams = getTeamsForMode(modeId);
    if (!nextTeams.some((t) => t.id === selectedTeam)) {
      setSelectedTeam(nextTeams[0].id);
    }
  };
  const handleSelectLeague = (leagueId) => {
    const cfg = LEAGUE_CONFIG.find((l) => l.id === leagueId);
    if (cfg) handleSelectMode(cfg.defaultMode);
  }; 
  const [preAuctionTeams, setPreAuctionTeams] = useState(null);
  const [showPreTradeModal, setShowPreTradeModal] = useState(false);

  const effectivePreAuctionTeams = useMemo(() => {
    if (preAuctionTeams) return preAuctionTeams;
    return TEAMS.map((t) => {
      const st = calculateCustomTeamState(t.id);
      return {
        teamId: t.id,
        teamName: t.name,
        userId: t.id === selectedTeam ? "human" : `bot_${t.id}`,
        budgetRemaining: st.remainingPurse,
        spent: st.totalSpent,
        squad: st.retainedSquad,
      };
    });
  }, [preAuctionTeams, selectedTeam]);

  const miniTeamState = useMemo(() => {
    const pre = effectivePreAuctionTeams.find((t) => t.teamId === selectedTeam);
    if (pre) {
      return {
        remainingPurse: pre.budgetRemaining,
        totalSpent: pre.spent,
        retainedSquad: pre.squad,
      };
    }
    return calculateCustomTeamState(selectedTeam);
  }, [effectivePreAuctionTeams, selectedTeam]); 
  const [playSolo, setPlaySolo] = useState(false);
  const [isPublicRoom, setIsPublicRoom] = useState(true);
  const [roomCode, setRoomCode] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [historyFilter, setHistoryFilter] = useState("all");

  const availableServers = useMemo(() => [DEFAULT_AUCTION_SERVER], []);
  const selectedServer = DEFAULT_AUCTION_SERVER;

  // Aggregated platform stats
  const [auctionStats, setAuctionStats] = useState(null);

  // History state
  const [historyData, setHistoryData] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [expandedSession, setExpandedSession] = useState(null);

  const [isGuestMode, setIsGuestMode] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [cooldownRemaining, setCooldownRemaining] = useState(0);

  useEffect(() => {
    const checkCooldown = () => {
      const cooldownUntil = parseInt(localStorage.getItem('crickauction_room_cooldown_until') || '0', 10);
      const rem = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownRemaining(rem);
    };
    checkCooldown();
    const interval = setInterval(checkCooldown, 1000);
    return () => clearInterval(interval);
  }, []);

  const { user, loginWithGoogle, loginAsGuest, logout } = useAuth();
  const { createRoom, joinRoomDb } = useAuction();
  const navigate = useNavigate();

  // Check for URL errors (e.g., from being kicked)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "kicked") {
      setError(
        "ACCESS DENIED: You have been removed from that hub by the host.",
      );
      // Clean up the error flag without losing the server hint.
      params.delete("error");
      const query = params.toString();
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${query ? `?${query}` : ""}`,
      );
    }
  }, []);

  // Client-side cache for platform stats (5-minute TTL to eliminate egress)
  useEffect(() => {
    let cancelled = false;
    void fetchPlatformStats().then(stats => {
      if (!cancelled) setAuctionStats(stats);
    });
    return () => { cancelled = true; };
  }, []);

  // Fetch auction history directly from Directory API
  const historyRequestRef = useRef(false);
  const historyCacheRef = useRef(new Map());

  const fetchHistory = useCallback(async (force = false) => {
    const userId = user?.uid;
    const localSessions = buildLocalHistorySessions(userId);

    if (!userId) {
      setHistoryData(localSessions);
      setHistoryError(null);
      return;
    }

    const cached = historyCacheRef.current.get(userId);
    if (!force && cached && Date.now() - cached.timestamp < 45000) {
      setHistoryData(mergeHistorySessions(localSessions, cached.data));
      return;
    }

    // Guard against overlapping requests (and React StrictMode double effects).
    if (historyRequestRef.current) return;

    historyRequestRef.current = true;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const serverHistory = await fetchUserHistory(userId);
      const sessions = (serverHistory || []).map((t) => {
        return {
          id: t.id,
          roomId: t.roomId,
          server: t.server || "server-1",
          teamId: t.teamId,
          teamName: t.teamName,
          mode: t.mode || "mega",
          status: t.status || "waiting",
          budgetRemaining: t.budgetRemaining ?? null,
          spent: t.spent || 0,
          overseasLimit: toFiniteNumber(t.overseasLimit, 8),
          squadLimit: toFiniteNumber(t.squadLimit, 25),
          squad: (t.squad || [])
            .map((s) => {
              const pid = typeof s === "string" ? s : s.id;
              const bid = typeof s === "string" ? null : (s.bid ?? null);
              const playerInfo = ALL_PLAYERS.find((p) => p.id === pid);
              return {
                id: pid,
                name: playerInfo?.name || pid,
                role: playerInfo?.role || "Player",
                image: playerInfo?.image || "",
                country: playerInfo?.country,
                type: playerInfo?.type,
                bid,
              };
            })
            .filter((p) => p.id),
          date: t.createdAt
            ? new Date(t.createdAt).toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })
            : "Recent Session",
        };
      });

      historyCacheRef.current.set(userId, { data: sessions, timestamp: Date.now() });
      setHistoryData(mergeHistorySessions(localSessions, sessions));
    } catch (err) {
      console.error("[history] Failed to fetch session history:", err);
      setHistoryError("Could not load history. Showing offline sessions.");
      setHistoryData(localSessions);
    } finally {
      historyRequestRef.current = false;
      setHistoryLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    // Load once on mount or when user changes.
    fetchHistory();
  }, [user?.uid, fetchHistory]);

  const cloudSessionsCount = useMemo(
    () => historyData.filter((s) => !isSessionLocal(s)).length,
    [historyData],
  );
  const localSessionsCount = useMemo(
    () => historyData.filter((s) => isSessionLocal(s)).length,
    [historyData],
  );

  const filteredHistory = useMemo(() => {
    if (historyFilter === "all") return historyData;
    if (historyFilter === "cloud") return historyData.filter((s) => !isSessionLocal(s));
    if (historyFilter === "local") return historyData.filter((s) => isSessionLocal(s));
    return historyData.filter(
      (session) =>
        session.server === historyFilter ||
        normalizeServer(session.server) === historyFilter,
    );
  }, [historyData, historyFilter]);

  const handleGoogleSignIn = async () => {
    try {
      await loginWithGoogle();
    } catch {
      setError("Sign-in failed. Please try again.");
      setTimeout(() => setError(""), 3000);
    }
  };

  const handleGuestSignIn = async (e) => {
    e.preventDefault();
    if (!guestName.trim()) {
      setError("Please enter a name");
      return;
    }
    setIsSubmitting(true);
    try {
      await loginAsGuest(guestName.trim());
      setIsSubmitting(false);
    } catch {
      setError("Guest login failed. Ensure Anonymous Auth is enabled.");
      setTimeout(() => setError(""), 3000);
      setIsSubmitting(false);
    }
  };

  const handleStartSoloAuction = async (e) => {
    e.preventDefault();
    if (!user) return;

    setIsSubmitting(true);
    try {

      const roomId = generateSoloRoomCode();
      const displayName = user.displayName || "Manager";
      const initialState = localAuctionReducer(null, {
        type: "INIT_AUCTION",
        roomId,
        humanUser: { uid: user.uid, displayName, team: selectedTeam },
        auctionType,
        preAuctionTeams: auctionType === "mini" ? preAuctionTeams : null,
        settings: { bidTimer: 10, ...(isModernAuctionType(auctionType) && { ratingMode }) },
        bidTimer: 10,
      });

      saveLocalSoloRoom(initialState);
      navigate(withServerParam(`/auction/${roomId}`, SERVER_LOCAL));
    } catch (err) {
      console.error("[solo] Failed to launch solo auction", err);
      setError("Failed to start solo auction. Please try again.");
      setIsSubmitting(false);
    }
  };

  const handleFormSubmit = async (e, joinCode = roomCode) => {
    e.preventDefault();
    if (!user) return;

    setIsSubmitting(true);
    try {
      const displayName = user.displayName || "Manager";

      if (activeTab === "new") {
        if (!playSolo) {
          const cooldownUntil = parseInt(localStorage.getItem('crickauction_room_cooldown_until') || '0', 10);
          const remainingSeconds = Math.ceil((cooldownUntil - Date.now()) / 1000);
          if (remainingSeconds > 0) {
            setError(`Please wait ${remainingSeconds}s before creating another auction room.`);
            setTimeout(() => setError(""), 4000);
            setIsSubmitting(false);
            return;
          }
        }

        let newRoomId = null;
        let result = null;

        // Collisions are rare but possible; retry with a fresh code instead of
        // letting an upsert overwrite an existing room.
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const candidate = generateRoomCode();
          try {
            result = await createRoom(
              candidate,
              user.uid,
              { name: displayName, team: selectedTeam },
              auctionType,
              isPublicRoom,
              selectedServer,
              { ratingMode },
            );
            newRoomId = candidate;
            break;
          } catch (createError) {
            if (
              createError?.code !== "ROOM_CODE_TAKEN" ||
              attempt === 3
            ) {
              throw createError;
            }
          }
        }

        if (!newRoomId) {
          throw new Error("Could not create a room code. Please try again.");
        }

        const actualServer = result?.server || selectedServer;

        if (!playSolo) {
          localStorage.setItem('crickauction_room_cooldown_until', String(Date.now() + 30000));
        }
        navigate(withServerParam(`/lobby/${newRoomId}`, actualServer));
      } else if (activeTab === "join") {
        if (!joinCode) {
          setIsSubmitting(false);
          return;
        }
        const code = normalizeRoomCode(joinCode);
        const resolvedServer = await joinRoomDb(code, user.uid, {
          name: displayName,
          team: "",
        });
        const actualServer = resolvedServer || selectedServer;

        navigate(withServerParam(`/lobby/${code}`, actualServer));
      }
    } catch (error) {
      setError(
        error.message || "Failed to create/join room. Please try again.",
      );
      setTimeout(() => setError(""), 3000);
      setIsSubmitting(false);
    }
  };

  // ─── Not Signed In: Show Google / Guest Login ───
  if (!user) {
    return (
      <div style={landingBackground} className="relative min-h-screen flex flex-col font-sans text-white overflow-x-clip">

        <div className="relative z-50 w-full">
          <CommunityBanner />
          <Navbar />
        </div>
        <main className="relative w-full flex-1 flex flex-col items-center justify-start pt-6 sm:pt-8 px-3 sm:px-4 z-10 pb-20 sm:pb-32">

        <LandingHero />

        <PanelSurface className="mt-2 sm:mt-3">
          <div className="bg-[#0c0d10] rounded-[2.2rem] border border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch divide-y divide-y-reverse lg:divide-y-0 lg:divide-x divide-white/10 overflow-hidden">
            {/* Left Side: Live Activity Feed */}
            <div className="lg:col-span-7 order-last min-w-0 flex flex-col bg-gradient-to-b from-emerald-300/[0.035] to-transparent p-5 md:p-7 relative lg:order-none">
              <AuctionActivityFeed stats={auctionStats} />
            </div>

            {/* Right Side: Welcome Login Form */}
            <div className="lg:col-span-5 min-w-0 px-5 py-7 md:p-10 flex flex-col items-center justify-center">
              <h2 className="text-xl font-black uppercase tracking-tight mb-1">
                {isGuestMode ? "Guest Access" : "Welcome, Manager"}
              </h2>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-8">
                {isGuestMode
                  ? "Enter a name to join"
                  : "Sign in to enter the auction hub"}
              </p>

              {!isGuestMode ? (
                <div className="w-full space-y-4">
                  <button
                    onClick={handleGoogleSignIn}
                    className="w-full h-12 sm:h-14 relative overflow-hidden group/submit rounded-xl bg-white hover:bg-slate-200 text-black shadow-[0_10px_30px_rgba(255,255,255,0.08)] cursor-pointer transition-all active:scale-[0.98]"
                  >
                    <div className="relative flex items-center justify-center gap-2.5 sm:gap-3 font-black uppercase tracking-[0.12em] sm:tracking-[0.2em] text-xs sm:text-sm">
                      <svg
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        className="fill-current sm:w-[18px] sm:h-[18px]"
                      >
                        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
                        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                      </svg>
                      <span>Continue with Google</span>
                    </div>
                  </button>

                  <div className="relative py-2 flex items-center justify-center">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-white/5" />
                    </div>
                    <span className="relative bg-[#0c0d10] px-4 text-[9px] font-black text-gray-400 uppercase tracking-widest italic">
                      or
                    </span>
                  </div>

                  <button
                    onClick={() => setIsGuestMode(true)}
                    className="w-full h-14 bg-white/5 border border-white/10 rounded-xl flex items-center justify-center gap-3 text-gray-400 hover:text-white hover:bg-white/10 hover:border-white/20 transition-all font-black uppercase tracking-[0.2rem] text-xs cursor-pointer active:scale-[0.98]"
                  >
                    <Users size={18} /> Join as Guest
                  </button>
                </div>
              ) : (
                <form onSubmit={handleGuestSignIn} className="w-full space-y-4">
                  <div className="space-y-2">
                    <label className="block text-[9px] font-black text-gray-400 uppercase tracking-widest ml-1">
                      Your Manager Name
                    </label>
                    <input
                      type="text"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="e.g. MS Dhoni"
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-4 text-white font-black uppercase text-sm tracking-widest placeholder:text-gray-800 focus:outline-none focus:border-white/30 transition-all"
                      autoFocus
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full h-14 relative overflow-hidden group/submit rounded-xl bg-white hover:bg-slate-200 text-black shadow-[0_10px_30px_rgba(255,255,255,0.08)] cursor-pointer transition-all active:scale-[0.98]"
                  >
                    <div className="relative flex items-center justify-center gap-3 font-black uppercase tracking-[0.2em] text-sm">
                      {isSubmitting ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : (
                        <span>Start Auction Hub</span>
                      )}
                      {!isSubmitting && (
                        <ChevronRight
                          size={18}
                          className="group-hover/submit:translate-x-1 transition-transform"
                        />
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsGuestMode(false)}
                    className="w-full text-[9px] font-black text-gray-400 hover:text-white uppercase tracking-[0.3em] transition-colors mt-2"
                  >
                    ← Back to Google Login
                  </button>
                </form>
              )}

              {error && (
                <p className="mt-4 text-xs text-red-500 font-bold">{error}</p>
              )}
            </div>
          </div>
        </PanelSurface>
        <AuctionStatsLink />

        <TradeModal
        isOpen={showPreTradeModal}
        onClose={() => setShowPreTradeModal(false)}
        teams={effectivePreAuctionTeams}
        humanTeamId={selectedTeam}
        squadLimit={25}
        overseasLimit={8}
        initialBudget={130}
        auctionType="mini"
        title="Pre-Auction Trade Window (Mini)"
        onExecuteTrade={({ fromTeamId, toTeamId, validation }) => {
          setPreAuctionTeams(
            applyTradeToTeams(effectivePreAuctionTeams, {
              fromTeamId,
              toTeamId,
              offerPlayers: validation.offerPlayers,
              requestPlayers: validation.requestPlayers,
              fromNetCost: validation.fromNetCost,
              auctionType: "mini",
            }),
          );
        }}
      />

      <MiniGamesPromoSection />

      <CommunitySection />

        <Footer />
      </main>
    </div>
  );
}

  // ─── Signed In: Show Create / Join / History ───
  return (
    <div style={landingBackground} className="relative min-h-screen flex flex-col font-sans text-white overflow-x-clip">

      <div className="relative z-50 w-full">
        <CommunityBanner />
        <Navbar />
      </div>
      <main className="relative w-full flex-1 flex flex-col items-center justify-start pt-6 sm:pt-8 px-3 sm:px-4 z-10 pb-20 sm:pb-32">

      {/* Hero */}
      <LandingHero />

      <PanelSurface className="mt-2 sm:mt-3">
        <div className="bg-[#0c0d10] rounded-[2.2rem] border border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch divide-y divide-y-reverse lg:divide-y-0 lg:divide-x divide-white/10 overflow-hidden">
          {/* Left Side: Live signings */}
          <div className="lg:col-span-5 order-last min-w-0 flex flex-col bg-gradient-to-b from-emerald-300/[0.035] to-transparent p-5 md:p-7 relative lg:order-none">
            <AuctionActivityFeed stats={auctionStats} />
          </div>

          {/* Right Side: Create/Join/History form */}
          <div className="lg:col-span-7 min-w-0 p-3 sm:p-6 md:p-7 flex flex-col">
            {availableServers.length > 1 && !(activeTab === "new" && playSolo) && (
              <div className="flex items-center justify-between gap-3 mb-4 sm:mb-6">
                <div className="min-w-0">
                  <span className="text-[9px] sm:text-[10px] font-black text-gray-400 uppercase tracking-widest block">
                    Auction Server
                  </span>
                  <p className="text-[8px] sm:text-[9px] text-gray-500 font-medium mt-0.5">
                    Online auction rooms and history.
                  </p>
                </div>
                <div className="shrink-0">
                  <ServerSwitcher
                    servers={AUCTION_SERVERS}
                    value={selectedServer}
                  />
                </div>
              </div>
            )}
            {/* Flat Tab Bar Navigation: Create / Join / History */}
            <div className="flex flex-col-reverse border-b border-white/5 mb-5 sm:mb-8 gap-2 sm:gap-3">
              <div className="flex justify-between overflow-x-auto no-scrollbar sm:justify-start">
                <button
                  type="button"
                  onClick={() => setActiveTab("new")}
                  className={`pb-3 px-2 sm:pb-3.5 sm:px-5 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all duration-200 border-b-2 relative shrink-0 ${
                    activeTab === "new"
                      ? "border-emerald-300 text-emerald-200"
                      : "border-transparent text-gray-400 hover:text-gray-300"
                  }`}
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("join")}
                  className={`pb-3 px-2 sm:pb-3.5 sm:px-5 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all duration-200 border-b-2 relative shrink-0 flex items-center gap-1.5 ${
                    activeTab === "join"
                      ? "border-emerald-300 text-emerald-200"
                      : "border-transparent text-gray-400 hover:text-gray-300"
                  }`}
                >
                  <span>Join</span>
                  {publicRooms && (
                    <span
                      aria-label={`${publicRooms.length} available public rooms`}
                      className="rounded-full border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[9px] tabular-nums text-slate-300"
                    >
                      {publicRooms.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("history")}
                  className={`pb-3 px-2 sm:pb-3.5 sm:px-5 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all duration-200 border-b-2 relative shrink-0 ${
                    activeTab === "history"
                      ? "border-emerald-300 text-emerald-200"
                      : "border-transparent text-gray-400 hover:text-gray-300"
                  }`}
                >
                  History
                </button>
                <Link
                  to="/stats"
                  aria-label="Auction Stats"
                  className="flex items-center shrink-0 border-b-2 border-transparent px-2 pb-3 text-[11px] font-black uppercase tracking-wider text-gray-400 transition-colors hover:text-white sm:px-5 sm:pb-3.5 sm:text-xs"
                >
                  Stats
                </Link>
              </div>

              {/* User Profile and Logout */}
              <div className="flex min-w-0 max-w-full items-center justify-between gap-2 pb-2.5 px-3 sm:gap-3 sm:pb-3 sm:px-0 border-b border-white/5">
                <div className="flex items-center gap-2 min-w-0">
                  {user.photoURL && (
                    <img
                      src={user.photoURL}
                      alt={user.displayName}
                      className="w-6 h-6 shrink-0 rounded-full border border-white/20"
                    />
                  )}
                  <span title={user.displayName} className="min-w-0 max-w-36 truncate text-[10px] font-black uppercase tracking-widest text-gray-300">
                    {user.displayName}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    to="/profile"
                    className="shrink-0 px-2.5 py-1 bg-white/5 hover:bg-emerald-500/20 border border-white/10 hover:border-emerald-500/30 rounded-lg text-[9px] font-black text-emerald-300 uppercase tracking-widest transition-all"
                  >
                    Profile
                  </Link>
                  <button
                    onClick={logout}
                    className="shrink-0 px-2.5 py-1 bg-white/5 hover:bg-red-500/20 border border-white/10 hover:border-red-500/30 rounded-lg text-[9px] font-black text-gray-400 hover:text-red-400 uppercase tracking-widest transition-all cursor-pointer"
                  >
                    Logout
                  </button>
                </div>
              </div>
            </div>

            {/* ─── CREATE TAB ─── */}
            {activeTab === "new" && (
              <form
                key="create-tab"
                onSubmit={playSolo ? handleStartSoloAuction : handleFormSubmit}
                className="space-y-3.5 sm:space-y-4"
              >
                {/* 0. League Switcher: Immediate visibility for IPL vs The Hundred (and future leagues) */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/[0.02] border border-white/5">
                  {LEAGUE_CONFIG.map((lg) => {
                    const isActive = activeLeague === lg.id;
                    return (
                      <button
                        key={lg.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => handleSelectLeague(lg.id)}
                        className={`relative flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-left transition-all cursor-pointer border ${
                          isActive
                            ? "bg-emerald-300/10 border-emerald-300/50 text-emerald-200"
                            : "border-transparent text-gray-400 hover:bg-white/[0.05] hover:text-white"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider leading-tight truncate">
                            {lg.label}
                          </div>
                          <div className={`text-[8px] font-bold uppercase tracking-tight ${isActive ? "text-slate-300" : "text-gray-500"}`}>
                            {lg.sublabel}
                          </div>
                        </div>
                        {lg.badge && (
                          <span
                            className={`text-[7.5px] font-pixel uppercase tracking-widest px-1.5 py-0.5 rounded-full shrink-0 border ${
                              isActive
                                ? "bg-emerald-500/20 text-emerald-300 border-emerald-400/40"
                                : "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                            }`}
                          >
                            {lg.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 1. Franchise Selector: 2 Rows of 5 (IPL) or 2 Rows of 4 (The Hundred) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 ml-0.5">
                    <h2 className="text-[10px] sm:text-[11px] font-black uppercase text-gray-400 tracking-wider">
                      Select Franchise
                    </h2>
                    <span className="text-[9px] font-mono text-gray-500 uppercase">
                      {findTeamById(selectedTeam)?.name || selectedTeam}
                    </span>
                  </div>

                  <div className={`grid ${displayedTeams.length === 8 ? "grid-cols-4" : "grid-cols-5"} gap-1.5 sm:gap-2`}>
                    {displayedTeams.map((t) => {
                      const isSelected = selectedTeam === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTeam(t.id)}
                          aria-pressed={isSelected}
                          aria-label={`Select ${t.name}`}
                          className={`relative group/team flex flex-col items-center justify-center py-1.5 px-1 sm:py-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
                            isSelected
                              ? "bg-emerald-300/10 border border-emerald-300/70 text-emerald-200"
                              : "bg-white/[0.02] border border-white/5 hover:bg-white/[0.06] hover:border-white/10"
                          }`}
                        >
                          {isSelected && (
                            <div className="absolute top-1 right-1 text-white z-10">
                              <Check size={9} strokeWidth={3} />
                            </div>
                          )}
                          <div
                            className={`w-8 h-8 sm:w-10 sm:h-10 p-0.5 flex items-center justify-center mb-1 transition-transform ${
                              isSelected ? "scale-105" : "group-hover/team:scale-105"
                            }`}
                          >
                            <img
                              src={t.logo}
                              alt={`${t.name} Logo`}
                              className="w-full h-full object-contain"
                            />
                          </div>
                          <span
                            className={`text-[10px] sm:text-[11px] font-bold uppercase tracking-wide truncate w-full text-center ${
                              isSelected ? "text-white" : "text-gray-400"
                            }`}
                          >
                            {t.id}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Auction Modes: Balanced 3-Column Grid (2 Rows on Desktop) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 ml-0.5">
                    <h2 className="text-[10px] sm:text-[11px] font-black uppercase text-gray-400 tracking-wider">
                      Auction Mode
                    </h2>
                    {auctionType === "mega2025" && MEGA2025_TEAM_CONFIG[selectedTeam] && (
                      <span className="text-[8.5px] sm:text-[9px] font-mono text-emerald-400 font-bold truncate">
                        {selectedTeam}: ₹{MEGA2025_TEAM_CONFIG[selectedTeam].purseLeft} Cr Left • {MEGA2025_TEAM_CONFIG[selectedTeam].retained.length} Retained
                      </span>
                    )}
                    {auctionType === "mini" && (
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[8.5px] sm:text-[9px] font-mono text-emerald-400 font-bold truncate">
                          {selectedTeam}: ₹{formatCrores(miniTeamState.remainingPurse)} Cr Left • {miniTeamState.retainedSquad.length} Retained
                        </span>
                        {playSolo && (
                          <button
                            type="button"
                            onClick={() => setShowPreTradeModal(true)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[9px] font-black uppercase tracking-wider shrink-0 cursor-pointer transition-colors"
                          >
                            <ArrowLeftRight size={10} /> Trade
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {(displayedModes.length === 1
                      ? [{ key: "single", label: null, modes: displayedModes }]
                      : [
                          { key: "full", label: "Full Squads", modes: ["mini", "mega2025", "vintage", "mega"].map((id) => displayedModes.find((m) => m.id === id)).filter(Boolean) },
                          { key: "quick", label: "Quick & Retro", modes: displayedModes.filter((m) => m.group === "quick") },
                        ]
                    ).map(({ key, label, modes }) => (
                      <div key={key}>
                        {label && (
                          <div className="text-[8.5px] sm:text-[9px] font-bold uppercase tracking-wider text-gray-500 mb-1 ml-0.5">
                            {label}
                          </div>
                        )}
                        <div className={`grid ${displayedModes.length === 1 ? "grid-cols-1" : modes.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-3"} gap-1.5 sm:gap-2`}>
                          {modes.map((m) => {
                            const isSelected = auctionType === m.id;
                            const IconComponent = m.icon;

                            return (
                              <button
                                key={m.id}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => handleSelectMode(m.id)}
                                className={`relative overflow-hidden group/mode rounded-xl p-2 sm:p-2.5 transition-all duration-200 text-left cursor-pointer active:scale-[0.98] ${
                                  isSelected
                                    ? "bg-emerald-300/10 border border-emerald-300/70 text-emerald-200"
                                    : "bg-white/[0.02] border border-white/5 hover:bg-white/[0.06] hover:border-white/10"
                                }`}
                              >
                                {isSelected && (
                                  <div className="absolute top-1.5 right-1.5 text-white z-10">
                                    <Check size={9} strokeWidth={3} />
                                  </div>
                                )}

                                <div className="flex items-center gap-1.5 mb-1">
                                  <div
                                    className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                                      isSelected
                                        ? "bg-white/15 text-white"
                                        : "bg-white/5 text-gray-400 group-hover/mode:text-white"
                                    }`}
                                  >
                                    <IconComponent
                                      size={11}
                                      fill={m.id === "sprint5" && isSelected ? "currentColor" : "none"}
                                    />
                                  </div>
                                  <span
                                    className={`text-[11px] sm:text-xs font-bold truncate ${
                                      isSelected ? "text-white" : "text-gray-300"
                                    }`}
                                  >
                                    {m.title}
                                  </span>
                                </div>

                                <div className="flex items-center justify-between text-[10px] font-medium text-slate-400">
                                  <span>{m.format}</span>
                                  <span className={isSelected ? "text-slate-200" : "text-gray-500"}>
                                    {m.budget}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 3. Room Settings: Compact 2-Column Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5">
                  {/* Solo vs AI Bots */}
                  <div className="p-2.5 sm:p-3 bg-white/[0.02] border border-white/5 rounded-xl flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <h3 className="text-[10px] font-black uppercase text-white tracking-wider flex items-center gap-1.5">
                        <Bot size={13} className="text-slate-400" />
                        Solo vs AI Bots
                      </h3>
                      <p className="text-[8px] sm:text-[8.5px] text-gray-400 truncate">
                        {playSolo ? "Runs 100% on device • No room code" : `Play vs ${Math.max(1, displayedTeams.length - 1)} AI franchises offline`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPlaySolo(!playSolo)}
                      aria-label="Toggle solo vs AI bots"
                      className={`w-9 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer shrink-0 ${
                        playSolo ? "bg-emerald-400 justify-end" : "bg-white/10 justify-start"
                      }`}
                    >
                      <div className="w-3.5 h-3.5 rounded-full bg-slate-900 shadow-md" />
                    </button>
                  </div>

                  {isModernAuctionType(auctionType) && (
                    <RatingModePicker value={ratingMode} onChange={setRatingMode} />
                  )}

                  {/* Public Lobby or Local Offline Mode */}
                  {!playSolo ? (
                    <div className="p-2.5 sm:p-3 bg-white/[0.02] border border-white/5 rounded-xl flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <h3 className="text-[10px] font-black uppercase text-white tracking-wider flex items-center gap-1.5">
                          <Globe size={13} className="text-slate-400" />
                          Public Room
                        </h3>
                        <p className="text-[8px] sm:text-[8.5px] text-gray-400">
                          {isPublicRoom ? "Open the Join tab to browse public rooms." : "Private room (invite code only)"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsPublicRoom(!isPublicRoom)}
                        aria-label="Toggle public lobby"
                        className={`w-9 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer shrink-0 ${
                          isPublicRoom ? "bg-emerald-400 justify-end" : "bg-white/10 justify-start"
                        }`}
                      >
                        <div className="w-3.5 h-3.5 rounded-full bg-slate-900 shadow-md" />
                      </button>
                    </div>
                  ) : (
                    <div className="p-2.5 sm:p-3 bg-emerald-500/[0.04] border border-emerald-500/20 rounded-xl flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <h3 className="text-[10px] font-black uppercase text-emerald-400 tracking-wider flex items-center gap-1.5">
                          <Zap size={13} />
                          Local Solo
                        </h3>
                        <p className="text-[8px] sm:text-[8.5px] text-gray-400 truncate">
                          Fast-forward & pause • Zero server load
                        </p>
                      </div>
                      <span className="font-pixel text-[7.5px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 shrink-0">
                        Offline
                      </span>
                    </div>
                  )}
                </div>

                {/* 4. Action Button */}
                <div className="grid gap-2 pt-0.5 sm:grid-cols-2 sm:pt-1">
                  <button
                    type="submit"
                    disabled={isSubmitting || (cooldownRemaining > 0 && !playSolo)}
                    className="w-full h-11 relative overflow-hidden group/submit rounded-xl bg-emerald-200 hover:bg-emerald-100 text-emerald-950 disabled:opacity-50 cursor-pointer transition-all active:scale-[0.98]"
                  >
                    <div className="relative flex items-center justify-center gap-2 font-black uppercase tracking-[0.16em] sm:tracking-[0.2em] text-[10px] sm:text-xs">
                      {isSubmitting ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : cooldownRemaining > 0 && !playSolo ? (
                        <span>Wait {cooldownRemaining}s to Create</span>
                      ) : (
                        <>
                          <span>{playSolo ? "Start Solo Auction" : isPublicRoom ? "Create Public Room" : "Create Private Room"}</span>
                          <ChevronRight
                            size={15}
                            className="group-hover/submit:translate-x-1 transition-transform"
                          />
                        </>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      browseRequested.current = true;
                      setActiveTab("join");
                    }}
                    className="h-11 rounded-xl border border-white/15 bg-white/5 text-[11px] font-black uppercase tracking-wider text-white transition-colors hover:bg-white/10 disabled:opacity-50 sm:h-11 sm:text-xs lg:order-first"
                  >
                    Browse Public Rooms
                  </button>
                </div>

                {/* Solo mini games */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 ml-0.5">
                    <h2 className="text-[10px] sm:text-[11px] font-black uppercase text-gray-400 tracking-wider">
                      Mini Games
                    </h2>
                    <Link
                      to="/mini-games"
                      className="text-[9px] font-bold uppercase tracking-wider text-slate-400 hover:text-white transition-colors"
                    >
                      All Games →
                    </Link>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                    {[
                      { to: "/mini-games/cricket-grid", title: "Cricket Grid", meta: "3×3 Puzzle", tag: "Unlimited" },
                      { to: "/mini-games/higher-or-lower", title: "Higher or Lower", meta: "IPL Stats", tag: "Unlimited" },
                      { to: "/mini-games/career-path", title: "Career Path", meta: "Franchise Path", tag: "Unlimited" },
                      { to: "/mini-games/odd-one-out", title: "Odd One Out", meta: "4-Player Pick", tag: "Unlimited" },
                    ].map((g) => (
                      <Link
                        key={g.to}
                        to={g.to}
                        className="relative overflow-hidden group/mode rounded-xl p-2 sm:p-2.5 transition-all duration-200 text-left bg-white/[0.02] border border-white/5 hover:bg-white/[0.06] hover:border-white/15 active:scale-[0.98] touch-manipulation"
                      >
                        <div className="flex items-center justify-between gap-1.5 mb-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[11px] sm:text-xs font-bold text-gray-200 group-hover/mode:text-white truncate">
                              {g.title}
                            </span>
                            <span className="text-[6.5px] font-pixel uppercase tracking-widest px-1.5 py-0.5 rounded-full shrink-0 border bg-emerald-500/10 text-emerald-300 border-emerald-500/25">
                              NEW
                            </span>
                          </div>
                          <ArrowRight size={11} className="text-gray-500 group-hover/mode:text-white shrink-0" />
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-medium text-slate-400">
                          <span>{g.meta}</span>
                          <span className="text-gray-500">{g.tag}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              </form>
            )}

            {/* ─── JOIN TAB ─── */}
            {activeTab === "join" && (
              <div key="join-tab" className="join-tab-panel space-y-4 sm:space-y-6">
                <form
                  onSubmit={handleFormSubmit}
                  className="space-y-3 sm:space-y-4"
                >
                  <div className="relative group">
                    <div className="flex items-center justify-between mb-1.5 sm:mb-2 ml-1">
                      <label ref={roomCodeLabel} tabIndex={-1} htmlFor="join-room-code" className="block scroll-mt-20 text-[11px] sm:text-xs font-black text-gray-400 uppercase tracking-[0.18em] sm:tracking-[0.2em]">
                        Room Code
                      </label>
                      <span className="text-[8px] font-mono text-gray-500 uppercase">
                        Cloud Room
                      </span>
                    </div>
                    <input
                      type="text"
                      id="join-room-code"
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value)}
                      className="w-full bg-[#111] border border-white/10 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3.5 focus:outline-none focus:border-white/30 transition-all text-white font-black uppercase tracking-[0.25em] sm:tracking-[0.4em] text-center text-sm sm:text-base placeholder:tracking-normal placeholder:text-[10px] sm:placeholder:text-xs placeholder:text-gray-500"
                      placeholder="e.g. AB12CD"
                    />
                  </div>

                  {roomCode.trim() ? (
                    <div className="p-2 sm:p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 flex flex-wrap items-center justify-between gap-1.5 text-[8.5px] sm:text-[10px] font-mono text-blue-400">
                      <div className="flex items-center gap-1.5 font-bold min-w-0">
                        <Globe size={12} className="shrink-0" />
                        <span className="truncate">Cloud Room Format</span>
                      </div>
                      <span className="text-gray-400 font-bold uppercase shrink-0 text-[7.5px] sm:text-[9px]">
                        Auction Server
                      </span>
                    </div>
                  ) : null}

                  <button
                    type="submit"
                    disabled={isSubmitting || !roomCode.trim()}
                    className="w-full h-10 sm:h-12 relative overflow-hidden group/submit rounded-xl bg-emerald-200 hover:bg-emerald-100 text-emerald-950 disabled:opacity-50 cursor-pointer"
                  >
                    <div className="relative flex items-center justify-center gap-2 sm:gap-3 font-black uppercase tracking-[0.16em] sm:tracking-[0.2em] text-[10px] sm:text-xs">
                      {isSubmitting ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : (
                        <>
                          <span>Join by Code</span>
                          <ChevronRight
                            size={16}
                            className="group-hover/submit:translate-x-1 transition-transform"
                          />
                        </>
                      )}
                    </div>
                  </button>
                </form>
                <section className="space-y-3 border-t border-white/10 pt-4">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-pixel text-xs uppercase tracking-wider text-white">Public Rooms</h2>
                    <button type="button" disabled={publicRoomsLoading}
                      onClick={() => loadPublicRooms(true)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-300 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50">
                      <RefreshCw size={12} />
                      Refresh
                    </button>
                  </div>
                  <details className="group rounded-xl border border-white/10 bg-white/[0.02]"
                    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
                    onKeyDown={e => {
                      if (e.key === "Escape") {
                        e.currentTarget.open = false;
                        e.currentTarget.querySelector("summary").focus();
                      }
                    }}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 py-3 text-[11px] font-black uppercase tracking-wider text-white hover:bg-white/5 [&::-webkit-details-marker]:hidden">
                      <span><span className="sr-only">Filter public rooms by mode. </span>{AUCTION_MODE_CONFIG.find(mode => mode.id === publicRoomMode)?.title || "All auction modes"}</span>
                      <ChevronDown size={14} className="text-slate-400 transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="grid grid-cols-2 gap-1.5 border-t border-white/5 p-2 sm:grid-cols-3">
                      {[{ id: "", title: "All auction modes", icon: Globe }, ...AUCTION_MODE_CONFIG].map(({ id, title, icon: Icon }) => (
                        <button key={id} type="button" aria-pressed={publicRoomMode === id}
                          onClick={e => {
                            setPublicRoomMode(id);
                            const dropdown = e.currentTarget.closest("details");
                            dropdown.open = false;
                            dropdown.querySelector("summary").focus();
                          }}
                          className="flex items-center gap-1.5 rounded-lg border border-white/5 px-2 py-2.5 text-left text-[10px] font-bold text-slate-400 hover:bg-white/5 aria-pressed:border-white/20 aria-pressed:bg-white/10 aria-pressed:text-white">
                          <Icon size={13} className="shrink-0" />{title}
                        </button>
                      ))}
                    </div>
                  </details>
                  {visiblePublicRooms.length ? (
                    <ul className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2 sm:gap-2.5">
                      {visiblePublicRooms.map(room => {
                        const mode = AUCTION_MODE_CONFIG.find(item => item.id === room.type);
                        const ModeIcon = mode?.icon || Globe;
                        return (
                        <li key={room.id} className="flex items-center justify-between gap-2.5 rounded-xl border border-white/5 bg-white/[0.02] p-2.5 transition-colors hover:border-white/10 hover:bg-white/5 sm:p-3">
                          <div className="min-w-0">
                            <h3 className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-white">
                              <ModeIcon size={13} className="shrink-0 text-slate-400" />
                              {mode?.title || room.type}
                            </h3>
                            <p className="mt-0.5 truncate text-[10px] text-gray-400">
                              {room.hostName} · {room.playerCount}/{room.maxPlayers} joined
                            </p>
                          </div>
                          <button type="button" disabled={isSubmitting}
                            onClick={e => handleFormSubmit(e, room.id)}
                            className="shrink-0 rounded-full bg-white px-3.5 py-2 text-[10px] font-black uppercase tracking-wider text-black shadow-[0_10px_30px_rgba(255,255,255,0.08)] transition-colors hover:bg-slate-200 disabled:opacity-50">
                            Join
                          </button>
                        </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p role="status" className="text-sm text-gray-400">
                      {publicRoomsLoading ? "Loading public rooms…" : "No public rooms available for this selection."}
                    </p>
                  )}
                </section>
              </div>
            )}

            {/* ─── HISTORY TAB ─── */}
            {activeTab === "history" && (
              <div key="history-tab" className="space-y-3 sm:space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[9px] sm:text-[10px] font-black text-gray-500 uppercase tracking-widest">
                    Auction History
                  </span>
                  <button
                    type="button"
                    onClick={fetchHistory}
                    disabled={historyLoading}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[8px] sm:text-[9px] font-black uppercase tracking-widest text-gray-300 hover:text-white hover:bg-white/10 transition-all disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw
                      size={10}
                      className={historyLoading ? "animate-spin" : ""}
                    />
                    Refresh
                  </button>
                </div>
                {historyData.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setHistoryFilter("all")}
                      className={`px-2.5 py-1 rounded-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                        historyFilter === "all"
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-white/5 text-gray-400 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      All ({historyData.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryFilter(historyFilter === "cloud" ? "all" : "cloud")}
                      className={`px-2.5 py-1 rounded-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                        historyFilter === "cloud"
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-white/5 text-gray-400 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      <Cloud size={11} />
                      Cloud ({cloudSessionsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryFilter(historyFilter === "local" ? "all" : "local")}
                      className={`px-2.5 py-1 rounded-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                        historyFilter === "local"
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-white/5 text-gray-400 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      <Wifi size={11} className="rotate-90" />
                      Local ({localSessionsCount})
                    </button>

                    {availableServers.map((serverKey) => {
                      const count = historyData.filter(
                        (s) => !isSessionLocal(s) && normalizeServer(s.server) === serverKey,
                      ).length;
                      if (count === 0) return null;
                      return (
                        <button
                          key={serverKey}
                          type="button"
                          onClick={() => setHistoryFilter(historyFilter === serverKey ? "cloud" : serverKey)}
                          className={`px-2 py-1 rounded-md text-[8px] sm:text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                            historyFilter === serverKey
                              ? "bg-indigo-600 text-white shadow-sm"
                              : "bg-white/[0.03] text-gray-400 hover:text-white hover:bg-white/10 border border-white/5"
                          }`}
                        >
                          {getServerMeta(serverKey).label} ({count})
                        </button>
                      );
                    })}
                  </div>
                )}
                {historyError && filteredHistory.length > 0 && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/20">
                    <span className="text-[9px] font-bold text-red-400">
                      {historyError}
                    </span>
                    <button
                      type="button"
                      onClick={fetchHistory}
                      className="text-[8px] font-black uppercase tracking-widest text-red-300 hover:text-white cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {historyLoading ? (
                  <div className="flex flex-col items-center justify-center py-10 sm:py-16">
                    <Loader2
                      size={26}
                      className="text-blue-500 animate-spin mb-3 sm:mb-4 sm:w-8 sm:h-8"
                    />
                    <p className="text-[9px] sm:text-[10px] font-black text-gray-400 uppercase tracking-widest mt-2 sm:mt-4">
                      Syncing Database...
                    </p>
                  </div>
                ) : historyError && filteredHistory.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 sm:py-16 text-center">
                    <div className="w-12 h-12 sm:w-16 sm:h-16 bg-red-500/10 border border-red-500/20 rounded-xl sm:rounded-2xl flex items-center justify-center mb-3 sm:mb-4">
                      <RefreshCw
                        size={22}
                        className="text-red-400 sm:w-7 sm:h-7"
                      />
                    </div>
                    <h2 className="text-xs sm:text-sm font-black text-red-400 uppercase tracking-widest mb-1">
                      History Unavailable
                    </h2>
                    <p className="text-[9px] sm:text-[10px] text-gray-400 font-bold uppercase tracking-widest mb-4">
                      {historyError}
                    </p>
                    <button
                      type="button"
                      onClick={fetchHistory}
                      className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-[9px] font-black uppercase tracking-widest text-white hover:bg-white/10 transition-all cursor-pointer"
                    >
                      Try Again
                    </button>
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 sm:py-16 text-center">
                    <div className="w-12 h-12 sm:w-16 sm:h-16 bg-white/5 border border-dashed border-white/10 rounded-xl sm:rounded-2xl flex items-center justify-center mb-3 sm:mb-4">
                      <History
                        size={22}
                        className="text-gray-400 sm:w-7 sm:h-7"
                      />
                    </div>
                    <h2 className="text-xs sm:text-sm font-black text-gray-400 uppercase tracking-widest mb-1">
                      {historyData.length > 0 ? "No Matching Auctions" : "No Auctions Yet"}
                    </h2>
                    <p className="text-[9px] sm:text-[10px] text-gray-400 font-bold uppercase tracking-widest mb-3">
                      {historyData.length > 0
                        ? "No auctions found for this filter tab."
                        : "Create or join a room to start bidding!"}
                    </p>
                    {historyData.length > 0 && historyFilter !== "all" && (
                      <button
                        type="button"
                        onClick={() => setHistoryFilter("all")}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-black text-[9px] uppercase tracking-wider transition-all cursor-pointer shadow-md"
                      >
                        Show All Auctions ({historyData.length})
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Session List */}
                    <div className="space-y-2 sm:space-y-3 max-h-[330px] sm:max-h-[400px] overflow-y-auto custom-scrollbar pr-0.5 sm:pr-1">
                      {filteredHistory.map((session) => {
                        const teamMeta = findTeamById(session.teamId);
                        const isExpanded = expandedSession === session.id;
                        const isCompleted = session.status === "completed";
                        const isActive = session.status === "active";
                        const overseasCount = countOverseas(
                          session.squad,
                          ALL_PLAYERS,
                        );

                        return (
                          <div key={session.id} className="space-y-1">
                            {/* Outer row: div acts as the expand toggle — avoids nested <button> HTML violation */}
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() =>
                                setExpandedSession(
                                  isExpanded ? null : session.id,
                                )
                              }
                              onKeyDown={(e) =>
                                (e.key === "Enter" || e.key === " ") &&
                                setExpandedSession(
                                  isExpanded ? null : session.id,
                                )
                              }
                              className={`w-full text-left p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border transition-all flex items-center justify-between group cursor-pointer ${
                                isExpanded
                                  ? "bg-white/10 border-white/20 shadow-lg"
                                  : "bg-white/[0.03] border-white/5 hover:bg-white/5"
                              }`}
                            >
                              <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                                <div className="w-8 h-8 sm:w-12 sm:h-12 rounded-lg sm:rounded-2xl bg-white/5 border border-white/10 p-1 sm:p-1.5 flex items-center justify-center shrink-0">
                                  <img
                                    src={teamMeta?.logo}
                                    alt={`${teamMeta?.name || "Team"} Logo`}
                                    className="w-full h-full object-contain"
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <h3 className="text-[11px] sm:text-sm font-black uppercase tracking-tight truncate">
                                    {teamMeta?.name || session.teamName}
                                  </h3>
                                  <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 mt-0.5">
                                    <span className="text-[7px] sm:text-[8px] font-bold text-gray-400 uppercase tracking-wider shrink-0">
                                      Room: {session.roomId}
                                    </span>
                                    <span className="text-[7px] sm:text-[8px] font-black uppercase px-1.5 py-0.5 rounded shrink-0 bg-blue-500/10 text-blue-400 border border-blue-500/20">
                                      {getServerMeta(session.server).label}
                                    </span>
                                    <span className="text-[7px] sm:text-[8px] font-black uppercase px-1.5 py-0.5 rounded shrink-0 bg-gray-500/10 text-gray-400">
                                      {session.mode}
                                    </span>
                                    <span
                                      className={`text-[7px] font-black uppercase px-1.5 py-0.5 rounded shrink-0 ${
                                        session.status === "completed"
                                          ? "bg-green-500/10 text-green-500"
                                          : session.status === "active"
                                            ? "bg-emerald-500/10 text-emerald-400"
                                            : session.status === "paused"
                                              ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                              : "bg-gray-500/10 text-gray-400"
                                      }`}
                                    >
                                      {session.status}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 sm:gap-4 shrink-0 ml-1.5 sm:ml-2">
                                <div className="text-right">
                                  <span className="text-[9px] sm:text-xs font-black italic text-yellow-500 block">
                                    {session.spent === null
                                      ? "—"
                                      : formatPurse(session.spent, session.mode, 1)}
                                  </span>
                                  <span className="block text-[7px] sm:text-[8px] font-bold text-gray-400">
                                    {session.squad.length} players
                                  </span>
                                </div>
                                <ChevronDown
                                  size={12}
                                  className={`text-gray-400 transition-transform duration-300 sm:w-3.5 sm:h-3.5 ${isExpanded ? "rotate-180" : ""}`}
                                />
                              </div>
                            </div>

                            {/* Expanded Squad */}
                            {isExpanded && (
                              <div className="overflow-hidden">
                                <div className="bg-[#111] border border-white/5 rounded-xl sm:rounded-2xl p-2.5 sm:p-4 space-y-2 sm:space-y-3 mt-1">
                                  {isCompleted ? (
                                    <>
                                      {/* Quick Stats */}
                                      <div className="flex flex-wrap items-center justify-between gap-1 sm:gap-3 text-[7px] sm:text-[9px] font-black uppercase tracking-tight px-1.5 py-1 bg-white/[0.02] rounded-lg sm:rounded-xl border border-white/5">
                                        <span className="text-gray-400">
                                          Budget Left:{" "}
                                          <span className="text-green-400">
                                            {session.budgetRemaining == null
                                              ? "—"
                                              : formatPurse(session.budgetRemaining, session.mode)}
                                          </span>
                                        </span>
                                        <span className="text-gray-400">
                                          Overseas:{" "}
                                          <span className="text-purple-400">
                                            {overseasCount}/{session.overseasLimit}
                                          </span>
                                        </span>
                                        <span className="text-gray-400">
                                          Squad:{" "}
                                          <span className="text-white">
                                            {session.squad.length}/{session.squadLimit}
                                          </span>
                                        </span>
                                      </div>

                                      {/* Players by Role */}
                                      {[
                                        "Batsman",
                                        "Wicket-Keeper",
                                        "All-Rounder",
                                        "Bowler",
                                      ].map((role) => {
                                        const rolePlayers = session.squad.filter(
                                          (p) => p?.role === role,
                                        );
                                        if (rolePlayers.length === 0) return null;

                                        return (
                                          <div key={role}>
                                            <div className="flex items-center gap-2 px-1 mb-1">
                                              <span className="text-[7px] sm:text-[8px] font-black text-blue-500 uppercase tracking-widest">
                                                {role}s
                                              </span>
                                              <div className="flex-1 h-px bg-white/5" />
                                              <span className="text-[8px] font-black text-gray-400">
                                                {rolePlayers.length}
                                              </span>
                                            </div>
                                            <div className="space-y-1">
                                              {rolePlayers.map((p, idx) => (
                                                <div
                                                  key={idx}
                                                  className="flex items-center justify-between bg-white/[0.03] hover:bg-white/5 transition-all p-1.5 sm:p-2.5 rounded-lg sm:rounded-xl"
                                                >
                                                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 pr-2">
                                                    <img
                                                      src={p?.image || getPlayerAvatar(p?.name)}
                                                      alt={p?.name}
                                                      className="w-5 h-5 sm:w-7 sm:h-7 object-contain rounded-md bg-white/5 shrink-0"
                                                      onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = getPlayerAvatar(p?.name); }}
                                                    />
                                                    <div className="min-w-0 flex-1">
                                                      <h4 className="text-[9px] sm:text-[11px] font-black leading-tight truncate">
                                                        {p?.name}
                                                      </h4>
                                                      <div className="flex items-center gap-1.5">
                                                        <span className="text-[7px] font-bold text-gray-400 uppercase">
                                                          {p?.type}
                                                        </span>
                                                        {isOverseasPlayer(p) && (
                                                          <Plane
                                                            size={9}
                                                            className="text-purple-400 shrink-0"
                                                          />
                                                        )}
                                                      </div>
                                                    </div>
                                                  </div>
                                                  <span className="text-[8px] sm:text-[10px] font-black italic text-yellow-500 shrink-0">
                                                    {p?.bid == null
                                                      ? "—"
                                                      : formatPurse(p.bid, session.mode)}
                                                  </span>
                                                </div>
                                              ))}
                                            </div>
                                          </div>
                                        );
                                      })}

                                      {session.squad.length === 0 && (
                                        <p className="text-center text-[9px] sm:text-[10px] text-gray-400 font-bold py-3 sm:py-4 uppercase">
                                          No players acquired in this session
                                        </p>
                                      )}

                                      <Link
                                        to={withServerParam(
                                          `/summary/${session.roomId}`,
                                          session.server,
                                        )}
                                        className="w-full mt-1.5 sm:mt-2 py-2 sm:py-3 bg-blue-600/10 border border-blue-500/20 rounded-xl text-blue-500 text-[8px] sm:text-[10px] font-black uppercase tracking-widest hover:bg-blue-600/20 transition-all cursor-pointer flex items-center justify-center gap-2"
                                      >
                                        <Trophy size={12} /> View Full Summary
                                      </Link>
                                    </>
                                  ) : isActive ? (
                                    <>
                                      {/* Live auction info */}
                                      <div className="flex items-start gap-2.5 px-2.5 py-2.5 bg-yellow-500/[0.06] border border-yellow-500/15 rounded-xl">
                                        <div className="min-w-0">
                                          <p className="text-[8px] sm:text-[9px] font-black uppercase tracking-widest text-yellow-400">
                                            Auction In Progress
                                          </p>
                                          <p className="text-[8px] sm:text-[9px] text-gray-500 font-medium mt-0.5">
                                            {session.isLocal
                                              ? "Saved on this device — resume right where you left off."
                                              : "Bidding is live right now — jump back in to keep building your squad."}
                                          </p>
                                        </div>
                                      </div>

                                      <Link
                                        to={withServerParam(
                                          session.isLocal
                                            ? `/auction/${session.roomId}`
                                            : `/lobby/${session.roomId}`,
                                          session.server,
                                        )}
                                        className="w-full mt-1.5 sm:mt-2 py-2 sm:py-3 bg-white/5 border border-white/10 rounded-xl text-slate-200 text-[8px] sm:text-[10px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white transition-all cursor-pointer flex items-center justify-center gap-2"
                                      >
                                        <Zap size={12} /> Resume Auction
                                      </Link>
                                    </>
                                  ) : (
                                    <>
                                      {/* Waiting room info */}
                                      <div className="flex items-start gap-2.5 px-2.5 py-2.5 bg-white/[0.02] border border-white/10 rounded-xl">
                                        <Clock
                                          size={14}
                                          className="text-gray-400 mt-0.5 shrink-0"
                                        />
                                        <div className="min-w-0">
                                          <p className="text-[8px] sm:text-[9px] font-black uppercase tracking-widest text-gray-300">
                                            Auction Not Started
                                          </p>
                                          <p className="text-[8px] sm:text-[9px] text-gray-500 font-medium mt-0.5">
                                            This room is still waiting in the lobby for the host to start bidding.
                                          </p>
                                        </div>
                                      </div>

                                      <Link
                                        to={withServerParam(
                                          session.isLocal
                                            ? `/auction/${session.roomId}`
                                            : `/lobby/${session.roomId}`,
                                          session.server,
                                        )}
                                        className="w-full mt-1.5 sm:mt-2 py-2 sm:py-3 bg-white/5 border border-white/10 rounded-xl text-slate-200 text-[8px] sm:text-[10px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white transition-all cursor-pointer flex items-center justify-center gap-2"
                                      >
                                        <Zap size={12} /> Resume / Join Auction
                                      </Link>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}


            {error && (
              <p className="mt-4 text-xs text-red-500 font-bold text-center">
                {error}
              </p>
            )}
          </div>
        </div>
      </PanelSurface>

      <TradeModal
        isOpen={showPreTradeModal}
        onClose={() => setShowPreTradeModal(false)}
        teams={effectivePreAuctionTeams}
        humanTeamId={selectedTeam}
        squadLimit={25}
        overseasLimit={8}
        initialBudget={130}
        auctionType="mini"
        title="Pre-Auction Trade Window (Mini)"
        onExecuteTrade={({ fromTeamId, toTeamId, validation }) => {
          setPreAuctionTeams(
            applyTradeToTeams(effectivePreAuctionTeams, {
              fromTeamId,
              toTeamId,
              offerPlayers: validation.offerPlayers,
              requestPlayers: validation.requestPlayers,
              fromNetCost: validation.fromNetCost,
              auctionType: "mini",
            }),
          );
        }}
      />

      <MiniGamesPromoSection />

      <CommunitySection />

      <Footer />
      </main>
    </div>
  );
};

export default LandingPage;
