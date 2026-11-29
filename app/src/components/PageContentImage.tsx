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
const MAX_PREVIEW_SIDE_PX = 1200;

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

function useBalancedThumbnailSrc(
  rawSrc: string | undefined,
  shadowBalance: ShadowBalanceSettings
): string | undefined {
  const active = Boolean(shadowBalance.enabled && shadowBalance.strength > 0 && rawSrc && !isJsdomEnv());
  const cacheKey = useMemo(
    () =>
      active && rawSrc
        ? `${hashSrcKey(rawSrc)}|${shadowBalance.strength}|${shadowBalance.radius}|${shadowBalance.whitePoint}|${shadowBalance.textClarity}`
        : '',
    [
      active,
      rawSrc,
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
        const scale = Math.min(1, MAX_PREVIEW_SIDE_PX / Math.max(natW, natH));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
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
  const effectiveSrc = useBalancedThumbnailSrc(
    page.isBlankPage && page.sourcePageNumber === 0 ? undefined : page.thumbnailDataUrl,
    shadowBalance
  );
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
      <img draggable={false} src={effectiveSrc} alt="" aria-hidden="true"
        data-shadow-balanced={shadowBalance.enabled ? 'true' : undefined}
        style={{
          ...pageImageStyle(page, rotation, width, height, cropBoxOverride),
          filter: filterStyle,
          ...(pageOpacity !== undefined ? { opacity: pageOpacity } : {}),
        }}
        className="max-w-none select-none pointer-events-none" />
    </>
  );
}
