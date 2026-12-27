import { describe, expect, it, vi } from 'vitest';
import type { FamilyTreeState, Member, ParentChildEdge, Union } from '../../types/family';
import * as dbModule from '../../db/database';
import { useFamilyStore } from '../../store/useFamilyStore';
import {
  checkEdgeDeletionSplit,
  checkMemberDeletionSplit,
  computeVisibleSubgraph,
  countConnectedComponents,
  detectTemporalWarnings,
  hasAncestryCycle,
  wouldCreateCycle,
} from '../graphAlgorithms';
import {
  parseYearInput,
  safeJsonParse,
  validateImportedTreeData,
} from '../validation';
import { buildGedcomContent } from '../gedcomExport';
import { computeFamilyLayout } from '../layoutEngine';
import { createSampleFamilyTree } from '../sampleData';

function mkMember(id: string, name: string, birthYear?: number | null, deathYear?: number | null): Member {
  const now = '2026-12-26T00:00:00.000Z';
  return {
    id,
    name,
    photoId: null,
    birthYear: birthYear ?? null,
    deathYear: deathYear ?? null,
    notes: '',
    position: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe('Graph Algorithms & Edge Cases (Section 7)', () => {
  it('blocks direct and multi-generation ancestry cycles while allowing cousin marriages (pedigree collapse)', () => {
    const members: Record<string, Member> = {
      gp1: mkMember('gp1', 'Grandpa', 1920),
      gp2: mkMember('gp2', 'Grandma', 1922),
      p1: mkMember('p1', 'Uncle A', 1945),
      p2: mkMember('p2', 'Aunt B', 1948),
      c1: mkMember('c1', 'Cousin 1', 1972),
      c2: mkMember('c2', 'Cousin 2', 1974),
      kid: mkMember('kid', 'Shared Descendant', 2000),
    };
    const unions: Record<string, Union> = {
      ugp: { id: 'ugp', partnerIds: ['gp1', 'gp2'], status: 'married' },
      up1: { id: 'up1', partnerIds: ['p1'], status: 'unknown' },
      up2: { id: 'up2', partnerIds: ['p2'], status: 'unknown' },
      ucousin: { id: 'ucousin', partnerIds: ['c1', 'c2'], status: 'married' },
    };
    const edges: Record<string, ParentChildEdge> = {
      e1: { id: 'e1', unionId: 'ugp', childId: 'p1', type: 'descendant' },
      e2: { id: 'e2', unionId: 'ugp', childId: 'p2', type: 'descendant' },
      e3: { id: 'e3', unionId: 'up1', childId: 'c1', type: 'descendant' },
      e4: { id: 'e4', unionId: 'up2', childId: 'c2', type: 'descendant' },
      e5: { id: 'e5', unionId: 'ucousin', childId: 'kid', type: 'descendant' },
    };

    // Pedigree collapse is a valid DAG (no directed cycles)
    expect(hasAncestryCycle(members, unions, edges)).toBe(false);

    // Direct self-parenting is blocked
    expect(wouldCreateCycle('ucousin', 'c1', unions, edges)).toBe(true);

    // Making Grandpa a child of Shared Descendant closes a multi-generation cycle
    const uKid: Record<string, Union> = {
      ...unions,
      ukid: { id: 'ukid', partnerIds: ['kid'], status: 'unknown' },
    };
    expect(wouldCreateCycle('ukid', 'gp1', uKid, edges)).toBe(true);
    expect(wouldCreateCycle('ukid', 'p1', uKid, edges)).toBe(true);
  });

  it('detects temporal paradox warnings without blocking', () => {
    const members: Record<string, Member> = {
      parent: mkMember('parent', 'Parent', 1980, 1970), // death < birth
      bioChild: mkMember('bioChild', 'Bio Child', 1975, null), // child born before bio parent
      adoptChild: mkMember('adoptChild', 'Adopted Child', 1972, null), // adopted child before parent is ok
    };
    const unions: Record<string, Union> = {
      u1: { id: 'u1', partnerIds: ['parent'], status: 'unknown' },
    };
    const edges: Record<string, ParentChildEdge> = {
      e1: { id: 'e1', unionId: 'u1', childId: 'bioChild', type: 'descendant' },
      e2: { id: 'e2', unionId: 'u1', childId: 'adoptChild', type: 'adoption' },
    };

    const warnings = detectTemporalWarnings(members, unions, edges);
    expect(warnings.some((w) => w.type === 'death-before-birth' && w.memberId === 'parent')).toBe(true);
    expect(warnings.some((w) => w.type === 'child-before-parent' && w.memberId === 'bioChild')).toBe(true);
    expect(warnings.some((w) => w.memberId === 'adoptChild')).toBe(false);
  });

  it('detects when deleting a bridging member or edge splits connected components', () => {
    const sample = createSampleFamilyTree();
    expect(countConnectedComponents(sample.members, sample.unions, sample.edges)).toBe(1);

    // Deleting Daniel splits his partners/children from Arthur/Clara/Mei
    const splitMember = checkMemberDeletionSplit(
      'm-daniel',
      sample.members,
      sample.unions,
      sample.edges
    );
    expect(splitMember.willSplit).toBe(true);
    expect(splitMember.componentsAfter).toBeGreaterThan(1);

    // Deleting leaf child Noah does NOT split the remaining tree
    const leafCheck = checkMemberDeletionSplit(
      'm-noah',
      sample.members,
      sample.unions,
      sample.edges
    );
    expect(leafCheck.willSplit).toBe(false);

    // Deleting edge e-mei disconnects Mei+Noah from the rest
    const splitEdge = checkEdgeDeletionSplit(
      'e-mei',
      sample.members,
      sample.unions,
      sample.edges
    );
    expect(splitEdge.willSplit).toBe(true);
    expect(splitEdge.componentsAfter).toBe(2);
  });

  it('filters ancestors, descendants, immediate family, and collapsed subtrees accurately', () => {
    const sample = createSampleFamilyTree();

    // Ancestors of Lucas depth 1 -> Lucas, Daniel, Elena
    const anc1 = computeVisibleSubgraph(
      sample.members,
      sample.unions,
      sample.edges,
      { mode: 'ancestors', focalMemberId: 'm-lucas', depth: 1 },
      new Set()
    );
    expect(anc1.memberIds.has('m-lucas')).toBe(true);
    expect(anc1.memberIds.has('m-daniel')).toBe(true);
    expect(anc1.memberIds.has('m-elena')).toBe(true);
    expect(anc1.memberIds.has('m-arthur')).toBe(false);

    // Collapse Daniel -> hides Lucas and Sofia (+2)
    const collapsed = computeVisibleSubgraph(
      sample.members,
      sample.unions,
      sample.edges,
      { mode: 'all', focalMemberId: null, depth: null },
      new Set(['m-daniel'])
    );
    expect(collapsed.hiddenDescendantCounts['m-daniel']).toBe(2);
    expect(collapsed.memberIds.has('m-lucas')).toBe(false);
    expect(collapsed.memberIds.has('m-sofia')).toBe(false);
    expect(collapsed.memberIds.has('m-daniel')).toBe(true);
    expect(collapsed.memberIds.has('m-noah')).toBe(true);
  });
});

describe('Security Validation & Import Pipeline (Section 6.3 + Security Ref)', () => {
  it('strips prototype-pollution keys during safeJsonParse', () => {
    const malicious = '{"schemaVersion":"1.0.0","__proto__":{"polluted":true},"treeName":"Safe"}';
    const parsed = safeJsonParse(malicious) as Record<string, unknown>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(false);
  });

  it('rejects Zip Slip path traversal in photoFile', () => {
    expect(() =>
      validateImportedTreeData({
        schemaVersion: '1.0.0',
        treeName: 'Test',
        members: [{ id: 'm1', name: 'Alice', photoFile: 'photos/../../etc/passwd.png' }],
        unions: [],
        edges: [],
      })
    ).toThrow();
  });

  it('rejects broken referential integrity and cyclic ancestry graphs on import', () => {
    // Missing child reference
    expect(() =>
      validateImportedTreeData({
        schemaVersion: '1.0.0',
        treeName: 'Broken Ref',
        members: [{ id: 'm1', name: 'Alice' }],
        unions: [{ id: 'u1', partnerIds: ['m1'], status: 'married' }],
        edges: [{ id: 'e1', unionId: 'u1', childId: 'm-missing', type: 'descendant' }],
      })
    ).toThrow(/Referential integrity/i);

    // Cyclic graph: m1 -> m2 -> m1
    expect(() =>
      validateImportedTreeData({
        schemaVersion: '1.0.0',
        treeName: 'Cyclic',
        members: [
          { id: 'm1', name: 'Alice' },
          { id: 'm2', name: 'Bob' },
        ],
        unions: [
          { id: 'u1', partnerIds: ['m1'], status: 'unknown' },
          { id: 'u2', partnerIds: ['m2'], status: 'unknown' },
        ],
        edges: [
          { id: 'e1', unionId: 'u1', childId: 'm2', type: 'descendant' },
          { id: 'e2', unionId: 'u2', childId: 'm1', type: 'descendant' },
        ],
      })
    ).toThrow(/cycle/i);
  });

  it('validates clean Section 6.2 JSON payload and year boundaries', () => {
    const result = validateImportedTreeData({
      schemaVersion: '1.0.0',
      exportedAt: '2026-12-26T12:00:00.000Z',
      treeName: 'My Family Tree',
      members: [
        { id: 'm-1', name: 'Jane Doe', photoFile: 'photos/p-1.webp', birthYear: 1950, deathYear: null },
        { id: 'm-2', name: 'John Doe', birthYear: 1948, deathYear: 2020 },
        { id: 'm-3', name: 'Sam Doe', birthYear: 1978, deathYear: null },
      ],
      unions: [{ id: 'u-1', partnerIds: ['m-1', 'm-2'], status: 'widowed' }],
      edges: [{ id: 'e-1', unionId: 'u-1', childId: 'm-3', type: 'adoption' }],
    });

    expect(result.stats.memberCount).toBe(3);
    expect(result.photoFileByMemberId['m-1']).toBe('photos/p-1.webp');
    expect(parseYearInput('1984')).toEqual({ valid: true, value: 1984 });
    expect(parseYearInput('')).toEqual({ valid: true, value: null });
    expect(parseYearInput('not-a-year').valid).toBe(false);
  });
});

describe('GEDCOM 7.0 & 5.5.1 Export (Section 6.4)', () => {
  it('generates valid GEDCOM 7.0 with PEDI, union statuses, and sanitized lines', () => {
    const sample = createSampleFamilyTree();
    // Inject newline & leading @ in notes to test escaping
    sample.members['m-arthur'].notes = '@note line 1\nline 2';

    const { gedcomText } = buildGedcomContent(sample, '7.0', false, new Map());
    expect(gedcomText).toContain('0 HEAD\r\n1 GEDC\r\n2 VERS 7.0\r\n1 CHAR UTF-8');
    expect(gedcomText).toContain('1 NAME Arthur /Mercer/');
    expect(gedcomText).toContain('1 BIRT\r\n2 DATE 1938');
    expect(gedcomText).toContain('1 DEAT\r\n2 DATE 2016');
    expect(gedcomText).toContain('2 PEDI BIRTH');
    expect(gedcomText).toContain('2 PEDI ADOPTED');
    expect(gedcomText).toContain('1 MARR Y');
    expect(gedcomText).toContain('1 DIV Y');
    expect(gedcomText).toContain('1 NOTE @@note line 1\r\n2 CONT line 2');
    expect(gedcomText.trimEnd().endsWith('0 TRLR')).toBe(true);
  });

  it('supports GEDCOM 5.5.1 compatibility header', () => {
    const sample = createSampleFamilyTree();
    const { gedcomText } = buildGedcomContent(sample, '5.5.1', false, new Map());
    expect(gedcomText).toContain('2 VERS 5.5.1\r\n2 FORM LINEAGE-LINKED\r\n1 CHAR UTF-8');
  });
});

describe('ELKjs DAG Layout Engine (Section 4.3 & Section 7)', () => {
  it('places married partners on the same horizontal rank and handles disconnected islands', async () => {
    const sample: FamilyTreeState = createSampleFamilyTree();
    // Add a disconnected second island
    sample.members['m-island'] = mkMember('m-island', 'Orphan Island', 1990);

    const layout = await computeFamilyLayout(
      sample.members,
      sample.unions,
      sample.edges,
      new Set(Object.keys(sample.members)),
      new Set(Object.keys(sample.unions)),
      new Set(Object.keys(sample.edges))
    );

    // Arthur & Clara must be on the same horizontal rank
    expect(layout.memberPositions['m-arthur'].y).toBe(layout.memberPositions['m-clara'].y);
    // Daniel, Elena, Hannah, and sibling Mei (single parent) must align on the exact same horizontal rank
    expect(layout.memberPositions['m-daniel'].y).toBe(layout.memberPositions['m-elena'].y);
    expect(layout.memberPositions['m-daniel'].y).toBe(layout.memberPositions['m-hannah'].y);
    expect(layout.memberPositions['m-mei'].y).toBe(layout.memberPositions['m-daniel'].y);
    // Children must be strictly below their parents
    expect(layout.memberPositions['m-daniel'].y).toBeGreaterThan(layout.memberPositions['m-arthur'].y);
    expect(layout.memberPositions['m-lucas'].y).toBeGreaterThan(layout.memberPositions['m-daniel'].y);
    // Disconnected island gets finite coordinates without overlap
    expect(Number.isFinite(layout.memberPositions['m-island'].x)).toBe(true);
    expect(Number.isFinite(layout.memberPositions['m-island'].y)).toBe(true);
  });

  it('forces children strictly oldest-to-youngest left-to-right in oldest-first mode while grouping cousins under parents', async () => {
    const members: Record<string, Member> = {
      p1: mkMember('p1', 'Parent One', 1960),
      p2: mkMember('p2', 'Parent Two', 1962),
      // Intentionally inserted out of chronological order
      cYoungest: mkMember('cYoungest', 'Youngest Child', 2006),
      cUnknown: mkMember('cUnknown', 'Unknown Age Child', null),
      cOldest: mkMember('cOldest', 'Oldest Child', 1991),
      cMiddle: mkMember('cMiddle', 'Middle Child', 1998),
      // Grandchildren: oldest child has a younger kid (2022) and middle child has an older kid (2018)
      gcOfOldest: mkMember('gcOfOldest', 'Kid of Oldest', 2022),
      gcOfMiddle: mkMember('gcOfMiddle', 'Kid of Middle', 2018),
    };
    const unions: Record<string, Union> = {
      uParents: { id: 'uParents', partnerIds: ['p1', 'p2'], status: 'married' },
      uOldest: { id: 'uOldest', partnerIds: ['cOldest'], status: 'unknown' },
      uMiddle: { id: 'uMiddle', partnerIds: ['cMiddle'], status: 'unknown' },
    };
    const edges: Record<string, ParentChildEdge> = {
      e1: { id: 'e1', unionId: 'uParents', childId: 'cYoungest', type: 'descendant' },
      e2: { id: 'e2', unionId: 'uParents', childId: 'cUnknown', type: 'descendant' },
      e3: { id: 'e3', unionId: 'uParents', childId: 'cOldest', type: 'descendant' },
      e4: { id: 'e4', unionId: 'uParents', childId: 'cMiddle', type: 'descendant' },
      e5: { id: 'e5', unionId: 'uOldest', childId: 'gcOfOldest', type: 'descendant' },
      e6: { id: 'e6', unionId: 'uMiddle', childId: 'gcOfMiddle', type: 'descendant' },
    };

    const layout = await computeFamilyLayout(
      members,
      unions,
      edges,
      new Set(Object.keys(members)),
      new Set(Object.keys(unions)),
      new Set(Object.keys(edges)),
      'oldest-first'
    );

    // Siblings strictly ordered oldest -> youngest -> unknown
    expect(layout.memberPositions['cOldest'].x).toBeLessThan(layout.memberPositions['cMiddle'].x);
    expect(layout.memberPositions['cMiddle'].x).toBeLessThan(layout.memberPositions['cYoungest'].x);
    expect(layout.memberPositions['cYoungest'].x).toBeLessThan(layout.memberPositions['cUnknown'].x);

    // Cousins remain grouped under their own parents without cross-branch scrambling
    expect(layout.memberPositions['gcOfOldest'].x).toBeLessThan(layout.memberPositions['gcOfMiddle'].x);
  });

  it('toggles childOrderMode and clears manual position overrides when switching modes', () => {
    const metaSpy = vi.spyOn(dbModule, 'setMetaValue').mockResolvedValue(undefined);

    const store = useFamilyStore.getState();
    store.loadSampleTree();
    store.updateMemberPosition('m-mei', { x: 10, y: 10 });
    expect(useFamilyStore.getState().members['m-mei'].position).toEqual({ x: 10, y: 10 });

    useFamilyStore.getState().setChildOrderMode('oldest-first');
    expect(useFamilyStore.getState().childOrderMode).toBe('oldest-first');
    expect(useFamilyStore.getState().members['m-mei'].position).toBeNull();
    expect(metaSpy).toHaveBeenCalledWith('childOrderMode', 'oldest-first');

    useFamilyStore.getState().setChildOrderMode('auto');
    expect(useFamilyStore.getState().childOrderMode).toBe('auto');
    expect(metaSpy).toHaveBeenCalledWith('childOrderMode', 'auto');

    metaSpy.mockRestore();
  });
});

describe('Reset to Start Page & Local Data Clearing', () => {
  it('clears tree state, filters, and undo history while invoking clearAllLocalData', async () => {
    const clearSpy = vi.spyOn(dbModule, 'clearAllLocalData').mockResolvedValue(undefined);

    const store = useFamilyStore.getState();
    store.loadSampleTree();
    store.setLineageFilter({ mode: 'ancestors', focalMemberId: 'm-lucas', depth: 2 });
    store.toggleCollapseMember('m-daniel');

    expect(Object.keys(useFamilyStore.getState().members).length).toBeGreaterThan(0);

    await useFamilyStore.getState().resetToStartPage();

    expect(clearSpy).toHaveBeenCalledTimes(1);
    const after = useFamilyStore.getState();
    expect(after.treeName).toBe('My Family Tree');
    expect(Object.keys(after.members)).toHaveLength(0);
    expect(Object.keys(after.unions)).toHaveLength(0);
    expect(Object.keys(after.edges)).toHaveLength(0);
    expect(after.collapsedMemberIds).toHaveLength(0);
    expect(after.lineageFilter).toEqual({ mode: 'all', focalMemberId: null, depth: null });

    // Undo stack must be cleared so deleted tree cannot be resurrected
    expect(useFamilyStore.temporal.getState().pastStates).toHaveLength(0);
    useFamilyStore.temporal.getState().undo();
    expect(Object.keys(useFamilyStore.getState().members)).toHaveLength(0);

    clearSpy.mockRestore();
  });

  it('adds a new spouse or links an existing partner to a single-parent union with cycle protection', () => {
    const metaSpy = vi.spyOn(dbModule, 'setMetaValue').mockResolvedValue(undefined);

    const store = useFamilyStore.getState();
    store.loadSampleTree();

    // u-mei-single starts as a 1-parent union (Mei -> Noah) with status 'unknown'
    expect(useFamilyStore.getState().unions['u-mei-single'].partnerIds).toEqual(['m-mei']);

    // Linking Mei's own child Noah into u-mei-single must be blocked by cycle detection
    const cyclicResult = useFamilyStore
      .getState()
      .linkExistingPartnerToUnion('u-mei-single', 'm-noah');
    expect(cyclicResult).toBe(false);
    expect(useFamilyStore.getState().unions['u-mei-single'].partnerIds).toEqual(['m-mei']);

    // Adding a new spouse by name converts u-mei-single into a 2-partner union and preserves Noah's child edge
    const newPartnerId = useFamilyStore
      .getState()
      .addPartnerToUnion('u-mei-single', 'Sam Park');
    expect(newPartnerId).toBeTruthy();

    const updated = useFamilyStore.getState();
    expect(updated.members[newPartnerId!].name).toBe('Sam Park');
    expect(updated.unions['u-mei-single'].partnerIds).toEqual(['m-mei', newPartnerId]);
    expect(updated.unions['u-mei-single'].status).toBe('married');
    expect(updated.edges['e-noah'].unionId).toBe('u-mei-single');

    // Adding a 3rd partner to a 2-partner union must be rejected
    expect(useFamilyStore.getState().addPartnerToUnion('u-mei-single', 'Third')).toBeNull();

    metaSpy.mockRestore();
  });
});
