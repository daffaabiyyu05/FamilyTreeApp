import { useState } from 'react';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';
import { UNION_STATUS_LABELS, type UnionStatus } from '../../types/family';
import { PARENT_CHILD_VISUAL_SPECS } from '../../utils/connectorGeometry';
import { UnionGlyphSvg } from './UnionGlyphSvg';

const LEGEND_STATUSES: UnionStatus[] = [
  'married',
  'divorced',
  'separated',
  'widowed',
  'unknown',
];

/**
 * Compact visual legend rendered in the canvas corner (Section 5.3).
 */
export function TreeLegend() {
  const [expanded, setExpanded] = useState(true);

  return (
    <aside
      aria-label="Relationship connector legend"
      className="rounded-xl border border-slate-200/90 bg-white/95 backdrop-blur-xs shadow-sm text-slate-700 max-w-[230px]"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 rounded-xl focus-visible:outline-2 focus-visible:outline-emerald-600"
      >
        <span className="inline-flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
          Legend
        </span>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div className="px-3 pb-2.5 pt-0.5 space-y-2 border-t border-slate-100">
          <ul className="space-y-1">
            {LEGEND_STATUSES.map((st) => (
              <li key={st} className="flex items-center gap-2 text-[11px]">
                <UnionGlyphSvg status={st} size={16} withLine className="shrink-0" />
                <span className="text-slate-700">{UNION_STATUS_LABELS[st]}</span>
              </li>
            ))}
          </ul>

          <hr className="border-slate-100" />

          <ul className="space-y-1">
            <li className="flex items-center gap-2 text-[11px]">
              <svg width={44} height={12} viewBox="0 0 44 12" aria-hidden="true" className="shrink-0">
                <line
                  x1={2}
                  y1={6}
                  x2={42}
                  y2={6}
                  stroke={PARENT_CHILD_VISUAL_SPECS.descendant.stroke}
                  strokeWidth={2}
                />
              </svg>
              <span>Biological child</span>
            </li>
            <li className="flex items-center gap-2 text-[11px]">
              <svg width={44} height={12} viewBox="0 0 44 12" aria-hidden="true" className="shrink-0">
                <line
                  x1={2}
                  y1={6}
                  x2={42}
                  y2={6}
                  stroke={PARENT_CHILD_VISUAL_SPECS.adoption.stroke}
                  strokeWidth={2}
                  strokeDasharray={PARENT_CHILD_VISUAL_SPECS.adoption.strokeDasharray}
                />
              </svg>
              <span>Adopted child</span>
            </li>
          </ul>
        </div>
      )}
    </aside>
  );
}
