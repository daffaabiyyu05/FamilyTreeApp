import { memo } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import type { ParentChildType, UnionStatus } from '../../types/family';
import {
  buildPartnerConnectorPath,
  buildVerticalOrthogonalPath,
  PARENT_CHILD_VISUAL_SPECS,
  UNION_VISUAL_SPECS,
} from '../../utils/connectorGeometry';

export interface PartnerEdgeData extends Record<string, unknown> {
  status: UnionStatus;
  mode: 'horizontal' | 'vertical-drop' | 'bottom-offset';
  ariaLabel: string;
}

export type PartnerFlowEdge = Edge<PartnerEdgeData, 'partner'>;

export interface ParentChildEdgeData extends Record<string, unknown> {
  edgeId: string;
  relationshipType: ParentChildType;
  ariaLabel: string;
}

export type ParentChildFlowEdge = Edge<ParentChildEdgeData, 'parentChild'>;

/**
 * Native SVG edge connecting a Member node to a Union node.
 * Matches Section 5.1 line style, dasharray, and stroke color.
 */
export const PartnerEdge = memo(function PartnerEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps<PartnerFlowEdge>) {
  const status: UnionStatus = data?.status ?? 'married';
  const mode = data?.mode ?? 'horizontal';
  const spec = UNION_VISUAL_SPECS[status];

  const path = buildPartnerConnectorPath(sourceX, sourceY, targetX, targetY, mode);

  return (
    <g role="img" aria-label={data?.ariaLabel ?? `${spec.label} union connector`}>
      <BaseEdge
        id={id}
        path={path}
        style={{
          stroke: spec.stroke,
          strokeWidth: spec.strokeWidth,
          strokeDasharray: spec.strokeDasharray,
          fill: 'none',
        }}
      />
    </g>
  );
});

/**
 * Native SVG orthogonal/step edge from a Union node down to a Child Member node.
 * Matches Section 5.2: solid (#334155) for biological, dashed 6 4 (#475569) with "Adopted" pill for adoption.
 */
export const ParentChildEdgeComponent = memo(function ParentChildEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  selected,
  data,
}: EdgeProps<ParentChildFlowEdge>) {
  const relType: ParentChildType = data?.relationshipType ?? 'descendant';
  const spec = PARENT_CHILD_VISUAL_SPECS[relType];
  const { path, labelX, labelY } = buildVerticalOrthogonalPath(
    sourceX,
    sourceY,
    targetX,
    targetY
  );

  return (
    <>
      <g
        role="img"
        aria-label={data?.ariaLabel ?? `${spec.label} parent-child connector`}
      >
        <BaseEdge
          id={id}
          path={path}
          style={{
            stroke: selected ? '#047857' : spec.stroke,
            strokeWidth: selected ? 3 : spec.strokeWidth,
            strokeDasharray: spec.strokeDasharray,
            fill: 'none',
          }}
        />
      </g>

      {relType === 'adoption' && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
            }}
            className="rounded-full border border-slate-300 bg-white/95 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 shadow-2xs"
          >
            Adopted
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
