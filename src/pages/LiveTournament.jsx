import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronRight, Crown, Eye, FastForward, Home, Loader2, Play, RotateCcw } from 'lucide-react';
import PageBackground from '../components/PageBackground';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { useAuth } from '../contexts/AuthContext';
import { openRoom } from '../lib/roomSocket';
import { oversText } from '../lib/matchEngine';
import { leagueGamesPerTeam, playoffFormat, stageLabel, standings } from '../lib/tournament';
import {
  FixturesTab, MatchCentre, Panel, ResultLine, SquadTab, StatsTab, TableTab, TeamBadge,
} from '../components/tournament/TournamentUI';

const TABS = [['round', 'Matches'], ['table', 'Table'], ['fixtures', 'Fixtures'], ['stats', 'Stats'], ['squad', 'My XI']];

function useClock(active) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [active]);
}

function liveScore(m) {
  const inn = m.innings[m.current];
  if (!inn) return m.status === 'toss' ? 'Toss' : '';
  return `${inn.runs}/${inn.wickets} (${oversText(inn.balls)})${inn.target ? ` · need ${Math.max(0, inn.target - inn.runs)}` : ''}`;
}

function RoundView({ t, room, uid, now, send, onWatch }) {
  useClock(Boolean(t.nextRoundAt));
  const isHost = room.hostId === uid;
  const live = Object.entries(t.matches);
  const roundFixtures = t.fixtures.filter((f) => f.round === t.round);
  const done = roundFixtures.filter((f) => f.result);
  const leagueRounds = Math.max(...t.fixtures.filter((f) => f.stage === 'league').map((f) => f.round));
  const nextIn = t.nextRoundAt ? Math.max(0, Math.ceil((t.nextRoundAt - now()) / 1000)) : null;
  const myTeamId = t.humanTeamId;
  const myFixture = roundFixtures.find((f) => f.homeId === myTeamId || f.awayId === myTeamId);

  return (
    <div className="space-y-4">
      {t.champion && (
        <Panel className="text-center space-y-2 border-amber-400/30 bg-amber-500/5">
          <Crown className="mx-auto text-amber-300" size={40} />
          <p className="text-2xl font-black">{t.teams[t.champion].name} are the champions!</p>
          {t.teams[t.champion].manager && <p className="text-sm text-slate-300">Managed by {t.teams[t.champion].manager}</p>}
        </Panel>
      )}
      {!t.champion && (
        <Panel className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-black">{t.round > leagueRounds ? 'Playoffs' : `Round ${t.round} of ${leagueRounds}`}</h2>
            {nextIn != null && <span className="text-sm text-slate-300">Next round in <b className="text-amber-300 tabular-nums">{nextIn}s</b></span>}
          </div>
          {!myFixture && !live.length && nextIn == null && <p className="text-sm text-slate-400">Waiting for the round to start…</p>}
          {myFixture && !myFixture.result && !live.some(([fid]) => fid === myFixture.id) && <p className="text-sm text-slate-400">Your match is about to start…</p>}
          {!myFixture && t.round && nextIn == null && <p className="text-sm text-slate-400">{myTeamId ? 'You sit this round out. Watch the others live.' : 'Pick a live match to watch.'}</p>}
          {isHost && (
            <div className="flex flex-wrap gap-2">
              {nextIn != null && <button onClick={() => send({ type: 't:next' })} className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-black text-black hover:bg-emerald-400"><Play size={13} /> Start next round now</button>}
              {live.length > 0 && <button onClick={() => window.confirm('Let the AI finish every match in this round right now?') && send({ type: 't:simRound' })} className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-white/10"><FastForward size={13} /> Sim all live matches (host)</button>}
            </div>
          )}
        </Panel>
      )}
      {live.length > 0 && (
        <Panel>
          <h3 className="mb-2 font-black text-sm">Live now</h3>
          <ul className="space-y-1.5">
            {live.map(([fid, m]) => (
              <li key={fid} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-xs">
                <span className="flex items-center gap-2">
                  <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-black">LIVE</span>
                  <TeamBadge team={t.teams[m.homeId]} /><span className="text-slate-500">v</span><TeamBadge team={t.teams[m.awayId]} />
                  <span className="text-slate-300 tabular-nums">{m.innings[m.current] && <TeamBadge team={t.teams[m.innings[m.current].battingId]} />} {liveScore(m)}</span>
                </span>
                <button onClick={() => onWatch(fid)} className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 font-bold hover:bg-white/20"><Eye size={12} /> {m.homeId === myTeamId || m.awayId === myTeamId ? 'Play' : 'Watch'}</button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {done.length > 0 && (
        <Panel>
          <h3 className="mb-2 font-black text-sm">This round</h3>
          <ul className="space-y-1.5">{done.map((f) => <ResultLine key={f.id} f={f} t={t} />)}</ul>
        </Panel>
      )}
    </div>
  );
}

export default function LiveTournament() {
  const { id } = useParams();
  useDocumentTitle(`Live Tournament #${id || ''} | CrickAuction`, 'Play the post-auction tournament live with friends.', true);
  const { user, loading } = useAuth();
  const [room, setRoom] = useState(null);
  const [error, setError] = useState('');
  const conn = useRef(null);

  const validId = /^[A-Z0-9]{1,12}$/.test(id || '');
  useEffect(() => {
    if (!user || !validId) return undefined;
    const c = openRoom(id, setRoom, (reason, terminal) => { if (terminal) setError(reason || 'Disconnected from the room.'); });
    conn.current = c;
    return () => c.close();
  }, [id, user, validId]);

  const send = (action) => {
    setError('');
    return (conn.current?.send(action) || Promise.reject(new Error('Not connected.'))).catch((e) => { setError(e.message); throw e; });
  };
  const now = () => (conn.current ? conn.current.now() : Date.now());
  return <LiveTournamentView id={id} room={room} user={user} loading={loading} error={error} send={send} now={now} validId={validId} />;
}

// Pure view of the room's tournament (connection handled by the page above).
export function LiveTournamentView({ id, room, user, loading, error, send, now, validId = true }) {
  const [tab, setTab] = useState('round');
  const [watching, setWatching] = useState(null);
  const [format, setFormat] = useState('full');

  const shell = (children) => (
    <div className="relative min-h-screen bg-transparent text-white font-sans overflow-x-clip">
      <PageBackground />
      <header className="sticky top-0 z-50 flex h-14 items-center justify-between border-b border-white/10 bg-[#0a0b0e]/95 px-4 sm:px-6">
        <nav className="flex items-center gap-2 text-xs font-medium">
          <Link to="/" className="flex items-center gap-1.5 text-gray-400 hover:text-white"><Home size={14} /> Home</Link>
          <ChevronRight size={14} className="text-gray-600" />
          <Link to={`/summary/${id}`} className="text-gray-400 hover:text-white">Summary</Link>
          <ChevronRight size={14} className="text-gray-600" />
          <span className="text-white">Live Tournament</span>
        </nav>
      </header>
      <div className="relative z-10 mx-auto w-full max-w-5xl space-y-4 px-3 py-5 sm:px-6">
        {error && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
        {children}
      </div>
    </div>
  );

  if (loading) return shell(<Loader2 className="mx-auto mt-20 animate-spin" />);
  if (!user) return shell(<Panel className="text-center">Sign in to join your friends' tournament.</Panel>);
  if (!validId) return shell(<Panel className="text-center">Live tournaments are for online rooms.</Panel>);
  if (!room) return shell(<div className="mt-20 text-center text-slate-400"><Loader2 className="mx-auto mb-3 animate-spin" />Connecting to the room…</div>);
  if (room.status !== 'completed') {
    return shell(<Panel className="text-center space-y-3"><p className="font-black">The auction isn't finished yet.</p><Link to={`/auction/${id}`} className="text-emerald-300 font-bold">Back to the auction</Link></Panel>);
  }

  const isHost = room.hostId === user.uid;
  const raw = room.tournament;
  if (!raw) {
    const n = room.roomTeams.length;
    const humans = room.roomTeams.filter((t) => !t.userId.startsWith('bot_')).length;
    const games = leagueGamesPerTeam(n, format);
    const finish = n >= 6 ? 'IPL playoffs for the top 4' : 'a final between the top 2';
    return shell(
      <Panel className="space-y-4 text-center">
        <h1 className="text-2xl font-black">Friends' T20 Tournament</h1>
        <p className="text-sm text-slate-300">{n} teams ({humans} human{humans === 1 ? '' : 's'}{n > humans ? `, ${n - humans} AI` : ''}). Rounds are played together, live.</p>
        <div className="mx-auto grid max-w-md grid-cols-2 gap-2">
          {[['full', 'Full IPL season', `${leagueGamesPerTeam(n, 'full')} games each`], ['quick', 'Quick season', `${leagueGamesPerTeam(n, 'quick')} games each`]].map(([k, title, sub]) => (
            <button key={k} disabled={!isHost} onClick={() => setFormat(k)} className={`rounded-xl border p-3 text-left ${format === k ? 'border-emerald-400/60 bg-emerald-500/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'} disabled:cursor-default`}>
              <span className="block font-black text-sm">{title}</span><span className="text-xs text-slate-400">{sub}</span>
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-300">{games} league games each, then {finish}.</p>
        <div className="flex flex-wrap justify-center gap-1.5">{room.roomTeams.map((t) => <span key={t.teamId} className="rounded bg-white/10 px-2 py-0.5 text-xs font-bold">{t.teamId}{t.userId.startsWith('bot_') ? ' (AI)' : ''}</span>)}</div>
        <p className="text-xs text-slate-500">Each over: the batting side picks Defend / Normal / Attack, the bowling side picks the bowler, 25 seconds each. If you're away or out of time, the AI captain decides for you.</p>
        {isHost ? (
          <button onClick={() => send({ type: 't:start', format })} className="rounded-xl bg-emerald-500 px-6 py-3 font-black text-black hover:bg-emerald-400">Start the tournament</button>
        ) : <p className="text-sm text-slate-400">Waiting for the host to start it… Stay on this page.</p>}
      </Panel>,
    );
  }

  const myTeamId = Object.keys(raw.humanUsers).find((teamId) => raw.humanUsers[teamId] === user.uid) || null;
  const t = { ...raw, humanTeamId: myTeamId };
  const myLive = Object.keys(t.matches).find((fid) => [t.matches[fid].homeId, t.matches[fid].awayId].includes(myTeamId));
  const watchId = watching && t.matches[watching] ? watching : null;
  const shownId = watchId || myLive;
  const m = shownId ? t.matches[shownId] : null;
  const rank = standings(t).findIndex((r) => r.teamId === myTeamId) + 1;

  const actions = m ? {
    toss: (decision) => send({ type: 't:toss', fixtureId: shownId, decision }),
    decide: (choice) => send({ type: 't:decide', fixtureId: shownId, choice }),
    order: (ids) => send({ type: 't:order', fixtureId: shownId, ids }),
    auto: (scope) => send({ type: 't:auto', fixtureId: shownId, scope }),
    breakDone: () => send({ type: 't:ready', fixtureId: shownId }),
    matchDone: () => send({ type: 't:ready', fixtureId: shownId }),
  } : {};

  return shell(
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">Friends' T20 Tournament</h1>
          <p className="mt-1 flex items-center gap-2 text-xs text-slate-400">
            {myTeamId ? <>You are <TeamBadge team={t.teams[myTeamId]} /></> : 'Spectating'}
            · {t.stage === 'league' ? `League${rank && t.fixtures.some((f) => f.result) ? ` · ${rank}${['th', 'st', 'nd', 'rd'][rank] || 'th'} in table` : ''}` : t.stage === 'playoffs' ? 'Playoffs' : 'Completed'}
            · {playoffFormat(t) === 'ipl' ? 'Top 4 to playoffs' : 'Top 2 to the final'}
          </p>
        </div>
        {isHost && (
          <button onClick={() => window.confirm('Delete this tournament for everyone and start over?') && send({ type: 't:reset' })} className="flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-300"><RotateCcw size={12} /> Reset</button>
        )}
      </div>

      {m ? (
        <>
          {watchId && watchId !== myLive && (
            <button onClick={() => setWatching(null)} className="text-xs font-bold text-emerald-300 hover:text-emerald-200">◂ {myLive ? 'Back to your match' : 'Back to the tournament'}</button>
          )}
          {!watchId && myLive && Object.keys(t.matches).length > 1 && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="text-slate-500">Also live:</span>
              {Object.entries(t.matches).filter(([fid]) => fid !== myLive).map(([fid, x]) => (
                <button key={fid} onClick={() => setWatching(fid)} className="flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 hover:bg-white/10">
                  <TeamBadge team={t.teams[x.homeId]} /> v <TeamBadge team={t.teams[x.awayId]} /> <span className="tabular-nums text-slate-300">{liveScore(x)}</span>
                </button>
              ))}
            </div>
          )}
          <MatchCentre key={shownId} m={m} t={t} myTeamId={myTeamId} mode="live" now={now} label={stageLabel(t.fixtures.find((f) => f.id === shownId))} actions={actions} />
        </>
      ) : (
        <>
          <div className="flex gap-1 overflow-x-auto rounded-xl border border-white/10 bg-[#0c0d10] p-1">
            {TABS.filter(([k]) => k !== 'squad' || myTeamId).map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-bold ${tab === k ? 'bg-white text-black' : 'text-slate-300 hover:bg-white/5'}`}>{label}</button>
            ))}
          </div>
          {tab === 'round' && <RoundView t={t} room={room} uid={user.uid} now={now} send={send} onWatch={setWatching} />}
          {tab === 'table' && <TableTab t={t} />}
          {tab === 'fixtures' && <FixturesTab t={t} />}
          {tab === 'stats' && <StatsTab t={t} />}
          {tab === 'squad' && myTeamId && (
            <SquadTab key={t.teams[myTeamId].xiIds.join()} t={t} locked={Boolean(myLive)} onSave={(xiIds, battingOrder) => send({ type: 't:lineup', xiIds, battingOrder }).then(() => true)} />
          )}
        </>
      )}
    </>,
  );
}
