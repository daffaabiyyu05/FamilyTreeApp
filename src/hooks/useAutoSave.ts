import { useEffect, useRef } from 'react';
import {
  deletePrimaryTree,
  pruneUnusedPhotos,
  savePrimaryTree,
} from '../db/database';
import { useFamilyStore } from '../store/useFamilyStore';

const AUTO_SAVE_DEBOUNCE_MS = 500;

/**
 * Debounced (500ms) auto-save subscription to IndexedDB whenever the graph or
 * tree name mutates after initial hydration.
 */
export function useAutoSave(): void {
  const hydrated = useFamilyStore((s) => s.hydrated);
  const treeName = useFamilyStore((s) => s.treeName);
  const members = useFamilyStore((s) => s.members);
  const unions = useFamilyStore((s) => s.unions);
  const edges = useFamilyStore((s) => s.edges);
  const setSaveStatus = useFamilyStore((s) => s.setSaveStatus);

  const isFirstHydratedRender = useRef(true);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!hydrated) return;

    if (isFirstHydratedRender.current) {
      isFirstHydratedRender.current = false;
      return;
    }

    const isEmpty =
      Object.keys(members).length === 0 &&
      Object.keys(unions).length === 0 &&
      Object.keys(edges).length === 0;

    if (!isEmpty) {
      setSaveStatus('saving');
    }

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }

    timerRef.current = window.setTimeout(async () => {
      try {
        if (isEmpty) {
          await deletePrimaryTree();
        } else {
          await savePrimaryTree({
            schemaVersion: '1.0.0',
            treeName,
            members,
            unions,
            edges,
          });
        }

        // Periodically prune unreferenced photo blobs from IndexedDB
        const referencedPhotos = new Set<string>();
        for (const m of Object.values(members)) {
          if (m.photoId) referencedPhotos.add(m.photoId);
        }
        // Keep photo blobs that could still be restored by Undo stack
        const temporal = useFamilyStore.temporal.getState();
        for (const snap of [...temporal.pastStates, ...temporal.futureStates]) {
          for (const m of Object.values(snap.members ?? {})) {
            if (m.photoId) referencedPhotos.add(m.photoId);
          }
        }
        await pruneUnusedPhotos(referencedPhotos);

        setSaveStatus('saved', isEmpty ? undefined : new Date().toISOString());
      } catch {
        setSaveStatus('error');
      }
    }, AUTO_SAVE_DEBOUNCE_MS);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, [hydrated, treeName, members, unions, edges, setSaveStatus]);
}
