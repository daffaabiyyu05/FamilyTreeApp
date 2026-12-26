import JSZip from 'jszip';
import type { FamilyTreeState, PhotoBlob } from '../types/family';
import { getAllPhotoBlobs } from '../db/database';
import { getPhotoExtension } from './photoProcessor';
import { triggerBlobDownload } from './zipExportImport';

export type GedcomVersion = '7.0' | '5.5.1';
export type GedcomPackageFormat = 'ged' | 'gdz';

/**
 * Escapes GEDCOM text fields safely:
 * - Replaces control/newline characters in single-line values
 * - Escapes leading '@' (and all '@' in GEDCOM 7.0) as '@@'
 */
function sanitizeSingleLine(value: string, version: GedcomVersion): string {
  const collapsed = value.replace(/[\r\n\t]+/g, ' ').trim();
  if (version === '7.0') {
    return collapsed.startsWith('@') ? `@${collapsed}` : collapsed;
  }
  return collapsed.replace(/@/g, '@@');
}

function formatGedcomName(rawName: string, version: GedcomVersion): string {
  const clean = sanitizeSingleLine(rawName, version);
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return clean;
  }
  const surname = parts[parts.length - 1];
  const given = parts.slice(0, -1).join(' ');
  return `${given} /${surname}/`;
}

function appendMultilineTag(
  lines: string[],
  level: number,
  tag: string,
  text: string,
  version: GedcomVersion
): void {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return;
  const splitLines = normalized.split('\n');
  splitLines.forEach((segment, idx) => {
    const safe =
      version === '7.0'
        ? segment.startsWith('@')
          ? `@${segment}`
          : segment
        : segment.replace(/@/g, '@@');
    if (idx === 0) {
      lines.push(`${level} ${tag} ${safe}`);
    } else {
      lines.push(`${level + 1} CONT ${safe}`);
    }
  });
}

export interface GedcomGenerationResult {
  gedcomText: string;
  mediaFiles: Array<{ path: string; blob: Blob }>;
}

/**
 * Generates standard GEDCOM 7.0 (default) or GEDCOM 5.5.1 text plus optional
 * media references for GEDZip (.gdz) packaging (Section 6.4).
 */
