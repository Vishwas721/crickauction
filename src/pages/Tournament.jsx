import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Crown, FastForward, Home, Play, RotateCcw, Shield, Swords, Trophy, Users, Zap,
} from 'lucide-react';
import PageBackground from '../components/PageBackground';
import useDocumentTitle from '../hooks/useDocumentTitle';
import {
  INTENTS, aiBowler, aiIntent, aiTossDecision, bowlerOptions, commentary, currentInnings, doToss, oversText,
  playOver, playerOf, setTossDecision, setUpcomingOrder, startSecondInnings,
} from '../lib/matchEngine';
import {
  deleteTournament, finishLiveMatch, fixtureById, humanStatus, involvesHuman, leaders, lineupProblems, lineupWarnings,
  loadTournament, matchScorecard, nextFixture, saveTournament, setLineup, simulateHumanMatch, simulateUntilHumanMatch,
  stageLabel, standings, startLiveMatch, teamXI, XI_OVERSEAS_LIMIT, playoffFormat,
} from '../lib/tournament';

const clone = (x) => structuredClone(x);
const fmtNrr = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(3)}`;
const sr = (r, b) => (b ? ((r / b) * 100).toFixed(1) : '-');
const econ = (r, b) => (b ? (r / (b / 6)).toFixed(2) : '-');

const INTENT_META = {
  defend: { label: 'Defend', icon: Shield, note: 'Protect wickets. Fewer boundaries, about half the wicket risk.', cls: 'border-sky-400/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20' },
  normal: { label: 'Normal', icon: Zap, note: 'Balanced: rotate strike, punish bad balls.', cls: 'border-white/20 bg-white/5 text-white hover:bg-white/10' },
  attack: { label: 'Attack', icon: Swords, note: 'Go big. Many more boundaries, about double the wicket risk.', cls: 'border-rose-400/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20' },
};

function TeamBadge({ team, size = 'sm' }) {
  if (!team) return null;
  const cls = size === 'lg' ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-[11px]';
  return <span className={`inline-flex items-center rounded-md font-black tracking-wide ${team.color} ${team.textColor} ${cls}`}>{team.name}</span>;
}

function Panel({ children, className = '' }) {
  return <section className={`rounded-2xl border border-white/10 bg-[#0c0d10]/90 p-4 sm:p-5 ${className}`}>{children}</section>;
}

