import JSZip from 'jszip';
import type {
  ExportedFamilyTreeJson,
  ExportedMember,
  FamilyTreeState,
  PhotoBlob,
} from '../types/family';
import { getAllPhotoBlobs } from '../db/database';
import {
  getPhotoExtension,
  processImageFile,
} from './photoProcessor';
import {
  safeJsonParse,
  SECURITY_LIMITS,
  validateImportedTreeData,
  type ValidatedImportResult,
} from './validation';

const MAX_ZIP_ENTRIES = 20_000;

export function buildBackupReadme(treeName: string, exportedAt: string): string {
  return `# Family Tree Backup & Reconstruction Guide

- **Tree Name:** ${treeName}
- **Exported:** ${exportedAt}
- **Schema Version:** 1.0.0

## Archive Contents
- \`family_tree.json\`: Complete graph data (members, unions, and parent-child connections).
- \`photos/\`: Optional member portraits referenced by \`photoFile\` in \`family_tree.json\`.

## Data Model & Reconstruction Rules
This tree is stored as a **bipartite Directed Acyclic Graph (DAG)**:
1. **\`members\`**: Individual people (\`id\`, \`name\`, optional \`birthYear\`, optional \`deathYear\`, optional \`photoFile\`).
2. **\`unions\`**: Partnerships or single-parent family units (\`id\`, \`partnerIds\` array of 1 or 2 member IDs, and \`status\`: \`married\` | \`divorced\` | \`separated\` | \`widowed\` | \`unknown\`).
3. **\`edges\`**: Directed links from a \`unionId\` (parent unit) to a \`childId\` (member), with \`type\`:
   - \`descendant\`: Biological parent-child relationship.
   - \`adoption\`: Adoptive parent-child relationship.

## How to Reconstruct
- **In this app:** Open the Family Tree app, click **Import**, and select this \`.zip\` file (or \`family_tree.json\`).
- **Programmatically / Manually:** Parse \`family_tree.json\`, index \`members\` by \`id\`, connect partners listed in each \`union.partnerIds\`, and draw directed arrows from each \`union.id\` to each \`edge.childId\` (solid for \`descendant\`, dashed for \`adoption\`).
`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Extracts a clean subset FamilyTreeState when exporting a filtered view.
 */
export function filterTreeState(
  state: FamilyTreeState,
  memberIds: Set<string>,
  unionIds: Set<string>,
  edgeIds: Set<string>
): FamilyTreeState {
  const members: FamilyTreeState['members'] = {};
  for (const id of memberIds) {
    if (state.members[id]) members[id] = state.members[id];
  }
  const unions: FamilyTreeState['unions'] = {};
  for (const id of unionIds) {
    const u = state.unions[id];
    if (!u) continue;
    const filteredPartners = u.partnerIds.filter((pid) => memberIds.has(pid));
    if (filteredPartners.length > 0) {
      unions[id] = { ...u, partnerIds: filteredPartners };
    }
  }
  const edges: FamilyTreeState['edges'] = {};
  for (const id of edgeIds) {
    const e = state.edges[id];
    if (e && unions[e.unionId] && members[e.childId]) {
      edges[id] = e;
    }
  }
  return {
    schemaVersion: '1.0.0',
    treeName: state.treeName,
    members,
    unions,
    edges,
  };
}

/**
 * Exports the family tree as `family-tree-YYYY-MM-DD.zip` containing:
 * - family_tree.json
 * - README.md
 * - photos/<photoId>.<ext>
 */
export async function exportTreeAsZip(state: FamilyTreeState): Promise<string> {
  const exportedAt = new Date().toISOString();
  const dateStamp = exportedAt.slice(0, 10);
  const filename = `family-tree-${dateStamp}.zip`;

  const allPhotos = await getAllPhotoBlobs();
  const photoById = new Map<string, PhotoBlob>(allPhotos.map((p) => [p.id, p]));

  const zip = new JSZip();
  const photosFolder = zip.folder('photos');

  const exportedMembers: ExportedMember[] = [];
  const addedPhotoIds = new Set<string>();

  for (const member of Object.values(state.members)) {
    let photoFile: string | null = null;
    if (member.photoId) {
      const photoBlob = photoById.get(member.photoId);
      if (photoBlob && photosFolder) {
        const ext = getPhotoExtension(photoBlob.mimeType);
        const safeName = `${photoBlob.id}.${ext}`;
        photoFile = `photos/${safeName}`;
        if (!addedPhotoIds.has(photoBlob.id)) {
          photosFolder.file(safeName, photoBlob.blob);
          addedPhotoIds.add(photoBlob.id);
        }
      }
    }

    const entry: ExportedMember = {
      id: member.id,
      name: member.name,
      photoFile,
      birthYear: member.birthYear ?? null,
      deathYear: member.deathYear ?? null,
    };
    if (member.notes && member.notes.trim().length > 0) {
      entry.notes = member.notes;
    }
    if (member.position) {
      entry.position = member.position;
    }
    exportedMembers.push(entry);
  }

  const jsonPayload: ExportedFamilyTreeJson = {
    schemaVersion: '1.0.0',
    exportedAt,
    treeName: state.treeName,
    members: exportedMembers,
    unions: Object.values(state.unions),
    edges: Object.values(state.edges),
  };

  zip.file('family_tree.json', JSON.stringify(jsonPayload, null, 2));
  zip.file('README.md', buildBackupReadme(state.treeName, exportedAt));

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  triggerBlobDownload(zipBlob, filename);
  return filename;
}

export interface ParsedImportPackage {
  validated: ValidatedImportResult;
  photos: PhotoBlob[];
  sourceFilename: string;
  skippedPhotoCount: number;
}

/**
 * Parses and rigorously validates an uploaded `.zip` or `.json` backup file
 * without mutating IndexedDB (caller displays confirmation dialog first).
 */
export async function parseImportFile(file: File): Promise<ParsedImportPackage> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.json')) {
    if (file.size > SECURITY_LIMITS.MAX_JSON_BYTES) {
      throw new Error('JSON file exceeds the 15 MB limit.');
    }
    const text = await file.text();
    const parsed = safeJsonParse(text);
    const validated = validateImportedTreeData(parsed);
    return {
      validated,
      photos: [],
      sourceFilename: file.name,
      skippedPhotoCount: 0,
    };
  }

  if (lowerName.endsWith('.zip')) {
    if (file.size > SECURITY_LIMITS.MAX_ZIP_BYTES) {
      throw new Error('ZIP archive exceeds the 80 MB limit.');
    }

    const zip = await JSZip.loadAsync(file);
    const entries = Object.values(zip.files);
    if (entries.length > MAX_ZIP_ENTRIES) {
      throw new Error('ZIP archive contains too many entries.');
    }

    // Reject path traversal entries anywhere in archive
    for (const entry of entries) {
      if (entry.name.includes('..') || entry.name.startsWith('/')) {
        throw new Error('Archive rejected: unsafe file path detected.');
      }
    }

    // Locate family_tree.json (either at root or inside one wrapper folder)
    let jsonEntry = zip.file('family_tree.json');
    let basePrefix = '';
    if (!jsonEntry) {
      const candidate = entries.find(
        (e) =>
          !e.dir &&
          (e.name === 'family_tree.json' || e.name.endsWith('/family_tree.json'))
      );
      if (candidate) {
        jsonEntry = candidate;
        basePrefix = candidate.name.slice(0, candidate.name.length - 'family_tree.json'.length);
      }
    }

    if (!jsonEntry) {
      throw new Error('Could not find family_tree.json inside the ZIP archive.');
    }

    const jsonText = await jsonEntry.async('string');
    const parsed = safeJsonParse(jsonText);
    const validated = validateImportedTreeData(parsed);

    const photos: PhotoBlob[] = [];
    let skippedPhotoCount = 0;
    const processedByPath = new Map<string, PhotoBlob>();

    for (const [memberId, photoPath] of Object.entries(validated.photoFileByMemberId)) {
      const existing = processedByPath.get(photoPath);
      if (existing) {
        validated.state.members[memberId].photoId = existing.id;
        continue;
      }

      const fullEntryPath = `${basePrefix}${photoPath}`;
      const photoEntry = zip.file(fullEntryPath);
      if (!photoEntry || photoEntry.dir) {
        skippedPhotoCount++;
        continue;
      }

      try {
        const rawBytes = await photoEntry.async('blob');
        if (rawBytes.size > SECURITY_LIMITS.MAX_PHOTO_RAW_BYTES) {
          skippedPhotoCount++;
          continue;
        }
        // Re-decode & compress via offscreen canvas to guarantee safe raster image
        const safePhoto = await processImageFile(rawBytes);
        processedByPath.set(photoPath, safePhoto);
        photos.push(safePhoto);
        validated.state.members[memberId].photoId = safePhoto.id;
      } catch {
        skippedPhotoCount++;
      }
    }

    return {
      validated,
      photos,
      sourceFilename: file.name,
      skippedPhotoCount,
    };
  }

  throw new Error('Unsupported file type. Please choose a .zip backup or .json file.');
}
