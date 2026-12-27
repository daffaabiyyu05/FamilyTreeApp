import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeMouseHandler,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  ArrowDownNarrowWide,
  Focus,
  LayoutGrid,
  Map as MapIcon,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useFamilyStore } from '../../store/useFamilyStore';
import {
  computeVisibleSubgraph,
  detectTemporalWarnings,
  hasDescendants,
} from '../../utils/graphAlgorithms';
import { computeFamilyLayout, type ComputedLayout } from '../../utils/layoutEngine';
import {
  buildParentChildAriaLabel,
  buildUnionAriaLabel,
  LAYOUT_CONSTANTS,
} from '../../utils/connectorGeometry';
import { MemberNode, type MemberFlowNode } from './MemberNode';
import { UnionNode, type UnionFlowNode } from './UnionNode';
import {
  ParentChildEdgeComponent,
  PartnerEdge,
  type ParentChildFlowEdge,
  type PartnerFlowEdge,
} from './CustomEdges';
import { TreeLegend } from './TreeLegend';

type AppNode = MemberFlowNode | UnionFlowNode;
type AppEdge = PartnerFlowEdge | ParentChildFlowEdge;

const nodeTypes = {
  member: MemberNode,
  union: UnionNode,
};

const edgeTypes = {
  partner: PartnerEdge,
  parentChild: ParentChildEdgeComponent,
};

interface FamilyCanvasProps {
  onOpenImport: () => void;
  onLayoutUpdated?: (layout: ComputedLayout) => void;
}

