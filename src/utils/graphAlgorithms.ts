import type {
  FamilyTreeState,
  LineageFilter,
  Member,
  ParentChildEdge,
  TemporalWarning,
  Union,
} from '../types/family';

/**
 * Checks whether adding a ParentChildEdge from `unionId` to `childId`
 * would introduce a directed ancestry cycle (a member becoming their own ancestor).
 */
export function wouldCreateCycle(
  unionId: string,
  childId: string,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): boolean {
  const targetUnion = unions[unionId];
  if (!targetUnion) return false;

  const partnerSet = new Set(targetUnion.partnerIds);
  // Direct self-parenting check
  if (partnerSet.has(childId)) {
    return true;
  }

  // Build adjacency map: partnerId -> childIds
  const childrenByPartner = buildChildrenByPartnerMap(unions, edges);

  // BFS downward from childId; if we can reach any partner of targetUnion,
  // adding unionId -> childId closes a cycle!
  const visited = new Set<string>([childId]);
  const queue: string[] = [childId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByPartner.get(current);
    if (!children) continue;
    for (const nextChild of children) {
      if (partnerSet.has(nextChild)) {
        return true;
      }
      if (!visited.has(nextChild)) {
        visited.add(nextChild);
        queue.push(nextChild);
      }
    }
  }

  return false;
}

/**
 * Checks whether the entire graph contains any directed ancestry cycle
 * using standard 3-color DFS (0 = unvisited, 1 = visiting, 2 = visited).
 */
export function hasAncestryCycle(
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): boolean {
  const childrenByPartner = buildChildrenByPartnerMap(unions, edges);
  const state = new Map<string, 0 | 1 | 2>();

  for (const memberId of Object.keys(members)) {
    state.set(memberId, 0);
  }

  // Also ensure direct self-loops where child is in the same union are caught
  for (const edge of Object.values(edges)) {
    const union = unions[edge.unionId];
    if (union && union.partnerIds.includes(edge.childId)) {
      return true;
    }
  }

  const dfs = (nodeId: string): boolean => {
    state.set(nodeId, 1);
    const children = childrenByPartner.get(nodeId);
    if (children) {
      for (const childId of children) {
        const childState = state.get(childId) ?? 0;
        if (childState === 1) return true;
        if (childState === 0 && dfs(childId)) return true;
      }
    }
    state.set(nodeId, 2);
    return false;
  };

  for (const memberId of Object.keys(members)) {
    if ((state.get(memberId) ?? 0) === 0) {
      if (dfs(memberId)) return true;
    }
  }

  return false;
}

export function buildChildrenByPartnerMap(
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const edge of Object.values(edges)) {
    const union = unions[edge.unionId];
    if (!union) continue;
    for (const partnerId of union.partnerIds) {
      let set = map.get(partnerId);
      if (!set) {
        set = new Set<string>();
        map.set(partnerId, set);
      }
      set.add(edge.childId);
    }
  }
  return map;
}

export function buildParentsByChildMap(
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const edge of Object.values(edges)) {
    const union = unions[edge.unionId];
    if (!union) continue;
    let set = map.get(edge.childId);
    if (!set) {
      set = new Set<string>();
      map.set(edge.childId, set);
    }
    for (const partnerId of union.partnerIds) {
      set.add(partnerId);
    }
  }
  return map;
}

export function getUnionsForMember(
  memberId: string,
  unions: Record<string, Union>
): Union[] {
  return Object.values(unions).filter((u) => u.partnerIds.includes(memberId));
}

export function getParentEdgesForMember(
  memberId: string,
  edges: Record<string, ParentChildEdge>
): ParentChildEdge[] {
  return Object.values(edges).filter((e) => e.childId === memberId);
}

/**
 * Detects non-blocking temporal paradox warnings:
 * 1. deathYear < birthYear
 * 2. child's birthYear < biological parent's birthYear
 */
