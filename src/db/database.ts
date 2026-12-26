import Dexie, { type Table } from 'dexie';
import type { FamilyTreeState, PhotoBlob } from '../types/family';

export interface StoredTreeRecord {
  id: string;
  treeName: string;
  updatedAt: string;
  state: FamilyTreeState;
}

export interface AppMetaRecord {
  key: string;
  value: string | number | boolean | null;
}

export const DEFAULT_TREE_ID = 'primary-family-tree';

class FamilyTreeDatabase extends Dexie {
  trees!: Table<StoredTreeRecord, string>;
  photos!: Table<PhotoBlob, string>;
  meta!: Table<AppMetaRecord, string>;

  constructor() {
    super('FamilyTreeBuilderDB');
    this.version(1).stores({
      trees: '&id, treeName, updatedAt',
      photos: '&id',
      meta: '&key',
    });
  }
}

export const db = new FamilyTreeDatabase();

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore storage persistence denial on restricted environments
  }
  return false;
}

export async function loadPrimaryTree(): Promise<FamilyTreeState | null> {
  const record = await db.trees.get(DEFAULT_TREE_ID);
  return record?.state ?? null;
}

export async function savePrimaryTree(state: FamilyTreeState): Promise<void> {
  const now = new Date().toISOString();
  await db.trees.put({
    id: DEFAULT_TREE_ID,
    treeName: state.treeName,
    updatedAt: now,
    state,
  });
}

export async function deletePrimaryTree(): Promise<void> {
  await db.trees.delete(DEFAULT_TREE_ID);
}

/**
 * Atomically clears all local family tree data (IndexedDB tables) and removes
 * previous browser Cache Storage / Web Storage entries for this origin.
 */
export async function clearAllLocalData(): Promise<void> {
  await db.transaction('rw', db.trees, db.photos, db.meta, async () => {
    await db.trees.clear();
    await db.photos.clear();
    await db.meta.clear();
  });

  if (typeof window !== 'undefined') {
    try {
      if ('caches' in window && window.caches) {
        const cacheKeys = await window.caches.keys();
        await Promise.all(cacheKeys.map((key) => window.caches.delete(key)));
      }
    } catch {
      // Ignore Cache API restrictions in private/sandboxed contexts
    }

    try {
      window.localStorage?.clear();
      window.sessionStorage?.clear();
    } catch {
      // Ignore storage access restrictions
    }
  }
}

/**
 * Atomically replaces the active tree and its photos inside a single IndexedDB
 * read-write transaction so partial failures cannot corrupt local state.
 */
export async function replaceTreeAtomically(
  state: FamilyTreeState,
  newPhotos: PhotoBlob[]
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', db.trees, db.photos, async () => {
    await db.photos.clear();
    if (newPhotos.length > 0) {
      await db.photos.bulkPut(newPhotos);
    }
    await db.trees.put({
      id: DEFAULT_TREE_ID,
      treeName: state.treeName,
      updatedAt: now,
      state,
    });
  });
}

export async function savePhotoBlob(photo: PhotoBlob): Promise<void> {
  await db.photos.put(photo);
}

export async function getPhotoBlob(photoId: string): Promise<PhotoBlob | undefined> {
  return db.photos.get(photoId);
}

export async function getAllPhotoBlobs(): Promise<PhotoBlob[]> {
  return db.photos.toArray();
}

export async function deletePhotoBlob(photoId: string): Promise<void> {
  await db.photos.delete(photoId);
}

export async function pruneUnusedPhotos(referencedPhotoIds: Set<string>): Promise<void> {
  const allKeys = await db.photos.toCollection().primaryKeys();
  const orphanKeys = allKeys.filter((id) => !referencedPhotoIds.has(id));
  if (orphanKeys.length > 0) {
    await db.photos.bulkDelete(orphanKeys);
  }
}

export async function getMetaValue<T extends string | number | boolean | null>(
  key: string,
  fallback: T
): Promise<T> {
  const rec = await db.meta.get(key);
  if (!rec) return fallback;
  return rec.value as T;
}

export async function setMetaValue(
  key: string,
  value: string | number | boolean | null
): Promise<void> {
  await db.meta.put({ key, value });
}
