import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  Filter,
  Heart,
  Link2,
  Plus,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  UNION_STATUS_LABELS,
  type ParentChildType,
  type UnionStatus,
} from '../../types/family';
import { useFamilyStore } from '../../store/useFamilyStore';
import { usePhotoUrl } from '../../hooks/usePhotoUrl';
import {
  detectTemporalWarnings,
  getParentEdgesForMember,
  getUnionsForMember,
  hasDescendants,
} from '../../utils/graphAlgorithms';
import { getInitials } from '../../utils/connectorGeometry';
import { parseYearInput } from '../../utils/validation';
import { processImageFile } from '../../utils/photoProcessor';
import { deletePhotoBlob, savePhotoBlob } from '../../db/database';

const ALL_STATUSES: UnionStatus[] = [
  'married',
  'divorced',
  'separated',
  'widowed',
  'unknown',
];

export function MemberInspector() {
  const selectedMemberId = useFamilyStore((s) => s.selectedMemberId);
  const members = useFamilyStore((s) => s.members);
  const unions = useFamilyStore((s) => s.unions);
  const edges = useFamilyStore((s) => s.edges);
  const collapsedMemberIds = useFamilyStore((s) => s.collapsedMemberIds);

  const selectMember = useFamilyStore((s) => s.selectMember);
  const updateMember = useFamilyStore((s) => s.updateMember);
  const addParent = useFamilyStore((s) => s.addParent);
  const addSpouse = useFamilyStore((s) => s.addSpouse);
  const addChild = useFamilyStore((s) => s.addChild);
  const linkExistingPartner = useFamilyStore((s) => s.linkExistingPartner);
  const linkExistingChild = useFamilyStore((s) => s.linkExistingChild);
  const updateUnionStatus = useFamilyStore((s) => s.updateUnionStatus);
  const updateEdgeType = useFamilyStore((s) => s.updateEdgeType);
  const requestDeleteMember = useFamilyStore((s) => s.requestDeleteMember);
  const requestDeleteEdge = useFamilyStore((s) => s.requestDeleteEdge);
  const requestDeleteUnion = useFamilyStore((s) => s.requestDeleteUnion);
  const toggleCollapseMember = useFamilyStore((s) => s.toggleCollapseMember);
  const setLineageFilter = useFamilyStore((s) => s.setLineageFilter);
  const showToast = useFamilyStore((s) => s.showToast);
  const bumpPhotoVersion = useFamilyStore((s) => s.bumpPhotoVersion);

  const member = selectedMemberId ? members[selectedMemberId] : null;
  const photoUrl = usePhotoUrl(member?.photoId);

  const [nameDraft, setNameDraft] = useState('');
  const [birthDraft, setBirthDraft] = useState('');
  const [deathDraft, setDeathDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [yearError, setYearError] = useState<string | null>(null);

  // Link existing member sub-panel
  const [linkPartnerId, setLinkPartnerId] = useState('');
  const [linkPartnerStatus, setLinkPartnerStatus] = useState<UnionStatus>('married');
  const [linkChildUnionId, setLinkChildUnionId] = useState('');
  const [linkChildId, setLinkChildId] = useState('');
  const [linkChildType, setLinkChildType] = useState<ParentChildType>('descendant');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!member) return;
    setNameDraft(member.name);
    setBirthDraft(member.birthYear != null ? String(member.birthYear) : '');
    setDeathDraft(member.deathYear != null ? String(member.deathYear) : '');
    setNotesDraft(member.notes ?? '');
    setYearError(null);
    setLinkPartnerId('');
    setLinkChildId('');
  }, [member]);

  const memberWarnings = useMemo(() => {
    if (!member) return [];
    return detectTemporalWarnings(members, unions, edges).filter(
      (w) => w.memberId === member.id || w.relatedMemberId === member.id
    );
  }, [member, members, unions, edges]);

  const memberUnions = useMemo(
    () => (member ? getUnionsForMember(member.id, unions) : []),
    [member, unions]
  );

  const parentEdges = useMemo(
    () => (member ? getParentEdgesForMember(member.id, edges) : []),
    [member, edges]
  );

  const otherMembers = useMemo(() => {
    if (!member) return [];
    return Object.values(members)
      .filter((m) => m.id !== member.id)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [member, members]);

  useEffect(() => {
    if (memberUnions.length > 0 && !memberUnions.some((u) => u.id === linkChildUnionId)) {
      setLinkChildUnionId(memberUnions[0].id);
    } else if (memberUnions.length === 0) {
      setLinkChildUnionId('');
    }
  }, [memberUnions, linkChildUnionId]);

  if (!member) return null;

  const isCollapsed = collapsedMemberIds.includes(member.id);
  const memberHasChildren = hasDescendants(member.id, unions, edges);

  const handleSaveDetails = () => {
    const pb = parseYearInput(birthDraft);
    const pd = parseYearInput(deathDraft);
    if (!pb.valid) {
      setYearError(pb.error ?? 'Invalid birth year');
      return;
    }
    if (!pd.valid) {
      setYearError(pd.error ?? 'Invalid death year');
      return;
    }
    setYearError(null);
    updateMember(member.id, {
      name: nameDraft.trim() || member.name,
      birthYear: pb.value,
      deathYear: pd.value,
      notes: notesDraft,
    });
  };

  const handlePhotoUpload = async (file: File) => {
    try {
      const processed = await processImageFile(file);
      await savePhotoBlob(processed);
      updateMember(member.id, { photoId: processed.id });
      bumpPhotoVersion();
      showToast(`Updated photo for ${member.name}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to upload photo.', 'error');
    }
  };

  const handleRemovePhoto = async () => {
    if (!member.photoId) return;
    const oldId = member.photoId;
    updateMember(member.id, { photoId: null });
    try {
      await deletePhotoBlob(oldId);
    } catch {
      // Non-critical cleanup
    }
    bumpPhotoVersion();
  };

  return (
    <aside
      aria-label={`Details for ${member.name}`}
      className="z-20 w-80 shrink-0 border-l border-slate-200 bg-white flex flex-col h-full overflow-y-auto shadow-xs"
    >
      {/* Inspector Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 sticky top-0 bg-white z-10">
        <h2 className="text-sm font-bold text-slate-900 truncate">Member Details</h2>
        <button
          type="button"
          onClick={() => selectMember(null)}
          aria-label="Close member inspector"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-emerald-600"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 space-y-5 text-xs">
        {/* Temporal Warnings */}
        {memberWarnings.length > 0 && (
          <div
            role="status"
            className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-1 text-amber-950"
          >
            <div className="flex items-center gap-1.5 font-semibold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>Timeline Warning</span>
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
              {memberWarnings.map((w) => (
                <li key={w.id}>{w.message}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Portrait Photo */}
        <div className="flex items-center gap-3">
          <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-slate-200 bg-slate-100 flex items-center justify-center shrink-0">
            {photoUrl ? (
              <img
                src={photoUrl}
                alt={member.name}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-base font-bold text-slate-500">
                {getInitials(member.name)}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handlePhotoUpload(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              {photoUrl ? 'Replace Photo' : 'Upload Photo'}
            </button>
            {photoUrl && (
              <button
                type="button"
                onClick={() => void handleRemovePhoto()}
                className="text-left text-[11px] text-red-600 hover:underline px-0.5"
              >
                Remove photo
              </button>
            )}
          </div>
        </div>

        {/* Editable Fields */}
        <div className="space-y-3">
          <div>
            <label htmlFor="inspector-name" className="block font-semibold text-slate-700 mb-1">
              Full Name
            </label>
            <input
              id="inspector-name"
              type="text"
              maxLength={200}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={handleSaveDetails}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  e.preventDefault();
                  handleSaveDetails();
                }
              }}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-200"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="inspector-birth" className="block font-semibold text-slate-700 mb-1">
                Birth Year
              </label>
              <input
                id="inspector-birth"
                type="text"
                inputMode="numeric"
                placeholder="e.g. 1954"
                value={birthDraft}
                onChange={(e) => setBirthDraft(e.target.value)}
                onBlur={handleSaveDetails}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    e.preventDefault();
                    handleSaveDetails();
                  }
                }}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="inspector-death" className="block font-semibold text-slate-700 mb-1">
                Death Year
              </label>
              <input
                id="inspector-death"
                type="text"
                inputMode="numeric"
                placeholder="Living / blank"
                value={deathDraft}
                onChange={(e) => setDeathDraft(e.target.value)}
                onBlur={handleSaveDetails}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    e.preventDefault();
                    handleSaveDetails();
                  }
                }}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          {yearError && (
            <p className="text-[11px] text-red-600 font-medium" role="alert">
              {yearError}
            </p>
          )}

          <div>
            <label htmlFor="inspector-notes" className="block font-semibold text-slate-700 mb-1">
              Notes
            </label>
            <textarea
              id="inspector-notes"
              rows={3}
              maxLength={2000}
              placeholder="Optional biographical note…"
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              onBlur={handleSaveDetails}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none resize-y"
            />
          </div>
        </div>

        {/* Quick Add Relatives */}
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Quick Add Relatives
          </h3>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => addParent(member.id)}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-medium text-slate-800 hover:bg-slate-100"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Parent
            </button>
            <button
              type="button"
              onClick={() => addSpouse(member.id)}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1.5 font-medium text-emerald-900 hover:bg-emerald-100"
            >
              <Heart className="w-3.5 h-3.5" aria-hidden="true" />
              Spouse
            </button>
            <button
              type="button"
              onClick={() => addChild(member.id, 'descendant')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-medium text-slate-800 hover:bg-slate-100"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              Child (Bio)
            </button>
            <button
              type="button"
              onClick={() => addChild(member.id, 'adoption')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-2 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              Adopted
            </button>
          </div>
        </div>

        {/* Existing Unions & Parent Connections */}
        {(memberUnions.length > 0 || parentEdges.length > 0) && (
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Relationships
            </h3>

            {parentEdges.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500">Parents</p>
                {parentEdges.map((edge) => {
                  const u = unions[edge.unionId];
                  const pNames = (u?.partnerIds ?? [])
                    .map((pid) => members[pid]?.name ?? 'Unknown')
                    .join(' & ');
                  return (
                    <div
                      key={edge.id}
                      className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-800 truncate">{pNames}</p>
                        <button
                          type="button"
                          onClick={() =>
                            updateEdgeType(
                              edge.id,
                              edge.type === 'descendant' ? 'adoption' : 'descendant'
                            )
                          }
                          className="text-[10px] font-semibold text-emerald-700 hover:underline"
                          title="Toggle biological / adopted"
                        >
                          {edge.type === 'adoption' ? 'Adopted (switch)' : 'Biological (switch)'}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => requestDeleteEdge(edge.id)}
                        aria-label={`Remove parent link to ${pNames}`}
                        className="p-1 text-slate-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {memberUnions.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500">Unions</p>
                {memberUnions.map((u) => {
                  const partnerNames = u.partnerIds
                    .filter((pid) => pid !== member.id)
                    .map((pid) => members[pid]?.name ?? 'Unknown');
                  const label =
                    partnerNames.length > 0
                      ? `With ${partnerNames.join(' & ')}`
                      : 'Single-parent unit';
                  return (
                    <div
                      key={u.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-medium text-slate-800 truncate">{label}</span>
                        <button
                          type="button"
                          onClick={() => requestDeleteUnion(u.id)}
                          aria-label={`Remove ${label}`}
                          className="p-1 text-slate-400 hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <select
                        aria-label={`Status for ${label}`}
                        value={u.status}
                        onChange={(e) =>
                          updateUnionStatus(u.id, e.target.value as UnionStatus)
                        }
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
                      >
                        {ALL_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {UNION_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Link Existing Members (Supports Pedigree Collapse, Dual Parentage, Cross-Gen Marriages) */}
        {otherMembers.length > 0 && (
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              Link Existing Member
            </h3>

            {/* Link existing partner */}
            <div className="space-y-1.5 rounded-lg border border-slate-200 p-2.5 bg-slate-50/50">
              <label htmlFor="link-existing-partner" className="block text-[11px] font-semibold text-slate-700">
                As Partner / Spouse
              </label>
              <select
                id="link-existing-partner"
                value={linkPartnerId}
                onChange={(e) => setLinkPartnerId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="">Choose person…</option>
                {otherMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <div className="flex gap-1.5">
                <select
                  aria-label="Partner union status"
                  value={linkPartnerStatus}
                  onChange={(e) => setLinkPartnerStatus(e.target.value as UnionStatus)}
                  className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                >
                  {ALL_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {UNION_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!linkPartnerId}
                  onClick={() => {
                    if (linkPartnerId && linkExistingPartner(member.id, linkPartnerId, linkPartnerStatus)) {
                      setLinkPartnerId('');
                    }
                  }}
                  className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 disabled:opacity-40"
                >
                  Link
                </button>
              </div>
            </div>

            {/* Link existing child (with DAG cycle check + adoption support) */}
            {memberUnions.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-slate-200 p-2.5 bg-slate-50/50">
                <label htmlFor="link-existing-child" className="block text-[11px] font-semibold text-slate-700">
                  Link Existing Child to Union
                </label>
                {memberUnions.length > 1 && (
                  <select
                    aria-label="Choose union for existing child"
                    value={linkChildUnionId}
                    onChange={(e) => setLinkChildUnionId(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                  >
                    {memberUnions.map((u) => {
                      const other = u.partnerIds
                        .filter((pid) => pid !== member.id)
                        .map((pid) => members[pid]?.name ?? 'Unknown')
                        .join(' & ');
                      return (
                        <option key={u.id} value={u.id}>
                          {other ? `With ${other}` : 'Single-parent unit'} ({u.status})
                        </option>
                      );
                    })}
                  </select>
                )}
                <select
                  id="link-existing-child"
                  value={linkChildId}
                  onChange={(e) => setLinkChildId(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">Choose person…</option>
                  {otherMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1.5">
                  <select
                    aria-label="Child relationship type"
                    value={linkChildType}
                    onChange={(e) => setLinkChildType(e.target.value as ParentChildType)}
                    className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                  >
                    <option value="descendant">Biological</option>
                    <option value="adoption">Adopted</option>
                  </select>
                  <button
                    type="button"
                    disabled={!linkChildId || !linkChildUnionId}
                    onClick={() => {
                      if (
                        linkChildId &&
                        linkChildUnionId &&
                        linkExistingChild(linkChildUnionId, linkChildId, linkChildType)
                      ) {
                        setLinkChildId('');
                      }
                    }}
                    className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 disabled:opacity-40"
                  >
                    Link
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Branch & View Actions */}
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Subtree View
          </h3>
          <div className="flex flex-col gap-1.5">
            {memberHasChildren && (
              <button
                type="button"
                onClick={() => toggleCollapseMember(member.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-50"
              >
                {isCollapsed ? (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    Expand descendants
                  </>
                ) : (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                    Collapse descendants
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setLineageFilter({
                  mode: 'immediate',
                  focalMemberId: member.id,
                  depth: 1,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-50"
            >
              <Filter className="w-3.5 h-3.5" aria-hidden="true" />
              Focus lineage on {member.name}
            </button>
          </div>
        </div>

        {/* Delete Member */}
        <div className="border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => requestDeleteMember(member.id)}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-red-600"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Delete {member.name}…
          </button>
        </div>
      </div>
    </aside>
  );
}
