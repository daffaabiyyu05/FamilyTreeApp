import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { useFamilyStore } from '../../store/useFamilyStore';
import { NativeDialog } from './NativeDialog';

interface ResetTreeDialogProps {
  open: boolean;
  onClose: () => void;
  onResetComplete: () => void;
}

/**
 * Confirmation modal before resetting back to the start page and clearing
 * local IndexedDB storage + browser caches. Offers one-click backup export first.
 */
export function ResetTreeDialog({
  open,
  onClose,
  onResetComplete,
}: ResetTreeDialogProps) {
  const treeName = useFamilyStore((s) => s.treeName);
  const members = useFamilyStore((s) => s.members);
  const unions = useFamilyStore((s) => s.unions);
  const edges = useFamilyStore((s) => s.edges);
  const resetToStartPage = useFamilyStore((s) => s.resetToStartPage);
  const markExportCompleted = useFamilyStore((s) => s.markExportCompleted);
  const showToast = useFamilyStore((s) => s.showToast);

  const [savingBackup, setSavingBackup] = useState(false);
  const [backupSaved, setBackupSaved] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stats = useMemo(() => {
    const memberList = Object.values(members);
    const photoCount = memberList.filter((m) => Boolean(m.photoId)).length;
    return {
      memberCount: memberList.length,
      unionCount: Object.keys(unions).length,
      edgeCount: Object.keys(edges).length,
      photoCount,
    };
  }, [members, unions, edges]);

  const handleClose = () => {
    if (resetting || savingBackup) return;
    setBackupSaved(false);
    setError(null);
    onClose();
  };

  const handleDownloadBackup = async () => {
    setError(null);
    setSavingBackup(true);
    try {
      const { exportTreeAsZip } = await import('../../utils/zipExportImport');
      const filename = await exportTreeAsZip({
        schemaVersion: '1.0.0',
        treeName,
        members,
        unions,
        edges,
      });
      await markExportCompleted();
      setBackupSaved(true);
      showToast(`Saved backup archive: ${filename}`, 'success');
    } catch {
      setError('Unable to create backup archive. Please try again.');
    } finally {
      setSavingBackup(false);
    }
  };

  const handleConfirmReset = async () => {
    setError(null);
    setResetting(true);
    try {
      await resetToStartPage();
      setBackupSaved(false);
      onResetComplete();
      onClose();
    } catch {
      setError('Failed to clear local storage. Please try again.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={handleClose}
      title="Start a New Family Tree"
      closedBy="closerequest"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4 text-xs text-slate-700">
        {/* Warning Summary */}
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950 space-y-2"
        >
          <div className="flex items-center gap-2 font-bold text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
            <span>This will permanently delete your current local tree</span>
          </div>
          <p className="leading-relaxed">
            Resetting returns to the start page and removes{' '}
            <strong>{treeName}</strong> ({stats.memberCount}{' '}
            {stats.memberCount === 1 ? 'member' : 'members'}, {stats.unionCount}{' '}
            {stats.unionCount === 1 ? 'union' : 'unions'}
            {stats.photoCount > 0
              ? `, ${stats.photoCount} ${stats.photoCount === 1 ? 'portrait' : 'portraits'}`
              : ''}
            ), undo history, IndexedDB records, and previous browser caches for this app.
            This action cannot be undone.
          </p>
        </div>

        {/* Save Backup First Prompt */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="rounded-lg bg-emerald-100 p-2 text-emerald-800 shrink-0">
              {backupSaved ? (
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <FileArchive className="w-4 h-4" aria-hidden="true" />
              )}
            </div>
            <div>
              <p className="text-xs font-bold text-slate-900">
                {backupSaved
                  ? 'Backup saved — safe to reset'
                  : 'Save a backup before clearing?'}
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {backupSaved
                  ? 'Your .zip archive (data, portraits, and README) has been downloaded.'
                  : 'Download a .zip backup so you can restore this family tree anytime later.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingBackup || resetting}
            onClick={() => void handleDownloadBackup()}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:opacity-50"
          >
            {savingBackup ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {backupSaved ? 'Save Again (.zip)' : 'Save Backup (.zip)'}
          </button>
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-red-700">
            {error}
          </p>
        )}

        {/* Confirmation Footer (Safe action Cancel receives autoFocus) */}
        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            autoFocus
            disabled={resetting}
            onClick={handleClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={resetting || savingBackup}
            onClick={() => void handleConfirmReset()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50"
          >
            {resetting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {resetting ? 'Clearing…' : 'Delete & Reset to Start'}
          </button>
        </div>
      </div>
    </NativeDialog>
  );
}
