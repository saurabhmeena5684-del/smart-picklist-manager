import { useState } from 'react';
import {
  CalendarClock,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FolderClock,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  buildShareUrl,
  formatExactDateTime,
  formatTimeRemaining,
} from '../services/picklistStore';
import type { SavedPicklistSummary } from '../types/picklist';

interface PicklistHistoryPanelProps {
  history: SavedPicklistSummary[];
  activePicklistId: string | null;
  isLoading: boolean;
  deletingId: string | null;
  isClearingAll: boolean;
  onOpenPicklist: (item: SavedPicklistSummary) => void;
  onPreviewShared: (picklistId: string) => void;
  onDeletePicklist: (item: SavedPicklistSummary) => void;
  onClearAllHistory: () => void;
}

function formatCreatedAt(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function PicklistHistoryPanel({
  history,
  activePicklistId,
  isLoading,
  deletingId,
  isClearingAll,
  onOpenPicklist,
  onPreviewShared,
  onDeletePicklist,
  onClearAllHistory,
}: PicklistHistoryPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<SavedPicklistSummary | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const handleCopyLink = async (picklistId: string) => {
    const shareUrl = buildShareUrl(picklistId);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedId(picklistId);
      window.setTimeout(() => setCopiedId((prev) => (prev === picklistId ? null : prev)), 2200);
    } catch {
      // Fallback copy via temporary textarea
      const textarea = document.createElement('textarea');
      textarea.value = shareUrl;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedId(picklistId);
      window.setTimeout(() => setCopiedId((prev) => (prev === picklistId ? null : prev)), 2200);
    }
  };

  return (
    <section
      id="picklist-history"
      aria-label="Last picklist and 48-hour history"
      className="rounded-lg border border-slate-200 bg-white overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <FolderClock className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">
            Last Picklist &amp; 48-Hour History
          </h2>
          {history.length > 0 && (
            <>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-xs tabular-nums text-slate-600">
                {history.length} saved
              </span>
            </>
          )}
        </div>

        {history.length > 1 && (
          <button
            type="button"
            onClick={() => setConfirmClearAll(true)}
            disabled={isClearingAll}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 hover:text-red-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {isClearingAll ? 'Clearing…' : 'Remove All History'}
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 px-5 py-6 text-xs text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Loading your recent picklists…</span>
        </div>
      ) : history.length === 0 ? (
        <div className="px-5 py-6 text-xs text-slate-500">
          No saved picklists yet. Match SKU images on a picklist to automatically save it here for
          48 hours with a shareable phone link.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {history.map((item, idx) => {
            const isActive = item.id === activePicklistId;
            const isDeleting = deletingId === item.id;
            const isCopied = copiedId === item.id;

            return (
              <li
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition-colors ${
                  isActive ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate text-sm font-medium text-slate-900">
                      {item.fileName}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      <CalendarClock
                        className="h-3 w-3 text-blue-700 shrink-0"
                        aria-hidden="true"
                      />
                      {item.pdfCreatedAt || formatExactDateTime(item.createdAtMs)}
                    </span>
                    {idx === 0 && (
                      <span className="text-xs font-medium text-blue-700">· Last created</span>
                    )}
                    {isActive && (
                      <span className="text-xs font-medium text-emerald-700">· Open now</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span>Saved {formatCreatedAt(item.createdAtMs)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{item.totalRows} SKUs</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-emerald-700 font-medium">
                      {item.matchedCount} matched
                    </span>
                    {item.notFoundCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-red-700">
                          {item.notFoundCount} missing
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-slate-600">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatTimeRemaining(item.expiresAtMs)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onOpenPicklist(item)}
                      disabled={isDeleting}
                      className="inline-flex h-8 items-center rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-300 whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      Open
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCopyLink(item.id)}
                    disabled={isDeleting}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-200 bg-white px-3 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Link
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onPreviewShared(item.id)}
                    disabled={isDeleting}
                    aria-label={`Preview mobile view for ${item.fileName}`}
                    title="Preview mobile link"
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Preview
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmDeleteItem(item)}
                    disabled={isDeleting}
                    aria-label={`Delete ${item.fileName} from history`}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-red-700 hover:border-red-200 hover:bg-red-50 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {isDeleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Confirmation dialog for deleting a single picklist */}
      {confirmDeleteItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete picklist"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setConfirmDeleteItem(null);
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-slate-900">Remove picklist from history?</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                This will permanently remove{' '}
                <strong className="font-medium text-slate-900">{confirmDeleteItem.fileName}</strong>{' '}
                and immediately deactivate its 48-hour shared link on all phones.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmDeleteItem;
                  setConfirmDeleteItem(null);
                  onDeletePicklist(target);
                }}
                className="inline-flex h-9 items-center rounded-md bg-red-600 px-3.5 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                Delete Picklist
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation dialog for clearing all history */}
      {confirmClearAll && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm clear all history"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setConfirmClearAll(false);
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-slate-900">
                Remove all {history.length} picklists from history?
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Every saved picklist and all active 48-hour phone share links will be permanently
                deleted right away.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmClearAll(false);
                  onClearAllHistory();
                }}
                className="inline-flex h-9 items-center rounded-md bg-red-600 px-3.5 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                Remove All
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
