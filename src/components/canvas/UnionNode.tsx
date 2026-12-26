import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { Union } from '../../types/family';
import { useFamilyStore } from '../../store/useFamilyStore';
import { LAYOUT_CONSTANTS } from '../../utils/connectorGeometry';
import { UnionGlyphSvg } from './UnionGlyphSvg';

export interface UnionNodeData extends Record<string, unknown> {
  union: Union;
  ariaLabel: string;
  isHorizontalPair: boolean;
}

export type UnionFlowNode = Node<UnionNodeData, 'union'>;

export const UnionNode = memo(function UnionNode({
  data,
  selected,
}: NodeProps<UnionFlowNode>) {
  const { union, ariaLabel, isHorizontalPair } = data;
  const selectUnion = useFamilyStore((s) => s.selectUnion);

  return (
    <div
      style={{
        width: LAYOUT_CONSTANTS.UNION_SIZE,
        height: LAYOUT_CONSTANTS.UNION_SIZE,
      }}
      className="relative flex items-center justify-center"
    >
      {/* Target handles from partners */}
      <Handle
        type="target"
        position={Position.Left}
        id="left"
        className="!w-1.5 !h-1.5 !bg-transparent !border-0 !pointer-events-none"
      />
      <Handle
        type="target"
        position={Position.Right}
        id="right"
        className="!w-1.5 !h-1.5 !bg-transparent !border-0 !pointer-events-none"
      />
      <Handle
        type="target"
        position={Position.Top}
        id="top"
        className="!w-1.5 !h-1.5 !bg-transparent !border-0 !pointer-events-none"
      />
      {/* Source handle downward to children */}
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        className="!w-1.5 !h-1.5 !bg-transparent !border-0 !pointer-events-none"
      />

      {/* Interactive Union Glyph Button (28x28 meets WCAG 2.5.8 target size) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          selectUnion(selected ? null : union.id);
        }}
        aria-label={ariaLabel}
        aria-expanded={selected}
        title={`${ariaLabel} — click to edit status`}
        className={[
          'nodrag nopan w-7 h-7 rounded-full flex items-center justify-center transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600',
          selected
            ? 'bg-white ring-2 ring-slate-900 shadow-md scale-110'
            : 'bg-transparent hover:bg-white/90 hover:ring-2 hover:ring-slate-400',
        ].join(' ')}
      >
        <UnionGlyphSvg
          status={union.status}
          size={28}
          width={28}
          withLine={isHorizontalPair}
        />
      </button>
    </div>
  );
});
