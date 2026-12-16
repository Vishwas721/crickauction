import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight, Crown, FastForward, Home, Play, RotateCcw, Users } from 'lucide-react';
import PageBackground from '../components/PageBackground';
import useDocumentTitle from '../hooks/useDocumentTitle';
import {
  aiBowler, aiIntent, aiTossDecision, currentInnings, doToss, playOver, setTossDecision, setUpcomingOrder, startSecondInnings,
} from '../lib/matchEngine';
import {
  deleteTournament, finishLiveMatch, fixtureById, humanStatus, involvesHuman, loadTournament, nextFixture, saveTournament,
  setLineup, simulateHumanMatch, simulateUntilHumanMatch, stageLabel, standings, startLiveMatch, teamXI, playoffFormat,
} from '../lib/tournament';
import {
  FixturesTab, MatchCentre, Panel, ResultLine, SquadTab, StatsTab, TableTab, TeamBadge,
} from '../components/tournament/TournamentUI';

const clone = (x) => structuredClone(x);

// Solo: the human plays locally against AI teams.
function SoloMatch({ t, onChange }) {
  const m = t.live;
  const human = t.humanTeamId;
  const act = (fn) => { const next = clone(t); fn(next.live, next); onChange(next); };
  const autoPlay = (untilEnd) => act((live) => {
    const start = live.current;
    let guard = 0;
    while (live.status !== 'done' && guard < 60) {
      guard += 1;
      if (live.status === 'break') { if (!untilEnd) break; startSecondInnings(live); continue; }
      if (!untilEnd && live.current !== start) break;
      playOver(live, { intent: aiIntent(live), bowlerId: aiBowler(live) });
    }
  });
  const actions = {
    flip: () => act((live) => { const w = doToss(live); if (w !== human) setTossDecision(live, aiTossDecision(live)); }),
    toss: (d) => act((live) => setTossDecision(live, d)),
    decide: (choice) => act((live) => {
      const iBat = currentInnings(live).battingId === human;
      playOver(live, iBat ? { intent: choice, bowlerId: aiBowler(live) } : { intent: aiIntent(live), bowlerId: choice });
    }),
    order: (ids) => act((live) => setUpcomingOrder(live, human, ids)),
    auto: (scope) => autoPlay(scope === 'match'),
    breakDone: () => act((live) => startSecondInnings(live)),
    matchDone: () => { const next = clone(t); finishLiveMatch(next); onChange(next); },
  };
  return <MatchCentre m={m} t={t} myTeamId={human} label={stageLabel(fixtureById(t, t.liveFixtureId))} actions={actions} />;
}

