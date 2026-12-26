import { useMemo } from 'react';
import { RotateCcw, UnfoldVertical } from 'lucide-react';
import type { LineageFilterMode } from '../../types/family';
import { useFamilyStore } from '../../store/useFamilyStore';
import { computeVisibleSubgraph } from '../../utils/graphAlgorithms';

const FILTER_MODES: Array<{ id: LineageFilterMode; label: string }> = [
  { id: 'all', label: 'All Members' },
  { id: 'ancestors', label: 'Ancestors Only' },
  { id: 'descendants', label: 'Descendants Only' },
  { id: 'immediate', label: 'Immediate + N Gen' },
];

export function FilterBar() {
  const members = useFamilyStore((s) => s.members);
  const unions = useFamilyStore((s) => s.unions);
  const edges = useFamilyStore((s) => s.edges);
  const selectedMemberId = useFamilyStore((s) => s.selectedMemberId);
  const lineageFilter = useFamilyStore((s) => s.lineageFilter);
  const collapsedMemberIds = useFamilyStore((s) => s.collapsedMemberIds);
  const setLineageFilter = useFamilyStore((s) => s.setLineageFilter);
  const resetLineageFilter = useFamilyStore((s) => s.resetLineageFilter);
  const expandAllCollapsed = useFamilyStore((s) => s.expandAllCollapsed);

  const sortedMembers = useMemo(
    () => Object.values(members).sort((a, b) => a.name.localeCompare(b.name)),
    [members]
  );

  const visible = useMemo(
    () =>
      computeVisibleSubgraph(
        members,
        unions,
        edges,
        lineageFilter,
        new Set(collapsedMemberIds)
      ),
    [members, unions, edges, lineageFilter, collapsedMemberIds]
  );

  const totalCount = sortedMembers.length;
  const effectiveFocal =
    lineageFilter.focalMemberId ?? selectedMemberId ?? sortedMembers[0]?.id ?? '';

  const handleModeChange = (mode: LineageFilterMode) => {
    if (mode === 'all') {
      setLineageFilter({ mode: 'all', focalMemberId: null, depth: null });
    } else {
      setLineageFilter({
        mode,
        focalMemberId: effectiveFocal || null,
        depth: mode === 'immediate' ? (lineageFilter.depth ?? 1) : lineageFilter.depth,
      });
    }
  };

  return (
    <section
      aria-label="Subtree and lineage filter controls"
      className="z-20 flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/80 bg-emerald-50/70 px-4 py-2 text-xs text-slate-800"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Filter Mode Pills */}
        <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 shadow-2xs">
          {FILTER_MODES.map((m) => {
            const active = lineageFilter.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleModeChange(m.id)}
                className={[
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100',
                ].join(' ')}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Focal Member Select */}
        {lineageFilter.mode !== 'all' && (
          <div className="flex items-center gap-1.5">
            <label htmlFor="focal-member-select" className="font-medium text-slate-700">
              Focus:
            </label>
            <select
              id="focal-member-select"
              value={lineageFilter.focalMemberId ?? ''}
              onChange={(e) =>
                setLineageFilter({ focalMemberId: e.target.value || null })
              }
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none max-w-[180px]"
            >
              {sortedMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Depth Selector */}
        {lineageFilter.mode !== 'all' && (
          <div className="flex items-center gap-1.5">
            <label htmlFor="filter-depth-select" className="font-medium text-slate-700">
              Depth:
            </label>
            <select
              id="filter-depth-select"
              value={lineageFilter.depth === null ? 'all' : String(lineageFilter.depth)}
              onChange={(e) => {
                const v = e.target.value;
                setLineageFilter({ depth: v === 'all' ? null : Number(v) });
              }}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              {lineageFilter.mode !== 'immediate' && (
                <option value="all">Unlimited</option>
              )}
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'generation' : 'generations'}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Right Summary & Reset Controls */}
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium text-slate-600">
          Showing <strong>{visible.memberIds.size}</strong> of {totalCount} members
        </span>

        {collapsedMemberIds.length > 0 && (
          <button
            type="button"
            onClick={expandAllCollapsed}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <UnfoldVertical className="w-3 h-3" aria-hidden="true" />
            Expand All ({collapsedMemberIds.length})
          </button>
        )}

        {(lineageFilter.mode !== 'all' || collapsedMemberIds.length > 0) && (
          <button
            type="button"
            onClick={resetLineageFilter}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100/60"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset View
          </button>
        )}
      </div>
    </section>
  );
}
