import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ParsedPicklist, PicklistRow } from '../types/picklist';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PositionedText {
  str: string;
  x: number;
  y: number;
  width: number;
}

interface ColumnLayout {
  serialStart: number;
  skuStart: number;
  itemNameStart: number;
  brandStart: number;
  qtyStart: number;
  imageStart: number;
}

const DEFAULT_UNICOMMERCE_COLUMNS: ColumnLayout = {
  serialStart: 0,
  skuStart: 42,
  itemNameStart: 185,
  brandStart: 335,
  qtyStart: 392,
  imageStart: 430,
};

function detectColumnLayout(items: PositionedText[]): {
  layout: ColumnLayout;
  headerY: number | null;
} {
  // Look for the header row containing SKU and S.No. / Qty
  const skuHeader = items.find((item) => /^sku$/i.test(item.str.trim()));
  if (!skuHeader) {
    return { layout: DEFAULT_UNICOMMERCE_COLUMNS, headerY: null };
  }

  const headerY = skuHeader.y;
  const headerItems = items.filter((item) => Math.abs(item.y - headerY) <= 6);

  const findHeaderX = (pattern: RegExp, fallback: number): number => {
    const found = headerItems.find((item) => pattern.test(item.str.trim()));
    return found ? found.x : fallback;
  };

  const serialX = findHeaderX(/^s\.?\s*no\.?$/i, 12);
  const skuX = skuHeader.x;
  const itemNameX = findHeaderX(/^(item\s*name|product\s*name|item)$/i, skuX + 140);
  const brandX = findHeaderX(/^brand$/i, itemNameX + 140);
  const qtyX = findHeaderX(/^(qty|quantity)$/i, brandX + 55);
  const imageX = findHeaderX(/^image$/i, qtyX + 38);

  // Give slight left padding (-6px) before each column header x so left-aligned cell text lands cleanly in its column
  return {
    headerY,
    layout: {
      serialStart: Math.max(0, serialX - 10),
      skuStart: Math.max(0, skuX - 6),
      itemNameStart: Math.max(0, itemNameX - 6),
      brandStart: Math.max(0, brandX - 6),
      qtyStart: Math.max(0, qtyX - 6),
      imageStart: Math.max(0, imageX - 6),
    },
  };
}

function classifyColumn(
  x: number,
  layout: ColumnLayout,
): 'serial' | 'sku' | 'itemName' | 'brand' | 'qty' | 'image' {
  if (x < layout.skuStart) return 'serial';
  if (x < layout.itemNameStart) return 'sku';
  if (x < layout.brandStart) return 'itemName';
  if (x < layout.qtyStart) return 'brand';
  if (x < layout.imageStart) return 'qty';
  return 'image';
}

function joinCellLines(items: PositionedText[], mode: 'sku' | 'text', columnWidth: number): string {
  if (items.length === 0) return '';

  // Sort top-to-bottom (higher PDF y first), then left-to-right
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });

  // Group items that sit on the same horizontal visual line
  const lines: { text: string; width: number }[] = [];
  let currentY = sorted[0].y;
  let currentLineParts: PositionedText[] = [sorted[0]];

  const flushLine = () => {
    const joined = currentLineParts
      .map((part) => part.str)
      .join('')
      .trim();
    const minX = currentLineParts[0].x;
    const last = currentLineParts[currentLineParts.length - 1];
    const lineWidth = last.x + last.width - minX;
    if (joined) {
      lines.push({ text: joined, width: lineWidth });
    }
  };

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (Math.abs(item.y - currentY) <= 3) {
      currentLineParts.push(item);
    } else {
      flushLine();
      currentY = item.y;
      currentLineParts = [item];
    }
  }
  flushLine();

  if (lines.length === 0) return '';
  if (lines.length === 1) return lines[0].text;

  // Reconstruct wrapped lines cleanly
  let result = lines[0].text;
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const next = lines[i];

    if (mode === 'sku') {
      // SKUs in Unicommerce wrap across narrow cells without real spaces
      result += next.text;
    } else {
      // For Brand / Item Name: if previous line ended with hyphen or filled >82% of column width (mid-word wrap like HAPPINE + SS), join directly; otherwise join with a space (like CLAY + CRAFT)
      const endsWithConnector = /[-/_]$/.test(prev.text);
      const wrappedMidWord = prev.width >= columnWidth * 0.82 && !/\s$/.test(prev.text);
      if (endsWithConnector || wrappedMidWord) {
        result += next.text;
      } else {
        result += ` ${next.text}`;
      }
    }
  }

  return result.trim();
}

