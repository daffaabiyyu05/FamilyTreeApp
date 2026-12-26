import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileArchive,
  FileJson,
  Upload,
} from 'lucide-react';
import { useFamilyStore } from '../../store/useFamilyStore';
import type { ParsedImportPackage } from '../../utils/zipExportImport';
import { NativeDialog } from './NativeDialog';

interface ImportDialogProps {
  open: boolean;
  onClose: () => void;
  onOpenExportFirst: () => void;
}

export function ImportDialog({
  open,
  onClose,
  onOpenExportFirst,
}: ImportDialogProps) {
  const existingMemberCount = useFamilyStore((s) => Object.keys(s.members).length);
  const replaceEntireTree = useFamilyStore((s) => s.replaceEntireTree);
  const showToast = useFamilyStore((s) => s.showToast);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedImportPackage | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resetAndClose = () => {
    setError(null);
    setParsed(null);
    setLoading(false);
    onClose();
  };

  const handleFileChange = async (file: File) => {
    setError(null);
    setParsed(null);
    setLoading(true);
    try {
      const { parseImportFile } = await import('../../utils/zipExportImport');
      const pkg = await parseImportFile(file);
      setParsed(pkg);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to validate this backup file.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!parsed) return;
    setLoading(true);
    try {
      await replaceEntireTree(parsed.validated.state, parsed.photos);
      showToast(
        `Restored "${parsed.validated.state.treeName}" (${parsed.validated.stats.memberCount} members${parsed.photos.length > 0 ? `, ${parsed.photos.length} photos` : ''}).`,
        'success'
      );
      resetAndClose();
    } catch {
      setError('Failed to write imported tree to local storage.');
      setLoading(false);
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={resetAndClose}
      title="Import / Restore Family Tree"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4 text-xs text-slate-700">
        {!parsed ? (
          <>
            <p className="text-sm text-slate-600 leading-relaxed">
              Select a <strong>.zip</strong> backup archive (restores graph + portraits)
              or a standalone <strong>family_tree.json</strong> file. Every file is
              validated locally for schema integrity and ancestry cycles before replacing
              your tree.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.json,application/zip,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileChange(file);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={loading}
              onClick={() => fileInputRef.current?.click()}
              className="w-full flex flex-col items-center justify-center gap-2.5 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-8 hover:border-emerald-600 hover:bg-emerald-50/40 focus-visible:outline-2 focus-visible:outline-emerald-600 transition-colors"
            >
              <div className="flex items-center gap-2 text-slate-500">
                <FileArchive className="w-6 h-6" aria-hidden="true" />
                <FileJson className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="text-center">
                <p className="text-sm font-semibold text-slate-900">
                  {loading ? 'Validating backup file…' : 'Choose .zip or .json file'}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Processed 100% locally in your browser
                </p>
              </div>
            </button>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-900 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={resetAndClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          /* Confirmation Step (Section 6.3 #4) */
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
              <div className="flex items-center gap-2 font-bold text-emerald-950 text-sm">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                <span>Backup Validated Successfully</span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-800">
                <dt className="text-slate-500">Source file:</dt>
                <dd className="font-medium truncate">{parsed.sourceFilename}</dd>
                <dt className="text-slate-500">Tree name:</dt>
                <dd className="font-semibold truncate">{parsed.validated.state.treeName}</dd>
                <dt className="text-slate-500">Members:</dt>
                <dd className="font-semibold">{parsed.validated.stats.memberCount}</dd>
                <dt className="text-slate-500">Unions / Links:</dt>
                <dd className="font-semibold">
                  {parsed.validated.stats.unionCount} unions, {parsed.validated.stats.edgeCount} child links
                </dd>
                <dt className="text-slate-500">Portraits found:</dt>
                <dd className="font-semibold">
                  {parsed.photos.length}
                  {parsed.skippedPhotoCount > 0 && (
                    <span className="text-amber-700 font-normal">
                      {' '}({parsed.skippedPhotoCount} missing/skipped)
                    </span>
                  )}
                </dd>
              </dl>
            </div>

            {existingMemberCount > 0 && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950 space-y-2"
              >
                <div className="flex items-center gap-1.5 font-bold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                  <span>Replace current tree with imported data?</span>
                </div>
                <p className="leading-relaxed">
                  Your current tree has <strong>{existingMemberCount}</strong>{' '}
                  {existingMemberCount === 1 ? 'member' : 'members'}. Replacing it will
                  overwrite local IndexedDB data. Consider exporting a backup first.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    resetAndClose();
                    onOpenExportFirst();
                  }}
                  className="text-xs font-semibold text-amber-900 underline hover:text-amber-950"
                >
                  Export current tree first →
                </button>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                autoFocus
                onClick={resetAndClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                {loading ? 'Restoring…' : 'Replace & Restore'}
              </button>
            </div>
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
