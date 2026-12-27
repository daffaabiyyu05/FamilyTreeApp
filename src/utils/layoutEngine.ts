import ELK, { type ElkExtendedEdge, type ElkNode, type ElkPort } from 'elkjs/lib/elk.bundled.js';
import type {
  ChildOrderMode,
  Member,
  MemberPosition,
  ParentChildEdge,
  Union,
} from '../types/family';
import { LAYOUT_CONSTANTS } from './connectorGeometry';

const elk = new ELK();

export type PartnerConnectorRouting = {
  unionId: string;
  partnerId: string;
  sourceHandle: 'left' | 'right' | 'bottom' | 'bottom-left' | 'bottom-right';
  targetHandle: 'left' | 'right' | 'top';
  mode: 'horizontal' | 'vertical-drop' | 'bottom-offset';
};

export interface ComputedLayout {
  memberPositions: Record<string, MemberPosition>;
  unionPositions: Record<string, MemberPosition>;
  partnerRoutings: PartnerConnectorRouting[];
}

interface SupernodeGroup {
  id: string;
  memberIds: string[];
  /** Ordered left-to-right member IDs for horizontal layout */
  orderedMembers: string[];
  /** Internal unions that sit horizontally between two members in this group */
  internalUnions: string[];
  /** Local X offset of each member within this supernode */
  localMemberX: Record<string, number>;
  width: number;
  height: number;
}

/**
 * Computes a clean hierarchical DAG layout using ELKjs (`layered`, `DOWN`, `ORTHOGONAL`,
 * `elk.separateConnectedComponents: true`) while grouping partners on the same
 * horizontal rank whenever doing so keeps the contracted graph acyclic.
 *
 * Respects manual `member.position` overrides and positions `Union` nodes cleanly
 * between couples or directly below single parents.
 */
