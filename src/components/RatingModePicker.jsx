import { Gauge } from 'lucide-react';
import { RATING_MODE_LABELS, RATING_MODES } from '../data/modernRatings.js';

const HINTS = {
  current: 'Form going into the 2027 season',
  career: 'Whole IPL career',
  prime: 'Every player at his peak',
};

// Segmented control for the room's player-rating version (Mega, Classic 11, Sprint).
export default function RatingModePicker({ value, onChange, disabled = false, compact = false }) {
  const active = RATING_MODES.includes(value) ? value : 'current';
  return (
    <div className="p-2.5 sm:p-3 bg-white/[0.02] border border-white/5 rounded-xl">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-[10px] font-black uppercase text-white tracking-wider flex items-center gap-1.5">
          <Gauge size={13} className="text-slate-400" />
          Player Ratings
        </h3>
        {!compact && <span className="text-[8px] sm:text-[8.5px] text-gray-400 truncate">{HINTS[active]}</span>}
      </div>
      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Player rating version">
        {RATING_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={active === mode}
            disabled={disabled}
            onClick={() => onChange?.(mode)}
            className={`px-2 py-1.5 rounded-lg text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-colors ${
              active === mode
                ? 'bg-emerald-400 text-slate-950'
                : 'bg-white/[0.04] text-gray-300 hover:bg-white/[0.08]'
            } ${disabled ? 'cursor-default opacity-80' : 'cursor-pointer'}`}
          >
            {RATING_MODE_LABELS[mode].split(' ')[0]}
          </button>
        ))}
      </div>
    </div>
  );
}
