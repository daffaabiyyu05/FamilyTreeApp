import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  CheckCircle2,
  Download,
  Filter,
  Loader2,
  Redo2,
  RotateCcw,
  Search,
  ShieldCheck,
  Undo2,
  Upload,
  X,
  AlertCircle,
} from 'lucide-react';
import { useStore } from 'zustand';
import { useFamilyStore } from '../../store/useFamilyStore';
import { formatLifespan } from '../../utils/connectorGeometry';

interface HeaderBarProps {
  filterPanelOpen: boolean;
  onToggleFilterPanel: () => void;
  onOpenImport: () => void;
  onOpenExport: () => void;
  onOpenReset: () => void;
}

export function HeaderBar({
  filterPanelOpen,
  onToggleFilterPanel,
  onOpenImport,
  onOpenExport,
  onOpenReset,
}: HeaderBarProps) {
  const treeName = useFamilyStore((s) => s.treeName);
  const setTreeName = useFamilyStore((s) => s.setTreeName);
  const saveStatus = useFamilyStore((s) => s.saveStatus);
  const members = useFamilyStore((s) => s.members);
  const lineageFilter = useFamilyStore((s) => s.lineageFilter);
  const collapsedMemberIds = useFamilyStore((s) => s.collapsedMemberIds);
  const requestFocusMember = useFamilyStore((s) => s.requestFocusMember);

  const pastLength = useStore(useFamilyStore.temporal, (s) => s.pastStates.length);
  const futureLength = useStore(useFamilyStore.temporal, (s) => s.futureStates.length);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(treeName);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResultIndex, setActiveResultIndex] = useState(0);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTitleDraft(treeName);
  }, [treeName]);

  useEffect(() => {
    if (editingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [editingTitle]);

  // Global keyboard shortcuts: Ctrl/Cmd+K or '/' (search), Ctrl/Cmd+Z (undo), Ctrl+Y / Cmd+Shift+Z (redo)
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable;

      // Search shortcuts
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
        return;
      }
      if (e.key === '/' && !isTextInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
        return;
      }

      // Undo / Redo shortcuts (skip when inside a text input so native input undo works)
      if (!isTextInput && (e.ctrlKey || e.metaKey)) {
        const lower = e.key.toLowerCase();
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          useFamilyStore.temporal.getState().undo();
        } else if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
          e.preventDefault();
          useFamilyStore.temporal.getState().redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return Object.values(members)
      .filter((m) => {
        if (m.name.toLowerCase().includes(q)) return true;
        if (m.birthYear != null && String(m.birthYear).includes(q)) return true;
        if (m.deathYear != null && String(m.deathYear).includes(q)) return true;
        return false;
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 12);
  }, [members, searchQuery]);

  useEffect(() => {
    setActiveResultIndex(0);
  }, [searchQuery]);

  const handleSelectResult = (memberId: string) => {
    requestFocusMember(memberId);
    setSearchOpen(false);
    setSearchQuery('');
    searchInputRef.current?.blur();
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveResultIndex((idx) =>
        searchResults.length === 0 ? 0 : (idx + 1) % searchResults.length
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveResultIndex((idx) =>
        searchResults.length === 0
          ? 0
          : (idx - 1 + searchResults.length) % searchResults.length
      );
    } else if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (searchResults[activeResultIndex]) {
        e.preventDefault();
        handleSelectResult(searchResults[activeResultIndex].id);
      }
    } else if (e.key === 'Escape') {
      setSearchOpen(false);
      searchInputRef.current?.blur();
    }
  };

  const commitTitle = () => {
    setTreeName(titleDraft);
    setEditingTitle(false);
  };

  const hasActiveFilter =
    lineageFilter.mode !== 'all' || collapsedMemberIds.length > 0;
  const memberCount = Object.keys(members).length;

  return (
    <header className="relative z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
      {/* Left: Brand, Editable Tree Name, Local Save Status */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
          <svg width="20" height="20" viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="20" cy="20" r="6" fill="#f8fafc" />
            <circle cx="44" cy="20" r="6" fill="#f8fafc" />
            <line x1="26" y1="20" x2="38" y2="20" stroke="#94a3b8" strokeWidth="3.5" />
            <circle cx="32" cy="20" r="3.5" fill="#34d399" />
            <path
              d="M32 23 V35 M18 35 H46 M18 35 V42 M46 35 V42"
              fill="none"
              stroke="#94a3b8"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <circle cx="18" cy="46" r="5" fill="#34d399" />
            <circle cx="46" cy="46" r="5" fill="#e2e8f0" />
          </svg>
        </div>

        <div className="min-w-0">
          {editingTitle ? (
            <input
              ref={titleInputRef}
              type="text"
              value={titleDraft}
              maxLength={120}
              aria-label="Tree name"
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  e.preventDefault();
                  commitTitle();
                } else if (e.key === 'Escape') {
                  setTitleDraft(treeName);
                  setEditingTitle(false);
                }
              }}
              className="rounded border border-emerald-600 bg-white px-2 py-0.5 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-200 w-52"
            />
          ) : (
            <h1 className="text-sm font-bold text-slate-900 leading-tight truncate">
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                title="Click to rename family tree"
                className="text-left rounded px-1 -mx-1 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-600 truncate max-w-[220px]"
              >
                {treeName}
              </button>
            </h1>
          )}

          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1" role="status">
              {saveStatus === 'saving' && (
                <>
                  <Loader2 className="w-3 h-3 animate-spin text-slate-400" aria-hidden="true" />
                  <span>Saving…</span>
                </>
              )}
              {saveStatus === 'saved' && (
                <>
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                  <span>Saved locally</span>
                </>
              )}
              {saveStatus === 'error' && (
                <>
                  <AlertCircle className="w-3 h-3 text-red-600" aria-hidden="true" />
                  <span className="text-red-700">Save failed</span>
                </>
              )}
            </span>
            <span aria-hidden="true">•</span>
            <span
              className="inline-flex items-center gap-1 text-emerald-800 font-medium"
              title="All data stays on this device in IndexedDB with zero server calls"
            >
              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
              100% Local
            </span>
          </div>
        </div>
      </div>

      {/* Center: Incremental Search (Ctrl+K or /) */}
      <div className="relative flex-1 max-w-xs min-w-[200px]">
        <label htmlFor="member-search-input" className="visually-hidden">
          Search family members by name or year
        </label>
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400"
          aria-hidden="true"
        />
        <input
          id="member-search-input"
          ref={searchInputRef}
          type="search"
          value={searchQuery}
          onFocus={() => setSearchOpen(true)}
          onBlur={() => {
            window.setTimeout(() => setSearchOpen(false), 160);
          }}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchOpen(true);
          }}
          onKeyDown={handleSearchKeyDown}
          placeholder="Search name or year… (/ or Ctrl+K)"
          disabled={memberCount === 0}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-200 disabled:opacity-50"
        />
        {searchQuery && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setSearchQuery('');
              searchInputRef.current?.focus();
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}

        {searchOpen && searchQuery.trim().length > 0 && (
          <div
            role="listbox"
            aria-label="Matching family members"
            className="absolute left-0 right-0 top-full mt-1.5 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden z-50 max-h-72 overflow-y-auto"
          >
            {searchResults.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 text-center">
                No matching members found.
              </div>
            ) : (
              searchResults.map((member, index) => {
                const span = formatLifespan(member.birthYear, member.deathYear);
                return (
                  <button
                    key={member.id}
                    type="button"
                    role="option"
                    aria-selected={index === activeResultIndex}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectResult(member.id);
                    }}
                    className={[
                      'w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors',
                      index === activeResultIndex
                        ? 'bg-emerald-50 text-emerald-950'
                        : 'text-slate-800 hover:bg-slate-50',
                    ].join(' ')}
                  >
                    <span className="font-medium truncate">{member.name}</span>
                    {span && (
                      <span className="text-[11px] text-slate-500 shrink-0">
                        {span}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Right: Undo/Redo, Filter, Import, Export */}
      <nav aria-label="Tree controls" className="flex items-center gap-1.5">
        <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
          <button
            type="button"
            onClick={() => useFamilyStore.temporal.getState().undo()}
            aria-disabled={pastLength === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className={[
              'inline-flex items-center justify-center rounded-md p-1.5 min-w-[28px] min-h-[28px] transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600',
              pastLength === 0
                ? 'text-slate-300 cursor-not-allowed'
                : 'text-slate-700 hover:bg-white hover:shadow-2xs',
            ].join(' ')}
          >
            <Undo2 className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => useFamilyStore.temporal.getState().redo()}
            aria-disabled={futureLength === 0}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className={[
              'inline-flex items-center justify-center rounded-md p-1.5 min-w-[28px] min-h-[28px] transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600',
              futureLength === 0
                ? 'text-slate-300 cursor-not-allowed'
                : 'text-slate-700 hover:bg-white hover:shadow-2xs',
            ].join(' ')}
          >
            <Redo2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleFilterPanel}
          aria-expanded={filterPanelOpen}
          disabled={memberCount === 0}
          className={[
            'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:opacity-50',
            hasActiveFilter || filterPanelOpen
              ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
          ].join(' ')}
        >
          <Filter className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Filter</span>
          {hasActiveFilter && (
            <span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenReset}
          disabled={memberCount === 0}
          title="Reset to start page and clear previous browser cache"
          aria-label="New Tree — reset to start page and clear local data"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-emerald-600 transition-colors disabled:opacity-45 disabled:hover:border-slate-200 disabled:hover:bg-white disabled:hover:text-slate-700"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>New Tree</span>
        </button>

        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600 transition-colors"
        >
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Import</span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          disabled={memberCount === 0}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors disabled:opacity-45"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Export</span>
        </button>
      </nav>
    </header>
  );
}
