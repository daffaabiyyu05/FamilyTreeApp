import { useMemo, useState } from 'react';
import {
  Download,
  FileArchive,
  FileCode2,
  FileText,
  Loader2,
} from 'lucide-react';
import type { FamilyTreeState } from '../../types/family';
import { useFamilyStore } from '../../store/useFamilyStore';
import { computeVisibleSubgraph } from '../../utils/graphAlgorithms';
import { filterTreeState } from '../../utils/graphAlgorithms';
import type { GedcomPackageFormat, GedcomVersion } from '../../utils/gedcomExport';
import type { PdfMode, PdfOrientation, PdfPaperSize } from '../../utils/pdfExport';
import { NativeDialog } from './NativeDialog';

interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ExportDialog({ open, onClose }: ExportDialogProps) {
  const treeName = useFamilyStore((s) => s.treeName);
  const members = useFamilyStore((s) => s.members);
  const unions = useFamilyStore((s) => s.unions);
  const edges = useFamilyStore((s) => s.edges);
  const lineageFilter = useFamilyStore((s) => s.lineageFilter);
  const collapsedMemberIds = useFamilyStore((s) => s.collapsedMemberIds);
  const childOrderMode = useFamilyStore((s) => s.childOrderMode);
  const markExportCompleted = useFamilyStore((s) => s.markExportCompleted);
  const showToast = useFamilyStore((s) => s.showToast);

  const visible = useMemo(
    () =>
      computeVisibleSubgraph(
        members,
        unions,
        edges,
        lineageFilter,
        new Set(collapsedMemberIds)
      ),
    [members, unions, edges, lineageFilter, collapsedMemberIds]
  );

  const [scope, setScope] = useState<'full' | 'filtered'>('full');
  const [pdfMode, setPdfMode] = useState<PdfMode>('single-page');
  const [pdfPaper, setPdfPaper] = useState<PdfPaperSize>('a4');
  const [pdfOrientation, setPdfOrientation] = useState<PdfOrientation>('landscape');
  const [gedcomVersion, setGedcomVersion] = useState<GedcomVersion>('7.0');
  const [gedcomFormat, setGedcomFormat] = useState<GedcomPackageFormat>('ged');
  const [busyAction, setBusyAction] = useState<'pdf' | 'zip' | 'gedcom' | null>(null);

  const getExportState = (): FamilyTreeState => {
    const fullState: FamilyTreeState = {
      schemaVersion: '1.0.0',
      treeName,
      members,
      unions,
      edges,
    };
    if (scope === 'filtered' && visible.hasActiveFilter) {
      return filterTreeState(
        fullState,
        visible.memberIds,
        visible.unionIds,
        visible.edgeIds
      );
    }
    return fullState;
  };

  const handleZipExport = async () => {
    setBusyAction('zip');
    try {
      const targetState = getExportState();
      const { exportTreeAsZip } = await import('../../utils/zipExportImport');
      const filename = await exportTreeAsZip(targetState);
      await markExportCompleted();
      showToast(`Exported backup archive: ${filename}`, 'success');
    } catch {
      showToast('Failed to build ZIP backup archive.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePdfExport = async () => {
    setBusyAction('pdf');
    try {
      const targetState = getExportState();
      const { exportTreeAsPdf } = await import('../../utils/pdfExport');
      const filename = await exportTreeAsPdf(targetState, {
        mode: pdfMode,
        paperSize: pdfPaper,
        orientation: pdfOrientation,
        childOrderMode,
      });
      await markExportCompleted();
      showToast(`Exported vector PDF: ${filename}`, 'success');
    } catch {
      showToast('Failed to generate PDF export.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGedcomExport = async () => {
    setBusyAction('gedcom');
    try {
      const targetState = getExportState();
      const { exportTreeAsGedcom } = await import('../../utils/gedcomExport');
      const filename = await exportTreeAsGedcom(
        targetState,
        gedcomVersion,
        gedcomFormat
      );
      await markExportCompleted();
      showToast(`Exported GEDCOM ${gedcomVersion}: ${filename}`, 'success');
    } catch {
      showToast('Failed to export GEDCOM file.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const totalMembers = Object.keys(members).length;

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Export Family Tree"
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-5 text-xs text-slate-700">
        {/* Export Scope Selector (only shown when a lineage filter or collapse is active) */}
        {visible.hasActiveFilter && (
          <fieldset className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
            <legend className="text-xs font-bold text-emerald-950 px-1">
              Export Scope (Active Filter Detected)
            </legend>
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="radio"
                  name="export-scope"
                  checked={scope === 'full'}
                  onChange={() => setScope('full')}
                  className="accent-slate-900"
                />
                Export Full Tree ({totalMembers} members)
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="radio"
                  name="export-scope"
                  checked={scope === 'filtered'}
                  onChange={() => setScope('filtered')}
                  className="accent-slate-900"
                />
                Export Filtered View ({visible.memberIds.size} members)
              </label>
            </div>
          </fieldset>
        )}

        {/* 1. Vector PDF Export */}
        <section className="rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="rounded-lg bg-slate-100 p-2 text-slate-800">
                <FileText className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Vector PDF (Print &amp; Poster)
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Crisp vector lines, text, visual legend, and embedded member portraits.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Page Mode</span>
              <select
                value={pdfMode}
                onChange={(e) => setPdfMode(e.target.value as PdfMode)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="single-page">Single-Page Fit (Dynamic Size)</option>
                <option value="tiled">Tiled Multi-Page (Printable Grid)</option>
              </select>
            </label>

            {pdfMode === 'tiled' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Paper</span>
                  <select
                    value={pdfPaper}
                    onChange={(e) => setPdfPaper(e.target.value as PdfPaperSize)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    <option value="a4">A4</option>
                    <option value="letter">US Letter</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">Orientation</span>
                  <select
                    value={pdfOrientation}
                    onChange={(e) => setPdfOrientation(e.target.value as PdfOrientation)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    <option value="landscape">Landscape</option>
                    <option value="portrait">Portrait</option>
                  </select>
                </label>
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handlePdfExport()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busyAction === 'pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Download PDF
            </button>
          </div>
        </section>

        {/* 2. JSON + README + Photos Backup (.zip) */}
        <section className="rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="rounded-lg bg-emerald-50 p-2 text-emerald-800">
              <FileArchive className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Complete Backup Archive (.zip)
              </h2>
              <p className="text-slate-500 mt-0.5">
                Includes <code>family_tree.json</code>, human-readable{' '}
                <code>README.md</code> reconstruction guide, and <code>photos/</code>.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleZipExport()}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            {busyAction === 'zip' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Download .zip
          </button>
        </section>

        {/* 3. GEDCOM 7.0 / 5.5.1 Export (.ged / .gdz) */}
        <section className="rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <div className="rounded-lg bg-slate-100 p-2 text-slate-800">
              <FileCode2 className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Genealogy Standard (GEDCOM)
              </h2>
              <p className="text-slate-500 mt-0.5">
                Open standard compatible with Gramps, Ancestry, FamilySearch, and MyHeritage.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Standard Version</span>
              <select
                value={gedcomVersion}
                onChange={(e) => setGedcomVersion(e.target.value as GedcomVersion)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="7.0">GEDCOM 7.0 (Recommended, UTF-8)</option>
                <option value="5.5.1">GEDCOM 5.5.1 (Legacy Compatibility)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Package Format</span>
              <select
                value={gedcomFormat}
                onChange={(e) => setGedcomFormat(e.target.value as GedcomPackageFormat)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="ged">.ged (Plain text genealogy file)</option>
                <option value="gdz">.gdz (GEDZip with embedded photos)</option>
              </select>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleGedcomExport()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {busyAction === 'gedcom' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              Download .{gedcomFormat}
            </button>
          </div>
        </section>
      </div>
    </NativeDialog>
  );
}
