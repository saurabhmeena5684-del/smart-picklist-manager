import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ParsedPicklist, PicklistRow } from '../types/picklist';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Matrix6 = [number, number, number, number, number, number];
type ColumnKey = 'serial' | 'sku' | 'itemName' | 'brand' | 'qty' | 'image';

interface PositionedText {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

interface RectBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

interface ColumnLayout {
  serialStart: number;
  skuStart: number;
  itemNameStart: number;
  brandStart: number;
  qtyStart: number;
  imageStart: number;
  tableRight: number;
}

interface RowBand {
  yMin: number;
  yMax: number;
}

interface GraphicsState {
  ctm: Matrix6;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
}

interface PdfGlyph {
  unicode?: string;
  fontChar?: string;
  width?: number;
  isSpace?: boolean;
}

const IDENTITY_MATRIX: Matrix6 = [1, 0, 0, 1, 0, 0];

const DEFAULT_UNICOMMERCE_COLUMNS: ColumnLayout = {
  serialStart: 10,
  skuStart: 50,
  itemNameStart: 195,
  brandStart: 341,
  qtyStart: 399,
  imageStart: 439,
  tableRight: 586,
};

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatDateTimeParts(
  year: number,
  month1to12: number,
  day: number,
  hour24: number,
  minute: number,
  second: number,
): string {
  const monthName = SHORT_MONTHS[month1to12 - 1] ?? 'Jan';
  const dd = String(day).padStart(2, '0');
  const ampm = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const hh = String(hour12).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  const ss = String(second).padStart(2, '0');
  return `${dd} ${monthName} ${year}, ${hh}:${mm}:${ss} ${ampm}`;
}

function formatDateObjectExact(date: Date): string {
  return formatDateTimeParts(
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  );
}

/**
 * Parses standard PDF metadata dates (e.g. `D:20261202091610+05'30'`) or ISO timestamps
 * into an exact human-readable date & time string (`02 Dec 2026, 09:16:10 AM`).
 *
 * When the PDF carries an explicit timezone offset (like `+05'30'` from Unicommerce),
 * we preserve the exact wall-clock date/time recorded in the PDF metadata so it renders
 * identically across all phones and browsers regardless of device timezone.
 */
export function parsePdfMetadataDate(rawValue: unknown): string | undefined {
  if (typeof rawValue !== 'string') return undefined;
  const trimmed = rawValue.trim();
  if (!trimmed) return undefined;

  // Standard PDF Date format: D:YYYYMMDDHHmmSSOHH'mm'
  const pdfMatch = trimmed.match(
    /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Z+-])?(\d{2})?'?(\d{2})?'?$/i,
  );
  if (pdfMatch) {
    const year = parseInt(pdfMatch[1], 10);
    const month = parseInt(pdfMatch[2] || '01', 10);
    const day = parseInt(pdfMatch[3] || '01', 10);
    const hour = parseInt(pdfMatch[4] || '00', 10);
    const minute = parseInt(pdfMatch[5] || '00', 10);
    const second = parseInt(pdfMatch[6] || '00', 10);
    const tzSign = pdfMatch[7]?.toUpperCase();

    if (
      year < 1990 ||
      year > 2100 ||
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      return undefined;
    }

    // If explicitly UTC ('Z'), convert to the viewer's local date/time
    if (tzSign === 'Z') {
      const utcDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
      if (!Number.isNaN(utcDate.getTime())) {
        return formatDateObjectExact(utcDate);
      }
    }

    return formatDateTimeParts(year, month, day, hour, minute, second);
  }

  // ISO-8601 format (e.g. XMP metadata: 2026-12-02T09:16:10+05:30)
  const isoWallMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?([+-]\d{2}:?\d{2})?$/,
  );
  if (isoWallMatch) {
    const year = parseInt(isoWallMatch[1], 10);
    const month = parseInt(isoWallMatch[2], 10);
    const day = parseInt(isoWallMatch[3], 10);
    const hour = parseInt(isoWallMatch[4], 10);
    const minute = parseInt(isoWallMatch[5], 10);
    const second = parseInt(isoWallMatch[6] || '00', 10);
    return formatDateTimeParts(year, month, day, hour, minute, second);
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return formatDateObjectExact(parsed);
  }

  return undefined;
}