export function detectTemporalWarnings(
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): TemporalWarning[] {
  const warnings: TemporalWarning[] = [];

  for (const member of Object.values(members)) {
    if (
      typeof member.birthYear === 'number' &&
      typeof member.deathYear === 'number' &&
      member.deathYear < member.birthYear
    ) {
      warnings.push({
        id: `death-before-birth:${member.id}`,
        memberId: member.id,
        type: 'death-before-birth',
        message: `${member.name}'s death year (${member.deathYear}) is earlier than their birth year (${member.birthYear}).`,
      });
    }
  }

  for (const edge of Object.values(edges)) {
    if (edge.type !== 'descendant') continue;
    const child = members[edge.childId];
    const union = unions[edge.unionId];
    if (!child || !union || typeof child.birthYear !== 'number') continue;

    for (const partnerId of union.partnerIds) {
      const parent = members[partnerId];
      if (!parent || typeof parent.birthYear !== 'number') continue;
      if (child.birthYear < parent.birthYear) {
        warnings.push({
          id: `child-before-parent:${child.id}:${parent.id}`,
          memberId: child.id,
          relatedMemberId: parent.id,
          type: 'child-before-parent',
          message: `${child.name} (b. ${child.birthYear}) has an earlier birth year than biological parent ${parent.name} (b. ${parent.birthYear}).`,
        });
      }
    }
  }

  return warnings;
}

/**
 * Counts undirected connected components across all members (via unions and parent-child edges).
 */
export function countConnectedComponents(
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): number {
  const memberIds = Object.keys(members);
  if (memberIds.length === 0) return 0;

  const adj = new Map<string, Set<string>>();
  for (const id of memberIds) {
    adj.set(id, new Set<string>());
  }

  const link = (a: string, b: string) => {
    if (a === b) return;
    if (!adj.has(a) || !adj.has(b)) return;
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };

  for (const union of Object.values(unions)) {
    if (union.partnerIds.length === 2) {
      link(union.partnerIds[0], union.partnerIds[1]);
    }
  }

  for (const edge of Object.values(edges)) {
    const union = unions[edge.unionId];
    if (!union) continue;
    for (const partnerId of union.partnerIds) {
      link(partnerId, edge.childId);
    }
  }

  const visited = new Set<string>();
  let count = 0;

  for (const id of memberIds) {
    if (visited.has(id)) continue;
    count++;
    const queue = [id];
    visited.add(id);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const next of adj.get(curr)!) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
  }

  return count;
}

export interface SplitCheckResult {
  willSplit: boolean;
  componentsBefore: number;
  componentsAfter: number;
}

/**
 * Predicts whether deleting a member will split the graph into more disconnected islands.
 */
export function checkMemberDeletionSplit(
  memberId: string,
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): SplitCheckResult {
  const componentsBefore = countConnectedComponents(members, unions, edges);

  const nextMembers: Record<string, Member> = {};
  for (const [id, m] of Object.entries(members)) {
    if (id !== memberId) nextMembers[id] = m;
  }

  const nextUnions: Record<string, Union> = {};
  const removedUnionIds = new Set<string>();
  for (const [id, u] of Object.entries(unions)) {
    const remainingPartners = u.partnerIds.filter((pid) => pid !== memberId);
    if (remainingPartners.length === 0) {
      removedUnionIds.add(id);
    } else {
      nextUnions[id] = { ...u, partnerIds: remainingPartners };
    }
  }

  const nextEdges: Record<string, ParentChildEdge> = {};
  for (const [id, e] of Object.entries(edges)) {
    if (e.childId === memberId || removedUnionIds.has(e.unionId)) continue;
    nextEdges[id] = e;
  }

  const componentsAfter = countConnectedComponents(nextMembers, nextUnions, nextEdges);
  return {
    willSplit: componentsAfter > componentsBefore && componentsAfter > 1,
    componentsBefore,
    componentsAfter,
  };
}

/**
 * Predicts whether deleting a specific parent-child edge or union splits the graph.
 */
