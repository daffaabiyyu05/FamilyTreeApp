import { jsPDF } from 'jspdf';
import { svg2pdf } from 'svg2pdf.js';
import type {
  ChildOrderMode,
  FamilyTreeState,
  Member,
  PhotoBlob,
  UnionStatus,
} from '../types/family';
import { getAllPhotoBlobs } from '../db/database';
import { computeFamilyLayout, type ComputedLayout } from './layoutEngine';
import {
  buildPartnerConnectorPath,
  buildVerticalOrthogonalPath,
  formatLifespan,
  LAYOUT_CONSTANTS,
  PARENT_CHILD_VISUAL_SPECS,
  UNION_VISUAL_SPECS,
} from './connectorGeometry';
import { triggerBlobDownload } from './zipExportImport';

export type PdfMode = 'single-page' | 'tiled';
export type PdfPaperSize = 'a4' | 'letter';
export type PdfOrientation = 'landscape' | 'portrait';

export interface PdfExportOptions {
  mode: PdfMode;
  paperSize: PdfPaperSize;
  orientation: PdfOrientation;
  childOrderMode?: ChildOrderMode;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const LEGEND_HEIGHT = 64;
const HEADER_HEIGHT = 48;
const CANVAS_PADDING = 44;

const PAPER_DIMENSIONS_PT: Record<PdfPaperSize, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | undefined> = {}
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Converts a stored PhotoBlob (WebP or JPEG) into a clean JPEG data URL so jsPDF
 * can reliably embed it in vector PDFs across all browsers.
 */
async function photoBlobToJpegDataUrl(photo: PhotoBlob): Promise<string | null> {
  try {
    const canvas = document.createElement('canvas');
    const size = 128;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(photo.blob);
      try {
        // Center-crop square
        const minSide = Math.min(bitmap.width, bitmap.height);
        const sx = (bitmap.width - minSide) / 2;
        const sy = (bitmap.height - minSide) / 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(bitmap, sx, sy, minSide, minSide, 0, 0, size, size);
      } finally {
        bitmap.close();
      }
      return canvas.toDataURL('image/jpeg', 0.85);
    }

    const objUrl = URL.createObjectURL(photo.blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode failed'));
        el.src = objUrl;
      });
      const minSide = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - minSide) / 2;
      const sy = (img.naturalHeight - minSide) / 2;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      return canvas.toDataURL('image/jpeg', 0.85);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

function getPartnerHandleCoords(
  pos: { x: number; y: number },
  handle: 'left' | 'right' | 'bottom' | 'bottom-left' | 'bottom-right'
): { x: number; y: number } {
  const { MEMBER_WIDTH, MEMBER_HEIGHT } = LAYOUT_CONSTANTS;
  switch (handle) {
    case 'left':
      return { x: pos.x, y: pos.y + MEMBER_HEIGHT / 2 };
    case 'right':
      return { x: pos.x + MEMBER_WIDTH, y: pos.y + MEMBER_HEIGHT / 2 };
    case 'bottom-left':
      return { x: pos.x + MEMBER_WIDTH * 0.28, y: pos.y + MEMBER_HEIGHT };
    case 'bottom-right':
      return { x: pos.x + MEMBER_WIDTH * 0.72, y: pos.y + MEMBER_HEIGHT };
    case 'bottom':
    default:
      return { x: pos.x + MEMBER_WIDTH / 2, y: pos.y + MEMBER_HEIGHT };
  }
}

function getUnionHandleCoords(
  pos: { x: number; y: number },
  handle: 'left' | 'right' | 'top' | 'bottom'
): { x: number; y: number } {
  const half = LAYOUT_CONSTANTS.UNION_SIZE / 2;
  switch (handle) {
    case 'left':
      return { x: pos.x, y: pos.y + half };
    case 'right':
      return { x: pos.x + LAYOUT_CONSTANTS.UNION_SIZE, y: pos.y + half };
    case 'top':
      return { x: pos.x + half, y: pos.y };
    case 'bottom':
    default:
      return { x: pos.x + half, y: pos.y + LAYOUT_CONSTANTS.UNION_SIZE };
  }
}