async function extractPdfCreatedAt(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  source: File | ArrayBuffer,
): Promise<string | undefined> {
  try {
    const meta = await pdfDoc.getMetadata();
    const info = (meta?.info ?? {}) as Record<string, unknown>;

    const fromInfo =
      parsePdfMetadataDate(info.CreationDate) || parsePdfMetadataDate(info.ModDate);
    if (fromInfo) return fromInfo;

    if (meta?.metadata && typeof meta.metadata.get === 'function') {
      const xmpCreated =
        meta.metadata.get('xmp:createdate') ||
        meta.metadata.get('pdf:creationdate') ||
        meta.metadata.get('xmp:modifydate');
      const fromXmp = parsePdfMetadataDate(xmpCreated);
      if (fromXmp) return fromXmp;
    }
  } catch {
    // Ignore metadata read errors and fall back to file timestamp
  }

  if (source instanceof File && source.lastModified > 0) {
    const fallbackDate = new Date(source.lastModified);
    if (!Number.isNaN(fallbackDate.getTime())) {
      return formatDateObjectExact(fallbackDate);
    }
  }

  return undefined;
}

function isIndexable(value: unknown): value is ArrayLike<number> {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as ArrayLike<unknown>).length === 'number'
  );
}

function extractMatrix6(args: unknown): Matrix6 | null {
  if (!isIndexable(args)) return null;
  // pdfjs-dist v6 wraps the 6-element Float32Array inside args[0]
  if (args.length === 1 && isIndexable(args[0]) && args[0].length >= 6) {
    const m = args[0];
    return [m[0], m[1], m[2], m[3], m[4], m[5]];
  }
  // Legacy pdfjs-dist passes 6 flat numbers directly in args
  if (args.length >= 6 && typeof args[0] === 'number') {
    return [args[0], args[1], args[2], args[3], args[4], args[5]];
  }
  return null;
}

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function transformBox(m: Matrix6, xMin: number, yMin: number, xMax: number, yMax: number): RectBox {
  const corners: [number, number][] = [
    transformPoint(m, xMin, yMin),
    transformPoint(m, xMin, yMax),
    transformPoint(m, xMax, yMin),
    transformPoint(m, xMax, yMax),
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [cx, cy] of corners) {
    if (cx < minX) minX = cx;
    if (cy < minY) minY = cy;
    if (cx > maxX) maxX = cx;
    if (cy > maxY) maxY = cy;
  }
  return { xMin: minX, yMin: minY, xMax: maxX, yMax: maxY };
}

function clusterValues(values: number[], tolerance = 1.5): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: { sum: number; count: number; last: number }[] = [];

  for (const val of sorted) {
    const prev = clusters[clusters.length - 1];
    if (!prev || Math.abs(val - prev.last) > tolerance) {
      clusters.push({ sum: val, count: 1, last: val });
    } else {
      prev.sum += val;
      prev.count += 1;
      prev.last = val;
    }
  }

  return clusters.map((c) => c.sum / c.count);
}

/**
 * Extracts raw per-operator text runs and exact drawn table cell rectangles
 * directly from the PDF graphics/text operator stream.
 *
 * Why this is used instead of `page.getTextContent()`:
 * PDF.js's high-level `getTextContent()` merges separate `showText` operators
 * across narrow column gaps (e.g., when a long SKU sits close to the Item Name
 * border), causing duplicated/merged SKUs like
 * `"SB-NEO-750-DARK-PINK SB-NEO-750-DARK-PINK"`.
 * Walking `page.getOperatorList()` preserves every individual PDF drawing call
 * and exact table cell border coordinates with zero heuristic column merging.
 */
