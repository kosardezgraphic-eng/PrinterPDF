import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import type {
  CellEffectsOverride,
  EffectsSettings,
  PageItem,
  PagePerPageOverrides,
  PageRotation,
  ShadowBalanceSettings,
} from '@shared/models';
import {
  buildCssFilterForPage,
  buildSvgEffectFilterSpec,
  needsExactSvgEffectFilter,
  resolvePageShadowBalance,
  type SvgEffectFilterSpec,
} from '../engine/effectsPipeline';
import { balanceDocumentIlluminationRgba } from '../engine/shadowRemoval';
import { pageCropFractions, rotateInsets } from '../engine/pageGeometry';

const isJsdomEnv = (): boolean =>
  typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);

const BALANCED_PREVIEW_CACHE_MAX = 48;
const balancedPreviewCache = new Map<string, string>();
const MAX_PREVIEW_SIDE_PX = 2600;
const MIN_BALANCED_PREVIEW_SIDE_PX = 960;

const RASTER_CACHE_MAX_ENTRIES = 32;
const RASTER_CACHE_MAX_BYTES = 48 * 1024 * 1024;
interface RasterPreviewCacheEntry {
  url: string;
  bytes: number;
}
const rasterPreviewCache = new Map<string, RasterPreviewCacheEntry>();
let rasterPreviewCacheBytes = 0;

/**
 * Computes the true uncropped, unrotated CSS box dimensions that `pageImageStyle` draws into,
 * so cropped or rotated PDFs/images request full-detail resolution instead of stretching small bitmaps.
 */
export function crispContentCssSize(
  page: PageItem,
  width: number,
  height: number,
  rotation: PageRotation = 0,
  cropBoxOverride?: PagePerPageOverrides['cropBoxMm']
): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const crop = rotateInsets(pageCropFractions(page, cropBoxOverride), rotation);
  const remainW = Math.max(0.05, 1 - crop.left - crop.right);
  const remainH = Math.max(0.05, 1 - crop.top - crop.bottom);
  const fullW = width / remainW;
  const fullH = height / remainH;
  const ninety = rotation % 180 !== 0;
  return { width: ninety ? fullH : fullW, height: ninety ? fullW : fullH };
}

/**
 * Picks an adaptive device-pixel side bucket (between `minSide` and `maxSide`) matched to display
 * dimensions × DPR so zoomed sheets stay sharp without bloating thumbnail memory.
 */
export function adaptiveRasterTargetSide(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio = 1,
  minSide = MIN_BALANCED_PREVIEW_SIDE_PX,
  maxSide = MAX_PREVIEW_SIDE_PX,
  step = 256
): number {
  const dpr = Math.min(2, Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1));
  const raw = Math.max(1, Math.max(cssWidth, cssHeight) * dpr);
  const bucketed = Math.ceil(raw / step) * step;
  return Math.min(maxSide, Math.max(minSide, bucketed));
}