export async function computeFamilyLayout(
  members: Record<string, Member>,
  unions: Record<string, Union>,
  edges: Record<string, ParentChildEdge>,
  visibleMemberIds: Set<string>,
  visibleUnionIds: Set<string>,
  visibleEdgeIds: Set<string>,
  childOrderMode: ChildOrderMode = 'auto'
): Promise<ComputedLayout> {
  const memberIds = Array.from(visibleMemberIds);
  const unionIds = Array.from(visibleUnionIds);
  const edgeList = Array.from(visibleEdgeIds)
    .map((id) => edges[id])
    .filter((e): e is ParentChildEdge => Boolean(e));

  if (memberIds.length === 0) {
    return { memberPositions: {}, unionPositions: {}, partnerRoutings: [] };
  }

  // Step 1: Build safe horizontal partner clusters via cycle-checked Union-Find
  const parentMap = new Map<string, string>();
  for (const id of memberIds) {
    parentMap.set(id, id);
  }
  const find = (id: string): string => {
    let root = id;
    while (parentMap.get(root) !== root) {
      root = parentMap.get(root)!;
    }
    let curr = id;
    while (curr !== root) {
      const next = parentMap.get(curr)!;
      parentMap.set(curr, root);
      curr = next;
    }
    return root;
  };

  // Directed parent->child relationships between members
  const rawChildMap = new Map<string, Set<string>>();
  for (const e of edgeList) {
    const u = unions[e.unionId];
    if (!u) continue;
    for (const pid of u.partnerIds) {
      if (!visibleMemberIds.has(pid)) continue;
      let set = rawChildMap.get(pid);
      if (!set) {
        set = new Set();
        rawChildMap.set(pid, set);
      }
      set.add(e.childId);
    }
  }

  // Helper: check if rootA can reach rootB in current contracted component DAG
  const canReachInContracted = (startRoot: string, targetRoot: string): boolean => {
    if (startRoot === targetRoot) return true;
    const adj = new Map<string, Set<string>>();
    for (const [p, children] of rawChildMap.entries()) {
      const rp = find(p);
      let set = adj.get(rp);
      if (!set) {
        set = new Set();
        adj.set(rp, set);
      }
      for (const c of children) {
        const rc = find(c);
        if (rc !== rp) set.add(rc);
      }
    }
    const visited = new Set<string>([startRoot]);
    const queue = [startRoot];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const next of adj.get(curr) ?? []) {
        if (next === targetRoot) return true;
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return false;
  };

  const mergedUnionIds = new Set<string>();
  const twoPartnerUnions = unionIds
    .map((id) => unions[id])
    .filter((u): u is Union => {
      if (!u) return false;
      const visPartners = u.partnerIds.filter((p) => visibleMemberIds.has(p));
      return visPartners.length === 2;
    });

  for (const u of twoPartnerUnions) {
    const [a, b] = u.partnerIds;
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) {
      mergedUnionIds.add(u.id);
      continue;
    }
    // Only merge into a same-rank horizontal supernode if it does NOT create a cycle
    if (!canReachInContracted(ra, rb) && !canReachInContracted(rb, ra)) {
      parentMap.set(rb, ra);
      mergedUnionIds.add(u.id);
    }
  }

  // Group members by Union-Find root
  const groupMembersMap = new Map<string, string[]>();
  for (const id of memberIds) {
    const root = find(id);
    let list = groupMembersMap.get(root);
    if (!list) {
      list = [];
      groupMembersMap.set(root, list);
    }
    list.push(id);
  }

  // Precompute earliest child birthYear per union (used in oldest-first mode to
  // align multi-marriage chains so earlier unions sit left of later unions)
  const earliestChildYearByUnion = new Map<string, number>();
  for (const e of edgeList) {
    const childYear = members[e.childId]?.birthYear;
    if (typeof childYear === 'number') {
      const prev = earliestChildYearByUnion.get(e.unionId);
      if (prev === undefined || childYear < prev) {
        earliestChildYearByUnion.set(e.unionId, childYear);
      }
    }
  }

  // Order members within each horizontal group so married partners are placed adjacent
  const supernodes = new Map<string, SupernodeGroup>();
  const memberToSupernode = new Map<string, SupernodeGroup>();
  const unionToSupernode = new Map<string, SupernodeGroup>();

  for (const [root, groupMembers] of groupMembersMap.entries()) {
    const groupSet = new Set(groupMembers);
    const groupInternalUnions = twoPartnerUnions.filter(
      (u) =>
        mergedUnionIds.has(u.id) &&
        groupSet.has(u.partnerIds[0]) &&
        groupSet.has(u.partnerIds[1])
    );

    const ordered = orderPartnerChain(
      groupMembers,
      groupInternalUnions,
      members,
      childOrderMode === 'oldest-first' ? earliestChildYearByUnion : undefined
    );
    const localMemberX: Record<string, number> = {};
    ordered.forEach((mid, idx) => {
      localMemberX[mid] = idx * (LAYOUT_CONSTANTS.MEMBER_WIDTH + LAYOUT_CONSTANTS.COUPLE_GAP);
    });

    const width =
      ordered.length * LAYOUT_CONSTANTS.MEMBER_WIDTH +
      Math.max(0, ordered.length - 1) * LAYOUT_CONSTANTS.COUPLE_GAP;

    // Keep uniform supernode height across every member/couple so single-parent
    // siblings align on the exact same horizontal baseline as married siblings.
    // The inter-layer spacing cleanly accommodates single-parent union nodes below.
    const height = LAYOUT_CONSTANTS.MEMBER_HEIGHT;

    const group: SupernodeGroup = {
      id: `group:${root}`,
      memberIds: groupMembers,
      orderedMembers: ordered,
      internalUnions: groupInternalUnions.map((u) => u.id),
      localMemberX,
      width,
      height,
    };

    supernodes.set(group.id, group);
    for (const mid of ordered) {
      memberToSupernode.set(mid, group);
    }
    for (const u of groupInternalUnions) {
      unionToSupernode.set(u.id, group);
    }
  }

  // Step 2: Build ELK graph (supernodes + any unmerged cross-rank unions)
  // When childOrderMode === 'oldest-first', emit supernodes and parent-child edges
  // in parent-grouped DFS chronological order (oldest -> youngest) and enable
  // ELK's forceNodeModelOrder so sibling order is strictly preserved left-to-right.
  const elkNodeById = new Map<string, ElkNode>();
  const portXByUnionId = new Map<string, number>();

  for (const group of supernodes.values()) {
    const ports: ElkPort[] = [];

    // Top input ports for each member
    for (const mid of group.orderedMembers) {
      ports.push({
        id: `in:${mid}`,
        x: group.localMemberX[mid] + LAYOUT_CONSTANTS.MEMBER_WIDTH / 2,
        y: 0,
        width: 1,
        height: 1,
        layoutOptions: { 'elk.port.side': 'NORTH' },
      });
    }

    // Bottom output ports for internal 2-partner unions
    for (const uid of group.internalUnions) {
      const u = unions[uid];
      if (!u) continue;
      const x1 = group.localMemberX[u.partnerIds[0]] ?? 0;
      const x2 = group.localMemberX[u.partnerIds[1]] ?? 0;
      const centerX = (x1 + x2 + LAYOUT_CONSTANTS.MEMBER_WIDTH) / 2;
      portXByUnionId.set(uid, centerX);
      ports.push({
        id: `out:${uid}`,
        x: centerX,
        y: group.height,
        width: 1,
        height: 1,
        layoutOptions: { 'elk.port.side': 'SOUTH' },
      });
    }

    // Bottom output ports for single-parent unions or unmerged partner edges belonging to this group
    for (const uid of unionIds) {
      if (mergedUnionIds.has(uid)) continue;
      const u = unions[uid];
      if (!u) continue;
      const visP = u.partnerIds.filter((p) => visibleMemberIds.has(p));
      if (visP.length === 1 && group.memberIds.includes(visP[0])) {
        const mx = group.localMemberX[visP[0]] ?? 0;
        const centerX = mx + LAYOUT_CONSTANTS.MEMBER_WIDTH / 2;
        portXByUnionId.set(uid, centerX);
        ports.push({
          id: `out:${uid}`,
          x: centerX,
          y: group.height,
          width: 1,
          height: 1,
          layoutOptions: { 'elk.port.side': 'SOUTH' },
        });
      } else if (visP.length === 2) {
        // Unmerged cross-rank union: add member-level out port
        for (const p of visP) {
          if (group.memberIds.includes(p)) {
            const portId = `member-out:${p}:${uid}`;
            const mx = group.localMemberX[p] ?? 0;
            ports.push({
              id: portId,
              x: mx + LAYOUT_CONSTANTS.MEMBER_WIDTH / 2,
              y: group.height,
              width: 1,
              height: 1,
              layoutOptions: { 'elk.port.side': 'SOUTH' },
            });
          }
        }
      }
    }

    elkNodeById.set(group.id, {
      id: group.id,
      width: group.width,
      height: group.height,
      ports,
      layoutOptions: {
        'elk.portConstraints': 'FIXED_POS',
      },
    });
  }

  // Standalone ELK nodes for unmerged 2-partner cross-rank unions
  const standaloneUnionNodes = new Set<string>();
  const partnerElkEdges: ElkExtendedEdge[] = [];
  for (const uid of unionIds) {
    if (mergedUnionIds.has(uid)) continue;
    const u = unions[uid];
    if (!u) continue;
    const visP = u.partnerIds.filter((p) => visibleMemberIds.has(p));
    if (visP.length === 2) {
      standaloneUnionNodes.add(uid);
      elkNodeById.set(`union:${uid}`, {
        id: `union:${uid}`,
        width: LAYOUT_CONSTANTS.UNION_SIZE,
        height: LAYOUT_CONSTANTS.UNION_SIZE,
        ports: [
          {
            id: `u-in:${uid}`,
            x: LAYOUT_CONSTANTS.UNION_SIZE / 2,
            y: 0,
            width: 1,
            height: 1,
            layoutOptions: { 'elk.port.side': 'NORTH' },
          },
          {
            id: `out:${uid}`,
            x: LAYOUT_CONSTANTS.UNION_SIZE / 2,
            y: LAYOUT_CONSTANTS.UNION_SIZE,
            width: 1,
            height: 1,
            layoutOptions: { 'elk.port.side': 'SOUTH' },
          },
        ],
        layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      });

      for (const p of visP) {
        partnerElkEdges.push({
          id: `partner-edge:${p}:${uid}`,
          sources: [`member-out:${p}:${uid}`],
          targets: [`u-in:${uid}`],
        });
      }
    }
  }

  // Filter valid parent-child edges and resolve source/target ELK node IDs
  const validPcEdges: Array<{
    edge: ParentChildEdge;
    sourceElkId: string;
    targetElkId: string;
    sourcePortX: number;
  }> = [];

  for (const edge of edgeList) {
    const u = unions[edge.unionId];
    if (!u) continue;
    const targetGroup = memberToSupernode.get(edge.childId);
    if (!targetGroup) continue;

    const visP = u.partnerIds.filter((p) => visibleMemberIds.has(p));
    if (visP.length === 0) continue;

    let sourceElkId: string | undefined;
    if (standaloneUnionNodes.has(edge.unionId)) {
      sourceElkId = `union:${edge.unionId}`;
    } else {
      const mergedGroup = unionToSupernode.get(edge.unionId);
      if (mergedGroup) {
        sourceElkId = mergedGroup.id;
      } else {
        sourceElkId = memberToSupernode.get(visP[0])?.id;
      }
    }
    if (!sourceElkId || sourceElkId === targetGroup.id) continue;

    validPcEdges.push({
      edge,
      sourceElkId,
      targetElkId: targetGroup.id,
      sourcePortX: portXByUnionId.get(edge.unionId) ?? 0,
    });
  }

  let elkChildren: ElkNode[];
  let elkEdges: ElkExtendedEdge[];

  if (childOrderMode === 'oldest-first') {
    // Build outgoing adjacency sorted by (source union port X, child oldest->youngest)
    const outgoingByElkId = new Map<string, typeof validPcEdges>();
    const incomingCount = new Map<string, number>();
    for (const id of elkNodeById.keys()) {
      incomingCount.set(id, 0);
    }

    for (const item of validPcEdges) {
      const list = outgoingByElkId.get(item.sourceElkId) ?? [];
      list.push(item);
      outgoingByElkId.set(item.sourceElkId, list);
      incomingCount.set(item.targetElkId, (incomingCount.get(item.targetElkId) ?? 0) + 1);
    }

    // Also link partner supernode -> standalone cross-rank union for DFS ordering
    const standaloneUnionsBySource = new Map<string, string[]>();
    for (const uid of standaloneUnionNodes) {
      const u = unions[uid];
      if (!u) continue;
      const firstParent = u.partnerIds.find((p) => memberToSupernode.has(p));
      const parentGroupId = firstParent ? memberToSupernode.get(firstParent)?.id : undefined;
      if (parentGroupId) {
        const list = standaloneUnionsBySource.get(parentGroupId) ?? [];
        list.push(`union:${uid}`);
        standaloneUnionsBySource.set(parentGroupId, list);
        incomingCount.set(`union:${uid}`, (incomingCount.get(`union:${uid}`) ?? 0) + 1);
      }
    }

    for (const list of outgoingByElkId.values()) {
      list.sort((a, b) => {
        if (a.sourcePortX !== b.sourcePortX) {
          return a.sourcePortX - b.sourcePortX;
        }
        return compareMembersOldestFirst(members[a.edge.childId], members[b.edge.childId]);
      });
    }

    const compareElkNodeRoots = (idA: string, idB: string): number => {
      const gA = supernodes.get(idA);
      const gB = supernodes.get(idB);
      const minA = gA ? getGroupEarliestBirthYear(gA, members) : Number.POSITIVE_INFINITY;
      const minB = gB ? getGroupEarliestBirthYear(gB, members) : Number.POSITIVE_INFINITY;
      if (minA !== minB) return minA - minB;
      return idA.localeCompare(idB);
    };

    const roots = Array.from(elkNodeById.keys())
      .filter((id) => (incomingCount.get(id) ?? 0) === 0)
      .sort(compareElkNodeRoots);

    const visited = new Set<string>();
    const orderedIds: string[] = [];
    const orderedPcEdges: ElkExtendedEdge[] = [];
    const emittedEdgeIds = new Set<string>();

    const dfs = (nodeId: string) => {
      if (visited.has(nodeId)) return;
      visited.add(nodeId);
      orderedIds.push(nodeId);

      // Traverse children in strict oldest-to-youngest order (keeping siblings grouped under parents)
      for (const item of outgoingByElkId.get(nodeId) ?? []) {
        if (!emittedEdgeIds.has(item.edge.id)) {
          emittedEdgeIds.add(item.edge.id);
          orderedPcEdges.push({
            id: `pc:${item.edge.id}`,
            sources: [`out:${item.edge.unionId}`],
            targets: [`in:${item.edge.childId}`],
          });
        }
        dfs(item.targetElkId);
      }

      for (const suId of standaloneUnionsBySource.get(nodeId) ?? []) {
        dfs(suId);
      }
    };

    for (const rootId of roots) {
      dfs(rootId);
    }
    // Fallback for any remaining nodes
    for (const id of Array.from(elkNodeById.keys()).sort(compareElkNodeRoots)) {
      dfs(id);
    }
    for (const item of validPcEdges) {
      if (!emittedEdgeIds.has(item.edge.id)) {
        emittedEdgeIds.add(item.edge.id);
        orderedPcEdges.push({
          id: `pc:${item.edge.id}`,
          sources: [`out:${item.edge.unionId}`],
          targets: [`in:${item.edge.childId}`],
        });
      }
    }

    elkChildren = orderedIds
      .map((id) => elkNodeById.get(id))
      .filter((n): n is ElkNode => Boolean(n));
    elkEdges = [...partnerElkEdges, ...orderedPcEdges];
  } else {
    elkChildren = Array.from(elkNodeById.values());
    elkEdges = [
      ...partnerElkEdges,
      ...validPcEdges.map((item) => ({
        id: `pc:${item.edge.id}`,
        sources: [`out:${item.edge.unionId}`],
        targets: [`in:${item.edge.childId}`],
      })),
    ];
  }

  const elkGraph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.nodeNode': '76',
      'elk.layered.spacing.nodeNodeBetweenLayers': '96',
      'elk.layered.spacing.edgeNodeBetweenLayers': '34',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '22',
      'elk.spacing.componentComponent': '120',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      ...(childOrderMode === 'oldest-first'
        ? {
            'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
            'elk.layered.considerModelOrder.strategy': 'PREFER_NODES',
            'elk.layered.considerModelOrder.components': 'FORCE_MODEL_ORDER',
          }
        : {
            'elk.layered.crossingMinimization.forceNodeModelOrder': 'false',
            'elk.layered.considerModelOrder.strategy': 'NONE',
          }),
    },
    children: elkChildren,
    edges: elkEdges,
  };

  const laidOut = await elk.layout(elkGraph);

  // Step 3: Unpack member positions (honoring manual position overrides)
  const memberPositions: Record<string, MemberPosition> = {};
  const standaloneUnionPos = new Map<string, MemberPosition>();

  for (const child of laidOut.children ?? []) {
    const gx = Math.round(child.x ?? 0);
    const gy = Math.round(child.y ?? 0);

    if (child.id.startsWith('union:')) {
      const uid = child.id.slice('union:'.length);
      standaloneUnionPos.set(uid, { x: gx, y: gy });
      continue;
    }

    const group = supernodes.get(child.id);
    if (!group) continue;
    for (const mid of group.orderedMembers) {
      const m = members[mid];
      if (m?.position && Number.isFinite(m.position.x) && Number.isFinite(m.position.y)) {
        memberPositions[mid] = { x: m.position.x, y: m.position.y };
      } else {
        memberPositions[mid] = {
          x: gx + group.localMemberX[mid],
          y: gy,
        };
      }
    }
  }

  // Step 4: Compute deterministic Union node positions and partner routing metadata
  const unionPositions: Record<string, MemberPosition> = {};
  const partnerRoutings: PartnerConnectorRouting[] = [];
  const occupiedUnionCoords: Array<{ x: number; y: number }> = [];

  const avoidUnionOverlap = (x: number, y: number): MemberPosition => {
    let ny = y;
    let tries = 0;
    while (
      tries < 8 &&
      occupiedUnionCoords.some(
        (pt) => Math.abs(pt.x - x) < 34 && Math.abs(pt.y - ny) < 30
      )
    ) {
      ny += 36;
      tries++;
    }
    occupiedUnionCoords.push({ x, y: ny });
    return { x: Math.round(x), y: Math.round(ny) };
  };

  // Track single-parent unions per member to spread multiple single-parent unions cleanly
  const singleUnionsCountByPartner = new Map<string, number>();

  for (const uid of unionIds) {
    const u = unions[uid];
    if (!u) continue;
    const visPartners = u.partnerIds.filter((p) => Boolean(memberPositions[p]));

    if (visPartners.length === 1) {
      const pid = visPartners[0];
      const pPos = memberPositions[pid];
      const idx = singleUnionsCountByPartner.get(pid) ?? 0;
      singleUnionsCountByPartner.set(pid, idx + 1);

      const offsetX = idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1) * Math.ceil(idx / 2) * 38;
      const ux =
        pPos.x +
        LAYOUT_CONSTANTS.MEMBER_WIDTH / 2 -
        LAYOUT_CONSTANTS.UNION_SIZE / 2 +
        offsetX;
      const uy =
        pPos.y +
        LAYOUT_CONSTANTS.MEMBER_HEIGHT +
        LAYOUT_CONSTANTS.SINGLE_PARENT_UNION_OFFSET_Y;

      unionPositions[uid] = avoidUnionOverlap(ux, uy);
      partnerRoutings.push({
        unionId: uid,
        partnerId: pid,
        sourceHandle: 'bottom',
        targetHandle: 'top',
        mode: 'vertical-drop',
      });
    } else if (visPartners.length === 2) {
      const [idA, idB] = visPartners;
      const posA = memberPositions[idA];
      const posB = memberPositions[idB];

      // Order left-to-right by X coordinate
      const [leftId, leftPos, rightId, rightPos] =
        posA.x <= posB.x
          ? [idA, posA, idB, posB]
          : [idB, posB, idA, posA];

      const horizontalGap = rightPos.x - (leftPos.x + LAYOUT_CONSTANTS.MEMBER_WIDTH);
      const verticalDelta = Math.abs(leftPos.y - rightPos.y);
      const areAdjacentSameRow =
        horizontalGap >= 20 &&
        horizontalGap <= LAYOUT_CONSTANTS.COUPLE_GAP + 140 &&
        verticalDelta < LAYOUT_CONSTANTS.MEMBER_HEIGHT * 0.75;

      if (areAdjacentSameRow && !standaloneUnionNodes.has(uid)) {
        const midX =
          (leftPos.x + LAYOUT_CONSTANTS.MEMBER_WIDTH + rightPos.x) / 2 -
          LAYOUT_CONSTANTS.UNION_SIZE / 2;
        const midY =
          (leftPos.y + rightPos.y) / 2 +
          LAYOUT_CONSTANTS.MEMBER_HEIGHT / 2 -
          LAYOUT_CONSTANTS.UNION_SIZE / 2;

        const placed = avoidUnionOverlap(midX, midY);
        unionPositions[uid] = placed;

        const droppedBelow = placed.y > midY + 12;
        partnerRoutings.push(
          {
            unionId: uid,
            partnerId: leftId,
            sourceHandle: droppedBelow ? 'bottom-right' : 'right',
            targetHandle: 'left',
            mode: droppedBelow ? 'bottom-offset' : 'horizontal',
          },
          {
            unionId: uid,
            partnerId: rightId,
            sourceHandle: droppedBelow ? 'bottom-left' : 'left',
            targetHandle: 'right',
            mode: droppedBelow ? 'bottom-offset' : 'horizontal',
          }
        );
      } else {
        // Non-adjacent (3rd+ marriage, cross-generational marriage, or manually dragged apart)
        const elkPos = standaloneUnionPos.get(uid);
        const rawX =
          elkPos?.x ??
          (leftPos.x + rightPos.x + LAYOUT_CONSTANTS.MEMBER_WIDTH) / 2 -
            LAYOUT_CONSTANTS.UNION_SIZE / 2;
        const rawY =
          elkPos?.y ??
          Math.max(leftPos.y, rightPos.y) + LAYOUT_CONSTANTS.MEMBER_HEIGHT + 28;

        unionPositions[uid] = avoidUnionOverlap(rawX, rawY);
        partnerRoutings.push(
          {
            unionId: uid,
            partnerId: leftId,
            sourceHandle: 'bottom-right',
            targetHandle: 'left',
            mode: 'bottom-offset',
          },
          {
            unionId: uid,
            partnerId: rightId,
            sourceHandle: 'bottom-left',
            targetHandle: 'right',
            mode: 'bottom-offset',
          }
        );
      }
    }
  }

  return {
    memberPositions,
    unionPositions,
    partnerRoutings,
  };
}

