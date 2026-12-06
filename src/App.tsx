import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  ImageOff,
  Link2,
  Loader2,
  Settings,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { PicklistTable } from './components/PicklistTable';
import { FullResolutionModal } from './components/FullResolutionModal';
import { SetupDrawer } from './components/SetupDrawer';
import { PicklistHistoryPanel } from './components/PicklistHistoryPanel';
import { SharedPicklistView } from './components/SharedPicklistView';
import { BulkDownloadModal } from './components/BulkDownloadModal';
import {
  clearAccessToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './services/googleAuth';
import { parseUnicommercePicklistPdf } from './services/pdfParser';
import {
  clearDriveFolderCache,
  DEFAULT_DRIVE_FOLDER_URL,
  downloadOriginalImageBlob,
  DriveAuthError,
  extractDriveFolderId,
  getCachedDriveFolderCount,
  getDriveFolderIndex,
  getPublicDriveFullResUrl,
  getPublicDriveThumbnailFallbackUrl,
  getPublicDriveThumbnailUrl,
  loadCloudDriveFolderIndex,
  lookupExactSkuInIndex,
} from './services/driveMatcher';
import {
  buildShareUrl,
  clearLocalWorkspaceSnapshot,
  createSharedPicklist,
  deleteSharedPicklist,
  formatTimeRemaining,
  getSavedPublicAppUrl,
  listOwnerActivePicklists,
  loadLocalWorkspaceSnapshot,
  loadSharedPicklistById,
  saveLocalWorkspaceSnapshot,
  savePublicAppUrl,
  updateSharedPicklistMatches,
} from './services/picklistStore';
import {
  clearSupplierCatalog,
  loadSupplierCatalogAsync,
  loadSupplierCatalogSync,
  parseSupplierCsvText,
  saveSupplierCatalog,
} from './services/supplierCatalog';
import type {
  ParsedPicklist,
  PicklistRow,
  SavedPicklistSummary,
  SelectionMode,
  SkuMatchResult,
  SupplierCatalog,
} from './types/picklist';

const DRIVE_FOLDER_STORAGE_KEY = 'picklist_drive_folder_url';

function loadSavedFolderUrl(): string {
  try {
    const saved = window.localStorage.getItem(DRIVE_FOLDER_STORAGE_KEY);
    if (saved && extractDriveFolderId(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_DRIVE_FOLDER_URL;
}

function getShareIdFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('share')?.trim();
    return id ? id : null;
  } catch {
    return null;
  }
}

export default function App() {
  // Check if opened via a 48-hour shared phone link (?share=<id>)
  const [sharedRouteId, setSharedRouteId] = useState<string | null>(getShareIdFromUrl);

  // Firebase Auth user (persists across refreshes until explicit sign-out in Setup)
  const [user, setUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Google Drive folder, public share URL, and persistent supplier.csv catalog
  const [folderInput, setFolderInput] = useState<string>(loadSavedFolderUrl);
  const [publicAppUrl, setPublicAppUrl] = useState<string>(getSavedPublicAppUrl);
  const [isSetupOpen, setIsSetupOpen] = useState(false);
  const [isDownloadsOpen, setIsDownloadsOpen] = useState(false);
  const [isRefreshingFolder, setIsRefreshingFolder] = useState(false);
  const folderId = extractDriveFolderId(folderInput);
  const [indexedImageCount, setIndexedImageCount] = useState<number | null>(() =>
    getCachedDriveFolderCount(extractDriveFolderId(loadSavedFolderUrl())),
  );
  const [supplierCatalog, setSupplierCatalog] = useState<SupplierCatalog | null>(() =>
    loadSupplierCatalogSync(),
  );

  // Picklist PDF + active saved snapshot (restored only for saved 48h picklists)
  const initialLocal = useMemo(() => loadLocalWorkspaceSnapshot(), []);
  const [picklist, setPicklist] = useState<ParsedPicklist | null>(
    () => initialLocal?.picklist ?? null,
  );
  const [activeSavedPicklist, setActiveSavedPicklist] = useState<SavedPicklistSummary | null>(
    () => initialLocal?.savedPicklist ?? null,
  );
  const [isParsingPdf, setIsParsingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Selection & matching state
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('manual');
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() =>
    initialLocal?.picklist.rows[0] ? new Set([initialLocal.picklist.rows[0].rowId]) : new Set(),
  );
  const [matchResults, setMatchResults] = useState<Record<string, SkuMatchResult>>(
    () => initialLocal?.matchResults ?? {},
  );
  const [isMatching, setIsMatching] = useState(false);
  const [matchErrorBanner, setMatchErrorBanner] = useState<string | null>(null);
  const [activeModalRowId, setActiveModalRowId] = useState<string | null>(null);

  // 48-Hour History & Share Link state
  const [history, setHistory] = useState<SavedPicklistSummary[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isSavingShareLink, setIsSavingShareLink] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [copiedActiveLink, setCopiedActiveLink] = useState(false);
  const [deletingHistoryId, setDeletingHistoryId] = useState<string | null>(null);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [confirmRemoveActive, setConfirmRemoveActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const originalBlobCacheRef = useRef<Map<string, { blobUrl: string; byteSize: number }>>(
    new Map(),
  );
  const restoredFromFirestoreRef = useRef(false);
  const hasFreshUploadRef = useRef(false);

  const revokeAllOriginalBlobs = useCallback(() => {
    for (const entry of originalBlobCacheRef.current.values()) {
      URL.revokeObjectURL(entry.blobUrl);
    }
    originalBlobCacheRef.current.clear();
  }, []);

  const clearCurrentPicklist = useCallback(() => {
    revokeAllOriginalBlobs();
    clearLocalWorkspaceSnapshot();
    hasFreshUploadRef.current = false;
    setPicklist(null);
    setActiveSavedPicklist(null);
    setMatchResults({});
    setSelectedRowIds(new Set());
    setActiveModalRowId(null);
    setPdfError(null);
    setMatchErrorBanner(null);
    setShareError(null);
  }, [revokeAllOriginalBlobs]);

  // Listen to browser back/forward navigation for ?share= links
  useEffect(() => {
    const handlePopState = () => {
      setSharedRouteId(getShareIdFromUrl());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Listen to Firebase Auth state (persists user across refresh while keeping Drive token in memory)
  useEffect(() => {
    const unsubscribe = initAuth((authedUser, driveToken) => {
      setUser(authedUser);
      setAccessToken(driveToken);
      setIsAuthReady(true);
      if (authedUser) {
        setAuthError(null);
      }
    });
    return () => {
      unsubscribe();
      revokeAllOriginalBlobs();
    };
  }, [revokeAllOriginalBlobs]);

  // Persist current workspace snapshot locally ONLY when it belongs to a saved 48h picklist
  useEffect(() => {
    if (!picklist || !activeSavedPicklist) return;
    saveLocalWorkspaceSnapshot({
      savedPicklist: activeSavedPicklist,
      picklist,
      matchResults,
    });
  }, [picklist, matchResults, activeSavedPicklist]);

  // Load 48-hour picklist history from Firestore whenever the owner signs in / refreshes
  useEffect(() => {
    if (!user || sharedRouteId) {
      if (!user) {
        setHistory([]);
      }
      return;
    }

    let cancelled = false;
    setIsLoadingHistory(true);

    listOwnerActivePicklists(user.uid)
      .then(async (activeList) => {
        if (cancelled) return;
        setHistory(activeList);

        // If all picklists in history were deleted/expired, never keep stale SKUs on screen
        if (activeList.length === 0) {
          clearLocalWorkspaceSnapshot();
          if (!hasFreshUploadRef.current) {
            clearCurrentPicklist();
          }
          return;
        }

        // If the locally cached saved picklist was deleted or expired, sync cleanly
        if (activeSavedPicklist) {
          const stillExists = activeList.find((item) => item.id === activeSavedPicklist.id);
          if (!stillExists) {
            if (!hasFreshUploadRef.current) {
              clearCurrentPicklist();
            } else {
              clearLocalWorkspaceSnapshot(activeSavedPicklist.id);
              setActiveSavedPicklist(null);
            }
          } else {
            setActiveSavedPicklist(stillExists);
          }
        }

        // If workspace has no picklist open yet (e.g. fresh browser/device), auto-restore the last created picklist
        if (
          !picklist &&
          !hasFreshUploadRef.current &&
          !restoredFromFirestoreRef.current &&
          activeList.length > 0
        ) {
          restoredFromFirestoreRef.current = true;
          const latest = activeList[0];
          const loaded = await loadSharedPicklistById(latest.id);
          if (!cancelled && loaded) {
            setPicklist({
              fileName: loaded.summary.fileName,
              pdfCreatedAt: loaded.summary.pdfCreatedAt,
              pageCount: loaded.summary.pageCount,
              rows: loaded.rows,
            });
            setMatchResults(loaded.matchResults);
            setActiveSavedPicklist(loaded.summary);
            setSelectionMode('manual');
            setSelectedRowIds(loaded.rows[0] ? new Set([loaded.rows[0].rowId]) : new Set());
          }
        }
      })
      .catch((err) => {
        console.error('Failed to load picklist history:', err);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, sharedRouteId]);

  // Hydrate cloud-synced Drive folder catalog silently so any device/account can match SKUs without OAuth
  useEffect(() => {
    if (!folderId || sharedRouteId) return;
    const localCount = getCachedDriveFolderCount(folderId);
    if (localCount !== null) {
      setIndexedImageCount(localCount);
      return;
    }
    let cancelled = false;
    void loadCloudDriveFolderIndex(folderId).then((cloudIndex) => {
      if (!cancelled && cloudIndex) {
        setIndexedImageCount(cloudIndex.totalImageCount);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [folderId, sharedRouteId]);

  // Hydrate persistent supplier.csv catalog from IndexedDB on mount (supports large CSVs across refreshes)
  useEffect(() => {
    let cancelled = false;
    void loadSupplierCatalogAsync().then((loaded) => {
      if (!cancelled && loaded) {
        setSupplierCatalog(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleUploadSupplierCsv = async (file: File) => {
    const text = await file.text();
    const parsed = parseSupplierCsvText(text, file.name);
    if (parsed.totalRows === 0) {
      throw new Error(
        'No valid SKU rows found in this CSV. Ensure Columns A to D contain Sku Code, Category, supplier, Brand.',
      );
    }
    await saveSupplierCatalog(parsed);
    setSupplierCatalog(parsed);
  };

  const handleClearSupplierCatalog = async () => {
    await clearSupplierCatalog();
    setSupplierCatalog(null);
  };

  const handleGoogleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setAccessToken(result.accessToken);
      setMatchErrorBanner(null);
      setShareError(null);

      // Warm, persist locally, and publish the non-sensitive Drive filename catalog to Firestore
      // so future refreshes AND other accounts/devices can match SKUs without repeated OAuth popups.
      if (folderId) {
        void getDriveFolderIndex(folderId, result.accessToken, true, result.user.uid)
          .then((idx) => setIndexedImageCount(idx.totalImageCount))
          .catch(() => {});
      }

      return result;
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.';
      setAuthError(message);
      return null;
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setAuthError(null);
    clearDriveFolderCache();
    setIndexedImageCount(null);
    setHistory([]);
    restoredFromFirestoreRef.current = false;
    clearCurrentPicklist();
  };

  const handleSaveFolderUrl = (newUrl: string) => {
    setFolderInput(newUrl);
    clearDriveFolderCache();
    setIndexedImageCount(null);
    try {
      window.localStorage.setItem(DRIVE_FOLDER_STORAGE_KEY, newUrl);
    } catch {
      // Ignore storage access errors
    }
  };

  const handleSavePublicAppUrl = (newUrl: string) => {
    setPublicAppUrl(newUrl);
    savePublicAppUrl(newUrl);
  };

  const handleRefreshFolderCache = async () => {
    clearDriveFolderCache();
    setIndexedImageCount(null);
    if (!folderId) return;

    setIsRefreshingFolder(true);
    try {
      let currentUser = user;
      let token = accessToken ?? getAccessToken();
      if (!token || !currentUser) {
        const signedIn = await handleGoogleSignIn();
        if (!signedIn) return;
        currentUser = signedIn.user;
        token = signedIn.accessToken;
      }
      const freshIndex = await getDriveFolderIndex(folderId, token, true, currentUser.uid);
      setIndexedImageCount(freshIndex.totalImageCount);
    } catch (err: unknown) {
      if (err instanceof DriveAuthError) {
        clearAccessToken();
        setAccessToken(null);
        const signedIn = await handleGoogleSignIn();
        if (signedIn) {
          const freshIndex = await getDriveFolderIndex(
            folderId,
            signedIn.accessToken,
            true,
            signedIn.user.uid,
          );
          setIndexedImageCount(freshIndex.totalImageCount);
        }
      } else {
        setAuthError(
          err instanceof Error ? err.message : 'Unable to refresh Google Drive folder index.',
        );
      }
    } finally {
      setIsRefreshingFolder(false);
    }
  };

  const loadPicklistFromSource = async (source: File | ArrayBuffer, fileName?: string) => {
    setIsParsingPdf(true);
    setPdfError(null);
    setMatchErrorBanner(null);
    setShareError(null);
    revokeAllOriginalBlobs();
    setMatchResults({});
    setActiveSavedPicklist(null);
    setActiveModalRowId(null);

    try {
      const parsed = await parseUnicommercePicklistPdf(source, fileName);
      if (parsed.rows.length === 0) {
        hasFreshUploadRef.current = false;
        setPicklist(null);
        setSelectedRowIds(new Set());
        setPdfError(
          'No SKU rows could be read from this PDF. Please upload a text-based Unicommerce picklist PDF.',
        );
        return;
      }
      hasFreshUploadRef.current = true;
      setPicklist(parsed);
      setSelectionMode('manual');
      setSelectedRowIds(new Set([parsed.rows[0].rowId]));
    } catch (err: unknown) {
      hasFreshUploadRef.current = false;
      setPicklist(null);
      setSelectedRowIds(new Set());
      setPdfError(err instanceof Error ? err.message : 'Unable to parse the uploaded PDF file.');
    } finally {
      setIsParsingPdf(false);
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setPdfError('Please select a PDF file (.pdf).');
      return;
    }
    void loadPicklistFromSource(file);
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDraggingFile(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setPdfError('Please drop a valid Unicommerce picklist PDF (.pdf).');
      return;
    }
    void loadPicklistFromSource(file);
  };

  // Selection mode handlers
  const handleSelectModeManual = () => {
    setSelectionMode('manual');
    if (picklist && selectedRowIds.size === picklist.rows.length) {
      setSelectedRowIds(new Set());
    }
  };

  const handleSelectAll = () => {
    if (!picklist) return;
    setSelectionMode('all');
    setSelectedRowIds(new Set(picklist.rows.map((row) => row.rowId)));
  };

  const handleClearSelection = () => {
    setSelectionMode('manual');
    setSelectedRowIds(new Set());
  };

  const handleToggleRow = (rowId: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) {
        next.delete(rowId);
      } else {
        next.add(rowId);
      }
      if (picklist && next.size === picklist.rows.length) {
        setSelectionMode('all');
      } else {
        setSelectionMode('manual');
      }
      return next;
    });
  };

  const handleToggleVisibleRows = (visibleRowIds: string[], selectAllVisible: boolean) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      for (const id of visibleRowIds) {
        if (selectAllVisible) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      if (picklist && next.size === picklist.rows.length) {
        setSelectionMode('all');
      } else {
        setSelectionMode('manual');
      }
      return next;
    });
  };

  const fetchOriginalForRow = useCallback(
    async (rowId: string, fileId: string, providedToken?: string) => {
      const cached = originalBlobCacheRef.current.get(fileId);
      if (cached) {
        setMatchResults((prev) => {
          const existing = prev[rowId];
          if (!existing) return prev;
          return {
            ...prev,
            [rowId]: {
              ...existing,
              originalImageUrl: cached.blobUrl,
              originalByteSize: cached.byteSize,
              isLoadingOriginal: false,
              originalLoadError: undefined,
            },
          };
        });
        return;
      }

      const token = providedToken ?? accessToken ?? getAccessToken();

      // If no active Drive OAuth token in memory (e.g., right after page refresh), use public =s0 full-resolution URL
      if (!token) {
        setMatchResults((prev) => {
          const existing = prev[rowId];
          if (!existing) return prev;
          return {
            ...prev,
            [rowId]: {
              ...existing,
              originalImageUrl: getPublicDriveFullResUrl(fileId),
              isLoadingOriginal: false,
              originalLoadError: undefined,
            },
          };
        });
        return;
      }

      setMatchResults((prev) => {
        const existing = prev[rowId];
        if (!existing) return prev;
        return {
          ...prev,
          [rowId]: {
            ...existing,
            isLoadingOriginal: true,
            originalLoadError: undefined,
          },
        };
      });

      try {
        const { blobUrl, byteSize } = await downloadOriginalImageBlob(fileId, token);
        originalBlobCacheRef.current.set(fileId, { blobUrl, byteSize });

        setMatchResults((prev) => {
          const existing = prev[rowId];
          if (!existing) return prev;
          return {
            ...prev,
            [rowId]: {
              ...existing,
              originalImageUrl: blobUrl,
              originalByteSize: byteSize,
              isLoadingOriginal: false,
              originalLoadError: undefined,
            },
          };
        });
      } catch (err: unknown) {
        if (err instanceof DriveAuthError) {
          clearAccessToken();
          setAccessToken(null);
          // Fallback cleanly to public full-resolution URL
          setMatchResults((prev) => {
            const existing = prev[rowId];
            if (!existing) return prev;
            return {
              ...prev,
              [rowId]: {
                ...existing,
                originalImageUrl: getPublicDriveFullResUrl(fileId),
                isLoadingOriginal: false,
                originalLoadError: undefined,
              },
            };
          });
          return;
        }
        setMatchResults((prev) => {
          const existing = prev[rowId];
          if (!existing) return prev;
          return {
            ...prev,
            [rowId]: {
              ...existing,
              isLoadingOriginal: false,
              originalLoadError:
                err instanceof Error
                  ? err.message
                  : 'Unable to load the original full-resolution image.',
            },
          };
        });
      }
    },
    [accessToken],
  );

  const persistPicklistSnapshotToFirestore = async (
    currentPicklist: ParsedPicklist,
    updatedResults: Record<string, SkuMatchResult>,
    ownerUid: string,
    activeFolderId: string,
    existingSaved: SavedPicklistSummary | null,
  ): Promise<SavedPicklistSummary | null> => {
    setIsSavingShareLink(true);
    setShareError(null);
    try {
      let savedSummary: SavedPicklistSummary;
      if (existingSaved && existingSaved.expiresAtMs > Date.now()) {
        savedSummary = await updateSharedPicklistMatches({
          summary: existingSaved,
          rows: currentPicklist.rows,
          matchResults: updatedResults,
        });
      } else {
        savedSummary = await createSharedPicklist({
          ownerId: ownerUid,
          picklist: currentPicklist,
          matchResults: updatedResults,
          folderId: activeFolderId,
        });
      }

      setActiveSavedPicklist(savedSummary);
      setHistory((prev) => {
        const filtered = prev.filter((item) => item.id !== savedSummary.id);
        return [savedSummary, ...filtered];
      });
      return savedSummary;
    } catch (err: unknown) {
      setShareError(
        err instanceof Error
          ? 'Could not save shareable picklist link. Please try again.'
          : 'Could not save shareable picklist link.',
      );
      return null;
    } finally {
      setIsSavingShareLink(false);
    }
  };

  const runSkuMatching = async (targetRows: PicklistRow[]) => {
    if (!picklist || targetRows.length === 0) return;

    if (!folderId) {
      setMatchErrorBanner(
        'No valid Google Drive folder configured. Open Setup in the top-right corner.',
      );
      setIsSetupOpen(true);
      return;
    }

    // Check memory -> localStorage -> Firestore Cloud folder catalog FIRST so any browser/account
    // can match SKUs immediately even without Google Drive OAuth sign-in.
    let currentUser = user;
    let token = accessToken ?? getAccessToken();

    setIsMatching(true);
    setMatchErrorBanner(null);

    setMatchResults((prev) => {
      const next = { ...prev };
      for (const row of targetRows) {
        next[row.rowId] = {
          rowId: row.rowId,
          sku: row.sku,
          status: 'searching',
        };
      }
      return next;
    });

    try {
      let folderIndex;
      try {
        folderIndex = await getDriveFolderIndex(folderId, token, false, currentUser?.uid);
      } catch (indexErr: unknown) {
        // Folder has never been indexed yet (or token expired while scanning live) -> sign in once
        if (indexErr instanceof DriveAuthError) {
          clearAccessToken();
          setAccessToken(null);
          const signedIn = await handleGoogleSignIn();
          if (!signedIn) {
            setMatchResults((prev) => {
              const next = { ...prev };
              for (const row of targetRows) {
                delete next[row.rowId];
              }
              return next;
            });
            return;
          }
          currentUser = signedIn.user;
          token = signedIn.accessToken;
          folderIndex = await getDriveFolderIndex(folderId, token, false, currentUser.uid);
        } else {
          throw indexErr;
        }
      }

      setIndexedImageCount(folderIndex.totalImageCount);

      const resolvedUpdates: Record<string, SkuMatchResult> = {};
      const rowsNeedingDirectOriginal: Array<{ rowId: string; fileId: string }> = [];

      for (const row of targetRows) {
        const exactFile = lookupExactSkuInIndex(row.sku, folderIndex);
        if (!exactFile) {
          resolvedUpdates[row.rowId] = {
            rowId: row.rowId,
            sku: row.sku,
            status: 'not_found',
          };
          continue;
        }

        const cachedOriginal = originalBlobCacheRef.current.get(exactFile.id);
        resolvedUpdates[row.rowId] = {
          rowId: row.rowId,
          sku: row.sku,
          status: 'matched',
          file: exactFile,
          thumbnailUrl: exactFile.thumbnailLink || getPublicDriveThumbnailUrl(exactFile.id),
          originalImageUrl: cachedOriginal?.blobUrl,
          originalByteSize: cachedOriginal?.byteSize,
          naturalWidth: exactFile.imageMediaMetadata?.width,
          naturalHeight: exactFile.imageMediaMetadata?.height,
        };

        if (token && !cachedOriginal && (targetRows.length === 1 || !exactFile.thumbnailLink)) {
          rowsNeedingDirectOriginal.push({ rowId: row.rowId, fileId: exactFile.id });
        }
      }

      const mergedResults = { ...matchResults, ...resolvedUpdates };
      setMatchResults(mergedResults);

      // Automatically save/update this picklist in Firestore (valid 48h) when signed in
      if (currentUser) {
        void persistPicklistSnapshotToFirestore(
          picklist,
          mergedResults,
          currentUser.uid,
          folderId,
          activeSavedPicklist,
        );
      }

      if (token) {
        for (const item of rowsNeedingDirectOriginal) {
          await fetchOriginalForRow(item.rowId, item.fileId, token);
        }
      }
    } catch (err: unknown) {
      if (err instanceof DriveAuthError) {
        clearAccessToken();
        setAccessToken(null);
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to search Google Drive. Check folder access permissions and try again.';
      setMatchErrorBanner(message);

      setMatchResults((prev) => {
        const next = { ...prev };
        for (const row of targetRows) {
          next[row.rowId] = {
            rowId: row.rowId,
            sku: row.sku,
            status: 'error',
            errorMessage: message,
            requiresReauth: err instanceof DriveAuthError,
          };
        }
        return next;
      });
    } finally {
      setIsMatching(false);
    }
  };

  const handleMatchSelected = () => {
    if (!picklist) return;
    const rowsToMatch = picklist.rows.filter((row) => selectedRowIds.has(row.rowId));
    void runSkuMatching(rowsToMatch);
  };

  const handleMatchSingleRow = (row: PicklistRow) => {
    setSelectedRowIds((prev) => new Set(prev).add(row.rowId));
    void runSkuMatching([row]);
  };

  const handleOpenFullImage = (rowId: string) => {
    const result = matchResults[rowId];
    if (!result || result.status !== 'matched' || !result.file) return;
    setActiveModalRowId(rowId);
    if (!result.originalImageUrl && !result.isLoadingOriginal) {
      void fetchOriginalForRow(rowId, result.file.id);
    }
  };

  const handleThumbnailFallback = (rowId: string) => {
    const result = matchResults[rowId];
    if (!result || result.status !== 'matched' || !result.file) return;
    const fallbackUrl = getPublicDriveThumbnailFallbackUrl(result.file.id);
    if (result.thumbnailUrl !== fallbackUrl) {
      setMatchResults((prev) => {
        const existing = prev[rowId];
        if (!existing || existing.status !== 'matched') return prev;
        return {
          ...prev,
          [rowId]: {
            ...existing,
            thumbnailUrl: fallbackUrl,
          },
        };
      });
      return;
    }
    if (!result.originalImageUrl && !result.isLoadingOriginal) {
      void fetchOriginalForRow(rowId, result.file.id);
    }
  };

  const handleImageDimensions = useCallback((rowId: string, width: number, height: number) => {
    setMatchResults((prev) => {
      const existing = prev[rowId];
      if (!existing || existing.status !== 'matched') return prev;
      if (existing.naturalWidth === width && existing.naturalHeight === height) return prev;
      return {
        ...prev,
        [rowId]: {
          ...existing,
          naturalWidth: width,
          naturalHeight: height,
        },
      };
    });
  }, []);

  const handleCopyActiveShareLink = async () => {
    let summary = activeSavedPicklist;
    if (!summary && picklist) {
      let currentUser = user;
      if (!currentUser) {
        const signedIn = await handleGoogleSignIn();
        if (!signedIn) return;
        currentUser = signedIn.user;
      }
      summary = await persistPicklistSnapshotToFirestore(
        picklist,
        matchResults,
        currentUser.uid,
        folderId || 'default_folder',
        null,
      );
    }
    if (!summary) return;

    const url = buildShareUrl(summary.id);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedActiveLink(true);
    window.setTimeout(() => setCopiedActiveLink(false), 2400);
  };

  const handleOpenHistoryPicklist = async (item: SavedPicklistSummary) => {
    setIsParsingPdf(true);
    setPdfError(null);
    setMatchErrorBanner(null);
    revokeAllOriginalBlobs();
    setActiveModalRowId(null);

    try {
      const loaded = await loadSharedPicklistById(item.id);
      if (!loaded) {
        setHistory((prev) => prev.filter((h) => h.id !== item.id));
        setPdfError('This picklist has expired or was removed.');
        return;
      }
      hasFreshUploadRef.current = false;
      setPicklist({
        fileName: loaded.summary.fileName,
        pdfCreatedAt: loaded.summary.pdfCreatedAt,
        pageCount: loaded.summary.pageCount,
        rows: loaded.rows,
      });
      setMatchResults(loaded.matchResults);
      setActiveSavedPicklist(loaded.summary);
      setSelectionMode('manual');
      setSelectedRowIds(loaded.rows[0] ? new Set([loaded.rows[0].rowId]) : new Set());
    } catch {
      setPdfError('Unable to load saved picklist from history.');
    } finally {
      setIsParsingPdf(false);
    }
  };

  const handleDeleteHistoryPicklist = async (item: SavedPicklistSummary) => {
    setDeletingHistoryId(item.id);
    try {
      await deleteSharedPicklist(item.id, item.chunkCount);
      const remaining = history.filter((h) => h.id !== item.id);
      setHistory(remaining);

      // Clear displayed SKUs whenever the deleted picklist was open OR all picklists are now deleted
      if (activeSavedPicklist?.id === item.id || remaining.length === 0) {
        clearCurrentPicklist();
      } else {
        clearLocalWorkspaceSnapshot(item.id);
      }
    } catch (err) {
      console.error('Failed to delete picklist:', err);
      setShareError('Unable to delete picklist. Please try again.');
    } finally {
      setDeletingHistoryId(null);
    }
  };

  const handleClearAllHistory = async () => {
    setIsClearingHistory(true);
    try {
      for (const item of history) {
        await deleteSharedPicklist(item.id, item.chunkCount);
      }
      setHistory([]);
      clearCurrentPicklist();
    } catch (err) {
      console.error('Failed to clear picklist history:', err);
      setShareError('Some history items could not be deleted. Please try again.');
    } finally {
      setIsClearingHistory(false);
    }
  };

  const handleOpenSharedPreview = (picklistId: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('share', picklistId);
    window.history.pushState({}, '', url.toString());
    setSharedRouteId(picklistId);
  };

  const handleExitSharedPreview = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('share');
    window.history.pushState({}, '', url.toString());
    setSharedRouteId(null);
  };

  const matchSummary = useMemo(() => {
    const values = Object.values(matchResults);
    let matched = 0;
    let notFound = 0;
    let errors = 0;
    for (const item of values) {
      if (item.status === 'matched') matched += 1;
      else if (item.status === 'not_found') notFound += 1;
      else if (item.status === 'error') errors += 1;
    }
    return { total: values.length, matched, notFound, errors };
  }, [matchResults]);

  const activeShareUrl = useMemo(
    () => (activeSavedPicklist ? buildShareUrl(activeSavedPicklist.id) : null),
    [activeSavedPicklist, publicAppUrl],
  );

  // If opened with ?share=<picklistId>, render the phone-friendly shared picklist view directly!
  if (sharedRouteId) {
    return (
      <SharedPicklistView
        shareId={sharedRouteId}
        onBackToWorkspace={handleExitSharedPreview}
      />
    );
  }

  const activeModalMatch =
    activeModalRowId && matchResults[activeModalRowId]?.status === 'matched'
      ? matchResults[activeModalRowId]
      : null;

  const isSignedIn = Boolean(user);
  const hasAnyMatches = matchSummary.matched > 0 || matchSummary.notFound > 0;

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Brand logo + single-line wordmark */}
          <a
            href="#workspace"
            className="inline-flex items-center gap-2.5 text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <img
              src="/logo.png"
              alt="Picklist SKU Matcher logo"
              className="h-8 w-8 shrink-0 object-contain"
            />
            <span>Picklist SKU Matcher</span>
          </a>

          {/* Zone 2: Clean single-line navigation links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a
              href="#workspace"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Upload PDF
            </a>
            <a
              href="#picklist-view"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Picklist Table
            </a>
            <a
              href="#picklist-history"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              History
            </a>
            <a
              href="#matching-rules"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Matching Rules
            </a>
          </nav>

          {/* Zone 3: Upper-right Setup settings control */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setIsSetupOpen(true)}
              aria-label="Open Setup settings"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="h-4 w-4 text-slate-600" aria-hidden="true" />
              Setup
            </button>
          </div>
        </div>
      </header>

      <main id="workspace" className="mx-auto max-w-[1280px] px-6 py-8 space-y-7">
        {/* Page heading */}
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
              Picklist Image Matcher
            </h1>
            <p className="max-w-3xl text-sm text-slate-600 leading-relaxed">
              Upload your Unicommerce picklist PDF, choose Manual Select or Select All beside the
              filter, match exact product images from Google Drive, and copy a 48-hour link openable
              on any phone.
            </p>
          </div>

          {isAuthReady && !isSignedIn && (
            <GoogleSignInButton
              onClick={() => void handleGoogleSignIn()}
              disabled={isLoggingIn}
              label={isLoggingIn ? 'Signing in…' : 'Sign in with Google'}
            />
          )}
        </section>

        {authError && !isSetupOpen && (
          <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50/60 px-4 py-2.5 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{authError}</span>
          </div>
        )}

        {/* Picklist PDF Upload */}
        <section
          aria-label="Upload Unicommerce picklist PDF"
          className="rounded-lg border border-slate-200 bg-slate-50/50 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900">Unicommerce Picklist PDF</h2>
          </div>

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`mt-4 flex flex-col items-center justify-center rounded-md border border-dashed px-4 py-6 text-center transition-colors cursor-pointer ${
              isDraggingFile
                ? 'border-blue-600 bg-blue-50/60'
                : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={handleFileChange}
              className="hidden"
            />
            {isParsingPdf ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin text-blue-700" aria-hidden="true" />
                <span className="text-sm font-medium text-slate-800">Reading picklist PDF…</span>
              </div>
            ) : (
              <>
                <Upload className="h-5 w-5 text-slate-500" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-slate-900">
                  Drop your Unicommerce picklist PDF here, or click to browse
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Reads S.No., SKU, Item Name, Brand, and Qty columns locally in your browser
                </p>
              </>
            )}
          </div>

          <div className="mt-3.5 min-h-[20px]">
            {pdfError ? (
              <div className="flex items-start gap-2 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{pdfError}</span>
              </div>
            ) : picklist ? (
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <FileText className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                  <span className="font-medium text-slate-900">{picklist.fileName}</span>
                  {picklist.pdfCreatedAt && (
                    <span
                      title="Exact picklist creation date and time from PDF metadata"
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-700 whitespace-nowrap"
                    >
                      <CalendarClock
                        className="h-3.5 w-3.5 text-blue-700 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-slate-500">Created:</span>
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {picklist.pdfCreatedAt}
                      </span>
                    </span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{picklist.rows.length} SKUs read</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {picklist.pageCount} {picklist.pageCount === 1 ? 'page' : 'pages'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {matchSummary.total > 0 && (
                    <>
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="font-mono tabular-nums">{matchSummary.matched}</span>{' '}
                        matched
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-red-700">
                        <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="font-mono tabular-nums">{matchSummary.notFound}</span> not
                        found
                      </span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={clearCurrentPicklist}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    Remove PDF
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">No picklist uploaded yet.</p>
            )}
          </div>
        </section>

        {/* Shareable Final Picklist Link Bar (appears once images are matched) */}
        {picklist && hasAnyMatches && (
          <section
            aria-label="Share final picklist link"
            className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Link2 className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Final Picklist Share Link (Open on Any Phone)
                  </h2>
                  {activeSavedPicklist && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatTimeRemaining(activeSavedPicklist.expiresAtMs)} (48h link)
                      </span>
                    </>
                  )}
                </div>

                {activeShareUrl ? (
                  <p className="truncate font-mono text-xs text-slate-600">{activeShareUrl}</p>
                ) : (
                  <p className="text-xs text-slate-500">
                    {isSavingShareLink
                      ? 'Generating 48-hour shareable link…'
                      : 'Click Copy Share Link to save and generate a 48-hour phone link.'}
                  </p>
                )}

                {shareError && (
                  <p className="text-xs text-red-700 flex items-center gap-1.5 pt-1">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {shareError}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyActiveShareLink()}
                  disabled={isSavingShareLink}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-700 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {isSavingShareLink ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Saving Link…
                    </>
                  ) : copiedActiveLink ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Link Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy Share Link
                    </>
                  )}
                </button>

                {activeSavedPicklist && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleOpenSharedPreview(activeSavedPicklist.id)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      Open Phone View
                    </button>

                    <button
                      type="button"
                      onClick={() => setConfirmRemoveActive(true)}
                      disabled={deletingHistoryId === activeSavedPicklist.id}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-red-700 hover:border-red-200 hover:bg-red-50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {matchErrorBanner && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50/60 px-4 py-3 text-xs text-red-700">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{matchErrorBanner}</span>
            </div>
            {!isSignedIn && (
              <GoogleSignInButton
                onClick={() => void handleGoogleSignIn()}
                disabled={isLoggingIn}
                label="Sign in with Google"
              />
            )}
          </div>
        )}

        {/* Uploaded Picklist Table or Clean Empty State */}
        <div id="picklist-view">
          {picklist ? (
            <PicklistTable
              fileName={picklist.fileName}
              pdfCreatedAt={picklist.pdfCreatedAt}
              rows={picklist.rows}
              pageCount={picklist.pageCount}
              selectedRowIds={selectedRowIds}
              selectionMode={selectionMode}
              matchResults={matchResults}
              matchedCount={matchSummary.matched}
              isMatching={isMatching}
              hasValidFolder={Boolean(folderId)}
              onSelectModeManual={handleSelectModeManual}
              onSelectAll={handleSelectAll}
              onClearSelection={handleClearSelection}
              onToggleRow={handleToggleRow}
              onToggleVisibleRows={handleToggleVisibleRows}
              onMatchSelected={handleMatchSelected}
              onMatchSingleRow={handleMatchSingleRow}
              onOpenDownloads={() => setIsDownloadsOpen(true)}
              onOpenFullImage={handleOpenFullImage}
              onThumbnailFallback={handleThumbnailFallback}
            />
          ) : (
            <section className="rounded-lg border border-slate-200 bg-slate-50/40 px-6 py-14 text-center">
              <FileText className="mx-auto h-7 w-7 text-slate-400" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold text-slate-900">
                Upload a Unicommerce picklist PDF to begin
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
                Once uploaded, select specific SKUs manually or choose Select All, then click Match
                Selected SKU to fetch exact images and get a 48-hour shareable phone link.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-blue-700 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Upload Picklist PDF
                </button>
              </div>
            </section>
          )}
        </div>

        {/* Last Picklist & 48-Hour History Panel */}
        <PicklistHistoryPanel
          history={history}
          activePicklistId={activeSavedPicklist?.id ?? null}
          isLoading={isLoadingHistory}
          deletingId={deletingHistoryId}
          isClearingAll={isClearingHistory}
          onOpenPicklist={(item) => void handleOpenHistoryPicklist(item)}
          onPreviewShared={handleOpenSharedPreview}
          onDeletePicklist={(item) => void handleDeleteHistoryPicklist(item)}
          onClearAllHistory={() => void handleClearAllHistory()}
        />

        {/* Active Matching Rules Reference */}
        <section
          id="matching-rules"
          aria-label="SKU matching rules"
          className="border-t border-slate-200 pt-6"
        >
          <h2 className="text-sm font-semibold text-slate-900">Active Matching Rules</h2>
          <dl className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="space-y-1">
              <dt className="font-semibold text-slate-800">Exact SKU Filename</dt>
              <dd className="text-slate-600 leading-relaxed">
                Matches only when the image filename equals the exact SKU code. Partial matches are
                rejected so another SKU&apos;s photo is never shown.
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-semibold text-slate-800">Extension &amp; Case Ignored</dt>
              <dd className="text-slate-600 leading-relaxed">
                Strips standard image extensions (.jpg, .png, .webp, etc.) and ignores
                uppercase/lowercase differences and surrounding spaces.
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-semibold text-slate-800">48-Hour Link &amp; History</dt>
              <dd className="text-slate-600 leading-relaxed">
                Saved picklists stay available across page refreshes and on shared phone links for
                48 hours, or until you manually delete them.
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-semibold text-slate-800">Original Full Resolution</dt>
              <dd className="text-slate-600 leading-relaxed">
                Clicking any thumbnail opens the original full-resolution product image without
                replacing it with a low-quality preview.
              </dd>
            </div>
          </dl>
        </section>
      </main>

      {/* Confirmation dialog for deleting active picklist from the Share Bar */}
      {confirmRemoveActive && activeSavedPicklist && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete active picklist"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setConfirmRemoveActive(false);
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-slate-900">Delete this picklist?</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                This will remove{' '}
                <strong className="font-medium text-slate-900">
                  {activeSavedPicklist.fileName}
                </strong>{' '}
                from your history and immediately disable its 48-hour shared phone link.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveActive(false)}
                className="inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = activeSavedPicklist;
                  setConfirmRemoveActive(false);
                  void handleDeleteHistoryPicklist(target);
                }}
                className="inline-flex h-9 items-center rounded-md bg-red-600 px-3.5 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
              >
                Delete Picklist
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Setup Drawer (Google Drive Folder + Supplier CSV + Public URL + Account) */}
      <SetupDrawer
        isOpen={isSetupOpen}
        onClose={() => setIsSetupOpen(false)}
        folderUrl={folderInput}
        onSaveFolderUrl={handleSaveFolderUrl}
        publicAppUrl={publicAppUrl}
        onSavePublicAppUrl={handleSavePublicAppUrl}
        onRefreshFolderCache={handleRefreshFolderCache}
        isRefreshingFolder={isRefreshingFolder}
        indexedImageCount={indexedImageCount}
        supplierCatalog={supplierCatalog}
        onUploadSupplierCsv={handleUploadSupplierCsv}
        onClearSupplierCatalog={handleClearSupplierCatalog}
        user={user}
        isAuthenticated={isSignedIn}
        isLoggingIn={isLoggingIn}
        authError={authError}
        onSignIn={() => void handleGoogleSignIn()}
        onSignOut={() => void handleSignOut()}
      />

      {/* Bulk Download Stamped SKU Images Modal */}
      {picklist && (
        <BulkDownloadModal
          isOpen={isDownloadsOpen}
          onClose={() => setIsDownloadsOpen(false)}
          picklistFileName={picklist.fileName}
          pdfCreatedAt={picklist.pdfCreatedAt}
          rows={picklist.rows}
          matchResults={matchResults}
          supplierCatalog={supplierCatalog}
          accessToken={accessToken ?? getAccessToken()}
          onOpenSetup={() => setIsSetupOpen(true)}
        />
      )}

      {/* Full-Resolution Original Image Modal */}
      <FullResolutionModal
        match={activeModalMatch}
        onClose={() => setActiveModalRowId(null)}
        onRetryOriginal={() => {
          if (activeModalMatch?.file) {
            void fetchOriginalForRow(activeModalMatch.rowId, activeModalMatch.file.id);
          }
        }}
        onDimensionsLoaded={handleImageDimensions}
      />
    </div>
  );
}