export async function parseUnicommercePicklistPdf(
  source: File | ArrayBuffer,
  overrideFileName?: string,
): Promise<ParsedPicklist> {
  const fileName = source instanceof File ? source.name : overrideFileName || 'picklist.pdf';
  const buffer = source instanceof File ? await source.arrayBuffer() : source;
  const data = new Uint8Array(buffer);

  const pdfDoc = await pdfjsLib.getDocument({ data }).promise;
  const rows: PicklistRow[] = [];

  let activeLayout: ColumnLayout = DEFAULT_UNICOMMERCE_COLUMNS;

  for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber++) {
    const page = await pdfDoc.getPage(pageNumber);
    const textContent = await page.getTextContent();

    const textItems: PositionedText[] = [];
    for (const rawItem of textContent.items) {
      if (!('str' in rawItem)) continue;
      const cleaned = rawItem.str;
      if (!cleaned.trim()) continue;
      const transform = rawItem.transform;
      textItems.push({
        str: cleaned,
        x: transform[4],
        y: transform[5],
        width: rawItem.width ?? 0,
      });
    }

    if (textItems.length === 0) continue;

    // Detect header row on page 1 (or repeated headers on later pages)
    const detected = detectColumnLayout(textItems);
    if (detected.headerY !== null) {
      activeLayout = detected.layout;
    }

    const bodyItems =
      detected.headerY !== null
        ? textItems.filter((item) => item.y < detected.headerY! - 6)
        : textItems;

    // Extract S.No. anchors (numeric values in the first column)
    const serialAnchors = bodyItems
      .filter((item) => {
        if (classifyColumn(item.x, activeLayout) !== 'serial') return false;
        return /^\d+$/.test(item.str.trim());
      })
      .sort((a, b) => b.y - a.y);

    if (serialAnchors.length > 0) {
      // Group each row's cells to its nearest S.No. vertical anchor
      const rowBuckets = serialAnchors.map((anchor) => ({
        serialNo: parseInt(anchor.str.trim(), 10),
        anchorY: anchor.y,
        sku: [] as PositionedText[],
        itemName: [] as PositionedText[],
        brand: [] as PositionedText[],
        qty: [] as PositionedText[],
      }));

      for (const item of bodyItems) {
        const col = classifyColumn(item.x, activeLayout);
        if (col === 'serial' || col === 'image') continue;

        let bestIdx = 0;
        let bestDist = Math.abs(item.y - rowBuckets[0].anchorY);
        for (let i = 1; i < rowBuckets.length; i++) {
          const dist = Math.abs(item.y - rowBuckets[i].anchorY);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }

        // Ignore stray footer/header items far away from any table row
        if (bestDist > 60) continue;

        rowBuckets[bestIdx][col].push(item);
      }

      const skuColWidth = activeLayout.itemNameStart - activeLayout.skuStart;
      const itemColWidth = activeLayout.brandStart - activeLayout.itemNameStart;
      const brandColWidth = activeLayout.qtyStart - activeLayout.brandStart;
      const qtyColWidth = activeLayout.imageStart - activeLayout.qtyStart;

      for (const bucket of rowBuckets) {
        const sku = joinCellLines(bucket.sku, 'sku', skuColWidth);
        if (!sku) continue;

        const itemName = joinCellLines(bucket.itemName, 'sku', itemColWidth) || sku;
        const brand = joinCellLines(bucket.brand, 'text', brandColWidth);
        const qty = joinCellLines(bucket.qty, 'text', qtyColWidth);

        rows.push({
          rowId: `p${pageNumber}-r${bucket.serialNo}-${rows.length}`,
          serialNo: bucket.serialNo,
          sku,
          itemName,
          brand,
          qty,
          pageNumber,
        });
      }
    } else {
      // Fallback for picklists without an S.No. column: cluster items by y-proximity
      const skuItems = bodyItems
        .filter((item) => classifyColumn(item.x, activeLayout) === 'sku')
        .sort((a, b) => b.y - a.y);

      const clusters: PositionedText[][] = [];
      for (const item of skuItems) {
        const prevCluster = clusters[clusters.length - 1];
        if (!prevCluster) {
          clusters.push([item]);
        } else {
          const lastY = prevCluster[prevCluster.length - 1].y;
          if (Math.abs(lastY - item.y) <= 22) {
            prevCluster.push(item);
          } else {
            clusters.push([item]);
          }
        }
      }

      const skuColWidth = activeLayout.itemNameStart - activeLayout.skuStart;
      for (const cluster of clusters) {
        const sku = joinCellLines(cluster, 'sku', skuColWidth);
        if (!sku) continue;
        const serialNo = rows.length + 1;
        rows.push({
          rowId: `p${pageNumber}-r${serialNo}-${rows.length}`,
          serialNo,
          sku,
          itemName: sku,
          brand: '',
          qty: '',
          pageNumber,
        });
      }
    }
  }

  return {
    fileName,
    pageCount: pdfDoc.numPages,
    rows,
  };
}
