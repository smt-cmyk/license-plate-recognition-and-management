import React from 'react';
import type { AlertLevel, IranPlateParts } from '../types/anpr';
import { toPersianDigits } from '../utils/plateTracker';

interface IranPlateBadgeProps {
  plate: IranPlateParts;
  passNumber?: number;
  alertLevel?: AlertLevel;
  size?: 'xs' | 'sm' | 'md';
}

export const IranPlateBadge: React.FC<IranPlateBadgeProps> = ({
  plate,
  passNumber = 1,
  alertLevel = 'none',
  size = 'sm',
}) => {
  const isGov = plate.plateType === 'gov';
  const isTaxi = plate.plateType === 'taxi' || plate.plateType === 'public';

  const bgClass = isGov
    ? 'bg-red-700 text-white border-red-900'
    : isTaxi
      ? 'bg-amber-400 text-slate-950 border-amber-600'
      : 'bg-white text-slate-950 border-slate-400';

  const scaleClass =
    size === 'xs'
      ? 'h-6 text-[11px]'
      : size === 'sm'
        ? 'h-7 text-xs'
        : 'h-9 text-sm';

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <div
        dir="ltr"
        className={`inline-flex items-stretch rounded border overflow-hidden font-bold shadow-sm select-none ${bgClass} ${scaleClass}`}
      >
        {/* Blue I.R. IRAN left band */}
        <div className="bg-[#003399] text-white px-1 flex flex-col items-center justify-center leading-none text-[7px] font-mono">
          <span>I.R.</span>
          <span>IRAN</span>
        </div>

        {/* Main 2 digits + letter + 3 digits */}
        <div className="px-1.5 flex items-center gap-1 font-mono-tabular">
          <span>{toPersianDigits(plate.twoDigits)}</span>
          <span className="font-sans font-extrabold">{plate.letter}</span>
          <span>{toPersianDigits(plate.threeDigits)}</span>
        </div>

        {/* Region box divider */}
        <div className="border-l border-current/30 px-1.5 flex flex-col items-center justify-center leading-none">
          <span className="text-[7px] opacity-70 font-sans">ایران</span>
          <span className="font-mono-tabular font-extrabold">
            {toPersianDigits(plate.regionCode)}
          </span>
        </div>
      </div>

      {passNumber >= 2 && (
        <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold font-mono-tabular border ${
            alertLevel === '3x-siren' || passNumber >= 3
              ? 'bg-rose-600 text-white border-rose-400'
              : 'bg-amber-500 text-slate-950 border-amber-300'
          }`}
        >
          {toPersianDigits(passNumber)}X
        </span>
      )}
    </div>
  );
};