export function buildGedcomContent(
  state: FamilyTreeState,
  version: GedcomVersion,
  includePhotos: boolean,
  photoById: Map<string, PhotoBlob>
): GedcomGenerationResult {
  const lines: string[] = [];

  // Header
  lines.push('0 HEAD');
  lines.push('1 GEDC');
  lines.push(`2 VERS ${version}`);
  if (version === '5.5.1') {
    lines.push('2 FORM LINEAGE-LINKED');
  }
  lines.push('1 CHAR UTF-8');
  lines.push('1 SOUR FamilyTreeBuilder');
  lines.push('2 NAME Family Tree Builder');
  lines.push('2 VERS 1.0.0');
  if (state.treeName) {
    lines.push(`1 NOTE ${sanitizeSingleLine(`Tree: ${state.treeName}`, version)}`);
  }

  // Stable deterministic cross-reference IDs: @I1@, @F1@, @O1@
  const sortedMembers = Object.values(state.members).sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const sortedUnions = Object.values(state.unions).sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const sortedEdges = Object.values(state.edges).sort((a, b) =>
    a.id.localeCompare(b.id)
  );

  const memberXref = new Map<string, string>();
  sortedMembers.forEach((m, idx) => {
    memberXref.set(m.id, `@I${idx + 1}@`);
  });

  const unionXref = new Map<string, string>();
  sortedUnions.forEach((u, idx) => {
    unionXref.set(u.id, `@F${idx + 1}@`);
  });

  // Collect media objects when generating .gdz
  const mediaFiles: Array<{ path: string; blob: Blob }> = [];
  const photoXref = new Map<string, { xref: string; path: string; mimeType: 'image/webp' | 'image/jpeg' }>();

  if (includePhotos) {
    let mediaCounter = 1;
    for (const m of sortedMembers) {
      if (!m.photoId) continue;
      if (photoXref.has(m.photoId)) continue;
      const photo = photoById.get(m.photoId);
      if (!photo) continue;
      const ext = getPhotoExtension(photo.mimeType);
      const path = `photos/${photo.id}.${ext}`;
      photoXref.set(photo.id, {
        xref: `@O${mediaCounter++}@`,
        path,
        mimeType: photo.mimeType,
      });
      mediaFiles.push({ path, blob: photo.blob });
    }
  }

  // Index edges by child and union
  const parentEdgesByChild = new Map<string, typeof sortedEdges>();
  const childEdgesByUnion = new Map<string, typeof sortedEdges>();
  for (const edge of sortedEdges) {
    if (!unionXref.has(edge.unionId) || !memberXref.has(edge.childId)) continue;
    const cList = parentEdgesByChild.get(edge.childId) ?? [];
    cList.push(edge);
    parentEdgesByChild.set(edge.childId, cList);

    const uList = childEdgesByUnion.get(edge.unionId) ?? [];
    uList.push(edge);
    childEdgesByUnion.set(edge.unionId, uList);
  }

  const unionsByMember = new Map<string, string[]>();
  for (const u of sortedUnions) {
    const fRef = unionXref.get(u.id)!;
    for (const pid of u.partnerIds) {
      const list = unionsByMember.get(pid) ?? [];
      list.push(fRef);
      unionsByMember.set(pid, list);
    }
  }

  // Emit INDI records
  for (const member of sortedMembers) {
    const iRef = memberXref.get(member.id)!;
    lines.push(`0 ${iRef} INDI`);
    lines.push(`1 NAME ${formatGedcomName(member.name, version)}`);

    if (typeof member.birthYear === 'number') {
      lines.push('1 BIRT');
      lines.push(`2 DATE ${member.birthYear}`);
    }
    if (typeof member.deathYear === 'number') {
      lines.push('1 DEAT');
      lines.push(`2 DATE ${member.deathYear}`);
    }

    // Parent family links (FAMC with PEDI BIRTH | ADOPTED)
    for (const pEdge of parentEdgesByChild.get(member.id) ?? []) {
      const fRef = unionXref.get(pEdge.unionId);
      if (!fRef) continue;
      lines.push(`1 FAMC ${fRef}`);
      lines.push(`2 PEDI ${pEdge.type === 'adoption' ? 'ADOPTED' : 'BIRTH'}`);
    }

    // Spouse/partner family links (FAMS)
    for (const fRef of unionsByMember.get(member.id) ?? []) {
      lines.push(`1 FAMS ${fRef}`);
    }

    // Media reference (for .gdz)
    if (includePhotos && member.photoId) {
      const media = photoXref.get(member.photoId);
      if (media) {
        lines.push(`1 OBJE ${media.xref}`);
      }
    }

    if (member.notes && member.notes.trim().length > 0) {
      appendMultilineTag(lines, 1, 'NOTE', member.notes, version);
    }
  }

  // Emit FAM records
  for (const union of sortedUnions) {
    const fRef = unionXref.get(union.id)!;
    lines.push(`0 ${fRef} FAM`);

    if (union.partnerIds[0] && memberXref.has(union.partnerIds[0])) {
      lines.push(`1 HUSB ${memberXref.get(union.partnerIds[0])}`);
    }
    if (union.partnerIds[1] && memberXref.has(union.partnerIds[1])) {
      lines.push(`1 WIFE ${memberXref.get(union.partnerIds[1])}`);
    }

    if (union.status === 'married') {
      lines.push('1 MARR Y');
    } else if (union.status === 'divorced') {
      lines.push('1 DIV Y');
    } else if (union.status === 'separated') {
      lines.push('1 EVEN');
      lines.push('2 TYPE Separated');
    } else if (union.status === 'widowed') {
      lines.push('1 MARR Y');
      lines.push('1 NOTE Widowed');
    }

    for (const edge of childEdgesByUnion.get(union.id) ?? []) {
      const cRef = memberXref.get(edge.childId);
      if (cRef) {
        lines.push(`1 CHIL ${cRef}`);
      }
    }
  }

  // Emit top-level OBJE records in .gdz mode
  if (includePhotos) {
    for (const media of photoXref.values()) {
      lines.push(`0 ${media.xref} OBJE`);
      lines.push(`1 FILE ${media.path}`);
      if (version === '7.0') {
        lines.push(`2 FORM ${media.mimeType}`);
      } else {
        lines.push(`2 FORM ${media.mimeType === 'image/webp' ? 'webp' : 'jpeg'}`);
      }
    }
  }

  // Trailer
  lines.push('0 TRLR');

  return {
    gedcomText: lines.join('\r\n') + '\r\n',
    mediaFiles,
  };
}

export async function exportTreeAsGedcom(
  state: FamilyTreeState,
  version: GedcomVersion,
  format: GedcomPackageFormat
): Promise<string> {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const includePhotos = format === 'gdz';
  const allPhotos = includePhotos ? await getAllPhotoBlobs() : [];
  const photoById = new Map<string, PhotoBlob>(allPhotos.map((p) => [p.id, p]));

  const { gedcomText, mediaFiles } = buildGedcomContent(
    state,
    version,
    includePhotos,
    photoById
  );

  if (format === 'ged') {
    const filename = `family-tree-${dateStamp}.ged`;
    const blob = new Blob([gedcomText], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, filename);
    return filename;
  }

  const filename = `family-tree-${dateStamp}.gdz`;
  const zip = new JSZip();
  zip.file('gedcom.ged', gedcomText);
  for (const media of mediaFiles) {
    zip.file(media.path, media.blob);
  }
  const gdzBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  triggerBlobDownload(gdzBlob, filename);
  return filename;
}
