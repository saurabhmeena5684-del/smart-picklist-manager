import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Clock,
  Expand,
  ImageOff,
  Loader2,
  Search,
  AlertCircle,
} from 'lucide-react';
import {
  getPublicDriveFullResUrl,
  getPublicDriveThumbnailFallbackUrl,
  getPublicDriveThumbnailUrl,
} from '../services/driveMatcher';
import {
  formatExactDateTime,
  formatTimeRemaining,
  loadSharedPicklistById,
} from '../services/picklistStore';
import { FullResolutionModal } from './FullResolutionModal';
import type { LoadedPicklistSnapshot, SkuMatchResult } from '../types/picklist';

interface SharedPicklistViewProps {
  shareId: string;
  onBackToWorkspace?: () => void;
}

export function SharedPicklistView({ shareId, onBackToWorkspace }: SharedPicklistViewProps) {
  const [snapshot, setSnapshot] = useState<LoadedPicklistSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [notFoundOrExpired, setNotFoundOrExpired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'matched' | 'not_found'>('all');
  const [activeMatch, setActiveMatch] = useState<SkuMatchResult | null>(null);
  const [fallbackThumbIds, setFallbackThumbIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setNotFoundOrExpired(false);
    setLoadError(null);

    loadSharedPicklistById(shareId)
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          setSnapshot(null);
          setNotFoundOrExpired(true);
        } else {
          setSnapshot(loaded);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load shared sheet.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [shareId]);

  const filteredRows = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    return snapshot.rows.filter((row) => {
      const match = snapshot.matchResults[row.rowId];
      if (statusFilter === 'matched' && match?.status !== 'matched') return false;
      if (statusFilter === 'not_found' && match?.status !== 'not_found') return false;
      if (!q) return true;
      return (
        row.sku.toLowerCase().includes(q) ||
        row.itemName.toLowerCase().includes(q) ||
        row.brand.toLowerCase().includes(q) ||
        String(row.serialNo) === q
      );
    });
  }, [snapshot, searchQuery, statusFilter]);

  const handleOpenOriginal = (rowId: string) => {
    if (!snapshot) return;
    const match = snapshot.matchResults[rowId];
    if (!match || match.status !== 'matched' || !match.file) return;
    setActiveMatch({
      ...match,
      originalImageUrl: getPublicDriveFullResUrl(match.file.id),
    });
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-white px-6 py-12 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-blue-700" aria-hidden="true" />
        <p className="mt-3 text-sm font-medium text-slate-800">Loading shared sheet…</p>
      </div>
    );
  }

  if (notFoundOrExpired || loadError || !snapshot) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-white px-6 py-12 text-center">
        <div className="w-full max-w-md rounded-lg border border-slate-200 bg-slate-50/60 p-6 space-y-4">
          <AlertCircle className="mx-auto h-7 w-7 text-red-600" aria-hidden="true" />
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold text-slate-900">
              {notFoundOrExpired ? 'Share Link Expired or Removed' : 'Unable to Load Sheet'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {notFoundOrExpired
                ? 'This shared link is no longer active. Shared links automatically expire after 48 hours or when manually deleted.'
                : loadError}
            </p>
          </div>
          {onBackToWorkspace && (
            <button
              type="button"
              onClick={onBackToWorkspace}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-xs font-medium text-white hover:bg-blue-800 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Go to Workspace
            </button>
          )}
        </div>
      </div>
    );
  }

  const { summary } = snapshot;
  const picklistCreatedDisplay =
    summary.pdfCreatedAt || formatExactDateTime(summary.createdAtMs);

  return (
    <div className="min-h-screen bg-slate-50/40 text-slate-900">
      {/* Compact mobile-friendly sticky header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-4xl items-start sm:items-center justify-between gap-3 px-4 sm:px-6 py-3">
          <div className="flex min-w-0 flex-1 items-start sm:items-center gap-2.5">
            <img
              src="/logo.png"
              alt="PickVision logo"
              className="mt-0.5 sm:mt-0 h-8 w-8 shrink-0 object-contain"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold tracking-tight text-blue-700 whitespace-nowrap">
                  PickVision
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <h1 className="truncate max-w-full text-sm sm:text-base font-bold tracking-tight text-slate-900">
                  {summary.fileName}
                </h1>
                {picklistCreatedDisplay && (
                  <div
                    title="PDF creation date and exact time"
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] sm:text-xs text-slate-700 whitespace-nowrap"
                  >
                    <CalendarClock
                      className="h-3.5 w-3.5 text-blue-700 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="font-mono tabular-nums font-medium text-slate-900">
                      {picklistCreatedDisplay}
                    </span>
                  </div>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                <span className="font-mono tabular-nums">{summary.totalRows} SKUs</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-emerald-700 font-medium">
                  {summary.matchedCount} matched
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-slate-600">
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {formatTimeRemaining(summary.expiresAtMs)}
                </span>
              </div>
            </div>
          </div>

          {onBackToWorkspace && (
            <button
              type="button"
              onClick={onBackToWorkspace}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Workspace
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 sm:px-6 py-5 space-y-4">
        {/* Search & status filter bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search SKU, brand, or S.No."
              aria-label="Search SKUs"
              className="h-10 w-full rounded-md border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
          </div>

          <div
            role="group"
            aria-label="Filter by match status"
            className="flex items-center gap-0.5 rounded-md border border-slate-200 bg-white p-0.5"
          >
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({summary.totalRows})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('matched')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === 'matched'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Matched ({summary.matchedCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('not_found')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === 'not_found'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Missing ({summary.notFoundCount})
            </button>
          </div>
        </div>

        {/* Mobile-friendly list of picklist items */}
        <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
          {filteredRows.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              No items match your current filter.
            </div>
          ) : (
            filteredRows.map((row) => {
              const match = snapshot.matchResults[row.rowId];
              const isMatched = match?.status === 'matched' && match.file;
              const thumbUrl = isMatched
                ? fallbackThumbIds.has(match.file!.id)
                  ? getPublicDriveThumbnailFallbackUrl(match.file!.id)
                  : getPublicDriveThumbnailUrl(match.file!.id)
                : null;

              return (
                <div
                  key={row.rowId}
                  className="flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums font-medium text-slate-700">
                        #{row.serialNo}
                      </span>
                      {row.brand && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{row.brand}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        Qty {row.qty || '—'}
                      </span>
                    </div>

                    <div className="font-mono text-sm font-medium text-slate-900 break-all">
                      {row.sku}
                    </div>

                    {isMatched ? (
                      <button
                        type="button"
                        onClick={() => handleOpenOriginal(row.rowId)}
                        className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                      >
                        Tap image for full resolution
                      </button>
                    ) : match?.status === 'not_found' ? (
                      <div className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
                        <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
                        Image Not Found
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400">Not matched</div>
                    )}
                  </div>

                  {/* Right: Product image thumbnail */}
                  <div className="shrink-0">
                    {isMatched && thumbUrl ? (
                      <button
                        type="button"
                        onClick={() => handleOpenOriginal(row.rowId)}
                        aria-label={`Open full-resolution image for ${row.sku}`}
                        className="group relative h-20 w-20 overflow-hidden rounded-md border border-slate-200 bg-white hover:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 cursor-zoom-in"
                      >
                        <img
                          src={thumbUrl}
                          alt={`Product image for SKU ${row.sku}`}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={() => {
                            if (match.file && !fallbackThumbIds.has(match.file.id)) {
                              setFallbackThumbIds((prev) => new Set(prev).add(match.file!.id));
                            }
                          }}
                          className="h-full w-full object-contain p-1"
                        />
                        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-900/0 opacity-0 transition-opacity group-hover:bg-slate-900/20 group-hover:opacity-100">
                          <Expand className="h-4 w-4 text-white drop-shadow" aria-hidden="true" />
                        </span>
                      </button>
                    ) : (
                      <div className="flex h-20 w-20 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-400">
                        <ImageOff className="h-5 w-5" aria-hidden="true" />
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </main>

      <FullResolutionModal
        match={activeMatch}
        onClose={() => setActiveMatch(null)}
        onRetryOriginal={() => {
          if (activeMatch?.file) {
            setActiveMatch({
              ...activeMatch,
              originalImageUrl: getPublicDriveFullResUrl(activeMatch.file.id),
            });
          }
        }}
        onDimensionsLoaded={(_rowId, w, h) => {
          setActiveMatch((prev) => (prev ? { ...prev, naturalWidth: w, naturalHeight: h } : prev));
        }}
      />
    </div>
  );
}