export function checkEdgeDeletionSplit(
  edgeId: string,
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): SplitCheckResult {
  const componentsBefore = countConnectedComponents(members, unions, edges);
  const nextEdges: Record<string, ParentChildEdge> = {};
  for (const [id, e] of Object.entries(edges)) {
    if (id !== edgeId) nextEdges[id] = e;
  }
  const componentsAfter = countConnectedComponents(members, unions, nextEdges);
  return {
    willSplit: componentsAfter > componentsBefore && componentsAfter > 1,
    componentsBefore,
    componentsAfter,
  };
}

export function checkUnionDeletionSplit(
  unionId: string,
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): SplitCheckResult {
  const componentsBefore = countConnectedComponents(members, unions, edges);
  const nextUnions: Record<string, Union> = {};
  for (const [id, u] of Object.entries(unions)) {
    if (id !== unionId) nextUnions[id] = u;
  }
  const nextEdges: Record<string, ParentChildEdge> = {};
  for (const [id, e] of Object.entries(edges)) {
    if (e.unionId !== unionId) nextEdges[id] = e;
  }
  const componentsAfter = countConnectedComponents(members, nextUnions, nextEdges);
  return {
    willSplit: componentsAfter > componentsBefore && componentsAfter > 1,
    componentsBefore,
    componentsAfter,
  };
}

export interface VisibleSubgraph {
  memberIds: Set<string>;
  unionIds: Set<string>;
  edgeIds: Set<string>;
  hiddenDescendantCounts: Record<string, number>;
  hasActiveFilter: boolean;
}

/**
 * Computes the visible subgraph after applying:
 * 1. Lineage isolation filter (all / ancestors / descendants / immediate + N generations)
 * 2. Collapsed member descendant subtrees (with exact hidden descendant counts)
 */
