import { create } from 'zustand';
import { temporal } from 'zundo';
import type {
  ChildOrderMode,
  FamilyTreeState,
  GraphSnapshot,
  LineageFilter,
  Member,
  MemberPosition,
  ParentChildEdge,
  ParentChildType,
  PhotoBlob,
  Union,
  UnionStatus,
} from '../types/family';
import {
  checkEdgeDeletionSplit,
  checkMemberDeletionSplit,
  checkUnionDeletionSplit,
  getParentEdgesForMember,
  getUnionsForMember,
  hasAncestryCycle,
  wouldCreateCycle,
  type SplitCheckResult,
} from '../utils/graphAlgorithms';
import {
  clearAllLocalData,
  getMetaValue,
  loadPrimaryTree,
  replaceTreeAtomically,
  requestPersistentStorage,
  setMetaValue,
} from '../db/database';
import { createSampleFamilyTree } from '../utils/sampleData';
import { SECURITY_LIMITS } from '../utils/validation';

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const SIGNIFICANT_EDITS_THRESHOLD = 15;

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface PendingUnionChoice {
  parentMemberId: string;
  childType: ParentChildType;
  candidateUnionIds: string[];
}

export interface PendingDeletion {
  kind: 'member' | 'union' | 'edge';
  id: string;
  label: string;
  splitInfo: SplitCheckResult;
}

export interface ToastMessage {
  id: number;
  message: string;
  variant: 'info' | 'warning' | 'error' | 'success';
}

export interface FamilyStoreState extends GraphSnapshot {
  schemaVersion: '1.0.0';
  treeName: string;

  // Hydration & persistence status (excluded from zundo history)
  hydrated: boolean;
  saveStatus: 'saved' | 'saving' | 'error';
  lastSavedAt: string | null;
  persistentStorageGranted: boolean;
  editsSinceExport: number;
  lastExportAt: string | null;
  backupReminderDismissedAt: string | null;
  backupReminderVisible: boolean;
  photoVersion: number;

  // Selection, editing, and focus state (excluded from zundo history)
  selectedMemberId: string | null;
  selectedUnionId: string | null;
  editingMemberId: string | null;
  focusRequest: { memberId: string; nonce: number } | null;
  highlightedMemberId: string | null;
  collapsedMemberIds: string[];
  lineageFilter: LineageFilter;
  childOrderMode: ChildOrderMode;
  pendingUnionChoice: PendingUnionChoice | null;
  pendingDeletion: PendingDeletion | null;
  toast: ToastMessage | null;
  liveAnnouncement: string;

  // Actions
  hydrate: () => Promise<void>;
  setTreeName: (name: string) => void;
  setSaveStatus: (status: 'saved' | 'saving' | 'error', savedAt?: string) => void;
  selectMember: (memberId: string | null) => void;
  selectUnion: (unionId: string | null) => void;
  setEditingMemberId: (memberId: string | null) => void;
  requestFocusMember: (memberId: string) => void;
  clearHighlight: () => void;
  showToast: (message: string, variant?: ToastMessage['variant']) => void;
  dismissToast: () => void;
  announce: (text: string) => void;
  bumpPhotoVersion: () => void;

  // Graph mutations
  addFirstMember: (initialName?: string) => string;
  addSpouse: (memberId: string) => string | null;
  addParent: (memberId: string) => string | null;
  addChild: (
    memberId: string,
    type: ParentChildType,
    chosenUnionId?: string
  ) => string | null;
  addChildToUnion: (unionId: string, type: ParentChildType) => string | null;
  addPartnerToUnion: (unionId: string, name?: string) => string | null;
  linkExistingPartnerToUnion: (unionId: string, partnerId: string) => boolean;
  resolveUnionChoice: (unionId: string) => void;
  cancelUnionChoice: () => void;
  linkExistingPartner: (
    memberId: string,
    partnerId: string,
    status?: UnionStatus
  ) => boolean;
  linkExistingChild: (
    unionId: string,
    childId: string,
    type: ParentChildType
  ) => boolean;
  updateMember: (
    memberId: string,
    patch: Partial<Pick<Member, 'name' | 'birthYear' | 'deathYear' | 'notes' | 'photoId'>>
  ) => void;
  updateMemberPosition: (memberId: string, position: MemberPosition | null) => void;
  resetAutoLayout: () => void;
  setChildOrderMode: (mode: ChildOrderMode) => void;
  updateUnionStatus: (unionId: string, status: UnionStatus) => void;
  updateEdgeType: (edgeId: string, type: ParentChildType) => void;