export async function extractPageGeometryFromOperators(
  page: pdfjsLib.PDFPageProxy,
): Promise<{
  textItems: PositionedText[];
  cellBoxes: RectBox[];
  horizontalLines: { y: number; xMin: number; xMax: number }[];
  verticalLines: { x: number; yMin: number; yMax: number }[];
}> {
  const OPS = pdfjsLib.OPS as Record<string, number>;
  const opList = await page.getOperatorList();
  const { fnArray, argsArray } = opList;

  const textItems: PositionedText[] = [];
  const cellBoxes: RectBox[] = [];
  const horizontalLines: { y: number; xMin: number; xMax: number }[] = [];
  const verticalLines: { x: number; yMin: number; yMax: number }[] = [];

  const stateStack: GraphicsState[] = [];
  let state: GraphicsState = {
    ctm: [...IDENTITY_MATRIX] as Matrix6,
    fontSize: 10,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    leading: 0,
  };

  let textMatrix: Matrix6 = [...IDENTITY_MATRIX] as Matrix6;
  let textLineMatrix: Matrix6 = [...IDENTITY_MATRIX] as Matrix6;

  const recordBox = (rawBox: RectBox) => {
    const w = rawBox.xMax - rawBox.xMin;
    const h = rawBox.yMax - rawBox.yMin;
    if (!Number.isFinite(w) || !Number.isFinite(h)) return;

    if (w >= 15 && h >= 8) {
      cellBoxes.push(rawBox);
    } else if (w >= 30 && h <= 2.5) {
      horizontalLines.push({
        y: (rawBox.yMin + rawBox.yMax) / 2,
        xMin: rawBox.xMin,
        xMax: rawBox.xMax,
      });
    } else if (h >= 10 && w <= 2.5) {
      verticalLines.push({
        x: (rawBox.xMin + rawBox.xMax) / 2,
        yMin: rawBox.yMin,
        yMax: rawBox.yMax,
      });
    }
  };

  const emitGlyphRun = (glyphs: unknown[]) => {
    if (!Array.isArray(glyphs) || glyphs.length === 0) return;

    const effectiveScaleX = Math.hypot(
      state.ctm[0] * textMatrix[0] + state.ctm[2] * textMatrix[1],
      state.ctm[1] * textMatrix[0] + state.ctm[3] * textMatrix[1],
    );
    const effectiveFontSize = Math.max(1, state.fontSize * (effectiveScaleX || 1));

    let runStr = '';
    let runStartX = 0;
    let runStartY = 0;
    let runWidth = 0;
    let hasRunStart = false;

    const flushRun = () => {
      if (hasRunStart && runStr.trim().length > 0) {
        textItems.push({
          str: runStr,
          x: runStartX,
          y: runStartY,
          width: Math.max(0, runWidth),
          fontSize: effectiveFontSize,
        });
      }
      runStr = '';
      runWidth = 0;
      hasRunStart = false;
    };

    for (const entry of glyphs) {
      if (typeof entry === 'number') {
        // PDF TJ kerning adjustment in thousandths of text space (negative moves right)
        const tx = (-entry / 1000) * state.fontSize * state.hScale;
        const absJump = Math.abs(tx * (effectiveScaleX || 1));

        // If a single TJ array jumps horizontally by more than 1.6em (column gap), split cleanly
        if (tx > 0 && absJump > effectiveFontSize * 1.6) {
          flushRun();
        } else if (hasRunStart && tx > 0) {
          runWidth += tx * (effectiveScaleX || 1);
          // Insert a space if kerning jump is wide enough to represent a word space
          if (absJump > effectiveFontSize * 0.28 && !runStr.endsWith(' ')) {
            runStr += ' ';
          }
        }
        textMatrix = multiplyMatrix(textMatrix, [1, 0, 0, 1, tx, 0]);
        continue;
      }

      if (!entry || typeof entry !== 'object') continue;
      const glyph = entry as PdfGlyph;
      const ch = typeof glyph.unicode === 'string' ? glyph.unicode : glyph.fontChar || '';
      const glyphAdvance =
        (((glyph.width ?? 0) / 1000) * state.fontSize +
          state.charSpacing +
          (glyph.isSpace || ch === ' ' ? state.wordSpacing : 0)) *
        state.hScale;
      const renderedAdvance = glyphAdvance * (effectiveScaleX || 1);

      if (ch.length > 0) {
        if (!hasRunStart) {
          const combined = multiplyMatrix(state.ctm, textMatrix);
          const [px, py] = transformPoint(combined, 0, 0);
          runStartX = px;
          runStartY = py;
          hasRunStart = true;
        }
        runStr += ch;
        runWidth += Math.max(0, renderedAdvance);
      }

      textMatrix = multiplyMatrix(textMatrix, [1, 0, 0, 1, glyphAdvance, 0]);
    }

    flushRun();
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];

    switch (fn) {
      case OPS.save:
        stateStack.push({
          ...state,
          ctm: [...state.ctm] as Matrix6,
        });
        break;

      case OPS.restore:
        if (stateStack.length > 0) {
          state = stateStack.pop()!;
        }
        break;

      case OPS.transform: {
        const m = extractMatrix6(args);
        if (m) {
          state.ctm = multiplyMatrix(state.ctm, m);
        }
        break;
      }

      case OPS.beginText:
        textMatrix = [...IDENTITY_MATRIX] as Matrix6;
        textLineMatrix = [...IDENTITY_MATRIX] as Matrix6;
        break;

      case OPS.endText:
        break;

      case OPS.setFont:
        if (isIndexable(args) && typeof args[1] === 'number') {
          state.fontSize = Math.abs(args[1]);
        }
        break;

      case OPS.setCharSpacing:
        if (isIndexable(args) && typeof args[0] === 'number') {
          state.charSpacing = args[0];
        }
        break;

      case OPS.setWordSpacing:
        if (isIndexable(args) && typeof args[0] === 'number') {
          state.wordSpacing = args[0];
        }
        break;

      case OPS.setHScale:
        if (isIndexable(args) && typeof args[0] === 'number') {
          state.hScale = args[0] / 100;
        }
        break;

      case OPS.setLeading:
        if (isIndexable(args) && typeof args[0] === 'number') {
          state.leading = args[0];
        }
        break;

      case OPS.setTextMatrix: {
        const m = extractMatrix6(args);
        if (m) {
          textMatrix = m;
          textLineMatrix = [...m] as Matrix6;
        }
        break;
      }

      case OPS.moveText:
        if (isIndexable(args) && args.length >= 2) {
          textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, args[0], args[1]]);
          textMatrix = [...textLineMatrix] as Matrix6;
        }
        break;

      case OPS.setLeadingMoveText:
        if (isIndexable(args) && args.length >= 2) {
          state.leading = -args[1];
          textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, args[0], args[1]]);
          textMatrix = [...textLineMatrix] as Matrix6;
        }
        break;

      case OPS.nextLine:
        textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, 0, -state.leading]);
        textMatrix = [...textLineMatrix] as Matrix6;
        break;

      case OPS.showText:
      case OPS.showSpacedText:
        if (args && Array.isArray(args[0])) {
          emitGlyphRun(args[0]);
        }
        break;

      case OPS.nextLineShowText:
        textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, 0, -state.leading]);
        textMatrix = [...textLineMatrix] as Matrix6;
        if (args && Array.isArray(args[0])) {
          emitGlyphRun(args[0]);
        }
        break;

      case OPS.nextLineSetSpacingShowText:
        if (args && args.length >= 3) {
          state.wordSpacing = args[0];
          state.charSpacing = args[1];
          textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, 0, -state.leading]);
          textMatrix = [...textLineMatrix] as Matrix6;
          if (Array.isArray(args[2])) {
            emitGlyphRun(args[2]);
          }
        }
        break;

      case OPS.rectangle:
        if (isIndexable(args) && args.length >= 4) {
          const [rx, ry, rw, rh] = [args[0], args[1], args[2], args[3]];
          const xMin = Math.min(rx, rx + rw);
          const xMax = Math.max(rx, rx + rw);
          const yMin = Math.min(ry, ry + rh);
          const yMax = Math.max(ry, ry + rh);
          recordBox(transformBox(state.ctm, xMin, yMin, xMax, yMax));
        }
        break;

      case OPS.constructPath:
        if (args) {
          // pdfjs-dist v5/v6 supplies exact path bounding box [xMin, yMin, xMax, yMax] in args[2]
          const minMax = args[2];
          if (isIndexable(minMax) && minMax.length >= 4) {
            const box = transformBox(state.ctm, minMax[0], minMax[1], minMax[2], minMax[3]);
            recordBox(box);
          } else if (isIndexable(args[0]) && isIndexable(args[1])) {
            // Legacy pdfjs-dist format: [ops[], coords[]]
            const subOps = args[0];
            const coords = args[1];
            let idx = 0;
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            const addPt = (px: number, py: number) => {
              if (px < minX) minX = px;
              if (py < minY) minY = py;
              if (px > maxX) maxX = px;
              if (py > maxY) maxY = py;
            };
            for (let s = 0; s < subOps.length; s++) {
              const subOp = subOps[s];
              if (subOp === OPS.moveTo || subOp === OPS.lineTo) {
                addPt(coords[idx], coords[idx + 1]);
                idx += 2;
              } else if (subOp === OPS.curveTo) {
                addPt(coords[idx], coords[idx + 1]);
                addPt(coords[idx + 2], coords[idx + 3]);
                addPt(coords[idx + 4], coords[idx + 5]);
                idx += 6;
              } else if (subOp === OPS.curveTo2 || subOp === OPS.curveTo3) {
                addPt(coords[idx], coords[idx + 1]);
                addPt(coords[idx + 2], coords[idx + 3]);
                idx += 4;
              } else if (subOp === OPS.rectangle) {
                const rx = coords[idx];
                const ry = coords[idx + 1];
                const rw = coords[idx + 2];
                const rh = coords[idx + 3];
                addPt(rx, ry);
                addPt(rx + rw, ry + rh);
                idx += 4;
              }
            }
            if (Number.isFinite(minX) && Number.isFinite(maxX)) {
              recordBox(transformBox(state.ctm, minX, minY, maxX, maxY));
            }
          }
        }
        break;

      default:
        break;
    }
  }

  return { textItems, cellBoxes, horizontalLines, verticalLines };
}