export function FamilyCanvas({
  onOpenImport,
  onLayoutUpdated,
}: FamilyCanvasProps) {
  const members = useFamilyStore((s) => s.members);
  const unions = useFamilyStore((s) => s.unions);
  const edges = useFamilyStore((s) => s.edges);
  const selectedMemberId = useFamilyStore((s) => s.selectedMemberId);
  const selectedUnionId = useFamilyStore((s) => s.selectedUnionId);
  const editingMemberId = useFamilyStore((s) => s.editingMemberId);
  const highlightedMemberId = useFamilyStore((s) => s.highlightedMemberId);
  const focusRequest = useFamilyStore((s) => s.focusRequest);
  const collapsedMemberIds = useFamilyStore((s) => s.collapsedMemberIds);
  const lineageFilter = useFamilyStore((s) => s.lineageFilter);
  const childOrderMode = useFamilyStore((s) => s.childOrderMode);

  const selectMember = useFamilyStore((s) => s.selectMember);
  const selectUnion = useFamilyStore((s) => s.selectUnion);
  const addFirstMember = useFamilyStore((s) => s.addFirstMember);
  const loadSampleTree = useFamilyStore((s) => s.loadSampleTree);
  const updateMemberPosition = useFamilyStore((s) => s.updateMemberPosition);
  const resetAutoLayout = useFamilyStore((s) => s.resetAutoLayout);
  const setChildOrderMode = useFamilyStore((s) => s.setChildOrderMode);
  const clearHighlight = useFamilyStore((s) => s.clearHighlight);
  const toggleCollapseMember = useFamilyStore((s) => s.toggleCollapseMember);
  const setLineageFilter = useFamilyStore((s) => s.setLineageFilter);
  const requestDeleteMember = useFamilyStore((s) => s.requestDeleteMember);
  const updateEdgeType = useFamilyStore((s) => s.updateEdgeType);

  const reactFlow = useReactFlow();
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<AppNode>([]);
  const [flowEdges, setFlowEdges, onEdgesChange] = useEdgesState<AppEdge>([]);
  const [contextMenu, setContextMenu] = useState<{
    memberId: string;
    x: number;
    y: number;
  } | null>(null);

  const latestLayoutRef = useRef<ComputedLayout>({
    memberPositions: {},
    unionPositions: {},
    partnerRoutings: [],
  });
  const prevMemberCountRef = useRef(0);

  const collapsedSet = useMemo(
    () => new Set(collapsedMemberIds),
    [collapsedMemberIds]
  );

  const warningsByMember = useMemo(() => {
    const allWarnings = detectTemporalWarnings(members, unions, edges);
    const map = new Map<string, typeof allWarnings>();
    for (const w of allWarnings) {
      const list = map.get(w.memberId) ?? [];
      list.push(w);
      map.set(w.memberId, list);
    }
    return map;
  }, [members, unions, edges]);

  const visible = useMemo(
    () => computeVisibleSubgraph(members, unions, edges, lineageFilter, collapsedSet),
    [members, unions, edges, lineageFilter, collapsedSet]
  );

  // Run ELKjs auto-layout whenever visible graph structure or positions change
  useEffect(() => {
    let cancelled = false;

    const runLayout = async () => {
      const computed = await computeFamilyLayout(
        members,
        unions,
        edges,
        visible.memberIds,
        visible.unionIds,
        visible.edgeIds,
        childOrderMode
      );
      if (cancelled) return;

      latestLayoutRef.current = computed;
      onLayoutUpdated?.(computed);

      const nextNodes: AppNode[] = [];

      for (const memberId of visible.memberIds) {
        const member = members[memberId];
        const pos = computed.memberPositions[memberId];
        if (!member || !pos) continue;

        nextNodes.push({
          id: member.id,
          type: 'member',
          position: pos,
          initialWidth: LAYOUT_CONSTANTS.MEMBER_WIDTH,
          initialHeight: LAYOUT_CONSTANTS.MEMBER_HEIGHT,
          selected: selectedMemberId === member.id,
          draggable: true,
          data: {
            member,
            warnings: warningsByMember.get(member.id) ?? [],
            hasChildren: hasDescendants(member.id, unions, edges),
            isCollapsed: collapsedSet.has(member.id),
            hiddenDescendantCount: visible.hiddenDescendantCounts[member.id] ?? 0,
            isHighlighted: highlightedMemberId === member.id,
            isFocal:
              lineageFilter.mode !== 'all' &&
              lineageFilter.focalMemberId === member.id,
          },
        });
      }

      for (const unionId of visible.unionIds) {
        const union = unions[unionId];
        const pos = computed.unionPositions[unionId];
        if (!union || !pos) continue;

        const isHorizontalPair = computed.partnerRoutings.some(
          (r) => r.unionId === union.id && r.mode === 'horizontal'
        );

        nextNodes.push({
          id: `union:${union.id}`,
          type: 'union',
          position: pos,
          initialWidth: LAYOUT_CONSTANTS.UNION_SIZE,
          initialHeight: LAYOUT_CONSTANTS.UNION_SIZE,
          selected: selectedUnionId === union.id,
          draggable: false,
          zIndex: 10,
          data: {
            union,
            ariaLabel: buildUnionAriaLabel(union, members),
            isHorizontalPair,
          },
        });
      }

      const nextEdges: AppEdge[] = [];

      for (const routing of computed.partnerRoutings) {
        const union = unions[routing.unionId];
        if (!union) continue;
        nextEdges.push({
          id: `pe:${routing.partnerId}:${routing.unionId}`,
          source: routing.partnerId,
          sourceHandle: routing.sourceHandle,
          target: `union:${routing.unionId}`,
          targetHandle: routing.targetHandle,
          type: 'partner',
          selectable: false,
          focusable: false,
          data: {
            status: union.status,
            mode: routing.mode,
            ariaLabel: buildUnionAriaLabel(union, members),
          },
        });
      }

      for (const edgeId of visible.edgeIds) {
        const edge = edges[edgeId];
        if (!edge) continue;
        const union = unions[edge.unionId];
        const child = members[edge.childId];
        nextEdges.push({
          id: `pce:${edge.id}`,
          source: `union:${edge.unionId}`,
          sourceHandle: 'bottom',
          target: edge.childId,
          targetHandle: 'top',
          type: 'parentChild',
          data: {
            edgeId: edge.id,
            relationshipType: edge.type,
            ariaLabel: buildParentChildAriaLabel(union, child, edge.type, members),
          },
        });
      }

      setNodes(nextNodes);
      setFlowEdges(nextEdges);

      // Fit view nicely when moving from empty -> populated
      const currentCount = Object.keys(members).length;
      if (prevMemberCountRef.current === 0 && currentCount > 0) {
        window.requestAnimationFrame(() => {
          void reactFlow.fitView({ padding: 0.25, duration: 350, maxZoom: 1.05 });
        });
      }
      prevMemberCountRef.current = currentCount;

      // Ensure newly created / edited member or occluded selected member stays comfortably in view
      const targetId = editingMemberId ?? selectedMemberId;
      const targetPos = targetId ? computed.memberPositions[targetId] : null;
      if (targetId && targetPos && canvasContainerRef.current) {
        const ensureVisible = () => {
          const container = canvasContainerRef.current;
          if (!container) return;
          const rect = container.getBoundingClientRect();
          const viewport = reactFlow.getViewport();
          const cardLeft = targetPos.x * viewport.zoom + viewport.x;
          const cardRight =
            (targetPos.x + LAYOUT_CONSTANTS.MEMBER_WIDTH) * viewport.zoom +
            viewport.x;
          const cardTop = targetPos.y * viewport.zoom + viewport.y;
          const cardBottom =
            (targetPos.y + LAYOUT_CONSTANTS.MEMBER_HEIGHT) * viewport.zoom +
            viewport.y;

          const marginRight = 128;
          const marginLeft = 40;
          const marginY = 64;
          const isOccluded =
            cardLeft < marginLeft ||
            cardRight > rect.width - marginRight ||
            cardTop < marginY ||
            cardBottom > rect.height - marginY;

          if (editingMemberId === targetId || isOccluded) {
            void reactFlow.setCenter(
              targetPos.x + LAYOUT_CONSTANTS.MEMBER_WIDTH / 2,
              targetPos.y + LAYOUT_CONSTANTS.MEMBER_HEIGHT / 2,
              { zoom: Math.max(0.75, Math.min(1.05, viewport.zoom)), duration: 280 }
            );
          }
        };
        window.requestAnimationFrame(() => {
          window.setTimeout(ensureVisible, 60);
        });
      }
    };

    void runLayout();
    return () => {
      cancelled = true;
    };
  }, [
    members,
    unions,
    edges,
    visible,
    selectedMemberId,
    selectedUnionId,
    editingMemberId,
    highlightedMemberId,
    collapsedSet,
    lineageFilter,
    childOrderMode,
    warningsByMember,
    setNodes,
    setFlowEdges,
    reactFlow,
    onLayoutUpdated,
  ]);

  // Smoothly pan & zoom to a search-selected member and clear highlight ring after 2.6s
  useEffect(() => {
    if (!focusRequest) return;
    const pos = latestLayoutRef.current.memberPositions[focusRequest.memberId];
    if (pos) {
      void reactFlow.setCenter(
        pos.x + LAYOUT_CONSTANTS.MEMBER_WIDTH / 2,
        pos.y + LAYOUT_CONSTANTS.MEMBER_HEIGHT / 2,
        { zoom: 1.05, duration: 480 }
      );
    }
    const timer = window.setTimeout(() => {
      clearHighlight();
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [focusRequest, reactFlow, clearHighlight]);

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const handleNodeDragStop: OnNodeDrag = useCallback(
    (_event, node: Node) => {
      if (node.type === 'member') {
        updateMemberPosition(node.id, node.position);
      }
    },
    [updateMemberPosition]
  );

  const handleNodeContextMenu: NodeMouseHandler = useCallback(
    (event, node) => {
      if (node.type !== 'member') return;
      event.preventDefault();
      selectMember(node.id);
      setContextMenu({
        memberId: node.id,
        x: event.clientX,
        y: event.clientY,
      });
    },
    [selectMember]
  );

  const handleEdgeDoubleClick = useCallback(
    (_event: React.MouseEvent, edge: Edge) => {
      if (edge.type === 'parentChild' && edge.data) {
        const edgeData = edge.data as ParentChildFlowEdge['data'];
        if (edgeData?.edgeId) {
          const nextType =
            edgeData.relationshipType === 'descendant' ? 'adoption' : 'descendant';
          updateEdgeType(edgeData.edgeId, nextType);
        }
      }
    },
    [updateEdgeType]
  );

  const handleFitView = () => {
    void reactFlow.fitView({ padding: 0.22, duration: 350, maxZoom: 1.15 });
  };

  const handleResetLayout = () => {
    resetAutoLayout();
    window.setTimeout(() => {
      void reactFlow.fitView({ padding: 0.22, duration: 350, maxZoom: 1.15 });
    }, 120);
  };

  const memberCount = Object.keys(members).length;

  // Empty State (Section 4.1)
  if (memberCount === 0) {
    return (
      <div className="relative flex-1 flex items-center justify-center bg-slate-50 overflow-hidden p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-45"
          style={{
            backgroundImage: 'radial-gradient(#cbd5e1 1.25px, transparent 1.25px)',
            backgroundSize: '24px 24px',
          }}
        />
        <div className="relative z-10 max-w-md w-full rounded-2xl border border-slate-200 bg-white p-8 shadow-lg text-center space-y-6">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-900 text-emerald-400 flex items-center justify-center shadow-sm">
            <svg width="32" height="32" viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="20" cy="20" r="6" fill="#f8fafc" />
              <circle cx="44" cy="20" r="6" fill="#f8fafc" />
              <line x1="26" y1="20" x2="38" y2="20" stroke="#94a3b8" strokeWidth="3" />
              <circle cx="32" cy="20" r="3.5" fill="#34d399" />
              <path
                d="M32 23 V35 M18 35 H46 M18 35 V42 M46 35 V42"
                fill="none"
                stroke="#94a3b8"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx="18" cy="46" r="5" fill="#34d399" />
              <circle cx="46" cy="46" r="5" fill="#e2e8f0" />
            </svg>
          </div>

          <div className="space-y-2">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              Start Your Family Tree
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Everything stays 100% private in your browser&apos;s local storage and works
              completely offline. No account, no servers, no tracking.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => addFirstMember('')}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add First Member
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              Import Backup
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={loadSampleTree}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:text-emerald-800 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-600 rounded px-1 py-0.5"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Or load an example family tree to explore
            </button>
          </div>
        </div>
      </div>
    );
  }

  const contextMember = contextMenu ? members[contextMenu.memberId] : null;

  return (
    <div ref={canvasContainerRef} className="relative flex-1 min-w-0 h-full bg-slate-50">
      <ReactFlow
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={handleNodeDragStop}
        onNodeContextMenu={handleNodeContextMenu}
        onEdgeDoubleClick={handleEdgeDoubleClick}
        onPaneClick={() => {
          selectMember(null);
          selectUnion(null);
          setContextMenu(null);
        }}
        minZoom={0.15}
        maxZoom={2.2}
        fitView
        fitViewOptions={{ padding: 0.24, maxZoom: 1.1 }}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.25}
          color="#cbd5e1"
        />

        <Controls
          showInteractive={false}
          position="bottom-right"
          className="!shadow-sm !border !border-slate-200 !rounded-xl overflow-hidden"
        />

        {showMiniMap && (
          <MiniMap
            position="bottom-right"
            style={{ marginBottom: 120, width: 156, height: 104 }}
            nodeColor={(n) => (n.type === 'union' ? '#94a3b8' : '#334155')}
            maskColor="rgba(241, 245, 249, 0.7)"
            className="!rounded-xl !border !border-slate-200 !shadow-sm !bg-white/95"
          />
        )}

        {/* Canvas Controls Panel (Child Order Mode, Fit, Reset Layout, Minimap Toggle) */}
        <Panel position="top-right" className="flex flex-wrap items-center justify-end gap-1.5">
          <div
            role="group"
            aria-label="Child arrangement order"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-white/95 p-0.5 shadow-xs"
          >
            <button
              type="button"
              onClick={() => setChildOrderMode('auto')}
              aria-pressed={childOrderMode === 'auto'}
              title="Arrange automatically via ELKjs graph calculation (minimizes edge crossings)"
              className={[
                'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600',
                childOrderMode === 'auto'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100',
              ].join(' ')}
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              Auto
            </button>
            <button
              type="button"
              onClick={() => setChildOrderMode('oldest-first')}
              aria-pressed={childOrderMode === 'oldest-first'}
              title="Force arrange children left-to-right from oldest to youngest by birth year"
              className={[
                'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600',
                childOrderMode === 'oldest-first'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100',
              ].join(' ')}
            >
              <ArrowDownNarrowWide className="w-3.5 h-3.5" aria-hidden="true" />
              Oldest → Youngest
            </button>
          </div>

          <button
            type="button"
            onClick={handleFitView}
            title="Fit tree to screen"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600"
          >
            <Focus className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            Fit
          </button>
          <button
            type="button"
            onClick={handleResetLayout}
            title="Clear manual node positions and re-run layout"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            Reset Layout
          </button>
          <button
            type="button"
            onClick={() => setShowMiniMap((v) => !v)}
            aria-pressed={showMiniMap}
            title="Toggle minimap"
            className={[
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium shadow-xs focus-visible:outline-2 focus-visible:outline-emerald-600',
              showMiniMap
                ? 'border-slate-800 bg-slate-800 text-white'
                : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50',
            ].join(' ')}
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
            Minimap
          </button>
        </Panel>

        {/* Visual Legend in Canvas Corner (Section 5.3) */}
        <Panel position="bottom-left">
          <TreeLegend />
        </Panel>
      </ReactFlow>

      {/* Node Right-Click Context Menu */}
      {contextMenu && contextMember && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          aria-label={`Actions for ${contextMember.name}`}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl text-xs text-slate-700"
        >
          <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-500 truncate border-b border-slate-100">
            {contextMember.name}
          </div>
          {hasDescendants(contextMember.id, unions, edges) && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                toggleCollapseMember(contextMember.id);
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-2 hover:bg-slate-100"
            >
              {collapsedSet.has(contextMember.id)
                ? 'Expand descendants'
                : 'Collapse descendants'}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setLineageFilter({
                mode: 'ancestors',
                focalMemberId: contextMember.id,
                depth: null,
              });
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-2 hover:bg-slate-100"
          >
            Isolate ancestors only
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setLineageFilter({
                mode: 'descendants',
                focalMemberId: contextMember.id,
                depth: null,
              });
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-2 hover:bg-slate-100"
          >
            Isolate descendants only
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setLineageFilter({
                mode: 'immediate',
                focalMemberId: contextMember.id,
                depth: 1,
              });
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-2 hover:bg-slate-100"
          >
            Immediate family + 1 generation
          </button>
          <hr className="my-1 border-slate-100" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              requestDeleteMember(contextMember.id);
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-2 text-red-700 hover:bg-red-50"
          >
            Delete member…
          </button>
        </div>
      )}
    </div>
  );
}