function hashSrcKey(src: string): string {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(src.length / 64));
  for (let i = 0; i < src.length; i += step) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${src.length}:${(h >>> 0).toString(36)}:${src.slice(-24)}`;
}

function getCachedBalancedPreview(key: string): string | undefined {
  const hit = balancedPreviewCache.get(key);
  if (!hit) return undefined;
  balancedPreviewCache.delete(key);
  balancedPreviewCache.set(key, hit);
  return hit;
}

function setCachedBalancedPreview(key: string, value: string): void {
  if (balancedPreviewCache.has(key)) {
    balancedPreviewCache.delete(key);
  } else if (balancedPreviewCache.size >= BALANCED_PREVIEW_CACHE_MAX) {
    const oldest = balancedPreviewCache.keys().next().value;
    if (oldest !== undefined) balancedPreviewCache.delete(oldest);
  }
  balancedPreviewCache.set(key, value);
}

function getCachedRasterPreview(key: string): string | undefined {
  const hit = rasterPreviewCache.get(key);
  if (!hit) return undefined;
  rasterPreviewCache.delete(key);
  rasterPreviewCache.set(key, hit);
  return hit.url;
}

function evictRasterPreviewEntry(key: string, entry: RasterPreviewCacheEntry): void {
  rasterPreviewCache.delete(key);
  rasterPreviewCacheBytes = Math.max(0, rasterPreviewCacheBytes - entry.bytes);
  if (entry.url.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(entry.url);
  }
}

function setCachedRasterPreview(key: string, url: string, bytes: number): void {
  const existing = rasterPreviewCache.get(key);
  if (existing) evictRasterPreviewEntry(key, existing);
  while (
    rasterPreviewCache.size >= RASTER_CACHE_MAX_ENTRIES ||
    (rasterPreviewCache.size > 0 && rasterPreviewCacheBytes + bytes > RASTER_CACHE_MAX_BYTES)
  ) {
    const oldest = rasterPreviewCache.entries().next().value as [string, RasterPreviewCacheEntry] | undefined;
    if (!oldest) break;
    evictRasterPreviewEntry(oldest[0], oldest[1]);
  }
  rasterPreviewCache.set(key, { url, bytes });
  rasterPreviewCacheBytes += bytes;
}

function useBalancedThumbnailSrc(
  rawSrc: string | undefined,
  shadowBalance: ShadowBalanceSettings,
  targetCssWidth: number,
  targetCssHeight: number
): string | undefined {
  const active = Boolean(shadowBalance.enabled && shadowBalance.strength > 0 && rawSrc && !isJsdomEnv());
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const targetMaxSide = adaptiveRasterTargetSide(targetCssWidth, targetCssHeight, dpr);
  const cacheKey = useMemo(
    () =>
      active && rawSrc
        ? `${hashSrcKey(rawSrc)}|${targetMaxSide}|${shadowBalance.strength}|${shadowBalance.radius}|${shadowBalance.whitePoint}|${shadowBalance.textClarity}`
        : '',
    [
      active,
      rawSrc,
      targetMaxSide,
      shadowBalance.strength,
      shadowBalance.radius,
      shadowBalance.whitePoint,
      shadowBalance.textClarity,
    ]
  );

  const syncHit = cacheKey ? getCachedBalancedPreview(cacheKey) : undefined;
  const [asyncResult, setAsyncResult] = useState<{ key: string; url: string } | null>(null);
  const lastValidRef = useRef<{ rawSrc: string; url: string } | null>(null);

  useEffect(() => {
    if (!active || !rawSrc || !cacheKey) {
      lastValidRef.current = null;
      return;
    }
    const cached = getCachedBalancedPreview(cacheKey);
    if (cached) {
      lastValidRef.current = { rawSrc, url: cached };
      return;
    }

    if (typeof document === 'undefined' || typeof Image === 'undefined') return;
    let cancelled = false;
    const delayMs = lastValidRef.current?.rawSrc === rawSrc ? 28 : 0;

    const timer = setTimeout(() => {
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const natW = Math.max(1, img.naturalWidth || img.width);
        const natH = Math.max(1, img.naturalHeight || img.height);
        const scale = Math.min(1, targetMaxSide / Math.max(natW, natH));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const balanced = balanceDocumentIlluminationRgba(imgData.data, w, h, shadowBalance);
        imgData.data.set(balanced);
        ctx.putImageData(imgData, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        canvas.width = 0;
        canvas.height = 0;
        if (cancelled) return;
        setCachedBalancedPreview(cacheKey, dataUrl);
        lastValidRef.current = { rawSrc, url: dataUrl };
        setAsyncResult({ key: cacheKey, url: dataUrl });
      };
      img.src = rawSrc;
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    active,
    rawSrc,
    cacheKey,
    targetMaxSide,
    shadowBalance.enabled,
    shadowBalance.strength,
    shadowBalance.radius,
    shadowBalance.whitePoint,
    shadowBalance.textClarity,
  ]);

  if (!active || !rawSrc) return rawSrc;
  if (syncHit) return syncHit;
  if (asyncResult?.key === cacheKey) return asyncResult.url;
  if (lastValidRef.current?.rawSrc === rawSrc) return lastValidRef.current.url;
  return rawSrc;
}

/**
 * Produces a sharp, memory-bounded mip-sampled bitmap URL when displaying high-megapixel raster
 * scans significantly smaller than their native pixel dimensions (avoiding blurry single-pass CSS
 * downscaling and 100 MB GPU textures), while leaving zoomed-in views and SVGs at native pixels.
 */
function useOptimizedRasterPreviewSrc(
  rawSrc: string | undefined,
  cssWidth: number,
  cssHeight: number,
  skip: boolean
): {
  src: string | undefined;
  imgRef: React.RefObject<HTMLImageElement | null>;
  onNaturalSize: (naturalWidth: number, naturalHeight: number) => void;
} {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [asyncResult, setAsyncResult] = useState<{ key: string; url: string } | null>(null);

  const isSvg = Boolean(rawSrc && (rawSrc.startsWith('data:image/svg+xml') || /\.svg(\?|$)/i.test(rawSrc)));
  const eligible = Boolean(
    !skip &&
    !isJsdomEnv() &&
    !isSvg &&
    rawSrc &&
    cssWidth > 0 &&
    cssHeight > 0 &&
    typeof createImageBitmap === 'function' &&
    typeof document !== 'undefined'
  );

  useEffect(() => {
    setNaturalSize(null);
  }, [rawSrc]);

  useEffect(() => {
    const el = imgRef.current;
    if (!eligible || !el) return;
    if (typeof IntersectionObserver !== 'function') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setVisible(entry.isIntersecting);
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [eligible, rawSrc]);

  const dpr = typeof window === 'undefined' ? 1 : Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const reqW = naturalSize
    ? Math.min(naturalSize.w, Math.max(128, Math.min(MAX_PREVIEW_SIDE_PX, Math.ceil((cssWidth * dpr) / 128) * 128)))
    : 0;
  const reqH = naturalSize
    ? Math.min(naturalSize.h, Math.max(128, Math.min(MAX_PREVIEW_SIDE_PX, Math.ceil((cssHeight * dpr) / 128) * 128)))
    : 0;
  const needsDownsample = Boolean(
    eligible &&
    visible &&
    naturalSize &&
    naturalSize.w * naturalSize.h > 1_000_000 &&
    (naturalSize.w > reqW * 1.45 || naturalSize.h > reqH * 1.45)
  );
  const cacheKey = needsDownsample && rawSrc ? `${hashSrcKey(rawSrc)}|${reqW}x${reqH}` : '';
  const syncHit = cacheKey ? getCachedRasterPreview(cacheKey) : undefined;

  useEffect(() => {
    if (!needsDownsample || !rawSrc || !cacheKey || !naturalSize) return;
    if (getCachedRasterPreview(cacheKey)) return;

    let cancelled = false;
    const scale = Math.min(reqW / naturalSize.w, reqH / naturalSize.h);
    const targetW = Math.max(1, Math.round(naturalSize.w * scale));
    const targetH = Math.max(1, Math.round(naturalSize.h * scale));

    const img = new Image();
    img.decoding = 'async';
    img.onload = async () => {
      if (cancelled) return;
      try {
        const bmp = await createImageBitmap(img, {
          resizeWidth: targetW,
          resizeHeight: targetH,
          resizeQuality: 'high',
        });
        if (cancelled) {
          bmp.close();
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          bmp.close();
          return;
        }
        ctx.drawImage(bmp, 0, 0, targetW, targetH);
        bmp.close();
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
        canvas.width = 0;
        canvas.height = 0;
        if (!blob || cancelled) return;
        const objectUrl = URL.createObjectURL(blob);
        setCachedRasterPreview(cacheKey, objectUrl, targetW * targetH * 4);
        setAsyncResult({ key: cacheKey, url: objectUrl });
      } catch {
        // Fall back transparently to raw source if browser lacks bitmap resize options
      }
    };
    img.src = rawSrc;

    return () => {
      cancelled = true;
    };
  }, [needsDownsample, rawSrc, cacheKey, naturalSize, reqW, reqH]);

  const onNaturalSize = (w: number, h: number) => {
    if (!eligible || w <= 0 || h <= 0) return;
    setNaturalSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
  };

  if (!needsDownsample) return { src: rawSrc, imgRef, onNaturalSize };
  if (syncHit) return { src: syncHit, imgRef, onNaturalSize };
  if (asyncResult?.key === cacheKey) return { src: asyncResult.url, imgRef, onNaturalSize };
  return { src: rawSrc, imgRef, onNaturalSize };
}

/** Identical crop and rotation mapping for the canvas and its sidebar preview. */
export function pageImageStyle(
  page: PageItem,
  rotation: PageRotation,
  width: number,
  height: number,
  cropBoxOverride?: PagePerPageOverrides['cropBoxMm']
): CSSProperties {
  const crop = rotateInsets(pageCropFractions(page, cropBoxOverride), rotation);
  const fullW = width / (1 - crop.left - crop.right);
  const fullH = height / (1 - crop.top - crop.bottom);
  const ninety = rotation % 180 !== 0;
  return {
    position: 'absolute',
    left: `${100 * fullW * (0.5 - crop.left) / width}%`,
    top: `${100 * fullH * (0.5 - crop.top) / height}%`,
    width: `${100 * (ninety ? fullH : fullW) / width}%`,
    height: `${100 * (ninety ? fullW : fullH) / height}%`,
    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
  };
}

export function SvgEffectFilterDef({ id, spec }: { id: string; spec: SvgEffectFilterSpec }) {
  let prev = 'SourceGraphic';
  const primitives: ReactElement[] = [];

  if (spec.toneTableValues) {
    const out = 'fxTone';
    primitives.push(
      <feComponentTransfer key={out} in={prev} result={out}>
        <feFuncR type="table" tableValues={spec.toneTableValues} />
        <feFuncG type="table" tableValues={spec.toneTableValues} />
        <feFuncB type="table" tableValues={spec.toneTableValues} />
        <feFuncA type="identity" />
      </feComponentTransfer>
    );
    prev = out;
  }

  if (spec.grayscale) {
    const out = 'fxGray';
    primitives.push(
      <feColorMatrix
        key={out}
        in={prev}
        result={out}
        type="matrix"
        values="0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0"
      />
    );
    prev = out;
  }

  if (spec.blackTextTableValues) {
    primitives.push(
      <feComponentTransfer key="fxBtMask" in={prev} result="fxBtMask">
        <feFuncR type="discrete" tableValues={spec.blackTextTableValues} />
        <feFuncG type="discrete" tableValues={spec.blackTextTableValues} />
        <feFuncB type="discrete" tableValues={spec.blackTextTableValues} />
        <feFuncA type="identity" />
      </feComponentTransfer>,
      <feColorMatrix
        key="fxBtGate"
        in="fxBtMask"
        result="fxBtGate"
        type="matrix"
        values="100 100 100 0 0  100 100 100 0 0  100 100 100 0 0  0 0 0 0 1"
      />,
      <feComposite
        key="fxBtApply"
        in={prev}
        in2="fxBtGate"
        result="fxBt"
        operator="arithmetic"
        k1="1"
        k2="0"
        k3="0"
        k4="0"
      />
    );
    prev = 'fxBt';
  }

  if (spec.thresholdTableValues) {
    const out = 'fxThresh';
    primitives.push(
      <feComponentTransfer key={out} in={prev} result={out}>
        <feFuncR type="discrete" tableValues={spec.thresholdTableValues} />
        <feFuncG type="discrete" tableValues={spec.thresholdTableValues} />
        <feFuncB type="discrete" tableValues={spec.thresholdTableValues} />
        <feFuncA type="identity" />
      </feComponentTransfer>
    );
    prev = out;
  }

  if (spec.invert) {
    const out = 'fxInvert';
    primitives.push(
      <feComponentTransfer key={out} in={prev} result={out}>
        <feFuncR type="linear" slope="-1" intercept="1" />
        <feFuncG type="linear" slope="-1" intercept="1" />
        <feFuncB type="linear" slope="-1" intercept="1" />
        <feFuncA type="identity" />
      </feComponentTransfer>
    );
  }

  return (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      style={{ position: 'absolute', width: 0, height: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      <defs>
        <filter id={id} colorInterpolationFilters="sRGB">
          {primitives}
        </filter>
      </defs>
    </svg>
  );
}

export function useExactPageFilter(
  page: PageItem,
  effects: EffectsSettings,
  cellEffects?: CellEffectsOverride
): {
  filterStyle: string;
  svgFilterId: string | null;
  svgFilterSpec: SvgEffectFilterSpec | null;
} {
  const reactId = useId();
  const useExact = !isJsdomEnv() && needsExactSvgEffectFilter(page, effects, cellEffects);
  const spec = useMemo(
    () => (useExact ? buildSvgEffectFilterSpec(page, effects, cellEffects) : null),
    [useExact, page, effects, cellEffects]
  );
  if (useExact && spec) {
    const svgFilterId = `ps-fx-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    return { filterStyle: `url(#${svgFilterId})`, svgFilterId, svgFilterSpec: spec };
  }
  return { filterStyle: buildCssFilterForPage(page, effects, cellEffects), svgFilterId: null, svgFilterSpec: null };
}