function appendUnionGlyph(
  parent: SVGElement,
  cx: number,
  cy: number,
  status: UnionStatus
): void {
  const spec = UNION_VISUAL_SPECS[status];

  if (status === 'married') {
    parent.appendChild(
      createSvgEl('circle', { cx, cy, r: 3.5, fill: spec.stroke })
    );
  } else if (status === 'divorced') {
    parent.appendChild(
      createSvgEl('rect', {
        x: cx - 6,
        y: cy - 6,
        width: 12,
        height: 12,
        rx: 2,
        fill: '#ffffff',
      })
    );
    parent.appendChild(
      createSvgEl('line', {
        x1: cx - 4.5,
        y1: cy + 5,
        x2: cx - 0.5,
        y2: cy - 5,
        stroke: spec.stroke,
        'stroke-width': 2,
        'stroke-linecap': 'round',
      })
    );
    parent.appendChild(
      createSvgEl('line', {
        x1: cx + 0.5,
        y1: cy + 5,
        x2: cx + 4.5,
        y2: cy - 5,
        stroke: spec.stroke,
        'stroke-width': 2,
        'stroke-linecap': 'round',
      })
    );
  } else if (status === 'separated') {
    parent.appendChild(
      createSvgEl('rect', {
        x: cx - 4.5,
        y: cy - 6,
        width: 9,
        height: 12,
        rx: 2,
        fill: '#ffffff',
      })
    );
    parent.appendChild(
      createSvgEl('line', {
        x1: cx - 2.5,
        y1: cy + 5,
        x2: cx + 2.5,
        y2: cy - 5,
        stroke: spec.stroke,
        'stroke-width': 2,
        'stroke-linecap': 'round',
      })
    );
  } else if (status === 'widowed') {
    parent.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 4,
        fill: '#ffffff',
        stroke: spec.stroke,
        'stroke-width': 2,
      })
    );
  } else {
    parent.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 6,
        fill: '#ffffff',
        stroke: spec.stroke,
        'stroke-width': 1.75,
      })
    );
    const qText = createSvgEl('text', {
      x: cx,
      y: cy + 3.2,
      'text-anchor': 'middle',
      'font-size': 9,
      'font-weight': 'bold',
      'font-family': 'Helvetica, Arial, sans-serif',
      fill: spec.stroke,
    });
    qText.textContent = '?';
    parent.appendChild(qText);
  }
}

interface VectorGraphBuildResult {
  svg: SVGSVGElement;
  minX: number;
  minY: number;
  contentWidth: number;
  contentHeight: number;
}

/**
 * Constructs a pure, XSS-safe DOM SVG of the family tree graph (no innerHTML).
 */
