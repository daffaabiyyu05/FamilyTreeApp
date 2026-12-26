import type { Member, ParentChildType, Union, UnionStatus } from '../types/family';

export const LAYOUT_CONSTANTS = {
  MEMBER_WIDTH: 224,
  MEMBER_HEIGHT: 108,
  UNION_SIZE: 28,
  COUPLE_GAP: 68,
  SINGLE_PARENT_UNION_OFFSET_Y: 28,
} as const;

export interface UnionVisualSpec {
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  label: string;
  shortDesc: string;
}

/**
 * Exact Section 5.1 visual specification for Union connectors.
 */
export const UNION_VISUAL_SPECS: Record<UnionStatus, UnionVisualSpec> = {
  married: {
    stroke: '#1E293B',
    strokeWidth: 2,
    label: 'Married',
    shortDesc: 'Solid line, filled dot',
  },
  divorced: {
    stroke: '#64748B',
    strokeWidth: 2,
    label: 'Divorced',
    shortDesc: 'Solid line, double slash //',
  },
  separated: {
    stroke: '#64748B',
    strokeWidth: 2,
    strokeDasharray: '6 4',
    label: 'Separated',
    shortDesc: 'Dashed line, single slash /',
  },
  widowed: {
    stroke: '#475569',
    strokeWidth: 2,
    label: 'Widowed',
    shortDesc: 'Solid line, hollow circle',
  },
  unknown: {
    stroke: '#94A3B8',
    strokeWidth: 2,
    strokeDasharray: '2 4',
    label: 'Unknown',
    shortDesc: 'Dotted line, ? badge',
  },
};

export interface ParentChildVisualSpec {
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  label: string;
}

/**
 * Exact Section 5.2 visual specification for Parent-Child connectors.
 */
export const PARENT_CHILD_VISUAL_SPECS: Record<ParentChildType, ParentChildVisualSpec> = {
  descendant: {
    stroke: '#334155',
    strokeWidth: 2,
    label: 'Biological child',
  },
  adoption: {
    stroke: '#475569',
    strokeWidth: 2,
    strokeDasharray: '6 4',
    label: 'Adopted',
  },
};

/**
 * Builds a clean rounded-free or crisp orthogonal SVG path between (sx, sy) and (tx, ty)
 * for vertical parent-child routing (exiting bottom of Union, entering top of Child).
 */
export function buildVerticalOrthogonalPath(
  sx: number,
  sy: number,
  tx: number,
  ty: number
): { path: string; labelX: number; labelY: number } {
  const dx = Math.abs(tx - sx);
  const dy = ty - sy;

  if (dx < 1 && dy >= 0) {
    return {
      path: `M ${r(sx)} ${r(sy)} L ${r(tx)} ${r(ty)}`,
      labelX: sx,
      labelY: sy + dy / 2,
    };
  }

  if (dy >= 24) {
    const midY = sy + Math.round(dy * 0.5);
    return {
      path: `M ${r(sx)} ${r(sy)} L ${r(sx)} ${r(midY)} L ${r(tx)} ${r(midY)} L ${r(tx)} ${r(ty)}`,
      labelX: tx,
      labelY: (midY + ty) / 2,
    };
  }

  // Fallback when child was manually dragged above or nearly level with union
  const dropY = sy + 20;
  const sideX = (sx + tx) / 2;
  const approachY = ty - 20;
  return {
    path: `M ${r(sx)} ${r(sy)} L ${r(sx)} ${r(dropY)} L ${r(sideX)} ${r(dropY)} L ${r(sideX)} ${r(approachY)} L ${r(tx)} ${r(approachY)} L ${r(tx)} ${r(ty)}`,
    labelX: sideX,
    labelY: (dropY + approachY) / 2,
  };
}

/**
 * Builds an orthogonal connector from a Member handle to a Union node center/side.
 */
export function buildPartnerConnectorPath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  mode: 'horizontal' | 'vertical-drop' | 'bottom-offset'
): string {
  if (mode === 'horizontal') {
    if (Math.abs(sy - ty) < 2) {
      return `M ${r(sx)} ${r(sy)} L ${r(tx)} ${r(ty)}`;
    }
    const midX = (sx + tx) / 2;
    return `M ${r(sx)} ${r(sy)} L ${r(midX)} ${r(sy)} L ${r(midX)} ${r(ty)} L ${r(tx)} ${r(ty)}`;
  }

  if (mode === 'vertical-drop') {
    if (Math.abs(sx - tx) < 1) {
      return `M ${r(sx)} ${r(sy)} L ${r(tx)} ${r(ty)}`;
    }
    const midY = (sy + ty) / 2;
    return `M ${r(sx)} ${r(sy)} L ${r(sx)} ${r(midY)} L ${r(tx)} ${r(midY)} L ${r(tx)} ${r(ty)}`;
  }

  // bottom-offset (e.g., 3rd marriage or cross-generational union below partners)
  const elbowY = Math.max(sy + 14, ty);
  return `M ${r(sx)} ${r(sy)} L ${r(sx)} ${r(elbowY)} L ${r(tx)} ${r(elbowY)} L ${r(tx)} ${r(ty)}`;
}

function r(n: number): number {
  return Math.round(n * 10) / 10;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatLifespan(
  birthYear?: number | null,
  deathYear?: number | null
): string {
  const hasBirth = typeof birthYear === 'number';
  const hasDeath = typeof deathYear === 'number';
  if (hasBirth && hasDeath) {
    return `b. ${birthYear} – d. ${deathYear}`;
  }
  if (hasBirth) {
    return `b. ${birthYear}`;
  }
  if (hasDeath) {
    return `d. ${deathYear}`;
  }
  return '';
}

export function buildUnionAriaLabel(
  union: Union,
  members: Record<string, Member>
): string {
  const statusLabel = UNION_VISUAL_SPECS[union.status].label;
  const names = union.partnerIds
    .map((id) => members[id]?.name)
    .filter((name): name is string => Boolean(name));

  if (names.length === 2) {
    return `${statusLabel} union between ${names[0]} and ${names[1]}`;
  }
  if (names.length === 1) {
    return `Single-parent union for ${names[0]} (${statusLabel.toLowerCase()})`;
  }
  return `${statusLabel} union`;
}

export function buildParentChildAriaLabel(
  union: Union | undefined,
  child: Member | undefined,
  type: ParentChildType,
  members: Record<string, Member>
): string {
  const childName = child?.name ?? 'Unknown member';
  const parentNames = (union?.partnerIds ?? [])
    .map((id) => members[id]?.name)
    .filter((n): n is string => Boolean(n));
  const parentDesc =
    parentNames.length > 0 ? parentNames.join(' and ') : 'unknown parent';
  const relType = type === 'adoption' ? 'Adoptive' : 'Biological';
  return `${relType} parent-child relationship from ${parentDesc} to ${childName}`;
}