function detectColumnLayout(
  items: PositionedText[],
  cellBoxes: RectBox[],
  verticalLines: { x: number; yMin: number; yMax: number }[],
): {
  layout: ColumnLayout;
  headerY: number | null;
  headerBottomY: number | null;
} {
  const skuHeader = items.find((item) => /^sku$/i.test(item.str.trim()));
  if (!skuHeader) {
    return { layout: DEFAULT_UNICOMMERCE_COLUMNS, headerY: null, headerBottomY: null };
  }

  const headerY = skuHeader.y;
  const headerItems = items.filter((item) => Math.abs(item.y - headerY) <= 8);

  const findHeaderItem = (pattern: RegExp): PositionedText | undefined =>
    headerItems.find((item) => pattern.test(item.str.trim()));

  const serialHeader = findHeaderItem(/^s\.?\s*no\.?$/i);
  const itemNameHeader = findHeaderItem(/^(item\s*name|product\s*name|item)$/i);
  const brandHeader = findHeaderItem(/^brand$/i);
  const qtyHeader = findHeaderItem(/^(qty|quantity)$/i);
  const imageHeader = findHeaderItem(/^image$/i);

  // Collect exact drawn vertical boundaries from table cell boxes & vertical rules
  const rawXEdges: number[] = [];
  for (const box of cellBoxes) {
    rawXEdges.push(box.xMin, box.xMax);
  }
  for (const line of verticalLines) {
    rawXEdges.push(line.x);
  }
  const verticalGridX = clusterValues(rawXEdges, 1.8);

  // Check if the header row itself has drawn cell boxes enclosing each header label
  const headerBoxes = cellBoxes.filter(
    (box) => headerY >= box.yMin - 2 && headerY <= box.yMax + 2,
  );
  const headerBottomY =
    headerBoxes.length > 0 ? Math.min(...headerBoxes.map((b) => b.yMin)) : headerY - 6;

  const snapColumnLeft = (
    headerItem: PositionedText | undefined,
    fallbackX: number,
  ): number => {
    if (headerItem) {
      const headerCenterX = headerItem.x + Math.max(0, headerItem.width) / 2;

      // 1. Exact enclosing drawn header cell box (using text center so left padding never matches previous column)
      const enclosingBox = headerBoxes.find(
        (box) => headerCenterX >= box.xMin && headerCenterX <= box.xMax,
      );
      if (enclosingBox) return enclosingBox.xMin;

      // 2. Nearest drawn vertical grid line to the left of the header text origin
      const leftGridLines = verticalGridX.filter(
        (gx) => gx <= headerItem.x + 0.5 && headerItem.x - gx <= 25,
      );
      if (leftGridLines.length > 0) {
        return leftGridLines[leftGridLines.length - 1];
      }

      // 3. Fallback: slight padding left of header text
      return Math.max(0, headerItem.x - 3);
    }
    return fallbackX;
  };

  const serialStart = snapColumnLeft(serialHeader, 10);
  const skuStart = snapColumnLeft(skuHeader, serialStart + 40);
  const itemNameStart = snapColumnLeft(itemNameHeader, skuStart + 145);
  const brandStart = snapColumnLeft(brandHeader, itemNameStart + 145);
  const qtyStart = snapColumnLeft(qtyHeader, brandStart + 57);
  const imageStart = snapColumnLeft(imageHeader, qtyStart + 40);

  const tableRight =
    verticalGridX.length > 0
      ? Math.max(imageStart + 80, verticalGridX[verticalGridX.length - 1])
      : imageStart + 150;

  return {
    headerY,
    headerBottomY,
    layout: {
      serialStart,
      skuStart,
      itemNameStart,
      brandStart,
      qtyStart,
      imageStart,
      tableRight,
    },
  };
}