function buildGraphSvg(
  state: FamilyTreeState,
  layout: ComputedLayout,
  jpegByPhotoId: Map<string, string>
): VectorGraphBuildResult {
  const { MEMBER_WIDTH, MEMBER_HEIGHT, UNION_SIZE } = LAYOUT_CONSTANTS;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pos of Object.values(layout.memberPositions)) {
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + MEMBER_WIDTH);
    maxY = Math.max(maxY, pos.y + MEMBER_HEIGHT);
  }
  for (const pos of Object.values(layout.unionPositions)) {
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + UNION_SIZE);
    maxY = Math.max(maxY, pos.y + UNION_SIZE);
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 400;
    maxY = 200;
  }

  minX -= CANVAS_PADDING;
  minY -= CANVAS_PADDING;
  maxX += CANVAS_PADDING;
  maxY += CANVAS_PADDING;

  const contentWidth = Math.max(520, maxX - minX);
  const contentHeight = Math.max(240, maxY - minY);

  const svg = createSvgEl('svg', {
    xmlns: SVG_NS,
    width: contentWidth,
    height: contentHeight,
    viewBox: `${minX} ${minY} ${contentWidth} ${contentHeight}`,
  });

  const defs = createSvgEl('defs');
  svg.appendChild(defs);

  // Subtle white canvas background
  svg.appendChild(
    createSvgEl('rect', {
      x: minX,
      y: minY,
      width: contentWidth,
      height: contentHeight,
      fill: '#f8fafc',
    })
  );

  // 1. Partner edges (Member -> Union)
  const edgesGroup = createSvgEl('g');
  svg.appendChild(edgesGroup);

  for (const routing of layout.partnerRoutings) {
    const union = state.unions[routing.unionId];
    const mPos = layout.memberPositions[routing.partnerId];
    const uPos = layout.unionPositions[routing.unionId];
    if (!union || !mPos || !uPos) continue;

    const start = getPartnerHandleCoords(mPos, routing.sourceHandle);
    const end = getUnionHandleCoords(uPos, routing.targetHandle);
    const spec = UNION_VISUAL_SPECS[union.status];
    const d = buildPartnerConnectorPath(start.x, start.y, end.x, end.y, routing.mode);

    edgesGroup.appendChild(
      createSvgEl('path', {
        d,
        fill: 'none',
        stroke: spec.stroke,
        'stroke-width': spec.strokeWidth,
        'stroke-dasharray': spec.strokeDasharray,
      })
    );
  }

  // 2. Parent-Child orthogonal edges (Union -> Child Member)
  for (const edge of Object.values(state.edges)) {
    const uPos = layout.unionPositions[edge.unionId];
    const cPos = layout.memberPositions[edge.childId];
    if (!uPos || !cPos) continue;

    const start = getUnionHandleCoords(uPos, 'bottom');
    const end = { x: cPos.x + MEMBER_WIDTH / 2, y: cPos.y };
    const spec = PARENT_CHILD_VISUAL_SPECS[edge.type];
    const { path, labelX, labelY } = buildVerticalOrthogonalPath(
      start.x,
      start.y,
      end.x,
      end.y
    );

    edgesGroup.appendChild(
      createSvgEl('path', {
        d: path,
        fill: 'none',
        stroke: spec.stroke,
        'stroke-width': spec.strokeWidth,
        'stroke-dasharray': spec.strokeDasharray,
      })
    );

    if (edge.type === 'adoption') {
      edgesGroup.appendChild(
        createSvgEl('rect', {
          x: labelX - 24,
          y: labelY - 8,
          width: 48,
          height: 16,
          rx: 8,
          fill: '#ffffff',
          stroke: '#cbd5e1',
          'stroke-width': 1,
        })
      );
      const lbl = createSvgEl('text', {
        x: labelX,
        y: labelY + 3,
        'text-anchor': 'middle',
        'font-size': 8.5,
        'font-family': 'Helvetica, Arial, sans-serif',
        fill: '#475569',
      });
      lbl.textContent = 'Adopted';
      edgesGroup.appendChild(lbl);
    }
  }

  // 3. Union center glyphs
  const unionsGroup = createSvgEl('g');
  svg.appendChild(unionsGroup);

  for (const [uid, uPos] of Object.entries(layout.unionPositions)) {
    const union = state.unions[uid];
    if (!union) continue;
    appendUnionGlyph(
      unionsGroup,
      uPos.x + UNION_SIZE / 2,
      uPos.y + UNION_SIZE / 2,
      union.status
    );
  }

  // 4. Member cards
  const membersGroup = createSvgEl('g');
  svg.appendChild(membersGroup);

  let clipCounter = 0;
  for (const [mid, pos] of Object.entries(layout.memberPositions)) {
    const member: Member | undefined = state.members[mid];
    if (!member) continue;

    const isDeceased = typeof member.deathYear === 'number';
    const cardGroup = createSvgEl('g');
    membersGroup.appendChild(cardGroup);

    // Card rect
    cardGroup.appendChild(
      createSvgEl('rect', {
        x: pos.x,
        y: pos.y,
        width: MEMBER_WIDTH,
        height: MEMBER_HEIGHT,
        rx: 12,
        fill: isDeceased ? '#f1f5f9' : '#ffffff',
        stroke: isDeceased ? '#94a3b8' : '#cbd5e1',
        'stroke-width': 1.5,
      })
    );

    // Avatar circle
    const avatarCx = pos.x + 36;
    const avatarCy = pos.y + MEMBER_HEIGHT / 2;
    const avatarR = 22;

    const jpegDataUrl = member.photoId ? jpegByPhotoId.get(member.photoId) : undefined;
    if (jpegDataUrl) {
      const clipId = `avatar-clip-${++clipCounter}`;
      const clipPath = createSvgEl('clipPath', { id: clipId });
      clipPath.appendChild(
        createSvgEl('circle', { cx: avatarCx, cy: avatarCy, r: avatarR })
      );
      defs.appendChild(clipPath);

      cardGroup.appendChild(
        createSvgEl('image', {
          x: avatarCx - avatarR,
          y: avatarCy - avatarR,
          width: avatarR * 2,
          height: avatarR * 2,
          href: jpegDataUrl,
          preserveAspectRatio: 'xMidYMid slice',
          'clip-path': `url(#${clipId})`,
        })
      );
      cardGroup.appendChild(
        createSvgEl('circle', {
          cx: avatarCx,
          cy: avatarCy,
          r: avatarR,
          fill: 'none',
          stroke: '#cbd5e1',
          'stroke-width': 1.25,
        })
      );
    } else {
      cardGroup.appendChild(
        createSvgEl('circle', {
          cx: avatarCx,
          cy: avatarCy,
          r: avatarR,
          fill: isDeceased ? '#e2e8f0' : '#f1f5f9',
          stroke: '#cbd5e1',
          'stroke-width': 1.25,
        })
      );
      const initials = createSvgEl('text', {
        x: avatarCx,
        y: avatarCy + 4.5,
        'text-anchor': 'middle',
        'font-size': 12,
        'font-weight': 'bold',
        'font-family': 'Helvetica, Arial, sans-serif',
        fill: '#475569',
      });
      initials.textContent = getInitials(member.name);
      cardGroup.appendChild(initials);
    }

    // Text block
    const textX = pos.x + 70;
    const lifespan = formatLifespan(member.birthYear, member.deathYear);
    const hasNotes = Boolean(member.notes && member.notes.trim().length > 0);

    const nameY = lifespan || hasNotes ? pos.y + 44 : pos.y + 58;
    const nameEl = createSvgEl('text', {
      x: textX,
      y: nameY,
      'font-size': 12.5,
      'font-weight': 'bold',
      'font-family': 'Helvetica, Arial, sans-serif',
      fill: '#0f172a',
    });
    nameEl.textContent = truncateText(member.name, 22);
    cardGroup.appendChild(nameEl);

    if (lifespan) {
      const spanEl = createSvgEl('text', {
        x: textX,
        y: nameY + 18,
        'font-size': 10.5,
        'font-family': 'Helvetica, Arial, sans-serif',
        fill: '#475569',
      });
      spanEl.textContent = lifespan;
      cardGroup.appendChild(spanEl);
    }

    if (hasNotes && member.notes) {
      const noteEl = createSvgEl('text', {
        x: textX,
        y: nameY + (lifespan ? 34 : 18),
        'font-size': 9,
        'font-family': 'Helvetica, Arial, sans-serif',
        fill: '#64748b',
      });
      noteEl.textContent = truncateText(member.notes.trim(), 26);
      cardGroup.appendChild(noteEl);
    }
  }

  return { svg, minX, minY, contentWidth, contentHeight };
}

