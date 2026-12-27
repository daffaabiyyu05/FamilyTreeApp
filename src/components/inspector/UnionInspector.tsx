import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Heart, Link2, Trash2, UserPlus, Users, X } from 'lucide-react';
import {
  UNION_STATUS_DESCRIPTIONS,
  UNION_STATUS_LABELS,
  type UnionStatus,
} from '../../types/family';
import { useFamilyStore } from '../../store/useFamilyStore';
import { UnionGlyphSvg } from '../canvas/UnionGlyphSvg';

const ALL_STATUSES: UnionStatus[] = [
  'married',
  'divorced',
  'separated',
  'widowed',
  'unknown',
];

/**
 * Right-hand panel shown when a Union node/glyph is selected.
 * Avoids canvas viewport clipping and legend z-index conflicts.
 * For single-parent unions, lets the user add a new spouse/partner or link an existing member.
 */
export function UnionInspector() {
  const selectedUnionId = useFamilyStore((s) => s.selectedUnionId);
  const unions = useFamilyStore((s) => s.unions);
  const members = useFamilyStore((s) => s.members);
  const edges = useFamilyStore((s) => s.edges);

  const selectUnion = useFamilyStore((s) => s.selectUnion);
  const selectMember = useFamilyStore((s) => s.selectMember);
  const updateUnionStatus = useFamilyStore((s) => s.updateUnionStatus);
  const addChildToUnion = useFamilyStore((s) => s.addChildToUnion);
  const addPartnerToUnion = useFamilyStore((s) => s.addPartnerToUnion);
  const linkExistingPartnerToUnion = useFamilyStore(
    (s) => s.linkExistingPartnerToUnion
  );
  const requestDeleteUnion = useFamilyStore((s) => s.requestDeleteUnion);

  const [newSpouseName, setNewSpouseName] = useState('');
  const [existingPartnerId, setExistingPartnerId] = useState('');

  const union = selectedUnionId ? unions[selectedUnionId] : null;

  useEffect(() => {
    setNewSpouseName('');
    setExistingPartnerId('');
  }, [selectedUnionId]);

  const childIdSet = useMemo(() => {
    if (!union) return new Set<string>();
    return new Set(
      Object.values(edges)
        .filter((e) => e.unionId === union.id)
        .map((e) => e.childId)
    );
  }, [union, edges]);

  const eligibleExistingPartners = useMemo(() => {
    if (!union || union.partnerIds.length !== 1) return [];
    const currentPartnerSet = new Set(union.partnerIds);
    return Object.values(members)
      .filter((m) => !currentPartnerSet.has(m.id) && !childIdSet.has(m.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [union, members, childIdSet]);

  if (!union) return null;

  const partners = union.partnerIds
    .map((pid) => members[pid])
    .filter((m): m is NonNullable<typeof m> => Boolean(m));

  const children = Object.values(edges)
    .filter((e) => e.unionId === union.id)
    .map((e) => ({ edge: e, child: members[e.childId] }))
    .filter((item): item is { edge: typeof item.edge; child: NonNullable<typeof item.child> } =>
      Boolean(item.child)
    );

  const isSingleParent = union.partnerIds.length === 1;

  const handleAddNewSpouse = (e: FormEvent) => {
    e.preventDefault();
    addPartnerToUnion(union.id, newSpouseName);
    setNewSpouseName('');
  };

  return (
    <aside
      aria-label="Union status and details"
      className="z-20 w-80 shrink-0 border-l border-slate-200 bg-white flex flex-col h-full overflow-y-auto shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 sticky top-0 bg-white z-10">
        <h2 className="text-sm font-bold text-slate-900">Union Status</h2>
        <button
          type="button"
          onClick={() => selectUnion(null)}
          aria-label="Close union inspector"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-emerald-600"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 space-y-5 text-xs">
        {/* Partners Summary */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {partners.length === 2 ? 'Partners' : 'Single Parent'}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {partners.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => selectMember(p.id)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-800 hover:bg-slate-100"
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>

        {/* Add Spouse / Partner to Single-Parent Union */}
        {isSingleParent && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-3">
            <div className="flex items-center gap-1.5 font-bold text-emerald-950">
              <Heart className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>Add Spouse / Partner</span>
            </div>

            <form onSubmit={handleAddNewSpouse} className="space-y-1.5">
              <label
                htmlFor="union-add-spouse-name"
                className="block text-[11px] font-medium text-slate-700"
              >
                Create new spouse in this union
              </label>
              <div className="flex gap-1.5">
                <input
                  id="union-add-spouse-name"
                  type="text"
                  maxLength={200}
                  value={newSpouseName}
                  onChange={(e) => setNewSpouseName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                      e.preventDefault();
                    }
                  }}
                  placeholder="Spouse name (optional)…"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                />
                <button
                  type="submit"
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add
                </button>
              </div>
            </form>

            {eligibleExistingPartners.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-emerald-200/80">
                <label
                  htmlFor="union-link-existing-spouse"
                  className="flex items-center gap-1 text-[11px] font-medium text-slate-700"
                >
                  <Link2 className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                  Or link an existing member
                </label>
                <div className="flex gap-1.5">
                  <select
                    id="union-link-existing-spouse"
                    value={existingPartnerId}
                    onChange={(e) => setExistingPartnerId(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="">Choose person…</option>
                    {eligibleExistingPartners.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!existingPartnerId}
                    onClick={() => {
                      if (
                        existingPartnerId &&
                        linkExistingPartnerToUnion(union.id, existingPartnerId)
                      ) {
                        setExistingPartnerId('');
                      }
                    }}
                    className="shrink-0 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                  >
                    Link
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Status Selector */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Relationship Status
          </p>
          <div className="flex flex-col gap-1">
            {ALL_STATUSES.map((st) => {
              const active = union.status === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => updateUnionStatus(union.id, st)}
                  aria-pressed={active}
                  className={[
                    'flex items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600',
                    active
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50',
                  ].join(' ')}
                >
                  <span className="shrink-0 bg-white rounded-md px-1 py-0.5 border border-slate-200">
                    <UnionGlyphSvg status={st} size={18} withLine />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold leading-tight">
                      {UNION_STATUS_LABELS[st]}
                    </div>
                    <div
                      className={[
                        'text-[10px] leading-tight mt-0.5',
                        active ? 'text-slate-300' : 'text-slate-500',
                      ].join(' ')}
                    >
                      {UNION_STATUS_DESCRIPTIONS[st]}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Children in Union */}
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Children ({children.length})
          </p>
          {children.length > 0 && (
            <ul className="space-y-1">
              {children.map(({ edge, child }) => (
                <li key={edge.id}>
                  <button
                    type="button"
                    onClick={() => selectMember(child.id)}
                    className="w-full flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left hover:bg-slate-100"
                  >
                    <span className="font-medium text-slate-800 truncate">
                      {child.name}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {edge.type === 'adoption' ? 'Adopted' : 'Biological'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => addChildToUnion(union.id, 'descendant')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 font-medium text-slate-800 hover:bg-slate-100"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              Add biological child
            </button>
            <button
              type="button"
              onClick={() => addChildToUnion(union.id, 'adoption')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-2 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              Add adopted child
            </button>
          </div>
        </div>

        {/* Remove Union */}
        <div className="border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => requestDeleteUnion(union.id)}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-semibold text-red-700 hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-red-600"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Remove union
          </button>
        </div>
      </div>
    </aside>
  );
}