  // Deletion & split safety
  requestDeleteMember: (memberId: string) => void;
  requestDeleteUnion: (unionId: string) => void;
  requestDeleteEdge: (edgeId: string) => void;
  confirmPendingDeletion: () => void;
  cancelPendingDeletion: () => void;

  // Filtering & collapsing
  toggleCollapseMember: (memberId: string) => void;
  expandAllCollapsed: () => void;
  setLineageFilter: (patch: Partial<LineageFilter>) => void;
  resetLineageFilter: () => void;

  // Tree lifecycle & backups
  replaceEntireTree: (state: FamilyTreeState, newPhotos?: PhotoBlob[]) => Promise<void>;
  loadSampleTree: () => void;
  resetToStartPage: () => Promise<void>;
  markExportCompleted: () => Promise<void>;
  dismissBackupReminder: () => Promise<void>;
  recordGraphEdit: () => void;
}

let toastCounter = 1;

function shouldShowBackupReminder(
  memberCount: number,
  editsSinceExport: number,
  lastExportAt: string | null,
  dismissedAt: string | null
): boolean {
  if (memberCount < 3) return false;
  const now = Date.now();
  if (dismissedAt) {
    const dismissedMs = Date.parse(dismissedAt);
    if (!Number.isNaN(dismissedMs) && now - dismissedMs < 24 * 60 * 60 * 1000) {
      return false;
    }
  }
  if (editsSinceExport >= SIGNIFICANT_EDITS_THRESHOLD) {
    return true;
  }
  if (lastExportAt) {
    const lastMs = Date.parse(lastExportAt);
    if (!Number.isNaN(lastMs) && now - lastMs >= FOURTEEN_DAYS_MS) {
      return true;
    }
  }
  return false;
}