export function PageContentImage({ page, effects, rotation, width, height, cellEffects, cropBoxOverride }: {
  page: PageItem;
  effects: EffectsSettings;
  rotation: PageRotation;
  width: number;
  height: number;
  cellEffects?: CellEffectsOverride;
  cropBoxOverride?: PagePerPageOverrides['cropBoxMm'];
}) {
  const { filterStyle, svgFilterId, svgFilterSpec } = useExactPageFilter(page, effects, cellEffects);
  const shadowBalance = resolvePageShadowBalance(page, effects, cellEffects);
  const contentBox = useMemo(
    () => crispContentCssSize(page, width, height, rotation, cropBoxOverride),
    [page, width, height, rotation, cropBoxOverride]
  );
  const rawSrc = page.isBlankPage && page.sourcePageNumber === 0 ? undefined : page.thumbnailDataUrl;
  const balancedSrc = useBalancedThumbnailSrc(
    rawSrc,
    shadowBalance,
    contentBox.width,
    contentBox.height
  );
  const shadowActive = Boolean(shadowBalance.enabled && shadowBalance.strength > 0);
  const optimized = useOptimizedRasterPreviewSrc(
    balancedSrc,
    contentBox.width,
    contentBox.height,
    shadowActive
  );
  const effectiveSrc = shadowActive ? balancedSrc : optimized.src;
  if (width <= 0 || height <= 0) return null;
  const pageOpacity =
    typeof page.overrides?.opacity === 'number' &&
    Number.isFinite(page.overrides.opacity) &&
    page.overrides.opacity < 0.999
      ? Math.max(0.05, Math.min(1, page.overrides.opacity))
      : undefined;
  if (page.isBlankPage && page.sourcePageNumber === 0) {
    return (
      <>
        {svgFilterId && svgFilterSpec && <SvgEffectFilterDef id={svgFilterId} spec={svgFilterSpec} />}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-white"
          style={{ filter: filterStyle, ...(pageOpacity !== undefined ? { opacity: pageOpacity } : {}) }}
        />
      </>
    );
  }
  if (!effectiveSrc) return null;
  return (
    <>
      {svgFilterId && svgFilterSpec && <SvgEffectFilterDef id={svgFilterId} spec={svgFilterSpec} />}
      <img
        ref={optimized.imgRef}
        draggable={false}
        decoding="async"
        src={effectiveSrc}
        onLoad={(e) => {
          if (effectiveSrc === rawSrc) {
            optimized.onNaturalSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
          }
        }}
        alt=""
        aria-hidden="true"
        data-shadow-balanced={shadowBalance.enabled ? 'true' : undefined}
        style={{
          ...pageImageStyle(page, rotation, width, height, cropBoxOverride),
          filter: filterStyle,
          ...(pageOpacity !== undefined ? { opacity: pageOpacity } : {}),
        }}
        className="max-w-none select-none pointer-events-none"
      />
    </>
  );
}