function BallChip({ ball }) {
  let label = ball.kind === 'wide' ? 'wd' : ball.kind === 'wicket' ? 'W' : String(ball.runs);
  let cls = 'bg-white/10 text-slate-200';
  if (ball.kind === 'wicket') cls = 'bg-rose-600 text-white';
  else if (ball.runs === 6) cls = 'bg-violet-500 text-white';
  else if (ball.runs === 4) cls = 'bg-emerald-500 text-black';
  else if (ball.kind === 'wide') cls = 'bg-amber-500/30 text-amber-200';
  else if (ball.runs === 0) label = '•';
  return <span className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-black ${cls}`}>{label}</span>;
}

// ── Scorecard ─────────────────────────────────────────────────────────────────
function ScorecardView({ card, t }) {
  const name = (pid, teamId) => t.teams[teamId]?.squad.find((p) => p.id === pid)?.name || pid;
  return (
    <div className="space-y-5">
      {card.map((inn, i) => (
        <div key={i} className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2"><TeamBadge team={t.teams[inn.battingId]} /><span className="text-sm font-bold">Innings {i + 1}</span></div>
            <span className="font-black">{inn.runs}/{inn.wickets} <span className="text-xs text-slate-400">({oversText(inn.balls)})</span></span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500"><tr><th className="text-left py-1">Batter</th><th className="text-left"></th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
              <tbody>
                {inn.batting.map((b) => (
                  <tr key={b.pid} className="border-t border-white/5">
                    <td className="py-1 font-semibold whitespace-nowrap">{name(b.pid, inn.battingId)}</td>
                    <td className="text-slate-400 pr-2">{b.out}</td>
                    <td className="text-center font-bold">{b.runs}</td><td className="text-center">{b.balls}</td>
                    <td className="text-center">{b.fours}</td><td className="text-center">{b.sixes}</td><td className="text-center">{sr(b.runs, b.balls)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-400">Extras {inn.extras}{inn.dnb.length ? ` · Did not bat: ${inn.dnb.map((pid) => name(pid, inn.battingId)).join(', ')}` : ''}</p>
          {inn.fow.length > 0 && <p className="text-[11px] text-slate-500">FoW: {inn.fow.join(', ')}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500"><tr><th className="text-left py-1">Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr></thead>
              <tbody>
                {inn.bowling.map((b) => (
                  <tr key={b.pid} className="border-t border-white/5">
                    <td className="py-1 font-semibold whitespace-nowrap">{name(b.pid, inn.bowlingId)}</td>
                    <td className="text-center">{b.overs}</td><td className="text-center">{b.maidens}</td><td className="text-center">{b.runs}</td>
                    <td className="text-center font-bold">{b.wickets}</td><td className="text-center">{econ(b.runs, b.balls)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Live match ────────────────────────────────────────────────────────────────
function LiveMatch({ t, onChange }) {
  const m = t.live;
  const human = t.humanTeamId;
  const opponentId = m.homeId === human ? m.awayId : m.homeId;
  const fixture = fixtureById(t, t.liveFixtureId);
  const [reveal, setReveal] = useState(null);
  const [speed, setSpeed] = useState(() => Number(localStorage.getItem('crickauction_sim_speed') || 450));
  const [showCard, setShowCard] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    if (!reveal || reveal.shown >= reveal.balls.length) return undefined;
    timer.current = setTimeout(() => setReveal((r) => (r ? { ...r, shown: r.shown + 1 } : r)), speed);
    return () => clearTimeout(timer.current);
  }, [reveal, speed]);

  const revealing = Boolean(reveal && reveal.shown < reveal.balls.length);
  const innIdx = revealing ? reveal.innIdx : m.current;
  const inn = m.innings[innIdx];

  const act = (fn) => {
    const next = clone(t);
    const result = fn(next.live, next);
    onChange(next);
    return result;
  };

  const playHumanOver = (choice) => {
    let info = null;
    act((live) => {
      const cur = currentInnings(live);
      const before = { runs: cur.runs, wickets: cur.wickets, balls: cur.balls };
      const humanBats = cur.battingId === human;
      const decision = humanBats ? { intent: choice, bowlerId: aiBowler(live) } : { intent: aiIntent(live), bowlerId: choice };
      const balls = playOver(live, decision);
      info = { innIdx: live.innings.indexOf(cur), base: before, balls, shown: speed ? 0 : balls.length };
    });
    setReveal(info);
  };

  // AI decides for both sides until the innings (or match) ends.
  const autoPlay = (untilEnd) => {
    act((live) => {
      const start = live.current;
      let guard = 0;
      while (live.status !== 'done' && guard < 60) {
        guard += 1;
        if (live.status === 'break') { if (!untilEnd) break; startSecondInnings(live); continue; }
        if (!untilEnd && live.current !== start) break;
        playOver(live, { intent: aiIntent(live), bowlerId: aiBowler(live) });
      }
    });
    setReveal(null);
  };

  const setSpeedPref = (v) => { setSpeed(v); localStorage.setItem('crickauction_sim_speed', String(v)); };

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 text-sm">
        <span className="text-slate-400 font-semibold">{stageLabel(fixture)}</span>
        <TeamBadge team={t.teams[m.homeId]} /><span className="text-slate-500">vs</span><TeamBadge team={t.teams[m.awayId]} />
      </div>
      <div className="flex items-center gap-1 text-[11px]">
        <span className="text-slate-500 mr-1">Speed</span>
        {[[700, 'Slow'], [450, 'Normal'], [180, 'Fast'], [0, 'Instant']].map(([v, l]) => (
          <button key={v} onClick={() => setSpeedPref(v)} className={`rounded-lg px-2 py-1 font-bold ${speed === v ? 'bg-white text-black' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}>{l}</button>
        ))}
      </div>
    </div>
  );

  // Toss
  if (m.status === 'toss') {
    const won = m.toss?.winner === human;
    return (
      <Panel className="space-y-4">
        {header}
        <div className="py-6 text-center space-y-4">
          {!m.toss ? (
            <>
              <p className="text-slate-300">Captains are out in the middle.</p>
              <button onClick={() => act((live) => { const w = doToss(live); if (w !== human) setTossDecision(live, aiTossDecision(live)); })} className="rounded-xl bg-emerald-500 px-6 py-3 font-black text-black hover:bg-emerald-400">Flip the coin</button>
            </>
          ) : won ? (
            <>
              <p className="text-lg font-black">You won the toss!</p>
              <div className="flex justify-center gap-3">
                <button onClick={() => act((live) => setTossDecision(live, 'bat'))} className="rounded-xl bg-emerald-500 px-6 py-3 font-black text-black hover:bg-emerald-400">Bat first</button>
                <button onClick={() => act((live) => setTossDecision(live, 'bowl'))} className="rounded-xl border border-white/20 bg-white/5 px-6 py-3 font-black hover:bg-white/10">Bowl first</button>
              </div>
            </>
          ) : null}
        </div>
      </Panel>
    );
  }

  const tossLine = m.toss?.decision ? `${t.teams[m.toss.winner].name} won the toss and chose to ${m.toss.decision} first.` : '';
  const base = revealing ? reveal.base : null;
  const shownBalls = revealing ? reveal.balls.slice(0, reveal.shown) : [];
  const runs = revealing ? base.runs + shownBalls.reduce((s, b) => s + b.runs, 0) : inn.runs;
  const wkts = revealing ? base.wickets + shownBalls.filter((b) => b.kind === 'wicket').length : inn.wickets;
  const balls = revealing ? base.balls + shownBalls.filter((b) => b.kind !== 'wide').length : inn.balls;
  const lastOver = inn.overs[inn.overs.length - 1];
  const overBalls = revealing ? shownBalls : (lastOver?.balls || []);
  const crr = balls ? (runs / balls) * 6 : 0;
  const need = inn.target != null ? inn.target - runs : null;
  const ballsLeft = m.overs * 6 - balls;

  // Commentary: newest first, hide balls of the over still being revealed.
  const feed = [];
  inn.overs.slice(-4).forEach((o, oi, arr) => {
    const isLast = oi === arr.length - 1;
    const list = isLast && revealing ? o.balls.slice(0, reveal.shown) : o.balls;
    list.forEach((b) => feed.push({ key: `${o.over}-${b.n}-${feed.length}`, text: commentary(m, b, inn), ball: b }));
  });
  feed.reverse();

  const humanBats = inn.battingId === human;
  const battingTeam = t.teams[inn.battingId];
  const crease = [inn.strikerId, inn.nonStrikerId].filter((pid) => pid && inn.batters[pid] && !inn.batters[pid].out);
  const bowlerNow = lastOver ? playerOf(m, inn.bowlingId, lastOver.bowlerId) : null;
  const bowlerFig = bowlerNow ? inn.bowlers[bowlerNow.id] : null;

  let suggestion = null;
  if (m.status === 'live' && !revealing) {
    const probe = clone(m);
    suggestion = humanBats ? aiIntent(probe) : aiBowler(probe);
  }

  return (
    <div className="space-y-4">
      <Panel className="space-y-4">
        {header}
        {tossLine && <p className="text-[11px] text-slate-500">{tossLine}</p>}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2"><TeamBadge team={battingTeam} size="lg" /><span className="text-xs text-slate-400">Innings {innIdx + 1}</span></div>
            <p className="mt-2 text-4xl sm:text-5xl font-black tabular-nums">{runs}/{wkts} <span className="text-lg text-slate-400">({oversText(balls)})</span></p>
          </div>
          <div className="text-right text-xs space-y-1">
            <p className="text-slate-400">CRR <span className="font-bold text-white">{crr.toFixed(2)}</span></p>
            {need != null && need > 0 && ballsLeft > 0 && wkts < 10 && (
              <>
                <p className="text-base font-black text-amber-300">Need {need} off {ballsLeft}</p>
                <p className="text-slate-400">RRR <span className="font-bold text-white">{((need / ballsLeft) * 6).toFixed(2)}</span> · Target {inn.target}</p>
              </>
            )}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 text-sm">
          <div className="rounded-xl bg-white/[0.03] p-3 space-y-1">
            {crease.map((pid) => {
              const s = inn.batters[pid];
              return (
                <div key={pid} className="flex justify-between">
                  <span className="font-semibold">{playerOf(m, inn.battingId, pid)?.name}{pid === inn.strikerId ? ' *' : ''}</span>
                  <span className="tabular-nums">{s.runs} <span className="text-slate-500">({s.balls})</span></span>
                </div>
              );
            })}
          </div>
          <div className="rounded-xl bg-white/[0.03] p-3">
            {bowlerNow ? (
              <div className="flex justify-between">
                <span className="font-semibold">{bowlerNow.name}</span>
                <span className="tabular-nums">{oversText(bowlerFig.balls)}-{bowlerFig.maidens}-{bowlerFig.runs}-{bowlerFig.wickets}</span>
              </div>
            ) : <span className="text-slate-500">First over coming up</span>}
            <div className="mt-2 flex flex-wrap gap-1.5">{overBalls.map((b, i) => <BallChip key={i} ball={b} />)}</div>
          </div>
        </div>
      </Panel>

      {/* Decision area */}
      {m.status === 'live' && !revealing && (
        <Panel className="space-y-3">
          {humanBats ? (
            <>
              <div className="flex items-center justify-between">
                <h3 className="font-black">Over {Math.floor(inn.balls / 6) + 1}: choose your batting approach</h3>
                <span className="text-[11px] text-slate-500">Captain suggests: <b className="text-slate-300">{INTENT_META[suggestion]?.label}</b></span>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {INTENTS.map((k) => {
                  const meta = INTENT_META[k];
                  const Icon = meta.icon;
                  return (
                    <button key={k} onClick={() => playHumanOver(k)} className={`rounded-xl border p-3 text-left transition-all active:scale-[0.98] ${meta.cls}`}>
                      <span className="flex items-center gap-2 font-black"><Icon size={16} />{meta.label}</span>
                      <span className="mt-1 block text-[11px] opacity-80">{meta.note}</span>
                    </button>
                  );
                })}
              </div>
              <UpcomingOrder m={m} inn={inn} onMove={(ids) => act((live) => setUpcomingOrder(live, human, ids))} />
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h3 className="font-black">Over {Math.floor(inn.balls / 6) + 1}: pick your bowler</h3>
                <span className="text-[11px] text-slate-500">Max 4 overs each, no back-to-back overs</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {bowlerOptions(m).filter((o) => o.player.bowlType).sort((a, b) => Boolean(a.reason) - Boolean(b.reason) || b.player.bowl - a.player.bowl).map((o) => {
                  const p = o.player;
                  const f = o.figures;
                  return (
                    <button key={p.id} disabled={Boolean(o.reason)} onClick={() => playHumanOver(p.id)} className={`rounded-xl border p-3 text-left transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${suggestion === p.id ? 'border-emerald-400/50 bg-emerald-500/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold truncate">{p.name}</span>
                        <span className="text-xs font-black text-slate-300">{p.partTime ? 'PT' : p.bowl.toFixed(1)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                        <span className={`rounded px-1.5 py-0.5 font-bold ${p.bowlType === 'S' ? 'bg-amber-500/20 text-amber-200' : 'bg-sky-500/20 text-sky-200'}`}>{p.bowlType === 'S' ? 'Spin' : 'Pace'}{p.partTime ? ' · part-time' : ''}</span>
                        {p.pp && <span className="rounded bg-white/10 px-1.5 py-0.5">Powerplay</span>}
                        {p.middle && <span className="rounded bg-white/10 px-1.5 py-0.5">Middle overs</span>}
                        {p.death && <span className="rounded bg-white/10 px-1.5 py-0.5">Death</span>}
                        {suggestion === p.id && <span className="rounded bg-emerald-500/30 px-1.5 py-0.5 text-emerald-100">Captain's pick</span>}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {f ? `${oversText(f.balls)}-${f.maidens}-${f.runs}-${f.wickets}` : 'Yet to bowl'} · {o.oversLeft} left
                        {o.reason && <span className="ml-1 text-rose-300">· {o.reason}</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button onClick={() => autoPlay(false)} className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-white/10"><FastForward size={13} /> Auto-play this innings</button>
            <button onClick={() => autoPlay(true)} className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-white/10"><FastForward size={13} /> Sim rest of match</button>
          </div>
        </Panel>
      )}

      {revealing && (
        <div className="flex justify-end">
          <button onClick={() => setReveal((r) => ({ ...r, shown: r.balls.length }))} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold hover:bg-white/20">Skip over ▸</button>
        </div>
      )}

      {m.status === 'break' && !revealing && (
        <Panel className="text-center space-y-3">
          <p className="text-lg font-black">Innings break</p>
          <p className="text-slate-300">{t.teams[m.innings[0].battingId].name} made {m.innings[0].runs}/{m.innings[0].wickets}. {t.teams[m.innings[0].bowlingId].name} need {m.innings[0].runs + 1} to win.</p>
          <button onClick={() => act((live) => startSecondInnings(live))} className="rounded-xl bg-emerald-500 px-6 py-3 font-black text-black hover:bg-emerald-400">Start the chase</button>
        </Panel>
      )}

      {m.status === 'done' && !revealing && (
        <Panel className="text-center space-y-3">
          <Trophy className={`mx-auto ${m.result.winnerId === human ? 'text-amber-300' : 'text-slate-500'}`} size={36} />
          <p className="text-xl font-black">{m.result.winnerId === human ? 'You won!' : `${t.teams[opponentId].name} won`} <span className="text-slate-400 text-base">by {m.result.margin}</span></p>
          {m.result.potm && <p className="text-sm text-slate-300">Player of the match: <b>{Object.values(m.teams).flatMap((s) => s.xi).find((p) => p.id === m.result.potm)?.name}</b></p>}
          <button onClick={() => { const next = clone(t); finishLiveMatch(next); onChange(next); }} className="rounded-xl bg-emerald-500 px-6 py-3 font-black text-black hover:bg-emerald-400">Continue tournament</button>
        </Panel>
      )}

      <Panel className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-black text-sm">{showCard ? 'Scorecard' : 'Commentary'}</h3>
          <button onClick={() => setShowCard((v) => !v)} className="text-xs font-bold text-emerald-300 hover:text-emerald-200">{showCard ? 'Show commentary' : 'Show scorecard'}</button>
        </div>
        {showCard ? <ScorecardView card={matchScorecard(m)} t={t} /> : (
          <ul className="max-h-72 overflow-y-auto space-y-1 text-xs">
            {feed.length === 0 && <li className="text-slate-500">No balls bowled yet.</li>}
            {feed.map((f) => (
              <li key={f.key} className={`rounded-lg px-2 py-1 ${f.ball.kind === 'wicket' ? 'bg-rose-500/10 text-rose-200' : f.ball.runs >= 4 ? 'bg-emerald-500/10 text-emerald-100' : 'text-slate-300'}`}>{f.text}</li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function UpcomingOrder({ m, inn, onMove }) {
  const upcoming = inn.order.slice(inn.nextIdx);
  if (!upcoming.length || inn.wickets >= 10) return null;
  const move = (i, dir) => {
    const ids = [...upcoming];
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    onMove(ids);
  };
  return (
    <details className="rounded-xl bg-white/[0.03] p-3">
      <summary className="cursor-pointer text-xs font-bold text-slate-300">Batting order: next in is {playerOf(m, inn.battingId, upcoming[0])?.name} (tap to change)</summary>
      <ol className="mt-2 space-y-1">
        {upcoming.map((pid, i) => {
          const p = playerOf(m, inn.battingId, pid);
          return (
            <li key={pid} className="flex items-center justify-between text-xs">
              <span>{inn.nextIdx + i + 1}. {p.name} <span className="text-slate-500">bat {p.bat.toFixed(1)} {p.slots.join('/')}</span></span>
              <span className="flex gap-1">
                <button onClick={() => move(i, -1)} className="rounded bg-white/10 p-1 hover:bg-white/20" aria-label="Move up"><ArrowUp size={12} /></button>
                <button onClick={() => move(i, 1)} className="rounded bg-white/10 p-1 hover:bg-white/20" aria-label="Move down"><ArrowDown size={12} /></button>
              </span>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

// ── Tabs ──────────────────────────────────────────────────────────────────────
function ResultLine({ f, t, expandable = true }) {
  const [open, setOpen] = useState(false);
  const r = f.result;
  const score = (id) => (r ? `${r.summary[id].runs}/${r.summary[id].wickets} (${oversText(r.summary[id].balls)})` : '');
  const mine = involvesHuman(t, f);
  return (
    <li className={`rounded-xl border px-3 py-2 ${mine ? 'border-emerald-400/30 bg-emerald-500/5' : 'border-white/5 bg-white/[0.02]'}`}>
      <button disabled={!r || !expandable} onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-xs">
        <span className="flex items-center gap-2">
          <span className="w-20 text-slate-500 font-semibold">{stageLabel(f)}</span>
          <TeamBadge team={t.teams[f.homeId]} /><span className="tabular-nums text-slate-300">{score(f.homeId)}</span>
          <span className="text-slate-600">v</span>
          <TeamBadge team={t.teams[f.awayId]} /><span className="tabular-nums text-slate-300">{score(f.awayId)}</span>
        </span>
        <span className="flex items-center gap-1 text-slate-400">
          {r ? <>{t.teams[r.winnerId].name} won by {r.margin}</> : 'Upcoming'}
          {r && expandable && <ChevronDown size={12} className={open ? 'rotate-180' : ''} />}
        </span>
      </button>
      {open && r && (
        <div className="mt-3 border-t border-white/5 pt-3">
          {r.potmName && <p className="mb-3 text-xs text-slate-400">Player of the match: <b className="text-slate-200">{r.potmName}</b></p>}
          <ScorecardView card={r.scorecard} t={t} />
        </div>
      )}
    </li>
  );
}

function TableTab({ t }) {
  const rows = standings(t);
  return (
    <Panel>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-[11px] uppercase text-slate-500"><tr><th className="text-left py-2">#</th><th className="text-left">Team</th><th>P</th><th>W</th><th>L</th><th>NRR</th><th>Pts</th><th className="hidden sm:table-cell">Form</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.teamId} className={`border-t border-white/5 ${r.teamId === t.humanTeamId ? 'bg-emerald-500/10' : ''}`}>
                <td className={`py-2 font-bold ${i < (playoffFormat(t) === 'ipl' ? 4 : 2) ? 'text-emerald-300' : 'text-slate-500'}`}>{i + 1}</td>
                <td><span className="flex items-center gap-2"><TeamBadge team={t.teams[r.teamId]} />{r.teamId === t.humanTeamId && <span className="text-[10px] text-emerald-300 font-bold">YOU</span>}</span></td>
                <td className="text-center">{r.played}</td><td className="text-center">{r.won}</td><td className="text-center">{r.lost}</td>
                <td className="text-center tabular-nums text-xs">{fmtNrr(r.nrr)}</td>
                <td className="text-center font-black">{r.points}</td>
                <td className="hidden sm:table-cell"><span className="flex justify-center gap-0.5">{r.form.map((x, k) => <span key={k} className={`h-4 w-4 rounded text-[9px] font-black flex items-center justify-center ${x === 'W' ? 'bg-emerald-500 text-black' : 'bg-rose-600'}`}>{x}</span>)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[11px] text-slate-500">{playoffFormat(t) === 'ipl' ? 'Top 4 reach the playoffs: Qualifier 1 (1v2), Eliminator (3v4), Qualifier 2, Final.' : 'Home and away league. The top 2 meet in the Final.'}</p>
    </Panel>
  );
}

function FixturesTab({ t }) {
  const [mineOnly, setMineOnly] = useState(false);
  const list = t.fixtures.filter((f) => !mineOnly || involvesHuman(t, f));
  return (
    <Panel className="space-y-3">
      <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only my matches</label>
      <ul className="space-y-1.5">{list.map((f) => <ResultLine key={f.id} f={f} t={t} />)}</ul>
    </Panel>
  );
}

function Board({ t, title, rows, cols }) {
  return (
    <Panel>
      <h3 className="mb-2 font-black text-sm">{title}</h3>
      {rows.length === 0 ? <p className="text-xs text-slate-500">No matches yet.</p> : (
        <table className="w-full text-xs">
          <tbody>
            {rows.map((s, i) => (
              <tr key={s.pid} className={`border-t border-white/5 ${s.teamId === t.humanTeamId ? 'text-emerald-200' : ''}`}>
                <td className="py-1 w-5 text-slate-500">{i + 1}</td>
                <td className="py-1 font-semibold">{s.name}</td><td><TeamBadge team={t.teams[s.teamId]} /></td>
                {cols.map((c, k) => <td key={k} className={`text-right tabular-nums ${k === 0 ? 'font-black' : 'text-slate-400'}`}>{c(s)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function StatsTab({ t }) {
  const l = leaders(t);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Board t={t} title="🟠 Orange Cap (runs)" rows={l.runs} cols={[(s) => s.runs, (s) => `SR ${sr(s.runs, s.balls)}`, (s) => `HS ${s.hs}${s.hsNotOut ? '*' : ''}`]} />
      <Board t={t} title="🟣 Purple Cap (wickets)" rows={l.wickets} cols={[(s) => s.wickets, (s) => `Econ ${econ(s.bRuns, s.bBalls)}`, (s) => (s.best ? `BB ${s.best.w}/${s.best.r}` : '')]} />
      <Board t={t} title="⭐ Most Valuable Player" rows={l.mvp} cols={[(s) => Math.round(s.impact), (s) => `${s.runs}r`, (s) => `${s.wickets}w`]} />
      <Board t={t} title="💥 Most sixes" rows={l.sixes} cols={[(s) => s.sixes, (s) => `${s.fours} fours`]} />
    </div>
  );
}

function SquadTab({ t, onChange, locked }) {
  const team = t.teams[t.humanTeamId];
  const [xi, setXi] = useState(team.xiIds);
  const [order, setOrder] = useState(team.battingOrder);
  const [saved, setSaved] = useState(false);
  const byId = (id) => team.squad.find((p) => p.id === id);
  const problems = lineupProblems(team, xi);
  const warnings = lineupWarnings(team, xi);
  const os = xi.filter((id) => byId(id)?.overseas).length;

  const toggle = (id) => {
    setSaved(false);
    if (xi.includes(id)) { setXi(xi.filter((x) => x !== id)); setOrder(order.filter((x) => x !== id)); }
    else if (xi.length < 11) { setXi([...xi, id]); setOrder([...order, id]); }
  };
  const move = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next); setSaved(false);
  };
  const save = () => {
    const next = clone(t);
    if (setLineup(next, t.humanTeamId, xi, order)) { onChange(next); setSaved(true); }
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Panel>
        <h3 className="mb-1 font-black text-sm">Squad ({team.squad.length})</h3>
        <p className="mb-3 text-[11px] text-slate-500">Pick 11, max {XI_OVERSEAS_LIMIT} overseas. Bat / bowl skill shown.</p>
        <ul className="space-y-1">
          {[...team.squad].sort((a, b) => b.rating - a.rating).map((p) => (
            <li key={p.id}>
              <label className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs ${xi.includes(p.id) ? 'bg-emerald-500/10' : 'hover:bg-white/5'}`}>
                <span className="flex items-center gap-2">
                  <input type="checkbox" checked={xi.includes(p.id)} disabled={locked} onChange={() => toggle(p.id)} />
                  <span className="font-semibold">{p.name}</span>
                  {p.overseas && <span className="text-[10px] text-sky-300">✈</span>}
                  {p.isKeeper && <span className="text-[10px] text-amber-300">WK</span>}
                </span>
                <span className="text-slate-400 tabular-nums">{p.bat.toFixed(0)} / {p.partTime ? '–' : p.bowl.toFixed(0)}</span>
              </label>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-black text-sm">Playing XI & batting order</h3>
          <span className="text-[11px] text-slate-400">{xi.length}/11 · {os} overseas</span>
        </div>
        <ol className="space-y-1">
          {order.map((id, i) => {
            const p = byId(id);
            return (
              <li key={id} className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2 py-1.5 text-xs">
                <span>{i + 1}. <b>{p.name}</b> <span className="text-slate-500">{p.slots.join('/') || (p.partTime ? '' : 'tail')}</span></span>
                {!locked && (
                  <span className="flex gap-1">
                    <button onClick={() => move(i, -1)} className="rounded bg-white/10 p-1 hover:bg-white/20" aria-label="Move up"><ArrowUp size={12} /></button>
                    <button onClick={() => move(i, 1)} className="rounded bg-white/10 p-1 hover:bg-white/20" aria-label="Move down"><ArrowDown size={12} /></button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {problems.map((p) => <p key={p} className="text-xs text-rose-300">{p}</p>)}
        {!problems.length && warnings.map((w) => <p key={w} className="text-xs text-amber-300">{w}</p>)}
        {locked ? <p className="text-xs text-slate-400">Lineup is locked while a match is in progress.</p> : (
          <button disabled={problems.length > 0} onClick={save} className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-black text-black hover:bg-emerald-400 disabled:opacity-40">{saved ? 'Saved ✓' : 'Save lineup'}</button>
        )}
      </Panel>
    </div>
  );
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
          <LiveMatch t={t} onChange={onChange} />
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
            {tab === 'squad' && <SquadTab key={t.teams[t.humanTeamId].xiIds.join()} t={t} onChange={onChange} locked={Boolean(t.live)} />}
          </>
        )}
      </div>
    </div>
  );
}
