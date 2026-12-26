import ELK, { type ElkExtendedEdge, type ElkNode, type ElkPort } from 'elkjs/lib/elk.bundled.js';
import type { Member, MemberPosition, ParentChildEdge, Union } from '../types/family';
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
  visibleEdgeIds: Set<string>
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

    const ordered = orderPartnerChain(groupMembers, groupInternalUnions, members);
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
  const elkChildren: ElkNode[] = [];
  const elkEdges: ElkExtendedEdge[] = [];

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
        ports.push({
          id: `out:${uid}`,
          x: mx + LAYOUT_CONSTANTS.MEMBER_WIDTH / 2,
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

    elkChildren.push({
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
  for (const uid of unionIds) {
    if (mergedUnionIds.has(uid)) continue;
    const u = unions[uid];
    if (!u) continue;
    const visP = u.partnerIds.filter((p) => visibleMemberIds.has(p));
    if (visP.length === 2) {
      standaloneUnionNodes.add(uid);
      elkChildren.push({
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
        elkEdges.push({
          id: `partner-edge:${p}:${uid}`,
          sources: [`member-out:${p}:${uid}`],
          targets: [`u-in:${uid}`],
        });
      }
    }
  }

  // Add ParentChild edges to ELK
  for (const edge of edgeList) {
    const u = unions[edge.unionId];
    if (!u) continue;
    const targetGroup = memberToSupernode.get(edge.childId);
    if (!targetGroup) continue;

    // Avoid trivial self-edges within same supernode (should never happen because of cycle check)
    const sourceGroup = unionToSupernode.get(edge.unionId);
    if (sourceGroup && sourceGroup.id === targetGroup.id) continue;

    const visP = u.partnerIds.filter((p) => visibleMemberIds.has(p));
    if (visP.length === 0) continue;

    elkEdges.push({
      id: `pc:${edge.id}`,
      sources: [`out:${edge.unionId}`],
      targets: [`in:${edge.childId}`],
    });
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
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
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

/**
 * Orders members in a horizontal partner cluster so married partners sit directly adjacent.
 * For example, if A is married to B and C, returns [B, A, C].
 */
function orderPartnerChain(
  groupMembers: string[],
  groupUnions: Union[],
  members: Record<string, Member>
): string[] {
  if (groupMembers.length <= 1) return [...groupMembers];

  const adj = new Map<string, string[]>();
  for (const id of groupMembers) {
    adj.set(id, []);
  }
  for (const u of groupUnions) {
    const [a, b] = u.partnerIds;
    if (adj.has(a) && adj.has(b)) {
      if (!adj.get(a)!.includes(b)) adj.get(a)!.push(b);
      if (!adj.get(b)!.includes(a)) adj.get(b)!.push(a);
    }
  }

  // Prefer starting from a degree-1 endpoint so a person with 2 spouses lands in the center
  const sortedStarts = [...groupMembers].sort((a, b) => {
    const degDiff = (adj.get(a)?.length ?? 0) - (adj.get(b)?.length ?? 0);
    if (degDiff !== 0) return degDiff;
    const birthA = members[a]?.birthYear ?? 9999;
    const birthB = members[b]?.birthYear ?? 9999;
    if (birthA !== birthB) return birthA - birthB;
    return (members[a]?.createdAt ?? '').localeCompare(members[b]?.createdAt ?? '');
  });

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