function compareMembersOldestFirst(a?: Member, b?: Member): number {
  const yearA = typeof a?.birthYear === 'number' ? a.birthYear : Number.POSITIVE_INFINITY;
  const yearB = typeof b?.birthYear === 'number' ? b.birthYear : Number.POSITIVE_INFINITY;
  if (yearA !== yearB) return yearA - yearB;

  const createdDiff = (a?.createdAt ?? '').localeCompare(b?.createdAt ?? '');
  if (createdDiff !== 0) return createdDiff;

  const nameDiff = (a?.name ?? '').localeCompare(b?.name ?? '');
  if (nameDiff !== 0) return nameDiff;

  return (a?.id ?? '').localeCompare(b?.id ?? '');
}

function getGroupEarliestBirthYear(
  group: SupernodeGroup,
  members: Record<string, Member>
): number {
  let min = Number.POSITIVE_INFINITY;
  for (const id of group.memberIds) {
    const y = members[id]?.birthYear;
    if (typeof y === 'number' && y < min) {
      min = y;
    }
  }
  return min;
}

/**
 * Orders members in a horizontal partner cluster so married partners sit directly adjacent.
 * For example, if A is married to B and C, returns [B, A, C].
 * When `earliestChildYearByUnion` is supplied (oldest-first mode), prefers placing the
 * partner/union with older children on the left so half-siblings flow chronologically.
 */