/**
 * Builds a clean vector SVG legend footer matching Section 5.1 & 5.2.
 */
function buildLegendSvg(width: number, treeName: string, subtitle?: string): SVGSVGElement {
  const svg = createSvgEl('svg', {
    xmlns: SVG_NS,
    width,
    height: LEGEND_HEIGHT,
    viewBox: `0 0 ${width} ${LEGEND_HEIGHT}`,
  });

  svg.appendChild(
    createSvgEl('rect', {
      x: 0,
      y: 0,
      width,
      height: LEGEND_HEIGHT,
      fill: '#ffffff',
    })
  );
  svg.appendChild(
    createSvgEl('line', {
      x1: 0,
      y1: 1,
      x2: width,
      y2: 1,
      stroke: '#cbd5e1',
      'stroke-width': 1,
    })
  );

  const items: Array<{ label: string; draw: (x: number, y: number) => void }> = [
    ...(
      ['married', 'divorced', 'separated', 'widowed', 'unknown'] as UnionStatus[]
    ).map((status) => ({
      label: UNION_VISUAL_SPECS[status].label,
      draw: (x: number, y: number) => {
        const spec = UNION_VISUAL_SPECS[status];
        svg.appendChild(
          createSvgEl('line', {
            x1: x,
            y1: y,
            x2: x + 28,
            y2: y,
            stroke: spec.stroke,
            'stroke-width': 2,
            'stroke-dasharray': spec.strokeDasharray,
          })
        );
        appendUnionGlyph(svg, x + 14, y, status);
      },
    })),
    {
      label: 'Biological',
      draw: (x: number, y: number) => {
        svg.appendChild(
          createSvgEl('line', {
            x1: x,
            y1: y,
            x2: x + 26,
            y2: y,
            stroke: PARENT_CHILD_VISUAL_SPECS.descendant.stroke,
            'stroke-width': 2,
          })
        );
      },
    },
    {
      label: 'Adopted',
      draw: (x: number, y: number) => {
        svg.appendChild(
          createSvgEl('line', {
            x1: x,
            y1: y,
            x2: x + 26,
            y2: y,
            stroke: PARENT_CHILD_VISUAL_SPECS.adoption.stroke,
            'stroke-width': 2,
            'stroke-dasharray': PARENT_CHILD_VISUAL_SPECS.adoption.strokeDasharray,
          })
        );
      },
    },
  ];

  const startX = 16;
  const itemSpacing = Math.min(115, Math.max(76, (width - 32) / items.length));
  items.forEach((item, idx) => {
    const ix = startX + idx * itemSpacing;
    const iy = 24;
    item.draw(ix, iy);
    const labelEl = createSvgEl('text', {
      x: ix + 34,
      y: iy + 3.5,
      'font-size': 9,
      'font-family': 'Helvetica, Arial, sans-serif',
      fill: '#334155',
    });
    labelEl.textContent = item.label;
    svg.appendChild(labelEl);
  });

  const footerText = createSvgEl('text', {
    x: 16,
    y: LEGEND_HEIGHT - 12,
    'font-size': 8.5,
    'font-family': 'Helvetica, Arial, sans-serif',
    fill: '#64748b',
  });
  footerText.textContent = subtitle
    ? `${treeName} • ${subtitle}`
    : `${treeName} • Generated locally by Family Tree Builder`;
  svg.appendChild(footerText);

  return svg;
}