export const useFamilyStore = create<FamilyStoreState>()(
  temporal(
    (set, get) => ({
      schemaVersion: '1.0.0',
      treeName: 'My Family Tree',
      members: {},
      unions: {},
      edges: {},

      hydrated: false,
      saveStatus: 'saved',
      lastSavedAt: null,
      persistentStorageGranted: false,
      editsSinceExport: 0,
      lastExportAt: null,
      backupReminderDismissedAt: null,
      backupReminderVisible: false,
      photoVersion: 0,

      selectedMemberId: null,
      selectedUnionId: null,
      editingMemberId: null,
      focusRequest: null,
      highlightedMemberId: null,
      collapsedMemberIds: [],
      lineageFilter: {
        mode: 'all',
        focalMemberId: null,
        depth: null,
      },
      childOrderMode: 'auto',
      pendingUnionChoice: null,
      pendingDeletion: null,
      toast: null,
      liveAnnouncement: '',

      hydrate: async () => {
        const persisted = await requestPersistentStorage();
        const [storedTree, editsSinceExport, lastExportAt, dismissedAt, savedOrderMode] =
          await Promise.all([
            loadPrimaryTree(),
            getMetaValue<number>('editsSinceExport', 0),
            getMetaValue<string | null>('lastExportAt', null),
            getMetaValue<string | null>('backupReminderDismissedAt', null),
            getMetaValue<string | null>('childOrderMode', 'auto'),
          ]);
        const childOrderMode: ChildOrderMode =
          savedOrderMode === 'oldest-first' ? 'oldest-first' : 'auto';

        if (storedTree) {
          const memberCount = Object.keys(storedTree.members).length;
          set({
            schemaVersion: '1.0.0',
            treeName: storedTree.treeName || 'My Family Tree',
            members: storedTree.members,
            unions: storedTree.unions,
            edges: storedTree.edges,
            hydrated: true,
            saveStatus: 'saved',
            persistentStorageGranted: persisted,
            editsSinceExport,
            lastExportAt,
            backupReminderDismissedAt: dismissedAt,
            childOrderMode,
            backupReminderVisible: shouldShowBackupReminder(
              memberCount,
              editsSinceExport,
              lastExportAt,
              dismissedAt
            ),
          });
          // Clear initial hydration transition from undo history
          useFamilyStore.temporal.getState().clear();
        } else {
          set({
            hydrated: true,
            saveStatus: 'saved',
            persistentStorageGranted: persisted,
            editsSinceExport,
            lastExportAt,
            backupReminderDismissedAt: dismissedAt,
            childOrderMode,
            backupReminderVisible: false,
          });
          useFamilyStore.temporal.getState().clear();
        }
      },

      setTreeName: (name: string) => {
        const cleaned = name.trim().slice(0, SECURITY_LIMITS.MAX_TREE_NAME_LENGTH) || 'My Family Tree';
        set({ treeName: cleaned });
      },

      setSaveStatus: (status, savedAt) =>
        set((s) => ({
          saveStatus: status,
          lastSavedAt: savedAt ?? s.lastSavedAt,
        })),

      selectMember: (memberId) =>
        set({
          selectedMemberId: memberId,
          selectedUnionId: null,
        }),

      selectUnion: (unionId) =>
        set({
          selectedUnionId: unionId,
          selectedMemberId: null,
        }),

      setEditingMemberId: (memberId) => set({ editingMemberId: memberId }),

      requestFocusMember: (memberId) =>
        set({
          selectedMemberId: memberId,
          selectedUnionId: null,
          highlightedMemberId: memberId,
          focusRequest: { memberId, nonce: Date.now() + Math.random() },
        }),

      clearHighlight: () => set({ highlightedMemberId: null }),

      showToast: (message, variant = 'info') =>
        set({
          toast: { id: ++toastCounter, message, variant },
          liveAnnouncement: message,
        }),

      dismissToast: () => set({ toast: null }),

      announce: (text) => set({ liveAnnouncement: text }),

      bumpPhotoVersion: () => set((s) => ({ photoVersion: s.photoVersion + 1 })),

      recordGraphEdit: () => {
        const state = get();
        const nextEdits = state.editsSinceExport + 1;
        const memberCount = Object.keys(state.members).length;
        const visible = shouldShowBackupReminder(
          memberCount,
          nextEdits,
          state.lastExportAt,
          state.backupReminderDismissedAt
        );
        set({ editsSinceExport: nextEdits, backupReminderVisible: visible });
        void setMetaValue('editsSinceExport', nextEdits);
      },

      addFirstMember: (initialName = 'New Member') => {
        const now = new Date().toISOString();
        const id = createId('m');
        const member: Member = {
          id,
          name: initialName,
          photoId: null,
          birthYear: null,
          deathYear: null,
          notes: '',
          position: null,
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({
          members: { ...s.members, [id]: member },
          selectedMemberId: id,
          selectedUnionId: null,
          editingMemberId: id,
          liveAnnouncement: 'Added first family member. Type a name and press Enter.',
        }));
        get().recordGraphEdit();
        return id;
      },

      addSpouse: (memberId) => {
        const state = get();
        if (!state.members[memberId]) return null;

        const now = new Date().toISOString();
        const spouseId = createId('m');
        const unionId = createId('u');

        const newMember: Member = {
          id: spouseId,
          name: 'New Partner',
          photoId: null,
          birthYear: null,
          deathYear: null,
          notes: '',
          position: null,
          createdAt: now,
          updatedAt: now,
        };

        const newUnion: Union = {
          id: unionId,
          partnerIds: [memberId, spouseId],
          status: 'married',
        };

        set((s) => ({
          members: { ...s.members, [spouseId]: newMember },
          unions: { ...s.unions, [unionId]: newUnion },
          selectedMemberId: spouseId,
          selectedUnionId: null,
          editingMemberId: spouseId,
          liveAnnouncement: `Added partner for ${state.members[memberId].name}.`,
        }));
        get().recordGraphEdit();
        return spouseId;
      },

      addParent: (memberId) => {
        const state = get();
        const child = state.members[memberId];
        if (!child) return null;

        const now = new Date().toISOString();
        const parentId = createId('m');
        const newParent: Member = {
          id: parentId,
          name: 'New Parent',
          photoId: null,
          birthYear: null,
          deathYear: null,
          notes: '',
          position: null,
          createdAt: now,
          updatedAt: now,
        };

        const parentEdges = getParentEdgesForMember(memberId, state.edges);
        // Look for an existing 1-partner parent union to complete the couple
        const singleParentEdge = parentEdges.find((e) => {
          const u = state.unions[e.unionId];
          return u && u.partnerIds.length === 1;
        });

        if (singleParentEdge) {
          const existingUnion = state.unions[singleParentEdge.unionId];
          const updatedUnion: Union = {
            ...existingUnion,
            partnerIds: [...existingUnion.partnerIds, parentId],
            status: existingUnion.status === 'unknown' ? 'married' : existingUnion.status,
          };

          set((s) => ({
            members: { ...s.members, [parentId]: newParent },
            unions: { ...s.unions, [updatedUnion.id]: updatedUnion },
            selectedMemberId: parentId,
            selectedUnionId: null,
            editingMemberId: parentId,
            liveAnnouncement: `Added second parent for ${child.name}.`,
          }));
          get().recordGraphEdit();
          return parentId;
        }

        // Check if member already has a 2-partner biological parent union -> create adoptive parent union for dual parentage
        const hasTwoBioParents = parentEdges.some((e) => {
          const u = state.unions[e.unionId];
          return e.type === 'descendant' && u && u.partnerIds.length === 2;
        });

        const unionId = createId('u');
        const edgeId = createId('e');
        const edgeType: ParentChildType = hasTwoBioParents ? 'adoption' : 'descendant';

        const newUnion: Union = {
          id: unionId,
          partnerIds: [parentId],
          status: 'unknown',
        };
        const newEdge: ParentChildEdge = {
          id: edgeId,
          unionId,
          childId: memberId,
          type: edgeType,
        };

        set((s) => ({
          members: { ...s.members, [parentId]: newParent },
          unions: { ...s.unions, [unionId]: newUnion },
          edges: { ...s.edges, [edgeId]: newEdge },
          selectedMemberId: parentId,
          selectedUnionId: null,
          editingMemberId: parentId,
          toast: hasTwoBioParents
            ? {
                id: ++toastCounter,
                message: `Added adoptive parent for ${child.name} (dual parentage).`,
                variant: 'info',
              }
            : s.toast,
          liveAnnouncement: hasTwoBioParents
            ? `Added adoptive parent for ${child.name}.`
            : `Added parent for ${child.name}.`,
        }));
        get().recordGraphEdit();
        return parentId;
      },

      addChild: (memberId, type, chosenUnionId) => {
        const state = get();
        const parent = state.members[memberId];
        if (!parent) return null;

        const memberUnions = getUnionsForMember(memberId, state.unions);
        let targetUnionId = chosenUnionId;

        if (!targetUnionId) {
          if (memberUnions.length > 1) {
            set({
              pendingUnionChoice: {
                parentMemberId: memberId,
                childType: type,
                candidateUnionIds: memberUnions.map((u) => u.id),
              },
            });
            return null;
          }
          if (memberUnions.length === 1) {
            targetUnionId = memberUnions[0].id;
          }
        }

        const now = new Date().toISOString();
        const childId = createId('m');
        const edgeId = createId('e');

        const newChild: Member = {
          id: childId,
          name: type === 'adoption' ? 'New Adopted Child' : 'New Child',
          photoId: null,
          birthYear: null,
          deathYear: null,
          notes: '',
          position: null,
          createdAt: now,
          updatedAt: now,
        };

        const nextUnions = { ...state.unions };
        if (!targetUnionId) {
          targetUnionId = createId('u');
          nextUnions[targetUnionId] = {
            id: targetUnionId,
            partnerIds: [memberId],
            status: 'unknown',
          };
        }

        const newEdge: ParentChildEdge = {
          id: edgeId,
          unionId: targetUnionId,
          childId,
          type,
        };

        // Ensure parent is not collapsed so the newly added child is immediately visible
        const nextCollapsed = state.collapsedMemberIds.filter((id) => id !== memberId);

        set((s) => ({
          members: { ...s.members, [childId]: newChild },
          unions: nextUnions,
          edges: { ...s.edges, [edgeId]: newEdge },
          collapsedMemberIds: nextCollapsed,
          selectedMemberId: childId,
          selectedUnionId: null,
          editingMemberId: childId,
          pendingUnionChoice: null,
          liveAnnouncement: `Added ${type === 'adoption' ? 'adopted ' : ''}child for ${parent.name}.`,
        }));
        get().recordGraphEdit();
        return childId;
      },

      addChildToUnion: (unionId, type) => {
        const state = get();
        const union = state.unions[unionId];
        if (!union || union.partnerIds.length === 0) return null;
        return get().addChild(union.partnerIds[0], type, unionId);
      },

      addPartnerToUnion: (unionId, name) => {
        const state = get();
        const union = state.unions[unionId];
        if (!union) return null;
        if (union.partnerIds.length >= 2) {
          state.showToast('This union already has two partners.', 'warning');
          return null;
        }

        const trimmed = (name ?? '').trim().slice(0, SECURITY_LIMITS.MAX_NAME_LENGTH);
        const hasCustomName = trimmed.length > 0;
        const now = new Date().toISOString();
        const partnerId = createId('m');

        const newMember: Member = {
          id: partnerId,
          name: hasCustomName ? trimmed : 'New Partner',
          photoId: null,
          birthYear: null,
          deathYear: null,
          notes: '',
          position: null,
          createdAt: now,
          updatedAt: now,
        };

        const updatedUnion: Union = {
          ...union,
          partnerIds: [...union.partnerIds, partnerId],
          status: union.status === 'unknown' ? 'married' : union.status,
        };

        const soleParentName = union.partnerIds[0]
          ? state.members[union.partnerIds[0]]?.name
          : undefined;

        set((s) => ({
          members: { ...s.members, [partnerId]: newMember },
          unions: { ...s.unions, [unionId]: updatedUnion },
          selectedMemberId: hasCustomName ? null : partnerId,
          selectedUnionId: hasCustomName ? unionId : null,
          editingMemberId: hasCustomName ? null : partnerId,
          liveAnnouncement: soleParentName
            ? `Added ${newMember.name} as partner to ${soleParentName}'s union.`
            : `Added ${newMember.name} to union.`,
        }));

        if (hasCustomName) {
          get().showToast(`Added ${newMember.name} to this union.`, 'success');
        }
        get().recordGraphEdit();
        return partnerId;
      },

      linkExistingPartnerToUnion: (unionId, partnerId) => {
        const state = get();
        const union = state.unions[unionId];
        const partner = state.members[partnerId];
        if (!union || !partner) return false;

        if (union.partnerIds.length >= 2) {
          state.showToast('This union already has two partners.', 'warning');
          return false;
        }
        if (union.partnerIds.includes(partnerId)) {
          state.showToast(`${partner.name} is already in this union.`, 'warning');
          return false;
        }

        const soleParentId = union.partnerIds[0];
        if (soleParentId) {
          const duplicatePair = Object.values(state.unions).find(
            (u) =>
              u.id !== unionId &&
              u.partnerIds.length === 2 &&
              u.partnerIds.includes(soleParentId) &&
              u.partnerIds.includes(partnerId)
          );
          if (duplicatePair) {
            state.showToast('These two members already share another union.', 'warning');
            return false;
          }
        }

        const updatedUnion: Union = {
          ...union,
          partnerIds: [...union.partnerIds, partnerId],
          status: union.status === 'unknown' ? 'married' : union.status,
        };
        const candidateUnions: Record<string, Union> = {
          ...state.unions,
          [unionId]: updatedUnion,
        };

        // Mandatory DAG cycle detection: adding a partner makes them a parent of this union's children
        if (hasAncestryCycle(state.members, candidateUnions, state.edges)) {
          state.showToast(
            `Blocked: adding ${partner.name} to this union would create an ancestry cycle.`,
            'error'
          );
          return false;
        }

        set({
          unions: candidateUnions,
          selectedUnionId: unionId,
          selectedMemberId: null,
        });
        get().showToast(`Added ${partner.name} as partner to this union.`, 'success');
        get().recordGraphEdit();
        return true;
      },

      resolveUnionChoice: (unionId) => {
        const choice = get().pendingUnionChoice;
        if (!choice) return;
        get().addChild(choice.parentMemberId, choice.childType, unionId);
      },

      cancelUnionChoice: () => set({ pendingUnionChoice: null }),

      linkExistingPartner: (memberId, partnerId, status = 'married') => {
        const state = get();
        if (memberId === partnerId) {
          state.showToast('A member cannot be partnered with themselves.', 'error');
          return false;
        }
        if (!state.members[memberId] || !state.members[partnerId]) return false;

        // Check if a union already exists between these exact two partners
        const existing = Object.values(state.unions).find(
          (u) =>
            u.partnerIds.length === 2 &&
            u.partnerIds.includes(memberId) &&
            u.partnerIds.includes(partnerId)
        );
        if (existing) {
          state.showToast('These two members already share a union.', 'warning');
          return false;
        }

        const unionId = createId('u');
        const newUnion: Union = {
          id: unionId,
          partnerIds: [memberId, partnerId],
          status,
        };

        set((s) => ({
          unions: { ...s.unions, [unionId]: newUnion },
          selectedUnionId: unionId,
          selectedMemberId: null,
        }));
        get().showToast(
          `Linked ${state.members[memberId].name} and ${state.members[partnerId].name}.`,
          'success'
        );
        get().recordGraphEdit();
        return true;
      },

      linkExistingChild: (unionId, childId, type) => {
        const state = get();
        const union = state.unions[unionId];
        const child = state.members[childId];
        if (!union || !child) return false;

        // Prevent duplicate edge from same union to same child
        const duplicate = Object.values(state.edges).find(
          (e) => e.unionId === unionId && e.childId === childId
        );
        if (duplicate) {
          state.showToast(`${child.name} is already linked to this union.`, 'warning');
          return false;
        }

        // Mandatory DAG cycle detection (Section 7, #4)
        if (wouldCreateCycle(unionId, childId, state.unions, state.edges)) {
          state.showToast(
            `Blocked: linking ${child.name} here would create an ancestry cycle (a member cannot be their own ancestor).`,
            'error'
          );
          return false;
        }

        const edgeId = createId('e');
        const newEdge: ParentChildEdge = {
          id: edgeId,
          unionId,
          childId,
          type,
        };

        set((s) => ({
          edges: { ...s.edges, [edgeId]: newEdge },
        }));
        get().showToast(
          `Linked ${child.name} as ${type === 'adoption' ? 'adopted' : 'biological'} child.`,
          'success'
        );
        get().recordGraphEdit();
        return true;
      },

      updateMember: (memberId, patch) => {
        const existing = get().members[memberId];
        if (!existing) return;

        const nextName =
          patch.name !== undefined
            ? patch.name.trim().slice(0, SECURITY_LIMITS.MAX_NAME_LENGTH) || existing.name
            : existing.name;

        const nextNotes =
          patch.notes !== undefined
            ? patch.notes.slice(0, SECURITY_LIMITS.MAX_NOTES_LENGTH)
            : existing.notes;

        const updated: Member = {
          ...existing,
          ...patch,
          name: nextName,
          notes: nextNotes,
          updatedAt: new Date().toISOString(),
        };

        set((s) => ({
          members: { ...s.members, [memberId]: updated },
        }));
        get().recordGraphEdit();
      },

      updateMemberPosition: (memberId, position) => {
        const existing = get().members[memberId];
        if (!existing) return;
        const normalizedPos = position
          ? { x: Math.round(position.x), y: Math.round(position.y) }
          : null;
        if (
          existing.position?.x === normalizedPos?.x &&
          existing.position?.y === normalizedPos?.y
        ) {
          return;
        }
        set((s) => ({
          members: {
            ...s.members,
            [memberId]: {
              ...existing,
              position: normalizedPos,
              updatedAt: new Date().toISOString(),
            },
          },
        }));
      },

      resetAutoLayout: () => {
        const state = get();
        const hasAnyOverride = Object.values(state.members).some((m) => m.position != null);
        if (!hasAnyOverride) {
          state.showToast(
            state.childOrderMode === 'oldest-first'
              ? 'Tree is already arranged oldest to youngest.'
              : 'Tree is already using automatic layout.',
            'info'
          );
          return;
        }
        const now = new Date().toISOString();
        const nextMembers: Record<string, Member> = {};
        for (const [id, m] of Object.entries(state.members)) {
          nextMembers[id] = m.position ? { ...m, position: null, updatedAt: now } : m;
        }
        set({ members: nextMembers });
        get().showToast(
          state.childOrderMode === 'oldest-first'
            ? 'Reset layout (oldest to youngest).'
            : 'Reset to automatic layout.',
          'success'
        );
      },

      setChildOrderMode: (mode) => {
        const state = get();
        const hasAnyOverride = Object.values(state.members).some((m) => m.position != null);
        if (state.childOrderMode === mode && !hasAnyOverride) {
          return;
        }

        const now = new Date().toISOString();
        const nextMembers: Record<string, Member> = {};
        for (const [id, m] of Object.entries(state.members)) {
          nextMembers[id] = m.position ? { ...m, position: null, updatedAt: now } : m;
        }

        set({
          childOrderMode: mode,
          ...(hasAnyOverride ? { members: nextMembers } : {}),
        });
        void setMetaValue('childOrderMode', mode);
        get().showToast(
          mode === 'oldest-first'
            ? 'Children arranged from oldest to youngest.'
            : 'Switched to automatic graph layout.',
          'info'
        );
      },

      updateUnionStatus: (unionId, status) => {
        const existing = get().unions[unionId];
        if (!existing || existing.status === status) return;
        set((s) => ({
          unions: {
            ...s.unions,
            [unionId]: { ...existing, status },
          },
          liveAnnouncement: `Updated union status to ${status}.`,
        }));
        get().recordGraphEdit();
      },

      updateEdgeType: (edgeId, type) => {
        const existing = get().edges[edgeId];
        if (!existing || existing.type === type) return;
        set((s) => ({
          edges: {
            ...s.edges,
            [edgeId]: { ...existing, type },
          },
          liveAnnouncement: `Updated relationship to ${type === 'adoption' ? 'adopted' : 'biological'}.`,
        }));
        get().recordGraphEdit();
      },

      requestDeleteMember: (memberId) => {
        const state = get();
        const member = state.members[memberId];
        if (!member) return;
        const splitInfo = checkMemberDeletionSplit(
          memberId,
          state.members,
          state.unions,
          state.edges
        );
        set({
          pendingDeletion: {
            kind: 'member',
            id: memberId,
            label: member.name,
            splitInfo,
          },
        });
      },

      requestDeleteUnion: (unionId) => {
        const state = get();
        const union = state.unions[unionId];
        if (!union) return;
        const names = union.partnerIds
          .map((pid) => state.members[pid]?.name ?? 'Unknown')
          .join(' & ');
        const splitInfo = checkUnionDeletionSplit(
          unionId,
          state.members,
          state.unions,
          state.edges
        );
        set({
          pendingDeletion: {
            kind: 'union',
            id: unionId,
            label: `union (${names})`,
            splitInfo,
          },
        });
      },

      requestDeleteEdge: (edgeId) => {
        const state = get();
        const edge = state.edges[edgeId];
        if (!edge) return;
        const childName = state.members[edge.childId]?.name ?? 'member';
        const splitInfo = checkEdgeDeletionSplit(
          edgeId,
          state.members,
          state.unions,
          state.edges
        );
        set({
          pendingDeletion: {
            kind: 'edge',
            id: edgeId,
            label: `parent-child connection to ${childName}`,
            splitInfo,
          },
        });
      },

      confirmPendingDeletion: () => {
        const state = get();
        const pending = state.pendingDeletion;
        if (!pending) return;

        if (pending.kind === 'member') {
          const memberId = pending.id;
          const nextMembers = { ...state.members };
          delete nextMembers[memberId];

          const nextUnions: Record<string, Union> = {};
          const removedUnionIds = new Set<string>();
          for (const [uid, u] of Object.entries(state.unions)) {
            const remaining = u.partnerIds.filter((pid) => pid !== memberId);
            if (remaining.length === 0) {
              removedUnionIds.add(uid);
            } else {
              // If the union now has only 1 partner and no children, remove it cleanly too
              const hasOtherChildren = Object.values(state.edges).some(
                (e) => e.unionId === uid && e.childId !== memberId
              );
              if (remaining.length === 1 && !hasOtherChildren) {
                removedUnionIds.add(uid);
              } else {
                nextUnions[uid] = { ...u, partnerIds: remaining };
              }
            }
          }

          const nextEdges: Record<string, ParentChildEdge> = {};
          for (const [eid, e] of Object.entries(state.edges)) {
            if (e.childId === memberId || removedUnionIds.has(e.unionId)) continue;
            nextEdges[eid] = e;
          }

          const nextFilter =
            state.lineageFilter.focalMemberId === memberId
              ? { mode: 'all' as const, focalMemberId: null, depth: null }
              : state.lineageFilter;

          set({
            members: nextMembers,
            unions: nextUnions,
            edges: nextEdges,
            selectedMemberId:
              state.selectedMemberId === memberId ? null : state.selectedMemberId,
            editingMemberId:
              state.editingMemberId === memberId ? null : state.editingMemberId,
            collapsedMemberIds: state.collapsedMemberIds.filter((id) => id !== memberId),
            lineageFilter: nextFilter,
            pendingDeletion: null,
          });
          get().showToast(`Removed ${pending.label}.`, 'info');
          get().recordGraphEdit();
        } else if (pending.kind === 'union') {
          const unionId = pending.id;
          const nextUnions = { ...state.unions };
          delete nextUnions[unionId];
          const nextEdges: Record<string, ParentChildEdge> = {};
          for (const [eid, e] of Object.entries(state.edges)) {
            if (e.unionId !== unionId) nextEdges[eid] = e;
          }
          set({
            unions: nextUnions,
            edges: nextEdges,
            selectedUnionId:
              state.selectedUnionId === unionId ? null : state.selectedUnionId,
            pendingDeletion: null,
          });
          get().showToast(`Removed ${pending.label}.`, 'info');
          get().recordGraphEdit();
        } else if (pending.kind === 'edge') {
          const edgeId = pending.id;
          const nextEdges = { ...state.edges };
          delete nextEdges[edgeId];
          set({
            edges: nextEdges,
            pendingDeletion: null,
          });
          get().showToast(`Removed ${pending.label}.`, 'info');
          get().recordGraphEdit();
        }
      },

      cancelPendingDeletion: () => set({ pendingDeletion: null }),

      toggleCollapseMember: (memberId) =>
        set((s) => {
          const exists = s.collapsedMemberIds.includes(memberId);
          return {
            collapsedMemberIds: exists
              ? s.collapsedMemberIds.filter((id) => id !== memberId)
              : [...s.collapsedMemberIds, memberId],
            liveAnnouncement: exists
              ? 'Expanded descendants.'
              : 'Collapsed descendants.',
          };
        }),

      expandAllCollapsed: () =>
        set({
          collapsedMemberIds: [],
          liveAnnouncement: 'Expanded all collapsed branches.',
        }),

      setLineageFilter: (patch) =>
        set((s) => ({
          lineageFilter: {
            ...s.lineageFilter,
            ...patch,
          },
        })),

      resetLineageFilter: () =>
        set({
          lineageFilter: { mode: 'all', focalMemberId: null, depth: null },
          collapsedMemberIds: [],
          liveAnnouncement: 'Cleared all filters.',
        }),

      replaceEntireTree: async (newState, newPhotos = []) => {
        set({ saveStatus: 'saving' });
        await replaceTreeAtomically(newState, newPhotos);
        const now = new Date().toISOString();
        set((s) => ({
          schemaVersion: '1.0.0',
          treeName: newState.treeName,
          members: newState.members,
          unions: newState.unions,
          edges: newState.edges,
          selectedMemberId: null,
          selectedUnionId: null,
          editingMemberId: null,
          collapsedMemberIds: [],
          lineageFilter: { mode: 'all', focalMemberId: null, depth: null },
          childOrderMode: 'auto',
          pendingUnionChoice: null,
          pendingDeletion: null,
          saveStatus: 'saved',
          lastSavedAt: now,
          photoVersion: s.photoVersion + 1,
          editsSinceExport: 0,
          backupReminderVisible: false,
        }));
        void setMetaValue('editsSinceExport', 0);
        useFamilyStore.temporal.getState().clear();
      },

      loadSampleTree: () => {
        const sample = createSampleFamilyTree();
        set({
          schemaVersion: '1.0.0',
          treeName: sample.treeName,
          members: sample.members,
          unions: sample.unions,
          edges: sample.edges,
          selectedMemberId: null,
          selectedUnionId: null,
          editingMemberId: null,
          collapsedMemberIds: [],
          lineageFilter: { mode: 'all', focalMemberId: null, depth: null },
        });
        get().showToast('Loaded sample Mercer–Lin family tree.', 'success');
      },

      resetToStartPage: async () => {
        await clearAllLocalData();
        set((s) => ({
          schemaVersion: '1.0.0',
          treeName: 'My Family Tree',
          members: {},
          unions: {},
          edges: {},
          selectedMemberId: null,
          selectedUnionId: null,
          editingMemberId: null,
          focusRequest: null,
          highlightedMemberId: null,
          collapsedMemberIds: [],
          lineageFilter: { mode: 'all', focalMemberId: null, depth: null },
          childOrderMode: 'auto',
          pendingUnionChoice: null,
          pendingDeletion: null,
          saveStatus: 'saved',
          lastSavedAt: null,
          editsSinceExport: 0,
          lastExportAt: null,
          backupReminderDismissedAt: null,
          backupReminderVisible: false,
          photoVersion: s.photoVersion + 1,
        }));
        useFamilyStore.temporal.getState().clear();
        get().showToast(
          'Local data and browser cache cleared. Ready to start a new family tree.',
          'success'
        );
      },

      markExportCompleted: async () => {
        const now = new Date().toISOString();
        set({
          lastExportAt: now,
          editsSinceExport: 0,
          backupReminderVisible: false,
        });
        await Promise.all([
          setMetaValue('lastExportAt', now),
          setMetaValue('editsSinceExport', 0),
        ]);
      },

      dismissBackupReminder: async () => {
        const now = new Date().toISOString();
        set({
          backupReminderDismissedAt: now,
          backupReminderVisible: false,
        });
        await setMetaValue('backupReminderDismissedAt', now);
      },
    }),
    {
      limit: 50,
      partialize: (state): GraphSnapshot => ({
        members: state.members,
        unions: state.unions,
        edges: state.edges,
      }),
      equality: (pastState, currentState) =>
        pastState.members === currentState.members &&
        pastState.unions === currentState.unions &&
        pastState.edges === currentState.edges,
    }
  )
);