function orderPartnerChain(
  groupMembers: string[],
  groupUnions: Union[],
  members: Record<string, Member>,
  earliestChildYearByUnion?: Map<string, number>
): string[] {
  if (groupMembers.length <= 1) return [...groupMembers];

  const adj = new Map<string, string[]>();
  const earliestChildByPartner = new Map<string, number>();

  for (const id of groupMembers) {
    adj.set(id, []);
  }
  for (const u of groupUnions) {
    const [a, b] = u.partnerIds;
    if (adj.has(a) && adj.has(b)) {
      if (!adj.get(a)!.includes(b)) adj.get(a)!.push(b);
      if (!adj.get(b)!.includes(a)) adj.get(b)!.push(a);
    }
    const unionChildYear = earliestChildYearByUnion?.get(u.id);
    if (unionChildYear !== undefined) {
      for (const pid of u.partnerIds) {
        const prev = earliestChildByPartner.get(pid);
        if (prev === undefined || unionChildYear < prev) {
          earliestChildByPartner.set(pid, unionChildYear);
        }
      }
    }
  }

  // Prefer starting from a degree-1 endpoint so a person with 2 spouses lands in the center
  const sortedStarts = [...groupMembers].sort((a, b) => {
    const degDiff = (adj.get(a)?.length ?? 0) - (adj.get(b)?.length ?? 0);
    if (degDiff !== 0) return degDiff;
    if (earliestChildYearByUnion) {
      const cyA = earliestChildByPartner.get(a) ?? Number.POSITIVE_INFINITY;
      const cyB = earliestChildByPartner.get(b) ?? Number.POSITIVE_INFINITY;
      if (cyA !== cyB) return cyA - cyB;
    }
    const birthA = members[a]?.birthYear ?? 9999;
    const birthB = members[b]?.birthYear ?? 9999;
    if (birthA !== birthB) return birthA - birthB;
    return (members[a]?.createdAt ?? '').localeCompare(members[b]?.createdAt ?? '');
  });

  if (earliestChildYearByUnion) {
    for (const neighbors of adj.values()) {
      neighbors.sort((a, b) => {
        const cyA = earliestChildByPartner.get(a) ?? Number.POSITIVE_INFINITY;
        const cyB = earliestChildByPartner.get(b) ?? Number.POSITIVE_INFINITY;
        if (cyA !== cyB) return cyA - cyB;
        return compareMembersOldestFirst(members[a], members[b]);
      });
    }
  }

  const visited = new Set<string>();
  const result: string[] = [];

  for (const start of sortedStarts) {
    if (visited.has(start)) continue;
    const stack = [start];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      result.push(curr);
      const neighbors = adj.get(curr) ?? [];
      for (let i = neighbors.length - 1; i >= 0; i--) {
        if (!visited.has(neighbors[i])) {
          stack.push(neighbors[i]);
        }
      }
    }
  }

  return result;
}