function detectDrawnRowBands(
  cellBoxes: RectBox[],
  horizontalLines: { y: number; xMin: number; xMax: number }[],
  layout: ColumnLayout,
  headerBottomY: number | null,
): RowBand[] {
  const tableWidth = Math.max(100, layout.tableRight - layout.serialStart);
  const rawYEdges: number[] = [];

  // Use cell boxes belonging to the table's horizontal span (below the header)
  for (const box of cellBoxes) {
    if (box.xMax < layout.serialStart - 5 || box.xMin > layout.tableRight + 5) continue;
    if (headerBottomY !== null && box.yMin >= headerBottomY - 1) continue;
    rawYEdges.push(box.yMin, box.yMax);
  }

  // Also accept full-width horizontal rules if table uses line strokes instead of boxes
  for (const line of horizontalLines) {
    if (line.xMax - line.xMin < tableWidth * 0.5) continue;
    if (headerBottomY !== null && line.y > headerBottomY + 1.5) continue;
    rawYEdges.push(line.y);
  }

  if (rawYEdges.length < 2) return [];

  // Cluster horizontal grid Y lines and sort top-to-bottom (higher PDF y first)
  const yLines = clusterValues(rawYEdges, 1.8).sort((a, b) => b - a);
  const bands: RowBand[] = [];

  for (let i = 0; i < yLines.length - 1; i++) {
    const yMax = yLines[i];
    const yMin = yLines[i + 1];
    const height = yMax - yMin;

    // Skip tiny double-border gaps (< 8pt) and header band itself
    if (height < 8) continue;
    if (headerBottomY !== null && yMin >= headerBottomY - 1.5) continue;

    bands.push({ yMin, yMax });
  }

  return bands;
}

