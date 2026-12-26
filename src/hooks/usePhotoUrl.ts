import { useEffect, useState } from 'react';
import { getPhotoBlob } from '../db/database';
import { useFamilyStore } from '../store/useFamilyStore';

/**
 * Loads a PhotoBlob from IndexedDB as a temporary Object URL and
 * strictly revokes the Object URL on change or unmount to prevent memory leaks.
 */
export function usePhotoUrl(photoId?: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const photoVersion = useFamilyStore((s) => s.photoVersion);

  useEffect(() => {
    if (!photoId) {
      setUrl(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    void getPhotoBlob(photoId)
      .then((record) => {
        if (cancelled) return;
        if (record?.blob) {
          objectUrl = URL.createObjectURL(record.blob);
          setUrl(objectUrl);
        } else {
          setUrl(null);
        }
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [photoId, photoVersion]);

  return url;
}
