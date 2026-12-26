import { z } from 'zod';
import type { FamilyTreeState, Member, ParentChildEdge, Union } from '../types/family';
import { hasAncestryCycle } from './graphAlgorithms';

export const SECURITY_LIMITS = {
  MAX_JSON_BYTES: 15 * 1024 * 1024, // 15 MB
  MAX_ZIP_BYTES: 80 * 1024 * 1024, // 80 MB
  MAX_PHOTO_RAW_BYTES: 15 * 1024 * 1024, // 15 MB
  MAX_MEMBERS: 10_000,
  MAX_UNIONS: 10_000,
  MAX_EDGES: 20_000,
  MIN_YEAR: -5000,
  MAX_YEAR: 2100,
  MAX_NAME_LENGTH: 200,
  MAX_NOTES_LENGTH: 2000,
  MAX_TREE_NAME_LENGTH: 120,
} as const;

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Parses untrusted JSON while guarding against oversized payloads and
 * prototype-pollution keys (__proto__, constructor, prototype).
 */
export function safeJsonParse(rawText: string): unknown {
  if (rawText.length > SECURITY_LIMITS.MAX_JSON_BYTES) {
    throw new Error('JSON file exceeds the maximum supported size (15 MB).');
  }
  return JSON.parse(rawText, (key, value) => {
    if (DANGEROUS_KEYS.has(key)) {
      return undefined;
    }
    return value;
  });
}

const SafeIdSchema = z
  .string()
  .trim()
  .min(1, 'ID cannot be empty')
  .max(128, 'ID is too long')
  .regex(/^[a-zA-Z0-9._-]+$/, 'ID contains unsupported characters');

const SafePhotoPathSchema = z
  .string()
  .trim()
  .regex(
    /^photos\/[a-zA-Z0-9._-]+\.(webp|jpe?g|png)$/i,
    'Invalid photoFile path (must be inside photos/ with a valid raster image extension)'
  )
  .refine((p) => !p.includes('..'), 'Path traversal is not permitted');

const YearSchema = z
  .number()
  .int('Year must be a whole number')
  .finite()
  .min(SECURITY_LIMITS.MIN_YEAR)
  .max(SECURITY_LIMITS.MAX_YEAR)
  .nullable()
  .optional();

const PositionSchema = z
  .object({
    x: z.number().finite().min(-1_000_000).max(1_000_000),
    y: z.number().finite().min(-1_000_000).max(1_000_000),
  })
  .nullable()
  .optional();

export const UnionStatusSchema = z.enum([
  'married',
  'divorced',
  'separated',
  'widowed',
  'unknown',
]);

export const ParentChildTypeSchema = z.enum(['descendant', 'adoption']);

export const ImportedMemberSchema = z.object({
  id: SafeIdSchema,
  name: z.string().trim().min(1, 'Member name is required').max(SECURITY_LIMITS.MAX_NAME_LENGTH),
  photoId: SafeIdSchema.nullable().optional(),
  photoFile: SafePhotoPathSchema.nullable().optional(),
  birthYear: YearSchema,
  deathYear: YearSchema,
  notes: z.string().max(SECURITY_LIMITS.MAX_NOTES_LENGTH).optional(),
  position: PositionSchema,
  createdAt: z.string().max(64).optional(),
  updatedAt: z.string().max(64).optional(),
});

export const ImportedUnionSchema = z.object({
  id: SafeIdSchema,
  partnerIds: z
    .array(SafeIdSchema)
    .min(1, 'Union must have at least 1 partner')
    .max(2, 'Union cannot have more than 2 partners')
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'Union cannot contain duplicate partner IDs'
    ),
  status: UnionStatusSchema,
});

export const ImportedEdgeSchema = z.object({
  id: SafeIdSchema,
  unionId: SafeIdSchema,
  childId: SafeIdSchema,
  type: ParentChildTypeSchema,
});

export const ImportedTreeArraySchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  exportedAt: z.string().max(64).optional(),
  treeName: z
    .string()
    .trim()
    .min(1)
    .max(SECURITY_LIMITS.MAX_TREE_NAME_LENGTH)
    .default('My Family Tree'),
  members: z.array(ImportedMemberSchema).max(SECURITY_LIMITS.MAX_MEMBERS),
  unions: z.array(ImportedUnionSchema).max(SECURITY_LIMITS.MAX_UNIONS),
  edges: z.array(ImportedEdgeSchema).max(SECURITY_LIMITS.MAX_EDGES),
});

export const ImportedTreeRecordSchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  exportedAt: z.string().max(64).optional(),
  treeName: z
    .string()
    .trim()
    .min(1)
    .max(SECURITY_LIMITS.MAX_TREE_NAME_LENGTH)
    .default('My Family Tree'),
  members: z.record(SafeIdSchema, ImportedMemberSchema),
  unions: z.record(SafeIdSchema, ImportedUnionSchema),
  edges: z.record(SafeIdSchema, ImportedEdgeSchema),
});

export interface ValidatedImportResult {
  state: FamilyTreeState;
  photoFileByMemberId: Record<string, string>;
  stats: {
    memberCount: number;
    unionCount: number;
    edgeCount: number;
    photoRefCount: number;
  };
}

/**
 * Full import validation pipeline:
 * 1. Zod schema & numeric/length boundary validation
 * 2. Duplicate ID and referential integrity checks
 * 3. DAG ancestry cycle detection
 */