/**
 * Exports the family tree as a vector PDF using jsPDF + svg2pdf.js (Section 6.1).
 * Supports both:
 * 1. Single-Page Fit (dynamic page size matching bounding box + margins + legend footer)
 * 2. Tiled Multi-Page (A4 / Letter grid with subtle overlap, cut marks, and Row/Col coordinates)
 */
export async function exportTreeAsPdf(
  state: FamilyTreeState,
  options: PdfExportOptions
): Promise<string> {
  const memberIds = new Set(Object.keys(state.members));
  const unionIds = new Set(Object.keys(state.unions));
  const edgeIds = new Set(Object.keys(state.edges));

  const [layout, allPhotos] = await Promise.all([
    computeFamilyLayout(
      state.members,
      state.unions,
      state.edges,
      memberIds,
      unionIds,
      edgeIds,
      options.childOrderMode ?? 'auto'
    ),
    getAllPhotoBlobs(),
  ]);

  // Convert referenced photos to JPEG data URLs for universal PDF embedding
  const jpegByPhotoId = new Map<string, string>();
  const referencedIds = new Set<string>();
  for (const m of Object.values(state.members)) {
    if (m.photoId) referencedIds.add(m.photoId);
  }
  await Promise.all(
    allPhotos
      .filter((p) => referencedIds.has(p.id))
      .map(async (p) => {
        const dataUrl = await photoBlobToJpegDataUrl(p);
        if (dataUrl) jpegByPhotoId.set(p.id, dataUrl);
      })
  );

  const { svg, minX, minY, contentWidth, contentHeight } = buildGraphSvg(
    state,
    layout,
    jpegByPhotoId
  );

  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `family-tree-${dateStamp}.pdf`;

  if (options.mode === 'single-page') {
    const margin = 24;
    const pageW = Math.max(620, contentWidth + margin * 2);
    const pageH = HEADER_HEIGHT + contentHeight + LEGEND_HEIGHT + margin * 2;

    const pdf = new jsPDF({
      orientation: pageW >= pageH ? 'landscape' : 'portrait',
      unit: 'pt',
      format: [pageW, pageH],
    });

    // Header
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(16);
    pdf.setTextColor(15, 23, 42);
    pdf.text(state.treeName, margin, margin + 22);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      `Exported ${dateStamp} • ${memberIds.size} members`,
      margin,
      margin + 37
    );

    // Vector Graph
    await svg2pdf(svg, pdf, {
      x: margin,
      y: margin + HEADER_HEIGHT,
      width: contentWidth,
      height: contentHeight,
      loadExternalStyleSheets: false,
    });

    // Vector Legend Footer
    const legendSvg = buildLegendSvg(pageW - margin * 2, state.treeName);
    await svg2pdf(legendSvg, pdf, {
      x: margin,
      y: pageH - margin - LEGEND_HEIGHT,
      width: pageW - margin * 2,
      height: LEGEND_HEIGHT,
      loadExternalStyleSheets: false,
    });

    const blob = pdf.output('blob');
    triggerBlobDownload(blob, filename);
    return filename;
  }

  // Tiled Multi-Page Mode (A4 / Letter)
  const basePaper = PAPER_DIMENSIONS_PT[options.paperSize];
  const pageW =
    options.orientation === 'landscape' ? basePaper.height : basePaper.width;
  const pageH =
    options.orientation === 'landscape' ? basePaper.width : basePaper.height;

  const margin = 30;
  const tileHeaderH = 26;
  const tileFooterH = LEGEND_HEIGHT;
  const printableW = pageW - margin * 2;
  const printableH = pageH - margin * 2 - tileHeaderH - tileFooterH;

  // Use a clean legible print scale (~0.75 pt per px) with 18pt overlap between adjacent tiles
  const scale = 0.78;
  const overlapScene = 24;
  const tileSceneW = printableW / scale;
  const tileSceneH = printableH / scale;
  const stepSceneW = Math.max(80, tileSceneW - overlapScene);
  const stepSceneH = Math.max(80, tileSceneH - overlapScene);

  const cols = Math.max(1, Math.ceil((contentWidth - overlapScene) / stepSceneW));
  const rows = Math.max(1, Math.ceil((contentHeight - overlapScene) / stepSceneH));

  const pdf = new jsPDF({
    orientation: options.orientation,
    unit: 'pt',
    format: options.paperSize,
  });

  let isFirstPage = true;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (!isFirstPage) {
        pdf.addPage(options.paperSize, options.orientation);
      }
      isFirstPage = false;

      const tileX = minX + col * stepSceneW;
      const tileY = minY + row * stepSceneH;

      // Clone the SVG and slice via viewBox for this exact tile
      const tileSvg = svg.cloneNode(true) as SVGSVGElement;
      tileSvg.setAttribute('width', String(tileSceneW));
      tileSvg.setAttribute('height', String(tileSceneH));
      tileSvg.setAttribute(
        'viewBox',
        `${tileX} ${tileY} ${tileSceneW} ${tileSceneH}`
      );

      // Header with tile coordinate (Row R, Col C)
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(15, 23, 42);
      pdf.text(state.treeName, margin, margin + 12);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.setTextColor(71, 85, 105);
      const coordLabel = `Row ${row + 1}, Col ${col + 1}  (Page ${row * cols + col + 1} of ${rows * cols})`;
      pdf.text(coordLabel, pageW - margin, margin + 12, { align: 'right' });

      const contentTop = margin + tileHeaderH;

      // Render tiled SVG slice
      await svg2pdf(tileSvg, pdf, {
        x: margin,
        y: contentTop,
        width: printableW,
        height: printableH,
        loadExternalStyleSheets: false,
      });

      // Subtle print frame & corner cut/alignment marks
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.5);
      pdf.rect(margin, contentTop, printableW, printableH);

      const markLen = 8;
      pdf.setDrawColor(100, 116, 139);
      pdf.setLineWidth(0.75);
      // Top-left cut mark
      pdf.line(margin - markLen, contentTop, margin - 2, contentTop);
      pdf.line(margin, contentTop - markLen, margin, contentTop - 2);
      // Top-right cut mark
      pdf.line(margin + printableW + 2, contentTop, margin + printableW + markLen, contentTop);
      pdf.line(margin + printableW, contentTop - markLen, margin + printableW, contentTop - 2);
      // Bottom-left cut mark
      pdf.line(margin - markLen, contentTop + printableH, margin - 2, contentTop + printableH);
      pdf.line(margin, contentTop + printableH + 2, margin, contentTop + printableH + markLen);
      // Bottom-right cut mark
      pdf.line(
        margin + printableW + 2,
        contentTop + printableH,
        margin + printableW + markLen,
        contentTop + printableH
      );
      pdf.line(
        margin + printableW,
        contentTop + printableH + 2,
        margin + printableW,
        contentTop + printableH + markLen
      );

      // Legend Footer
      const legendSvg = buildLegendSvg(
        printableW,
        state.treeName,
        `${options.paperSize.toUpperCase()} Tiled • Row ${row + 1}, Col ${col + 1}`
      );
      await svg2pdf(legendSvg, pdf, {
        x: margin,
        y: pageH - margin - tileFooterH,
        width: printableW,
        height: tileFooterH,
        loadExternalStyleSheets: false,
      });
    }
  }

  const blob = pdf.output('blob');
  triggerBlobDownload(blob, filename);
  return filename;
}