export function computeVisibleSubgraph(
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>,
  filter: LineageFilter,
  collapsedMemberIds: Set<string>
): VisibleSubgraph {
  const allMemberIds = new Set(Object.keys(members));
  const childrenByPartner = buildChildrenByPartnerMap(unions, edges);
  const parentsByChild = buildParentsByChildMap(unions, edges);

  // Build direct partner lookup
  const partnersByMember = new Map<string, Set<string>>();
  for (const u of Object.values(unions)) {
    if (u.partnerIds.length === 2) {
      const [a, b] = u.partnerIds;
      if (!partnersByMember.has(a)) partnersByMember.set(a, new Set());
      if (!partnersByMember.has(b)) partnersByMember.set(b, new Set());
      partnersByMember.get(a)!.add(b);
      partnersByMember.get(b)!.add(a);
    }
  }

  // Step 1: Apply lineage filter
  let filteredMembers: Set<string>;
  const hasLineageFilter =
    filter.mode !== 'all' &&
    filter.focalMemberId !== null &&
    allMemberIds.has(filter.focalMemberId);

  if (!hasLineageFilter) {
    filteredMembers = new Set(allMemberIds);
  } else {
    const focalId = filter.focalMemberId!;
    const maxDepth = filter.depth ?? Number.POSITIVE_INFINITY;
    filteredMembers = new Set<string>([focalId]);

    const collectAncestors = (startIds: string[], limit: number) => {
      const visited = new Set<string>(startIds);
      const queue: Array<{ id: string; dist: number }> = startIds.map((id) => ({
        id,
        dist: 0,
      }));
      while (queue.length > 0) {
        const { id, dist } = queue.shift()!;
        if (dist >= limit) continue;
        const parents = parentsByChild.get(id);
        if (!parents) continue;
        for (const p of parents) {
          filteredMembers.add(p);
          if (!visited.has(p)) {
            visited.add(p);
            queue.push({ id: p, dist: dist + 1 });
          }
        }
      }
    };

    const collectDescendants = (startIds: string[], limit: number) => {
      const visited = new Set<string>(startIds);
      const queue: Array<{ id: string; dist: number }> = startIds.map((id) => ({
        id,
        dist: 0,
      }));
      while (queue.length > 0) {
        const { id, dist } = queue.shift()!;
        if (dist >= limit) continue;
        const children = childrenByPartner.get(id);
        if (!children) continue;
        for (const c of children) {
          filteredMembers.add(c);
          if (!visited.has(c)) {
            visited.add(c);
            queue.push({ id: c, dist: dist + 1 });
          }
        }
      }
    };

    if (filter.mode === 'ancestors') {
      collectAncestors([focalId], maxDepth);
    } else if (filter.mode === 'descendants') {
      collectDescendants([focalId], maxDepth);
      // Include spouses of included members who share a union with children in the filtered view
      const extraPartners: string[] = [];
      for (const u of Object.values(unions)) {
        if (u.partnerIds.length === 2) {
          const [a, b] = u.partnerIds;
          const hasIncludedChild = Object.values(edges).some(
            (e) => e.unionId === u.id && filteredMembers.has(e.childId)
          );
          if (hasIncludedChild || a === focalId || b === focalId) {
            if (filteredMembers.has(a)) extraPartners.push(b);
            if (filteredMembers.has(b)) extraPartners.push(a);
          }
        }
      }
      for (const p of extraPartners) filteredMembers.add(p);
    } else if (filter.mode === 'immediate') {
      const genLimit = filter.depth ?? 1;
      // Include focal's partners
      for (const p of partnersByMember.get(focalId) ?? []) {
        filteredMembers.add(p);
      }
      // Include focal's siblings (other children of focal's parent unions)
      for (const edge of Object.values(edges)) {
        if (edge.childId === focalId) {
          for (const siblingEdge of Object.values(edges)) {
            if (siblingEdge.unionId === edge.unionId) {
              filteredMembers.add(siblingEdge.childId);
            }
          }
        }
      }
      collectAncestors([focalId], genLimit);
      collectDescendants([focalId], genLimit);
      // Include spouses of included members who share an included union
      const spousesToAdd: string[] = [];
      for (const u of Object.values(unions)) {
        if (u.partnerIds.length === 2) {
          const [a, b] = u.partnerIds;
          const hasChild = Object.values(edges).some(
            (e) => e.unionId === u.id && filteredMembers.has(e.childId)
          );
          if (hasChild) {
            if (filteredMembers.has(a)) spousesToAdd.push(b);
            if (filteredMembers.has(b)) spousesToAdd.push(a);
          }
        }
      }
      for (const p of spousesToAdd) filteredMembers.add(p);
    }
  }

  // Step 2: Apply collapsed descendant subtrees
  const hiddenDescendantCounts: Record<string, number> = {};
  const globallyHidden = new Set<string>();

  const getDescendantsWithinFiltered = (rootId: string): Set<string> => {
    const desc = new Set<string>();
    const queue = [rootId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const children = childrenByPartner.get(curr);
      if (!children) continue;
      for (const childId of children) {
        if (!filteredMembers.has(childId) || childId === rootId) continue;
        if (!desc.has(childId)) {
          desc.add(childId);
          queue.push(childId);
        }
      }
    }
    return desc;
  };

  // Compute strict descendants hidden by each collapsed member
  const collapsedEntries: Array<{ memberId: string; descendants: Set<string> }> = [];
  for (const collapsedId of collapsedMemberIds) {
    if (!filteredMembers.has(collapsedId)) continue;
    const desc = getDescendantsWithinFiltered(collapsedId);
    if (desc.size > 0) {
      collapsedEntries.push({ memberId: collapsedId, descendants: desc });
    }
  }

  // Also hide partners who are ONLY connected into the graph through hidden descendants
  for (const entry of collapsedEntries) {
    for (const d of entry.descendants) {
      globallyHidden.add(d);
    }
    hiddenDescendantCounts[entry.memberId] = entry.descendants.size;
  }

  // Hide married-in spouses of hidden descendants if they have no visible parents or visible other ties
  let changed = true;
  while (changed) {
    changed = false;
    for (const memberId of filteredMembers) {
      if (globallyHidden.has(memberId) || collapsedMemberIds.has(memberId)) continue;
      const parents = parentsByChild.get(memberId);
      const hasVisibleParent =
        parents !== undefined &&
        Array.from(parents).some((p) => filteredMembers.has(p) && !globallyHidden.has(p));
      if (hasVisibleParent) continue;

      const memberUnions = getUnionsForMember(memberId, unions);
      if (memberUnions.length === 0) continue;

      // If ALL of this member's partners are hidden, and this member has no visible parents
      // and no visible children, hide them with their hidden spouse
      const allPartnersHidden = memberUnions.every((u) => {
        const others = u.partnerIds.filter((pid) => pid !== memberId);
        return others.length > 0 && others.every((o) => globallyHidden.has(o));
      });
      if (allPartnersHidden) {
        const children = childrenByPartner.get(memberId);
        const hasVisibleChild =
          children !== undefined &&
          Array.from(children).some((c) => filteredMembers.has(c) && !globallyHidden.has(c));
        if (!hasVisibleChild) {
          globallyHidden.add(memberId);
          changed = true;
        }
      }
    }
  }

  const visibleMembers = new Set<string>();
  for (const id of filteredMembers) {
    if (!globallyHidden.has(id)) {
      visibleMembers.add(id);
    }
  }

  // Keep unions that have at least one visible partner AND either:
  // - 2 visible partners, OR
  // - at least one visible child
  const visibleEdges = new Set<string>();
  const visibleUnions = new Set<string>();

  for (const edge of Object.values(edges)) {
    const union = unions[edge.unionId];
    if (!union) continue;
    if (!visibleMembers.has(edge.childId)) continue;
    const hasVisiblePartner = union.partnerIds.some((pid) => visibleMembers.has(pid));
    if (!hasVisiblePartner) continue;
    // Do not show outgoing child edges from a collapsed member's union if child somehow remained visible via another parent
    // unless that edge itself comes from an uncollapsed parent!
    const allPartnersCollapsed = union.partnerIds.every((pid) => collapsedMemberIds.has(pid));
    if (allPartnersCollapsed) continue;
    visibleEdges.add(edge.id);
    visibleUnions.add(union.id);
  }

  for (const union of Object.values(unions)) {
    const visiblePartners = union.partnerIds.filter((pid) => visibleMembers.has(pid));
    if (visiblePartners.length === 2) {
      visibleUnions.add(union.id);
    } else if (visiblePartners.length === 1 && visibleUnions.has(union.id)) {
      // already kept because it has a visible child
    }
  }

  return {
    memberIds: visibleMembers,
    unionIds: visibleUnions,
    edgeIds: visibleEdges,
    hiddenDescendantCounts,
    hasActiveFilter: hasLineageFilter || Object.keys(hiddenDescendantCounts).length > 0,
  };
}

