import JSZip from 'jszip';
import {
  downloadOriginalImageBlob,
  getPublicDriveFullResUrl,
} from './driveMatcher';

export interface StampableDownloadItem {
  rowId: string;
  serialNo: number;
  sku: string;
  qty: string;
  fileId: string;
  fileName: string;
  cachedOriginalBlobUrl?: string;
}

export interface BulkDownloadProgress {
  completed: number;
  total: number;
  currentSku: string;
  failedSkus: string[];
}

function sanitizeFileSegment(value: string, fallback: string): string {
  const cleaned = value
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/\s+/g, '_')
    .slice(0, 120);
  return cleaned || fallback;
}

function loadImageElementFromUrl(url: string, useCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) {
      img.crossOrigin = 'anonymous';
    }
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error('Decoded image has invalid dimensions.'));
      }
    };
    img.onerror = () => reject(new Error('Failed to load image for stamping.'));
    img.src = url;
  });
}

async function fetchCorsSafeBlob(url: string): Promise<Blob> {
  const response = await fetch(url, {
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error('Empty image response');
  }
  return blob;
}

/**
 * Fetches an image into a clean, CORS-safe HTMLImageElement (never taints canvas):
 * 1. Existing in-memory blob URL (if already loaded in workspace)
 * 2. Google Drive API `alt=media` with Bearer OAuth token (original unmodified bytes)
 * 3. Public `lh3.googleusercontent.com/d/{id}=s0` (full resolution, Access-Control-Allow-Origin: *)
 * 4. Public `lh3.googleusercontent.com/d/{id}=w2000` high-res fallback
 */
async function loadCorsSafeImage(
  item: StampableDownloadItem,
  accessToken: string | null,
): Promise<{ img: HTMLImageElement; cleanup: () => void }> {
  // 1. Existing same-origin blob URL
  if (item.cachedOriginalBlobUrl && item.cachedOriginalBlobUrl.startsWith('blob:')) {
    try {
      const img = await loadImageElementFromUrl(item.cachedOriginalBlobUrl, false);
      return { img, cleanup: () => {} };
    } catch {
      // Fall through to fresh fetch
    }
  }

  // 2. Authenticated Drive API original binary
  if (accessToken) {
    try {
      const { blobUrl } = await downloadOriginalImageBlob(item.fileId, accessToken);
      const img = await loadImageElementFromUrl(blobUrl, false);
      return { img, cleanup: () => URL.revokeObjectURL(blobUrl) };
    } catch {
      // Fall through to public CORS CDN
    }
  }

  // 3. Public full-resolution Googleusercontent CDN (CORS-enabled)
  const publicUrls = [
    getPublicDriveFullResUrl(item.fileId),
    `https://lh3.googleusercontent.com/d/${encodeURIComponent(item.fileId)}=w2000`,
    `https://lh3.googleusercontent.com/d/${encodeURIComponent(item.fileId)}=w1200`,
  ];

  for (const url of publicUrls) {
    try {
      const blob = await fetchCorsSafeBlob(url);
      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = await loadImageElementFromUrl(objectUrl, false);
        return { img, cleanup: () => URL.revokeObjectURL(objectUrl) };
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        throw err;
      }
    } catch {
      // Try next public URL
    }
  }

  throw new Error(`Unable to fetch image for ${item.sku} from Google Drive.`);
}

/**
 * Renders the full-resolution product image onto an HTML5 canvas and stamps the exact
 * golden-yellow top-left corner circle with bold black `Qty - X` text.
 */
