import type { UnionStatus } from '../../types/family';
import { UNION_VISUAL_SPECS } from '../../utils/connectorGeometry';

interface UnionGlyphSvgProps {
  status: UnionStatus;
  size?: number;
  width?: number;
  withLine?: boolean;
  className?: string;
}

/**
 * Pure SVG primitives for all 5 UnionStatus glyphs (Section 5.1).
 * Shared across UnionNode, status pickers, and canvas legend.
 */
export function UnionGlyphSvg({
  status,
  size = 24,
  width: explicitWidth,
  withLine = false,
  className = '',
}: UnionGlyphSvgProps) {
  const spec = UNION_VISUAL_SPECS[status];
  const width = explicitWidth ?? (withLine ? 44 : size);
  const height = size;
  const cx = width / 2;
  const cy = height / 2;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className={className}
    >
      {withLine && (
        <line
          x1={explicitWidth ? 0 : 2}
          y1={cy}
          x2={explicitWidth ? width : width - 2}
          y2={cy}
          stroke={spec.stroke}
          strokeWidth={spec.strokeWidth}
          strokeDasharray={spec.strokeDasharray}
          strokeLinecap="butt"
        />
      )}

      {status === 'married' && (
        <circle cx={cx} cy={cy} r={3.5} fill={spec.stroke} />
      )}

      {status === 'divorced' && (
        <g stroke={spec.stroke} strokeWidth={2} strokeLinecap="round">
          {/* Subtle white backing so slashes read sharply over connector line */}
          <rect x={cx - 6} y={cy - 6} width={12} height={12} rx={2} fill="#ffffff" stroke="none" />
          <line x1={cx - 4.5} y1={cy + 5} x2={cx - 0.5} y2={cy - 5} />
          <line x1={cx + 0.5} y1={cy + 5} x2={cx + 4.5} y2={cy - 5} />
        </g>
      )}

      {status === 'separated' && (
        <g stroke={spec.stroke} strokeWidth={2} strokeLinecap="round">
          <rect x={cx - 4.5} y={cy - 6} width={9} height={12} rx={2} fill="#ffffff" stroke="none" />
          <line x1={cx - 2.5} y1={cy + 5} x2={cx + 2.5} y2={cy - 5} />
        </g>
      )}

      {status === 'widowed' && (
        <circle
          cx={cx}
          cy={cy}
          r={4}
          fill="#ffffff"
          stroke={spec.stroke}
          strokeWidth={2}
        />
      )}

      {status === 'unknown' && (
        <g>
          <circle
            cx={cx}
            cy={cy}
            r={6}
            fill="#ffffff"
            stroke={spec.stroke}
            strokeWidth={1.75}
          />
          <text
            x={cx}
            y={cy + 3.2}
            textAnchor="middle"
            fontSize="9"
            fontWeight="700"
            fill={spec.stroke}
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            ?
          </text>
        </g>
      )}
    </svg>
  );
}