/**
 * Helper to check if a member has any descendants (for showing collapse/expand controls).
 */
export function hasDescendants(
  memberId: string,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>
): boolean {
  for (const edge of Object.values(edges)) {
    const union = unions[edge.unionId];
    if (union && union.partnerIds.includes(memberId)) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts a clean subset FamilyTreeState when exporting a filtered view.
 */
export function filterTreeState(
  state: FamilyTreeState,
  memberIds: Set<string>,
  unionIds: Set<string>,
  edgeIds: Set<string>
): FamilyTreeState {
  const members: FamilyTreeState['members'] = {};
  for (const id of memberIds) {
    if (state.members[id]) members[id] = state.members[id];
  }
  const unions: FamilyTreeState['unions'] = {};
  for (const id of unionIds) {
    const u = state.unions[id];
    if (!u) continue;
    const filteredPartners = u.partnerIds.filter((pid) => memberIds.has(pid));
    if (filteredPartners.length > 0) {
      unions[id] = { ...u, partnerIds: filteredPartners };
    }
  }
  const edges: FamilyTreeState['edges'] = {};
  for (const id of edgeIds) {
    const e = state.edges[id];
    if (e && unions[e.unionId] && members[e.childId]) {
      edges[id] = e;
    }
  }
  return {
    schemaVersion: '1.0.0',
    treeName: state.treeName,
    members,
    unions,
    edges,
  };
}