export async function renderStampedQtyImageBlob(
  item: StampableDownloadItem,
  accessToken: string | null,
): Promise<Blob> {
  const { img, cleanup } = await loadCorsSafeImage(item, accessToken);

  try {
    const width = img.naturalWidth;
    const height = img.naturalHeight;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas context is unavailable.');
    }

    // White base ensures transparent PNGs look clean on WhatsApp
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    // Draw unmodified full-resolution product photo
    ctx.drawImage(img, 0, 0, width, height);

    // Stamp yellow top-left corner circle matching reference badge proportions
    const base = Math.min(width, height);
    const circleCenterX = base * 0.06;
    const circleCenterY = base * 0.04;
    const circleRadius = base * 0.255;

    ctx.save();
    ctx.beginPath();
    ctx.arc(circleCenterX, circleCenterY, circleRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#F6D03B';
    ctx.fill();

    // Format exact label: "Qty - 2"
    const cleanQty = item.qty.trim() || '1';
    const label = `Qty - ${cleanQty}`;

    const textCenterX = base * 0.146;
    const textCenterY = base * 0.136;
    const maxTextWidth = base * 0.245;

    let fontSize = Math.max(18, Math.round(base * 0.072));
    const fontFamily = '"Inter", "Segoe UI", system-ui, -apple-system, Arial, sans-serif';

    ctx.font = `700 ${fontSize}px ${fontFamily}`;
    let measured = ctx.measureText(label).width;

    // Auto-scale font cleanly for wider 2-digit / 3-digit quantities so text never clips
    while (measured > maxTextWidth && fontSize > 14) {
      fontSize = Math.max(14, Math.floor(fontSize * 0.92));
      ctx.font = `700 ${fontSize}px ${fontFamily}`;
      measured = ctx.measureText(label).width;
    }

    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, textCenterX, textCenterY);
    ctx.restore();

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((out) => resolve(out), 'image/jpeg', 0.94);
    });

    if (!blob) {
      throw new Error(`Could not encode stamped image for ${item.sku}.`);
    }

    return blob;
  } finally {
    cleanup();
  }
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function buildUniqueFileName(
  item: StampableDownloadItem,
  usedNames: Set<string>,
): string {
  const safeSku = sanitizeFileSegment(item.sku, `SKU-${item.serialNo}`);
  const safeQty = sanitizeFileSegment(item.qty || '1', '1');
  let candidate = `${safeSku}_Qty-${safeQty}.jpg`;
  if (usedNames.has(candidate.toLowerCase())) {
    candidate = `${safeSku}_Qty-${safeQty}_#${item.serialNo}.jpg`;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Stamps all selected images with the yellow `Qty - X` badge at full resolution
 * and downloads them in a single ZIP archive (fast parallel worker pool).
 */
export async function downloadStampedImagesAsZip(params: {
  items: StampableDownloadItem[];
  zipFileName: string;
  accessToken: string | null;
  onProgress?: (progress: BulkDownloadProgress) => void;
}): Promise<{ downloadedCount: number; failedSkus: string[] }> {
  const { items, zipFileName, accessToken, onProgress } = params;
  const zip = new JSZip();
  const usedNames = new Set<string>();
  const failedSkus: string[] = [];
  let completed = 0;
  let downloadedCount = 0;

  // Pre-assign deterministic unique filenames so parallel workers never collide
  const workQueue = items.map((item) => ({
    item,
    outputName: buildUniqueFileName(item, usedNames),
  }));

  let cursor = 0;
  const concurrency = Math.min(4, workQueue.length);

  const worker = async () => {
    while (cursor < workQueue.length) {
      const idx = cursor;
      cursor += 1;
      const { item, outputName } = workQueue[idx];

      onProgress?.({
        completed,
        total: items.length,
        currentSku: item.sku,
        failedSkus: [...failedSkus],
      });

      try {
        const stampedBlob = await renderStampedQtyImageBlob(item, accessToken);
        zip.file(outputName, stampedBlob);
        downloadedCount += 1;
      } catch (err) {
        console.error(`Failed to stamp ${item.sku}:`, err);
        failedSkus.push(item.sku);
      } finally {
        completed += 1;
        onProgress?.({
          completed,
          total: items.length,
          currentSku: item.sku,
          failedSkus: [...failedSkus],
        });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (downloadedCount === 0) {
    throw new Error(
      'Could not download any images from Google Drive. Make sure the Drive folder is publicly viewable or sign in with Google in Setup.',
    );
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const safeZipName = `${sanitizeFileSegment(zipFileName.replace(/\.zip$/i, ''), 'pickvision_images')}.zip`;
  triggerBrowserDownload(zipBlob, safeZipName);

  return { downloadedCount, failedSkus };
}

/**
 * Stamps and downloads each image individually (ready to drag/share directly to WhatsApp without unzipping).
 */
export async function downloadStampedImagesIndividually(params: {
  items: StampableDownloadItem[];
  accessToken: string | null;
  onProgress?: (progress: BulkDownloadProgress) => void;
}): Promise<{ downloadedCount: number; failedSkus: string[] }> {
  const { items, accessToken, onProgress } = params;
  const usedNames = new Set<string>();
  const failedSkus: string[] = [];
  let downloadedCount = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const outputName = buildUniqueFileName(item, usedNames);

    onProgress?.({
      completed: i,
      total: items.length,
      currentSku: item.sku,
      failedSkus: [...failedSkus],
    });

    try {
      const stampedBlob = await renderStampedQtyImageBlob(item, accessToken);
      triggerBrowserDownload(stampedBlob, outputName);
      downloadedCount += 1;
      // Short pause so browsers do not throttle consecutive file downloads
      if (i < items.length - 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 260));
      }
    } catch (err) {
      console.error(`Failed to stamp ${item.sku}:`, err);
      failedSkus.push(item.sku);
    }
  }

  onProgress?.({
    completed: items.length,
    total: items.length,
    currentSku: '',
    failedSkus: [...failedSkus],
  });

  if (downloadedCount === 0) {
    throw new Error(
      'Could not download any images from Google Drive. Make sure the Drive folder is publicly viewable or sign in with Google in Setup.',
    );
  }

  return { downloadedCount, failedSkus };
}
