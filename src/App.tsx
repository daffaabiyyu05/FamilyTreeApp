import { useEffect, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { AlertTriangle, CheckCircle2, Download, Info, X } from 'lucide-react';
import { useFamilyStore } from './store/useFamilyStore';
import { useAutoSave } from './hooks/useAutoSave';
import { HeaderBar } from './components/toolbar/HeaderBar';
import { FilterBar } from './components/toolbar/FilterBar';
import { FamilyCanvas } from './components/canvas/FamilyCanvas';
import { MemberInspector } from './components/inspector/MemberInspector';
import { UnionInspector } from './components/inspector/UnionInspector';
import { AppDialogs } from './components/dialogs/AppDialogs';
import { ImportDialog } from './components/dialogs/ImportDialog';
import { ExportDialog } from './components/dialogs/ExportDialog';
import { ResetTreeDialog } from './components/dialogs/ResetTreeDialog';

export function App() {
  const hydrated = useFamilyStore((s) => s.hydrated);
  const hydrate = useFamilyStore((s) => s.hydrate);
  const treeName = useFamilyStore((s) => s.treeName);
  const lineageFilter = useFamilyStore((s) => s.lineageFilter);
  const collapsedMemberIds = useFamilyStore((s) => s.collapsedMemberIds);
  const toast = useFamilyStore((s) => s.toast);
  const dismissToast = useFamilyStore((s) => s.dismissToast);
  const liveAnnouncement = useFamilyStore((s) => s.liveAnnouncement);
  const backupReminderVisible = useFamilyStore((s) => s.backupReminderVisible);
  const dismissBackupReminder = useFamilyStore((s) => s.dismissBackupReminder);

  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  // Hydrate from IndexedDB & request navigator.storage.persist() on startup
  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // Keep page <title> synchronized with tree name (Accessibility 2.4.2)
  useEffect(() => {
    document.title = `${treeName} | Family Tree Builder`;
  }, [treeName]);

  // Debounced (500ms) auto-save to IndexedDB
  useAutoSave();

  // Auto-dismiss transient toasts after 4.5s
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      dismissToast();
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toast, dismissToast]);

  const showFilterBar =
    filterPanelOpen ||
    lineageFilter.mode !== 'all' ||
    collapsedMemberIds.length > 0;

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 text-slate-900">
      <a
        href="#family-tree-canvas"
        className="visually-hidden focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-slate-900 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to family tree canvas
      </a>

      <HeaderBar
        filterPanelOpen={showFilterBar}
        onToggleFilterPanel={() => setFilterPanelOpen((v) => !v)}
        onOpenImport={() => setImportOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onOpenReset={() => setResetOpen(true)}
      />

      {/* Dismissible Backup Reminder Banner (Section 7, #6) */}
      {backupReminderVisible && (
        <div
          role="region"
          aria-label="Backup reminder"
          className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
            <span>
              <strong>Local-only reminder:</strong> Your tree is saved exclusively in
              this browser. Export a <code>.zip</code> backup periodically to protect
              against browser storage clearing.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              Export Backup
            </button>
            <button
              type="button"
              onClick={() => void dismissBackupReminder()}
              aria-label="Dismiss backup reminder"
              className="rounded p-1 text-amber-800 hover:bg-amber-100"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Lineage / Branch Filtering Bar */}
      {showFilterBar && <FilterBar />}

      {/* Main Workspace: Canvas + Optional Member Inspector */}
      <main
        id="family-tree-canvas"
        tabIndex={-1}
        className="flex-1 flex min-h-0 relative focus:outline-none"
      >
        {!hydrated ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            Loading local family tree…
          </div>
        ) : (
          <ReactFlowProvider>
            <FamilyCanvas onOpenImport={() => setImportOpen(true)} />
            <MemberInspector />
            <UnionInspector />
          </ReactFlowProvider>
        )}
      </main>

      {/* Native Accessible Modals */}
      <AppDialogs />
      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onOpenExportFirst={() => setExportOpen(true)}
      />
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
      <ResetTreeDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onResetComplete={() => setFilterPanelOpen(false)}
      />

      {/* Non-intrusive Toast Notification */}
      {toast && (
        <div
          role={toast.variant === 'error' ? 'alert' : 'status'}
          className={[
            'fixed top-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg max-w-md',
            toast.variant === 'error'
              ? 'bg-red-950 border-red-800 text-white'
              : toast.variant === 'warning'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : toast.variant === 'success'
                  ? 'bg-emerald-950 border-emerald-800 text-white'
                  : 'bg-slate-900 border-slate-700 text-white',
          ].join(' ')}
        >
          {toast.variant === 'success' && (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          )}
          {toast.variant === 'error' && (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
          )}
          {toast.variant === 'warning' && (
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
          )}
          {toast.variant === 'info' && (
            <Info className="w-4 h-4 text-slate-300 shrink-0" aria-hidden="true" />
          )}
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="ml-1 opacity-70 hover:opacity-100 p-0.5 rounded"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Centralized Polite Screen Reader Live Region */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
    </div>
  );
}

export default App;
