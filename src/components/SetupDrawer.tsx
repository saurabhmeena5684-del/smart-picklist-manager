import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Globe,
  LogOut,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { DEFAULT_DRIVE_FOLDER_URL, extractDriveFolderId } from '../services/driveMatcher';
import { GOOGLE_AUTH_AUDIENCE_URL } from '../services/googleAuth';
import { getSupplierCatalogStats } from '../services/supplierCatalog';
import type { SupplierCatalog } from '../types/picklist';

interface SetupDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  folderUrl: string;
  onSaveFolderUrl: (newUrl: string) => void;
  publicAppUrl: string;
  onSavePublicAppUrl: (newUrl: string) => void;
  onRefreshFolderCache: () => Promise<void> | void;
  isRefreshingFolder?: boolean;
  indexedImageCount: number | null;
  supplierCatalog: SupplierCatalog | null;
  onUploadSupplierCsv: (file: File) => Promise<void>;
  onClearSupplierCatalog: () => Promise<void> | void;
  user: User | null;
  isAuthenticated: boolean;
  isLoggingIn: boolean;
  authError: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function SetupDrawer({
  isOpen,
  onClose,
  folderUrl,
  onSaveFolderUrl,
  publicAppUrl,
  onSavePublicAppUrl,
  onRefreshFolderCache,
  isRefreshingFolder = false,
  indexedImageCount,
  supplierCatalog,
  onUploadSupplierCsv,
  onClearSupplierCatalog,
  user,
  isAuthenticated,
  isLoggingIn,
  authError,
  onSignIn,
  onSignOut,
}: SetupDrawerProps) {
  const [draftUrl, setDraftUrl] = useState(folderUrl);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [draftPublicUrl, setDraftPublicUrl] = useState(publicAppUrl);
  const [savedPublicFeedback, setSavedPublicFeedback] = useState(false);
  const [refreshedFeedback, setRefreshedFeedback] = useState(false);
  const [isUploadingCsv, setIsUploadingCsv] = useState(false);
  const [csvFeedback, setCsvFeedback] = useState<string | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftUrl(folderUrl);
      setDraftPublicUrl(publicAppUrl);
      setSavedFeedback(false);
      setSavedPublicFeedback(false);
      setRefreshedFeedback(false);
    }
  }, [isOpen, folderUrl, publicAppUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const parsedFolderId = extractDriveFolderId(draftUrl);
  const hasUnsavedChanges = draftUrl.trim() !== folderUrl.trim();

  const trimmedPublic = draftPublicUrl.trim();
  const isPublicUrlValid =
    trimmedPublic === '' ||
    (() => {
      try {
        const parsed = new URL(trimmedPublic);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    })();
  const hasUnsavedPublicUrl = trimmedPublic !== publicAppUrl.trim();

  const handleSave = () => {
    if (!parsedFolderId) return;
    onSaveFolderUrl(draftUrl.trim());
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 2200);
  };

  const handleResetDefault = () => {
    setDraftUrl(DEFAULT_DRIVE_FOLDER_URL);
    onSaveFolderUrl(DEFAULT_DRIVE_FOLDER_URL);
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 2200);
  };

  const handleSavePublicUrl = () => {
    if (!isPublicUrlValid) return;
    onSavePublicAppUrl(trimmedPublic);
    setSavedPublicFeedback(true);
    window.setTimeout(() => setSavedPublicFeedback(false), 2200);
  };

  const handleRefreshCache = async () => {
    await onRefreshFolderCache();
    setRefreshedFeedback(true);
    window.setTimeout(() => setRefreshedFeedback(false), 2400);
  };

  const handleSupplierCsvChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setCsvError('Please upload a CSV file (supplier.csv).');
      setCsvFeedback(null);
      return;
    }

    setIsUploadingCsv(true);
    setCsvError(null);
    setCsvFeedback(null);
    try {
      await onUploadSupplierCsv(file);
      setCsvFeedback('Saved permanently');
      window.setTimeout(() => setCsvFeedback(null), 3000);
    } catch (err: unknown) {
      setCsvError(err instanceof Error ? err.message : 'Unable to read supplier.csv file.');
    } finally {
      setIsUploadingCsv(false);
    }
  };

  const supplierStats = getSupplierCatalogStats(supplierCatalog);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Setup"
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-xl">
        {/* Drawer header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Setup</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              One-time Google Drive and public share link settings
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup panel"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Drawer body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-8">
          {/* Section 1: Google Drive Image Folder */}
          <section className="space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">Google Drive Image Folder</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Paste the Google Drive folder link where your SKU-named product images are stored.
                Keep folder sharing set to &ldquo;Anyone with the link can view&rdquo; so phones
                can load images directly in any browser.
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="setup-drive-folder-url"
                className="block text-xs font-medium text-slate-700"
              >
                Folder link or ID
              </label>
              <div className="relative">
                <FolderOpen
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="setup-drive-folder-url"
                  type="text"
                  value={draftUrl}
                  onChange={(event) => {
                    setDraftUrl(event.target.value);
                    setSavedFeedback(false);
                  }}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="h-10 w-full rounded-md border border-slate-200 bg-white pl-9 pr-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              <div className="text-xs text-slate-500">
                {parsedFolderId ? (
                  <>
                    Detected Folder ID:{' '}
                    <span className="font-mono text-slate-700">{parsedFolderId}</span>
                  </>
                ) : (
                  <span className="text-red-700">
                    Enter a valid Google Drive folder URL or folder ID.
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={!parsedFolderId || !hasUnsavedChanges}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-700 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Save Folder
                </button>
                {draftUrl.trim() !== DEFAULT_DRIVE_FOLDER_URL && (
                  <button
                    type="button"
                    onClick={handleResetDefault}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset default
                  </button>
                )}
              </div>

              {savedFeedback && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Saved
                </span>
              )}
            </div>

            {parsedFolderId && (indexedImageCount !== null || isAuthenticated) && (
              <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
                <span className="font-mono tabular-nums">
                  {indexedImageCount !== null
                    ? `${indexedImageCount} Drive images ready`
                    : 'Folder ready to scan'}
                </span>
                {isAuthenticated && (
                  <button
                    type="button"
                    onClick={() => void handleRefreshCache()}
                    disabled={isRefreshingFolder}
                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isRefreshingFolder ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {isRefreshingFolder
                      ? 'Syncing…'
                      : refreshedFeedback
                        ? 'Folder synced'
                        : 'Refresh folder'}
                  </button>
                )}
              </div>
            )}
          </section>

          <hr className="border-slate-200" />

          {/* Section 2: Supplier Data CSV (Columns A to D: Sku Code, Category, supplier, Brand) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Supplier Data (supplier.csv)</h3>
              {supplierCatalog && (
                <span className="text-xs font-medium text-emerald-700">Saved</span>
              )}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Upload your <span className="font-mono text-slate-800">supplier.csv</span> file to
              map every SKU to its Category, Supplier, and Brand for bulk image downloads. Only
              Columns A to D are read (
              <span className="font-mono text-slate-800">
                Sku Code, Category, supplier, Brand
              </span>
              ) and data stays saved across page refreshes.
            </p>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => void handleSupplierCsvChange(event)}
              className="hidden"
            />

            {supplierCatalog ? (
              <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <FileSpreadsheet className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                      <span className="truncate">{supplierCatalog.fileName}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {supplierCatalog.totalRows} SKUs
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {supplierStats.categoriesCount} categories
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {supplierStats.suppliersCount} suppliers
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Saved locally — stays active across refreshes until you replace or remove it.
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    disabled={isUploadingCsv}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    {isUploadingCsv ? 'Reading CSV…' : 'Replace supplier.csv'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onClearSupplierCatalog()}
                    disabled={isUploadingCsv}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-red-700 hover:border-red-200 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                  {csvFeedback && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      {csvFeedback}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => csvInputRef.current?.click()}
                  disabled={isUploadingCsv}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-700 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {isUploadingCsv ? 'Reading CSV…' : 'Upload supplier.csv'}
                </button>
                {csvFeedback && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {csvFeedback}
                  </span>
                )}
              </div>
            )}

            {csvError && (
              <div className="flex items-start gap-2 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{csvError}</span>
              </div>
            )}
          </section>

          <hr className="border-slate-200" />

          {/* Section 3: Public Website URL for Phone Share Links */}
          <section className="space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">
                Public Website URL (For Phone Links)
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Phone share links automatically use your live public website (default:{' '}
                <span className="font-mono text-slate-700">smart-picklist-manager.vercel.app</span>
                ). Only fill this in if you move to a different custom domain.
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="setup-public-app-url"
                className="block text-xs font-medium text-slate-700"
              >
                Custom public domain (optional)
              </label>
              <div className="relative">
                <Globe
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="setup-public-app-url"
                  type="url"
                  value={draftPublicUrl}
                  onChange={(event) => {
                    setDraftPublicUrl(event.target.value);
                    setSavedPublicFeedback(false);
                  }}
                  placeholder="https://smart-picklist-manager.vercel.app"
                  className="h-10 w-full rounded-md border border-slate-200 bg-white pl-9 pr-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>
              {!isPublicUrlValid && (
                <p className="text-xs text-red-700">
                  Enter a full URL starting with https://
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleSavePublicUrl}
                disabled={!isPublicUrlValid || !hasUnsavedPublicUrl}
                className="inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                Save Public URL
              </button>

              {savedPublicFeedback && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Saved
                </span>
              )}
            </div>
          </section>

          <hr className="border-slate-200" />

          {/* Section 3: Google Drive Connection */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Google Drive Account</h3>
              <span
                className={`text-xs font-medium ${
                  isAuthenticated ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {isAuthenticated ? 'Connected' : 'Not signed in'}
              </span>
            </div>

            {isAuthenticated ? (
              <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-4">
                <div className="space-y-0.5">
                  <div className="text-xs text-slate-500">Signed in account</div>
                  <div className="truncate text-sm font-medium text-slate-900">
                    {user?.email || user?.displayName}
                  </div>
                  <div className="text-xs text-slate-500">
                    Stays connected across refreshes until you sign out here.
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign out
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Sign in with Google to grant read-only permission to search your folder and load
                  original full-resolution SKU images.
                </p>
                <GoogleSignInButton
                  onClick={onSignIn}
                  disabled={isLoggingIn}
                  label={isLoggingIn ? 'Signing in…' : 'Sign in with Google'}
                />
              </div>
            )}

            {authError && (
              <div className="flex items-start gap-2 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{authError}</span>
              </div>
            )}

            <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5 text-xs text-slate-600">
              <div className="font-semibold text-slate-800">Multi-account Google Sign-In</div>
              <p className="leading-relaxed">
                If another Gmail account sees &ldquo;Error 403: access_denied / Google verification
                process&rdquo;, open Google Cloud Console Audience settings and click{' '}
                <strong className="font-medium text-slate-900">Publish App</strong> (or add that
                email under <strong className="font-medium text-slate-900">Test users</strong>).
              </p>
              <a
                href={GOOGLE_AUTH_AUDIENCE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 pt-0.5 font-medium text-blue-700 hover:underline"
              >
                Open Google Cloud Audience settings
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          </section>
        </div>

        {/* Drawer footer */}
        <div className="border-t border-slate-200 px-6 py-3.5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