export function validateImportedTreeData(rawData: unknown): ValidatedImportResult {
  let treeName: string;
  let memberList: z.infer<typeof ImportedMemberSchema>[];
  let unionList: z.infer<typeof ImportedUnionSchema>[];
  let edgeList: z.infer<typeof ImportedEdgeSchema>[];

  const arrayParse = ImportedTreeArraySchema.safeParse(rawData);
  if (arrayParse.success) {
    treeName = arrayParse.data.treeName;
    memberList = arrayParse.data.members;
    unionList = arrayParse.data.unions;
    edgeList = arrayParse.data.edges;
  } else {
    const recordParse = ImportedTreeRecordSchema.safeParse(rawData);
    if (!recordParse.success) {
      const firstIssue = arrayParse.error.issues[0];
      const pathStr = firstIssue?.path.join('.') || 'root';
      throw new Error(
        `Invalid family tree file format at "${pathStr}": ${firstIssue?.message ?? 'Schema mismatch'}.`
      );
    }
    treeName = recordParse.data.treeName;
    memberList = Object.values(recordParse.data.members);
    unionList = Object.values(recordParse.data.unions);
    edgeList = Object.values(recordParse.data.edges);

    if (
      memberList.length > SECURITY_LIMITS.MAX_MEMBERS ||
      unionList.length > SECURITY_LIMITS.MAX_UNIONS ||
      edgeList.length > SECURITY_LIMITS.MAX_EDGES
    ) {
      throw new Error('Family tree exceeds maximum entity limits.');
    }
  }

  const now = new Date().toISOString();
  const members: Record<string, Member> = Object.create(null);
  const photoFileByMemberId: Record<string, string> = Object.create(null);

  for (const m of memberList) {
    if (Object.prototype.hasOwnProperty.call(members, m.id)) {
      throw new Error(`Duplicate member ID detected: "${m.id}".`);
    }
    members[m.id] = {
      id: m.id,
      name: m.name.trim(),
      photoId: null, // Populated only when matching binary blob is validated & imported
      birthYear: m.birthYear ?? null,
      deathYear: m.deathYear ?? null,
      notes: m.notes ?? '',
      position: m.position ?? null,
      createdAt: m.createdAt ?? now,
      updatedAt: m.updatedAt ?? now,
    };
    if (m.photoFile) {
      photoFileByMemberId[m.id] = m.photoFile;
    }
  }

  const unions: Record<string, Union> = Object.create(null);
  for (const u of unionList) {
    if (Object.prototype.hasOwnProperty.call(unions, u.id)) {
      throw new Error(`Duplicate union ID detected: "${u.id}".`);
    }
    for (const partnerId of u.partnerIds) {
      if (!Object.prototype.hasOwnProperty.call(members, partnerId)) {
        throw new Error(
          `Referential integrity error: union "${u.id}" references missing member "${partnerId}".`
        );
      }
    }
    unions[u.id] = {
      id: u.id,
      partnerIds: [...u.partnerIds],
      status: u.status,
    };
  }

  const edges: Record<string, ParentChildEdge> = Object.create(null);
  for (const e of edgeList) {
    if (Object.prototype.hasOwnProperty.call(edges, e.id)) {
      throw new Error(`Duplicate edge ID detected: "${e.id}".`);
    }
    if (!Object.prototype.hasOwnProperty.call(unions, e.unionId)) {
      throw new Error(
        `Referential integrity error: edge "${e.id}" references missing union "${e.unionId}".`
      );
    }
    if (!Object.prototype.hasOwnProperty.call(members, e.childId)) {
      throw new Error(
        `Referential integrity error: edge "${e.id}" references missing child "${e.childId}".`
      );
    }
    if (unions[e.unionId].partnerIds.includes(e.childId)) {
      throw new Error(
        `Invalid ancestry link: member "${e.childId}" cannot be both partner and child of union "${e.unionId}".`
      );
    }
    edges[e.id] = {
      id: e.id,
      unionId: e.unionId,
      childId: e.childId,
      type: e.type,
    };
  }

  // Convert null-prototype dicts to plain objects for clean serialization
  const plainMembers: Record<string, Member> = { ...members };
  const plainUnions: Record<string, Union> = { ...unions };
  const plainEdges: Record<string, ParentChildEdge> = { ...edges };

  if (hasAncestryCycle(plainMembers, plainUnions, plainEdges)) {
    throw new Error(
      'Invalid ancestry graph: a cycle was detected (a member cannot be their own ancestor).'
    );
  }

  return {
    state: {
      schemaVersion: '1.0.0',
      treeName,
      members: plainMembers,
      unions: plainUnions,
      edges: plainEdges,
    },
    photoFileByMemberId: { ...photoFileByMemberId },
    stats: {
      memberCount: memberList.length,
      unionCount: unionList.length,
      edgeCount: edgeList.length,
      photoRefCount: Object.keys(photoFileByMemberId).length,
    },
  };
}

/**
 * Parses and validates an optional year input string (returns null when blank).
 */
export function parseYearInput(raw: string): { valid: boolean; value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { valid: true, value: null };
  }
  if (!/^-?\d{1,4}$/.test(trimmed)) {
    return { valid: false, value: null, error: 'Enter a valid year (e.g., 1954).' };
  }
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(num) || num < SECURITY_LIMITS.MIN_YEAR || num > SECURITY_LIMITS.MAX_YEAR) {
    return {
      valid: false,
      value: null,
      error: `Year must be between ${SECURITY_LIMITS.MIN_YEAR} and ${SECURITY_LIMITS.MAX_YEAR}.`,
    };
  }
  return { valid: true, value: num };
}