function classifyColumn(x: number, layout: ColumnLayout): ColumnKey {
  // Small -0.5pt tolerance so text flush against the drawn border stays in its column
  if (x < layout.skuStart - 0.5) return 'serial';
  if (x < layout.itemNameStart - 0.5) return 'sku';
  if (x < layout.brandStart - 0.5) return 'itemName';
  if (x < layout.qtyStart - 0.5) return 'brand';
  if (x < layout.imageStart - 0.5) return 'qty';
  return 'image';
}

function joinCellLines(items: PositionedText[], mode: 'sku' | 'text', columnWidth: number): string {
  if (items.length === 0) return '';

  // Sort top-to-bottom (higher PDF y first), then left-to-right
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });

  // Group runs that sit on the same horizontal visual baseline
  const lines: { text: string; width: number }[] = [];
  let currentY = sorted[0].y;
  let currentLineParts: PositionedText[] = [sorted[0]];

  const flushLine = () => {
    let lineText = '';
    for (let idx = 0; idx < currentLineParts.length; idx++) {
      const part = currentLineParts[idx];
      if (idx === 0) {
        lineText = part.str;
      } else {
        const prev = currentLineParts[idx - 1];
        const gap = part.x - (prev.x + prev.width);
        const spaceThreshold = Math.max(1.5, prev.fontSize * 0.22);
        const needsSpace =
          gap > spaceThreshold && !lineText.endsWith(' ') && !part.str.startsWith(' ');
        lineText += needsSpace ? ` ${part.str}` : part.str;
      }
    }

    const trimmed = lineText.trim();
    const minX = currentLineParts[0].x;
    const last = currentLineParts[currentLineParts.length - 1];
    const lineWidth = last.x + last.width - minX;
    if (trimmed) {
      lines.push({ text: trimmed, width: lineWidth });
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

  // Reconstruct multi-line wrapped cell text
  let result = lines[0].text;
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const next = lines[i];

    if (mode === 'sku') {
      // SKUs in Unicommerce wrap across narrow cells mid-token without real spaces
      result += next.text;
    } else {
      // For Brand / Item Name: if previous line ended with hyphen/slash/underscore
      // or filled >= 82% of column width (mid-word wrap like HAPPINE + SS), join directly;
      // otherwise join with a single space (like CLAY + CRAFT).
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
  const fileName = source instanceof File ? source.name : overrideFileName || 'sku-sheet.pdf';
  const buffer = source instanceof File ? await source.arrayBuffer() : source;
  const data = new Uint8Array(buffer);

  const pdfDoc = await pdfjsLib.getDocument({ data }).promise;
  const pdfCreatedAt = await extractPdfCreatedAt(pdfDoc, source);
  const rows: PicklistRow[] = [];

  let activeLayout: ColumnLayout = DEFAULT_UNICOMMERCE_COLUMNS;

  for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber++) {
    const page = await pdfDoc.getPage(pageNumber);
    const {
      textItems: operatorTextItems,
      cellBoxes,
      horizontalLines,
      verticalLines,
    } = await extractPageGeometryFromOperators(page);

    let textItems = operatorTextItems;

    // Safety fallback only if a non-standard PDF yields zero text runs from the operator list
    if (textItems.length === 0) {
      const textContent = await page.getTextContent();
      textItems = [];
      for (const rawItem of textContent.items) {
        if (!('str' in rawItem)) continue;
        if (!rawItem.str.trim()) continue;
        const transform = rawItem.transform;
        textItems.push({
          str: rawItem.str,
          x: transform[4],
          y: transform[5],
          width: rawItem.width ?? 0,
          fontSize: Math.hypot(transform[0], transform[1]) || 10,
        });
      }
    }

    if (textItems.length === 0) continue;

    // Detect header row & snap column boundaries to drawn vertical borders if available
    const detected = detectColumnLayout(textItems, cellBoxes, verticalLines);
    if (detected.headerY !== null) {
      activeLayout = detected.layout;
    }

    const bodyCutoffY = detected.headerBottomY ?? (detected.headerY !== null ? detected.headerY - 6 : null);
    const bodyItems =
      bodyCutoffY !== null
        ? textItems.filter((item) => item.y < bodyCutoffY + 1.5)
        : textItems;

    const skuColWidth = activeLayout.itemNameStart - activeLayout.skuStart;
    const itemColWidth = activeLayout.brandStart - activeLayout.itemNameStart;
    const brandColWidth = activeLayout.qtyStart - activeLayout.brandStart;
    const qtyColWidth = activeLayout.imageStart - activeLayout.qtyStart;

    // Preferred path: exact geometric row bands from drawn table borders (zero cross-row bleed)
    const rowBands = detectDrawnRowBands(cellBoxes, horizontalLines, activeLayout, detected.headerBottomY);

    if (rowBands.length > 0) {
      const bandBuckets = rowBands.map((band) => ({
        band,
        serial: [] as PositionedText[],
        sku: [] as PositionedText[],
        itemName: [] as PositionedText[],
        brand: [] as PositionedText[],
        qty: [] as PositionedText[],
      }));

      for (const item of bodyItems) {
        const col = classifyColumn(item.x, activeLayout);
        if (col === 'image') continue;

        // Match text baseline (shifted slightly up into glyph body) to its exact drawn row band
        const sampleY = item.y + item.fontSize * 0.25;
        let matchedBucket = bandBuckets.find(
          (b) => sampleY >= b.band.yMin - 1 && sampleY <= b.band.yMax + 1,
        );

        if (!matchedBucket) {
          // Also check exact baseline directly in case of tight bottom padding
          matchedBucket = bandBuckets.find(
            (b) => item.y >= b.band.yMin - 1.5 && item.y <= b.band.yMax + 1.5,
          );
        }

        if (!matchedBucket) continue;
        matchedBucket[col].push(item);
      }

      for (const bucket of bandBuckets) {
        const sku = joinCellLines(bucket.sku, 'sku', skuColWidth);
        if (!sku) continue;

        const serialText = joinCellLines(
          bucket.serial,
          'text',
          activeLayout.skuStart - activeLayout.serialStart,
        );
        if (!serialText && /^(total|grand\s*total|sub\s*total)$/i.test(sku.trim())) {
          continue;
        }
        const parsedSerial = /^\d+$/.test(serialText) ? parseInt(serialText, 10) : rows.length + 1;
        const itemName = joinCellLines(bucket.itemName, 'sku', itemColWidth) || sku;
        const brand = joinCellLines(bucket.brand, 'text', brandColWidth);
        const qty = joinCellLines(bucket.qty, 'text', qtyColWidth);

        rows.push({
          rowId: `p${pageNumber}-r${parsedSerial}-${rows.length}`,
          serialNo: parsedSerial,
          sku,
          itemName,
          brand,
          qty,
          pageNumber,
        });
      }
      continue;
    }

    // Fallback for borderless PDFs: anchor rows by S.No. vertical midpoints
    const serialAnchors = bodyItems
      .filter((item) => {
        if (classifyColumn(item.x, activeLayout) !== 'serial') return false;
        return /^\d+$/.test(item.str.trim());
      })
      .sort((a, b) => b.y - a.y);

    if (serialAnchors.length > 0) {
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

        if (bestDist > 60) continue;
        rowBuckets[bestIdx][col].push(item);
      }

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
      // Fallback for borderless picklists without an S.No. column: cluster SKU items by y-proximity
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
    pdfCreatedAt,
  };
}