function PlayTab({ t, onChange, setTab }) {
  const status = humanStatus(t);
  const next = nextFixture(t);
  const humanNext = t.fixtures.find((f) => !f.result && involvesHuman(t, f));
  const recent = t.fixtures.filter((f) => f.result).slice(-6).reverse();
  const myResults = t.fixtures.filter((f) => f.result && involvesHuman(t, f));
  const human = t.teams[t.humanTeamId];

  const run = (fn) => { const n = clone(t); fn(n); onChange(n); };

  return (
    <div className="space-y-4">
      {t.champion && (
        <Panel className="text-center space-y-2 border-amber-400/30 bg-amber-500/5">
          <Crown className="mx-auto text-amber-300" size={40} />
          <p className="text-2xl font-black">{t.teams[t.champion].name} are the champions!</p>
          <p className="text-sm text-slate-300">{status === 'champion' ? 'You won the tournament. 🏆' : status === 'runner-up' ? 'So close: you finished runners-up.' : 'Better luck next season.'}</p>
          <button onClick={() => setTab('stats')} className="text-xs font-bold text-amber-200 hover:text-amber-100">See the awards ▸</button>
        </Panel>
      )}

      {!t.champion && status === 'eliminated' && (
        <Panel className="text-center space-y-3">
          <p className="text-lg font-black">You're out of the tournament</p>
          <p className="text-sm text-slate-400">Watch how the rest plays out.</p>
          <button onClick={() => run((n) => simulateUntilHumanMatch(n, { includeHuman: true }))} className="rounded-xl bg-white px-5 py-2.5 font-black text-black hover:bg-slate-200">Simulate to the final</button>
        </Panel>
      )}

      {!t.champion && status === 'alive' && !humanNext && next && (
        // Your games are done for now: the rest of the league (or the other
        // playoff) has to finish before your next fixture exists.
        <Panel className="text-center space-y-3">
          <p className="text-lg font-black">{t.stage === 'league' ? 'Your league games are done!' : 'Waiting for your next opponent'}</p>
          <p className="text-sm text-slate-400">
            {t.fixtures.filter((f) => !f.result).length} other match{t.fixtures.filter((f) => !f.result).length === 1 ? '' : 'es'} to finish first
            {t.stage === 'league' ? `. The top ${playoffFormat(t) === 'ipl' ? 4 : 2} go through.` : '.'}
          </p>
          <button onClick={() => run((n) => simulateUntilHumanMatch(n))} className="flex items-center gap-2 mx-auto rounded-xl bg-emerald-500 px-6 py-3 font-black text-black hover:bg-emerald-400"><FastForward size={16} /> Simulate the other matches</button>
        </Panel>
      )}

      {!t.champion && status === 'alive' && humanNext && (
        <Panel className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-bold uppercase tracking-wider">{humanNext.stage === 'league' ? `Your next match · ${myResults.filter((f) => f.stage === 'league').length + 1} of ${t.fixtures.filter((f) => f.stage === 'league' && involvesHuman(t, f)).length}` : stageLabel(humanNext)}</span>
            {next && next.id !== humanNext.id && <span>{t.fixtures.filter((f) => !f.result && t.fixtures.indexOf(f) < t.fixtures.indexOf(humanNext)).length} other matches first</span>}
          </div>
          <div className="flex items-center justify-center gap-4 py-2">
            <TeamBadge team={t.teams[humanNext.homeId]} size="lg" /><span className="font-black text-slate-500">VS</span><TeamBadge team={t.teams[humanNext.awayId]} size="lg" />
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <button onClick={() => run((n) => { simulateUntilHumanMatch(n); startLiveMatch(n); })} className="flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 font-black text-black hover:bg-emerald-400"><Play size={16} /> Play match</button>
            <button onClick={() => run((n) => { simulateUntilHumanMatch(n); simulateHumanMatch(n); })} className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-bold hover:bg-white/10"><FastForward size={15} /> Quick sim</button>
            <button onClick={() => setTab('squad')} className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-bold hover:bg-white/10"><Users size={15} /> Lineup</button>
          </div>
          <p className="text-center text-[11px] text-slate-500">Batting: pick Defend / Normal / Attack each over. Bowling: pick the bowler each over. {human.name} XI: {teamXI(human).map((p) => p.name.split(' ').slice(-1)[0]).join(', ')}</p>
        </Panel>
      )}

      {myResults.length > 0 && (
        <Panel>
          <h3 className="mb-2 font-black text-sm">Your results</h3>
          <ul className="space-y-1.5">{[...myResults].reverse().map((f) => <ResultLine key={f.id} f={f} t={t} />)}</ul>
        </Panel>
      )}
      {recent.length > 0 && (
        <Panel>
          <h3 className="mb-2 font-black text-sm">Latest results</h3>
          <ul className="space-y-1.5">{recent.map((f) => <ResultLine key={f.id} f={f} t={t} />)}</ul>
        </Panel>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
const TABS = [['play', 'Play'], ['table', 'Table'], ['fixtures', 'Fixtures'], ['stats', 'Stats'], ['squad', 'My XI']];

export default function Tournament() {
  const { id } = useParams();
  const navigate = useNavigate();
  useDocumentTitle(`Tournament #${id || ''} | CrickAuction`, 'Play a T20 tournament with your auction squad.', true);
  const [t, setT] = useState(() => loadTournament(id));
  const [tab, setTab] = useState(() => {
    const wanted = new URLSearchParams(window.location.search).get('tab');
    return TABS.some(([k]) => k === wanted) ? wanted : 'play';
  });

  const onChange = (next) => { saveTournament(next); setT(next); };
  const human = t?.teams[t.humanTeamId];
  const humanRank = useMemo(() => (t ? standings(t).findIndex((r) => r.teamId === t.humanTeamId) + 1 : 0), [t]);

  if (!t) {
    return (
      <div className="relative min-h-screen text-white">
        <PageBackground />
        <div className="relative z-10 mx-auto max-w-md px-4 py-24 text-center space-y-4">
          <p className="text-lg font-black">No tournament found on this device</p>
          <p className="text-sm text-slate-400">Start one from the auction summary page.</p>
          <Link to={`/summary/${id}`} className="inline-block rounded-xl bg-emerald-500 px-5 py-2.5 font-black text-black">Go to summary</Link>
        </div>
      </div>
    );
  }

  const restart = () => {
    if (!window.confirm('Delete this tournament and start again from the summary page?')) return;
    deleteTournament(id);
    navigate(`/summary/${id}`);
  };

  return (
    <div className="relative min-h-screen bg-transparent text-white font-sans overflow-x-clip">
      <PageBackground />
      <header className="sticky top-0 z-50 flex h-14 items-center justify-between border-b border-white/10 bg-[#0a0b0e]/95 px-4 sm:px-6">
        <nav className="flex items-center gap-2 text-xs font-medium">
          <Link to="/" className="flex items-center gap-1.5 text-gray-400 hover:text-white"><Home size={14} /> Home</Link>
          <ChevronRight size={14} className="text-gray-600" />
          <Link to={`/summary/${id}`} className="text-gray-400 hover:text-white">Summary</Link>
          <ChevronRight size={14} className="text-gray-600" />
          <span className="text-white">Tournament</span>
        </nav>
        <button onClick={restart} className="flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-300"><RotateCcw size={12} /> Restart</button>
      </header>

      <div className="relative z-10 mx-auto w-full max-w-5xl space-y-4 px-3 py-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">T20 Tournament</h1>
            <p className="text-xs text-slate-400 flex items-center gap-2 mt-1">You are <TeamBadge team={human} /> · {t.stage === 'league' ? (t.fixtures.some((f) => f.result) ? `League stage · ${humanRank}${['th', 'st', 'nd', 'rd'][humanRank] || 'th'} in table` : 'League stage') : t.stage === 'playoffs' ? 'Playoffs' : 'Completed'}</p>
          </div>
        </div>

        {t.live ? (
          <SoloMatch t={t} onChange={onChange} />
        ) : (
          <>
            <div className="flex gap-1 overflow-x-auto rounded-xl border border-white/10 bg-[#0c0d10] p-1">
              {TABS.map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-bold ${tab === k ? 'bg-white text-black' : 'text-slate-300 hover:bg-white/5'}`}>{label}</button>
              ))}
            </div>
            {tab === 'play' && <PlayTab t={t} onChange={onChange} setTab={setTab} />}
            {tab === 'table' && <TableTab t={t} />}
            {tab === 'fixtures' && <FixturesTab t={t} />}
            {tab === 'stats' && <StatsTab t={t} />}
            {tab === 'squad' && <SquadTab key={t.teams[t.humanTeamId].xiIds.join()} t={t} locked={Boolean(t.live)} onSave={(xi, order) => { const next = clone(t); const ok = setLineup(next, t.humanTeamId, xi, order); if (ok) onChange(next); return ok; }} />}
          </>
        )}
      </div>
    </div>
  );
}
