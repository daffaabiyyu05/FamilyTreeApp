import { AlertTriangle, GitBranch, Heart } from 'lucide-react';
import { UNION_STATUS_LABELS } from '../../types/family';
import { useFamilyStore } from '../../store/useFamilyStore';
import { NativeDialog } from './NativeDialog';

export function AppDialogs() {
  const members = useFamilyStore((s) => s.members);
  const unions = useFamilyStore((s) => s.unions);
  const pendingUnionChoice = useFamilyStore((s) => s.pendingUnionChoice);
  const resolveUnionChoice = useFamilyStore((s) => s.resolveUnionChoice);
  const cancelUnionChoice = useFamilyStore((s) => s.cancelUnionChoice);

  const pendingDeletion = useFamilyStore((s) => s.pendingDeletion);
  const confirmPendingDeletion = useFamilyStore((s) => s.confirmPendingDeletion);
  const cancelPendingDeletion = useFamilyStore((s) => s.cancelPendingDeletion);

  const parentForChoice = pendingUnionChoice
    ? members[pendingUnionChoice.parentMemberId]
    : null;

  return (
    <>
      {/* Multi-Union Picker Dialog (Section 4.1) */}
      <NativeDialog
        open={Boolean(pendingUnionChoice && parentForChoice)}
        onClose={cancelUnionChoice}
        title="Choose Parent Union"
      >
        {pendingUnionChoice && parentForChoice && (
          <div className="space-y-4 text-sm text-slate-700">
            <p>
              <strong>{parentForChoice.name}</strong> belongs to multiple unions. Which
              union should the new{' '}
              {pendingUnionChoice.childType === 'adoption' ? 'adopted' : 'biological'}{' '}
              child be attached to?
            </p>
            <div className="space-y-2">
              {pendingUnionChoice.candidateUnionIds.map((uid) => {
                const u = unions[uid];
                if (!u) return null;
                const otherPartners = u.partnerIds
                  .filter((pid) => pid !== parentForChoice.id)
                  .map((pid) => members[pid]?.name ?? 'Unknown');
                const title =
                  otherPartners.length > 0
                    ? `${parentForChoice.name} & ${otherPartners.join(', ')}`
                    : `${parentForChoice.name} (Single-parent unit)`;

                return (
                  <button
                    key={uid}
                    type="button"
                    onClick={() => resolveUnionChoice(uid)}
                    className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left hover:border-emerald-600 hover:bg-emerald-50/50 focus-visible:outline-2 focus-visible:outline-emerald-600 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2 font-semibold text-slate-900 text-xs">
                      <Heart className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                      {title}
                    </span>
                    <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {UNION_STATUS_LABELS[u.status]}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={cancelUnionChoice}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </NativeDialog>

      {/* Delete Confirmation + Disconnected Subgraph Warning Dialog (Section 7, #5) */}
      <NativeDialog
        open={Boolean(pendingDeletion)}
        onClose={cancelPendingDeletion}
        title="Confirm Removal"
        closedBy="closerequest"
      >
        {pendingDeletion && (
          <div className="space-y-4 text-sm text-slate-700">
            <p>
              Remove <strong>{pendingDeletion.label}</strong> from the tree? You can
              always undo this change with <kbd className="rounded border border-slate-300 bg-slate-100 px-1 py-0.5 text-[11px]">Ctrl+Z</kbd>.
            </p>

            {pendingDeletion.splitInfo.willSplit && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1"
              >
                <div className="flex items-center gap-1.5 font-bold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                  <span>Disconnected Family Branches Warning</span>
                </div>
                <p className="leading-relaxed">
                  Removing this {pendingDeletion.kind} will split the tree from{' '}
                  <strong>{pendingDeletion.splitInfo.componentsBefore}</strong>{' '}
                  {pendingDeletion.splitInfo.componentsBefore === 1 ? 'group' : 'groups'}{' '}
                  into{' '}
                  <strong>{pendingDeletion.splitInfo.componentsAfter}</strong>{' '}
                  disconnected subgraphs. They will remain laid out side-by-side so no
                  members are lost.
                </p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                autoFocus
                onClick={cancelPendingDeletion}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmPendingDeletion}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-red-600"
              >
                {pendingDeletion.splitInfo.willSplit && (
                  <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Remove
              </button>
            </div>
          </div>
        )}
      </NativeDialog>
    </>
  );
}
