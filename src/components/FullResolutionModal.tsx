import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  RefreshCw,
  Sun,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  formatByteSize,
  getPublicDriveFullResFallbackUrl,
} from '../services/driveMatcher';
import type { SkuMatchResult } from '../types/picklist';

interface FullResolutionModalProps {
  match: SkuMatchResult | null;
  onClose: () => void;
  onRetryOriginal: () => void;
  onDimensionsLoaded: (rowId: string, width: number, height: number) => void;
}

export function FullResolutionModal({
  match,
  onClose,
  onRetryOriginal,
  onDimensionsLoaded,
}: FullResolutionModalProps) {
  const [viewMode, setViewMode] = useState<'fit' | 'actual'>('fit');
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [lightBackdrop, setLightBackdrop] = useState<boolean>(false);
  const [decodedSize, setDecodedSize] = useState<{ w: number; h: number } | null>(null);
  const [usedFallbackUrl, setUsedFallbackUrl] = useState<boolean>(false);
  const [imgLoadFailed, setImgLoadFailed] = useState<boolean>(false);

  useEffect(() => {
    if (!match) return;
    setViewMode('fit');
    setZoomScale(1);
    setUsedFallbackUrl(false);
    setImgLoadFailed(false);
    setDecodedSize(
      match.naturalWidth && match.naturalHeight
        ? { w: match.naturalWidth, h: match.naturalHeight }
        : null,
    );

    // Lock background body scroll while full-image viewer is open on phones
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [match?.rowId, match?.originalImageUrl, onClose]);

  if (!match || !match.file) {
    return null;
  }

  const displayWidth = decodedSize?.w ?? match.file.imageMediaMetadata?.width;
  const displayHeight = decodedSize?.h ?? match.file.imageMediaMetadata?.height;
  const displayBytes = match.originalByteSize ?? match.file.size;
  const isBlobUrl = Boolean(match.originalImageUrl?.startsWith('blob:'));
  const activeImageUrl =
    usedFallbackUrl && !isBlobUrl
      ? getPublicDriveFullResFallbackUrl(match.file.id)
      : match.originalImageUrl;

  const handleDownloadOriginal = () => {
    if (!activeImageUrl || !match.file) return;
    const anchor = document.createElement('a');
    anchor.href = activeImageUrl;
    anchor.download = match.file.name;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleZoomIn = () => {
    setViewMode('actual');
    setZoomScale((prev) => Math.min(3, Number((prev + 0.25).toFixed(2))));
  };

  const handleZoomOut = () => {
    setViewMode('actual');
    setZoomScale((prev) => Math.max(0.25, Number((prev - 0.25).toFixed(2))));
  };

  const hasOriginalImage = Boolean(activeImageUrl) && !imgLoadFailed;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Original full-resolution image for SKU ${match.sku}`}
      className="fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-950"
    >
      {/* Fixed single-row top header: SKU on left, prominent 44px Close (X) button ALWAYS visible on right */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-950 px-4 py-3 text-slate-100">
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-sm font-semibold tracking-tight text-white">
            {match.sku}
          </div>
          <div className="mt-0.5 flex items-center gap-x-2 truncate text-xs text-slate-400">
            <span className="truncate">{match.file.name}</span>
            {displayWidth && displayHeight && (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 font-mono tabular-nums text-slate-200">
                  {displayWidth}×{displayHeight}
                </span>
              </>
            )}
            {displayBytes && (
              <>
                <span className="hidden sm:inline" aria-hidden="true">
                  ·
                </span>
                <span className="hidden sm:inline shrink-0 font-mono tabular-nums">
                  {formatByteSize(displayBytes)}
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close full-resolution preview"
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3.5 text-sm font-medium text-white transition-colors hover:bg-slate-700 active:bg-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 whitespace-nowrap cursor-pointer"
        >
          <X className="h-5 w-5" aria-hidden="true" />
          <span>Close</span>
        </button>
      </div>

      {/* Center full-resolution image viewport */}
      <div
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            onClose();
          }
        }}
        className={`flex-1 min-h-0 overflow-auto p-3 sm:p-6 transition-colors ${
          lightBackdrop ? 'bg-slate-100' : 'bg-slate-950'
        }`}
      >
        {match.isLoadingOriginal ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-center">
            <Loader2
              className={`h-7 w-7 animate-spin ${lightBackdrop ? 'text-blue-700' : 'text-blue-400'}`}
              aria-hidden="true"
            />
            <div className={lightBackdrop ? 'text-slate-900' : 'text-slate-100'}>
              <p className="text-sm font-medium">Loading original full-resolution image…</p>
              <p
                className={`mt-1 font-mono text-xs ${
                  lightBackdrop ? 'text-slate-600' : 'text-slate-400'
                }`}
              >
                {match.file.name}
                {displayBytes ? ` · ${formatByteSize(displayBytes)}` : ''}
              </p>
            </div>
          </div>
        ) : match.originalLoadError || imgLoadFailed ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 px-4 text-center">
            <AlertCircle className="h-7 w-7 text-red-500" aria-hidden="true" />
            <p className={`max-w-md text-sm ${lightBackdrop ? 'text-slate-800' : 'text-slate-200'}`}>
              {match.originalLoadError ||
                'Could not load the image in the browser. Ensure your Google Drive folder sharing is set to "Anyone with the link can view".'}
            </p>
            <button
              type="button"
              onClick={() => {
                setImgLoadFailed(false);
                setUsedFallbackUrl(false);
                onRetryOriginal();
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-xs font-medium text-white hover:bg-blue-800 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : activeImageUrl ? (
          <div
            className={`flex min-h-full min-w-full ${
              viewMode === 'actual' ? 'items-start justify-start' : 'h-full items-center justify-center'
            }`}
          >
            <img
              src={activeImageUrl}
              alt={`Original product image for SKU ${match.sku} (${match.file.name})`}
              referrerPolicy="no-referrer"
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth && img.naturalHeight) {
                  setDecodedSize({ w: img.naturalWidth, h: img.naturalHeight });
                  onDimensionsLoaded(match.rowId, img.naturalWidth, img.naturalHeight);
                }
              }}
              onError={() => {
                if (!isBlobUrl && !usedFallbackUrl) {
                  setUsedFallbackUrl(true);
                } else {
                  setImgLoadFailed(true);
                }
              }}
              style={
                viewMode === 'actual' && decodedSize
                  ? {
                      width: `${Math.round(decodedSize.w * zoomScale)}px`,
                      height: `${Math.round(decodedSize.h * zoomScale)}px`,
                      maxWidth: 'none',
                      maxHeight: 'none',
                    }
                  : undefined
              }
              className={
                viewMode === 'fit'
                  ? 'max-h-full max-w-full rounded object-contain shadow-2xl'
                  : 'mx-auto my-auto block rounded shadow-2xl'
              }
            />
          </div>
        ) : null}
      </div>

      {/* Bottom thumb-friendly zoom & view controls (keeps top Close button uncluttered on phones) */}
      <div className="flex shrink-0 items-center justify-center gap-2 overflow-x-auto border-t border-slate-800 bg-slate-950 px-3 py-2.5 text-slate-100">
        <div className="flex items-center rounded-md border border-slate-800 bg-slate-900 p-0.5 shrink-0">
          <button
            type="button"
            disabled={!hasOriginalImage}
            onClick={() => {
              setViewMode('fit');
              setZoomScale(1);
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
              viewMode === 'fit'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            Fit
          </button>
          <button
            type="button"
            disabled={!hasOriginalImage}
            onClick={() => {
              setViewMode('actual');
              setZoomScale(1);
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
              viewMode === 'actual' && zoomScale === 1
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            100%
          </button>
        </div>

        <button
          type="button"
          disabled={!hasOriginalImage}
          onClick={handleZoomOut}
          aria-label="Zoom out"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer disabled:opacity-40"
        >
          <ZoomOut className="h-4 w-4" aria-hidden="true" />
        </button>

        <span className="min-w-[3rem] shrink-0 text-center font-mono text-xs tabular-nums text-slate-300">
          {viewMode === 'fit' ? 'Fit' : `${Math.round(zoomScale * 100)}%`}
        </span>

        <button
          type="button"
          disabled={!hasOriginalImage}
          onClick={handleZoomIn}
          aria-label="Zoom in"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer disabled:opacity-40"
        >
          <ZoomIn className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setLightBackdrop((prev) => !prev)}
          aria-label={lightBackdrop ? 'Switch to dark backdrop' : 'Switch to light backdrop'}
          title={lightBackdrop ? 'Dark backdrop' : 'Light backdrop'}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer"
        >
          {lightBackdrop ? (
            <Moon className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Sun className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        {isBlobUrl && (
          <button
            type="button"
            disabled={!hasOriginalImage}
            onClick={handleDownloadOriginal}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 text-xs font-medium text-white transition-colors hover:bg-slate-700 whitespace-nowrap cursor-pointer disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download
          </button>
        )}
      </div>
    </div>
  );
}
