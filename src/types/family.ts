export type UnionStatus =
  | 'married'
  | 'divorced'
  | 'separated'
  | 'widowed'
  | 'unknown';

export type ParentChildType = 'descendant' | 'adoption';

export interface MemberPosition {
  x: number;
  y: number;
}

export interface Member {
  id: string; // UUID v4
  name: string; // Required, non-empty trimmed string
  photoId?: string | null; // Reference to PhotoBlob.id in IndexedDB
  birthYear?: number | null; // Optional integer (e.g., 1954). Null if unknown.
  deathYear?: number | null; // Optional integer (e.g., 2021). Null if living or unknown.
  notes?: string; // Optional short text note
  position?: MemberPosition | null; // Optional manual nudge override
  createdAt: string; // ISO-8601 timestamp
  updatedAt: string; // ISO-8601 timestamp
}

export interface Union {
  id: string; // UUID v4
  partnerIds: string[]; // Length 1 (single/unknown co-parent) or 2 (couple)
  status: UnionStatus; // Visualized on the union connector/glyph
}

export interface ParentChildEdge {
  id: string; // UUID v4
  unionId: string; // Source Union.id
  childId: string; // Target Member.id
  type: ParentChildType; // 'descendant' (solid line) | 'adoption' (dashed line)
}

export interface PhotoBlob {
  id: string; // UUID v4
  blob: Blob; // Compressed WebP or JPEG (max 512x512 px)
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
}

export interface FamilyTreeState {
  schemaVersion: '1.0.0';
  treeName: string;
  members: Record<string, Member>;
  unions: Record<string, Union>;
  edges: Record<string, ParentChildEdge>;
}

export interface GraphSnapshot {
  members: Record<string, Member>;
  unions: Record<string, Union>;
  edges: Record<string, ParentChildEdge>;
}

export type LineageFilterMode = 'all' | 'ancestors' | 'descendants' | 'immediate';
export type ChildOrderMode = 'auto' | 'oldest-first';

export interface LineageFilter {
  mode: LineageFilterMode;
  focalMemberId: string | null;
  depth: number | null; // null = unlimited
}

export interface TemporalWarning {
  id: string;
  memberId: string;
  relatedMemberId?: string;
  type: 'death-before-birth' | 'child-before-parent';
  message: string;
}

export interface ExportedMember {
  id: string;
  name: string;
  photoFile?: string | null;
  birthYear?: number | null;
  deathYear?: number | null;
  notes?: string;
  position?: MemberPosition | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ExportedFamilyTreeJson {
  schemaVersion: '1.0.0';
  exportedAt: string;
  treeName: string;
  members: ExportedMember[];
  unions: Union[];
  edges: ParentChildEdge[];
}

export const UNION_STATUS_LABELS: Record<UnionStatus, string> = {
  married: 'Married',
  divorced: 'Divorced',
  separated: 'Separated',
  widowed: 'Widowed',
  unknown: 'Unknown / Unverified',
};

export const UNION_STATUS_DESCRIPTIONS: Record<UnionStatus, string> = {
  married: 'Active legal marriage',
  divorced: 'Legally dissolved marriage',
  separated: 'Living apart; marriage legally intact',
  widowed: 'Marriage ended by death',
  unknown: 'Unverified or unspecified partnership',
};
