import {
  memo,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  Heart,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react';
import type { Member, TemporalWarning } from '../../types/family';
import { useFamilyStore } from '../../store/useFamilyStore';
import { usePhotoUrl } from '../../hooks/usePhotoUrl';
import { formatLifespan, getInitials, LAYOUT_CONSTANTS } from '../../utils/connectorGeometry';
import { processImageFile } from '../../utils/photoProcessor';
import { savePhotoBlob } from '../../db/database';
import { parseYearInput } from '../../utils/validation';

export interface MemberNodeData extends Record<string, unknown> {
  member: Member;
  warnings: TemporalWarning[];
  hasChildren: boolean;
  isCollapsed: boolean;
  hiddenDescendantCount: number;
  isHighlighted: boolean;
  isFocal: boolean;
}

export type MemberFlowNode = Node<MemberNodeData, 'member'>;

export const MemberNode = memo(function MemberNode({
  data,
  selected,
}: NodeProps<MemberFlowNode>) {
  const {
    member,
    warnings,
    hasChildren,
    isCollapsed,
    hiddenDescendantCount,
    isHighlighted,
    isFocal,
  } = data;

  const editingMemberId = useFamilyStore((s) => s.editingMemberId);
  const setEditingMemberId = useFamilyStore((s) => s.setEditingMemberId);
  const updateMember = useFamilyStore((s) => s.updateMember);
  const addParent = useFamilyStore((s) => s.addParent);
  const addSpouse = useFamilyStore((s) => s.addSpouse);
  const addChild = useFamilyStore((s) => s.addChild);
  const toggleCollapseMember = useFamilyStore((s) => s.toggleCollapseMember);
  const selectMember = useFamilyStore((s) => s.selectMember);
  const showToast = useFamilyStore((s) => s.showToast);
  const bumpPhotoVersion = useFamilyStore((s) => s.bumpPhotoVersion);

  const photoUrl = usePhotoUrl(member.photoId);

  const isEditingName = editingMemberId === member.id;
  const [nameDraft, setNameDraft] = useState(member.name);
  const [isEditingYears, setIsEditingYears] = useState(false);
  const [birthDraft, setBirthDraft] = useState(
    member.birthYear != null ? String(member.birthYear) : ''
  );
  const [deathDraft, setDeathDraft] = useState(
    member.deathYear != null ? String(member.deathYear) : ''
  );
  const [yearError, setYearError] = useState<string | null>(null);
  const [isDragOverAvatar, setIsDragOverAvatar] = useState(false);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const birthInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNameDraft(member.name);
  }, [member.name]);

  useEffect(() => {
    setBirthDraft(member.birthYear != null ? String(member.birthYear) : '');
    setDeathDraft(member.deathYear != null ? String(member.deathYear) : '');
  }, [member.birthYear, member.deathYear]);

  // Immediately focus and select the name input when newly created or inline editing begins.
  // Waits until the node is visible (in case React Flow is settling layout) so focus always sticks.
  useEffect(() => {
    if (!isEditingName) return;
    let cancelled = false;
    let attempts = 0;

    const tryFocus = () => {
      if (cancelled) return;
      const el = nameInputRef.current;
      if (!el) return;
      const visible = window.getComputedStyle(el).visibility !== 'hidden';
      if (visible && document.activeElement !== el) {
        el.focus({ preventScroll: true });
        el.select();
      }
      if (document.activeElement !== el && attempts < 12) {
        attempts++;
        window.setTimeout(tryFocus, 40);
      }
    };

    tryFocus();
    const raf = window.requestAnimationFrame(tryFocus);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [isEditingName]);

  useEffect(() => {
    if (isEditingYears && birthInputRef.current) {
      birthInputRef.current.focus();
      birthInputRef.current.select();
    }
  }, [isEditingYears]);

  const commitName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== member.name) {
      updateMember(member.id, { name: trimmed });
    } else {
      setNameDraft(member.name);
    }
    setEditingMemberId(null);
  };

  const handleNameKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // IME-safe enter submission (prevents premature commit during CJK composition)
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      commitName();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setNameDraft(member.name);
      setEditingMemberId(null);
    }
  };

  const commitYears = () => {
    const parsedBirth = parseYearInput(birthDraft);
    const parsedDeath = parseYearInput(deathDraft);
    if (!parsedBirth.valid) {
      setYearError(parsedBirth.error ?? 'Invalid birth year');
      return;
    }
    if (!parsedDeath.valid) {
      setYearError(parsedDeath.error ?? 'Invalid death year');
      return;
    }
    setYearError(null);
    updateMember(member.id, {
      birthYear: parsedBirth.value,
      deathYear: parsedDeath.value,
    });
    setIsEditingYears(false);
  };

  const handleYearKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      commitYears();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setBirthDraft(member.birthYear != null ? String(member.birthYear) : '');
      setDeathDraft(member.deathYear != null ? String(member.deathYear) : '');
      setYearError(null);
      setIsEditingYears(false);
    }
  };

  const handleUploadImage = async (file: File) => {
    try {
      const processed = await processImageFile(file);
      await savePhotoBlob(processed);
      updateMember(member.id, { photoId: processed.id });
      bumpPhotoVersion();
      showToast(`Updated photo for ${member.name}.`, 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Unable to process image.',
        'error'
      );
    }
  };

  const handleAvatarDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverAvatar(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleUploadImage(file);
    }
  };

  const stopProp = (e: MouseEvent) => {
    e.stopPropagation();
  };

  const isDeceased = typeof member.deathYear === 'number';
  const lifespan = formatLifespan(member.birthYear, member.deathYear);

  return (
    <div
      style={{
        width: LAYOUT_CONSTANTS.MEMBER_WIDTH,
        minHeight: LAYOUT_CONSTANTS.MEMBER_HEIGHT,
      }}
      className="relative group"
    >
      {/* Connection Handles (visually clean, exact attachment points) */}
      <Handle
        type="target"
        position={Position.Top}
        id="top"
        className="!w-2 !h-2 !bg-transparent !border-0 !pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Left}
        id="left"
        className="!w-2 !h-2 !bg-transparent !border-0 !pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right"
        className="!w-2 !h-2 !bg-transparent !border-0 !pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        className="!w-2 !h-2 !bg-transparent !border-0 !pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-left"
        style={{ left: '28%' }}
        className="!w-2 !h-2 !bg-transparent !border-0 !pointer-events-none"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-right"
        style={{ left: '72%' }}
        className="!w-2 !h-2 !bg-transparent !border-0 !pointer-events-none"
      />

      {/* Contextual Quick-Add Actions (revealed on selection) */}
      {selected && (
        <>
          {/* Top: + Add Parent */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              addParent(member.id);
            }}
            aria-label={`Add parent for ${member.name}`}
            className="nodrag nopan absolute -top-9 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-white shadow-md hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors whitespace-nowrap min-h-[26px]"
          >
            <Plus className="w-3 h-3" aria-hidden="true" />
            Parent
          </button>

          {/* Right: + Add Spouse / Partner */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              addSpouse(member.id);
            }}
            aria-label={`Add spouse or partner for ${member.name}`}
            className="nodrag nopan absolute top-1/2 -right-24 -translate-y-1/2 z-20 inline-flex items-center gap-1 rounded-full bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white shadow-md hover:bg-emerald-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors whitespace-nowrap min-h-[26px]"
          >
            <Heart className="w-3 h-3" aria-hidden="true" />
            Spouse
          </button>

          {/* Bottom-left: + Add Child (Biological) */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              addChild(member.id, 'descendant');
            }}
            aria-label={`Add biological child for ${member.name}`}
            className="nodrag nopan absolute -bottom-9 left-1 z-20 inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-white shadow-md hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors whitespace-nowrap min-h-[26px]"
          >
            <UserPlus className="w-3 h-3" aria-hidden="true" />
            Child
          </button>

          {/* Bottom-right: + Add Child (Adopted) */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              addChild(member.id, 'adoption');
            }}
            aria-label={`Add adopted child for ${member.name}`}
            className="nodrag nopan absolute -bottom-9 right-1 z-20 inline-flex items-center gap-1 rounded-full bg-white border border-slate-400 border-dashed px-2.5 py-1 text-[11px] font-medium text-slate-700 shadow-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors whitespace-nowrap min-h-[26px]"
          >
            <Users className="w-3 h-3" aria-hidden="true" />
            Adopted
          </button>
        </>
      )}

      {/* Main Member Card */}
      <div
        onClick={() => selectMember(member.id)}
        className={[
          'relative flex items-center gap-3 rounded-xl border px-3.5 py-3 shadow-sm transition-all duration-150 select-none',
          isDeceased
            ? 'bg-slate-100/95 border-slate-300 text-slate-700'
            : 'bg-white border-slate-200/95 text-slate-900',
          selected
            ? 'ring-2 ring-slate-800 border-slate-800 shadow-md'
            : 'hover:border-slate-400 hover:shadow',
          isHighlighted ? 'ring-4 ring-emerald-400/80 border-emerald-600' : '',
        ].join(' ')}
        style={{
          width: LAYOUT_CONSTANTS.MEMBER_WIDTH,
          minHeight: LAYOUT_CONSTANTS.MEMBER_HEIGHT,
        }}
      >
        {/* Subtle Focal Badge when lineage filter focuses this member */}
        {isFocal && (
          <span
            className="absolute -top-2.5 left-3 rounded-full bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white shadow-xs"
            title="Current lineage filter focus"
          >
            Focus
          </span>
        )}

        {/* Temporal Warning Badge (non-blocking) */}
        {warnings.length > 0 && (
          <span
            className="absolute -top-2.5 right-2.5 inline-flex items-center gap-0.5 rounded-full bg-amber-100 border border-amber-400 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 shadow-xs"
            title={warnings.map((w) => w.message).join(' ')}
            aria-label={`Timeline warning: ${warnings[0].message}`}
          >
            <AlertTriangle className="w-3 h-3 text-amber-700" aria-hidden="true" />
            Check dates
          </span>
        )}

        {/* Avatar Circle (Click or Drag-and-Drop to Upload Photo) */}
        <div className="relative shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
            className="hidden"
            aria-label={`Upload photo for ${member.name}`}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleUploadImage(file);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragOverAvatar(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragOverAvatar(false);
            }}
            onDrop={handleAvatarDrop}
            aria-label={
              photoUrl
                ? `Replace photo for ${member.name}`
                : `Upload photo for ${member.name}`
            }
            title="Click or drop an image to set portrait"
            className={[
              'nodrag nopan relative w-12 h-12 rounded-full overflow-hidden flex items-center justify-center border-2 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600',
              isDragOverAvatar
                ? 'border-emerald-500 ring-4 ring-emerald-200 scale-105'
                : isDeceased
                  ? 'border-slate-300 bg-slate-200 text-slate-600'
                  : 'border-slate-200 bg-slate-100 text-slate-700 hover:border-emerald-500',
            ].join(' ')}
          >
            {photoUrl ? (
              <img
                src={photoUrl}
                alt={member.name}
                className={[
                  'w-full h-full object-cover',
                  isDeceased ? 'grayscale-[25%]' : '',
                ].join(' ')}
              />
            ) : (
              <span className="text-sm font-semibold tracking-tight">
                {getInitials(member.name)}
              </span>
            )}
            <span className="absolute inset-0 bg-slate-900/45 text-white opacity-0 hover:opacity-100 focus-visible:opacity-100 flex items-center justify-center transition-opacity">
              <Camera className="w-4 h-4" aria-hidden="true" />
            </span>
          </button>
        </div>

        {/* Name & Years (Inline Editable) */}
        <div className="min-w-0 flex-1 flex flex-col justify-center gap-1">
          {isEditingName ? (
            <input
              ref={nameInputRef}
              type="text"
              autoFocus
              value={nameDraft}
              maxLength={200}
              aria-label="Member name"
              onClick={stopProp}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={handleNameKeyDown}
              className="nodrag nopan w-full rounded border border-emerald-600 bg-white px-1.5 py-0.5 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-300"
            />
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                selectMember(member.id);
                setEditingMemberId(member.id);
              }}
              aria-label={`Edit name ${member.name}`}
              title="Click to rename inline"
              className="nodrag nopan text-left text-sm font-semibold leading-tight text-slate-900 truncate rounded px-0.5 -mx-0.5 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-600"
            >
              {member.name}
            </button>
          )}

          {isEditingYears ? (
            <div
              onClick={stopProp}
              className="nodrag nopan flex flex-col gap-1"
            >
              <div className="flex items-center gap-1">
                <input
                  ref={birthInputRef}
                  type="text"
                  inputMode="numeric"
                  placeholder="Born"
                  aria-label={`Birth year for ${member.name}`}
                  value={birthDraft}
                  onChange={(e) => setBirthDraft(e.target.value)}
                  onKeyDown={handleYearKeyDown}
                  className="w-14 rounded border border-slate-300 bg-white px-1 py-0.5 text-[11px] text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <span className="text-[11px] text-slate-400">–</span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Died"
                  aria-label={`Death year for ${member.name}`}
                  value={deathDraft}
                  onChange={(e) => setDeathDraft(e.target.value)}
                  onKeyDown={handleYearKeyDown}
                  onBlur={() => {
                    // Commit when leaving the inline years editor unless focus moved inside
                  }}
                  className="w-14 rounded border border-slate-300 bg-white px-1 py-0.5 text-[11px] text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={commitYears}
                  aria-label="Save years"
                  className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-slate-700"
                >
                  OK
                </button>
              </div>
              {yearError && (
                <span className="text-[10px] text-red-600 leading-tight">
                  {yearError}
                </span>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                selectMember(member.id);
                setIsEditingYears(true);
              }}
              aria-label={
                lifespan
                  ? `Edit lifespan ${lifespan} for ${member.name}`
                  : `Add birth or death year for ${member.name}`
              }
              title="Click to edit birth / death years"
              className={[
                'nodrag nopan text-left text-xs leading-tight rounded px-0.5 -mx-0.5 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-600 truncate',
                lifespan
                  ? 'text-slate-600 font-medium'
                  : 'text-slate-400 opacity-75 group-hover:opacity-100',
              ].join(' ')}
            >
              {lifespan || '+ Add years'}
            </button>
          )}

          {member.notes && !isEditingYears && (
            <p className="text-[11px] text-slate-500 truncate" title={member.notes}>
              {member.notes}
            </p>
          )}
        </div>

        {/* Collapse / Expand Descendants Pill (+N badge when collapsed) */}
        {(hasChildren || isCollapsed) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleCollapseMember(member.id);
            }}
            aria-label={
              isCollapsed
                ? `Expand ${hiddenDescendantCount} hidden descendants of ${member.name}`
                : `Collapse descendants of ${member.name}`
            }
            aria-expanded={!isCollapsed}
            title={
              isCollapsed
                ? `Expand +${hiddenDescendantCount} descendants`
                : 'Collapse descendants'
            }
            className={[
              'nodrag nopan absolute -bottom-3 right-3 z-10 inline-flex items-center gap-0.5 rounded-full border text-[10px] font-semibold shadow-xs transition-all min-h-[22px] px-1.5',
              isCollapsed
                ? 'bg-emerald-700 border-emerald-800 text-white hover:bg-emerald-600'
                : 'bg-white border-slate-300 text-slate-600 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-slate-100',
            ].join(' ')}
          >
            {isCollapsed ? (
              <>
                <ChevronDown className="w-3 h-3" aria-hidden="true" />
                <span>+{hiddenDescendantCount}</span>
              </>
            ) : (
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </div>
  );
});
