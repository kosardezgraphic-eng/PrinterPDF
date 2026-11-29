/**
 * PrintStudio Pro — Non-Destructive Effects Pipeline (E1 - E2, E5)
 * Order: Brightness/Contrast → Gamma → Sharpness → Grayscale → Black Text → B&W Threshold → Invert
 * Identical semantics across Live Preview (GPU/CSS), Raster Print, and PDF Export.
 */

import type {
  CellEffectsOverride,
  EffectsSettings,
  PageItem,
  PagePerPageOverrides,
  ShadowBalanceSettings,
} from '@shared/models';
import {
  balanceDocumentIlluminationRgba,
  DEFAULT_SHADOW_BALANCE,
  normalizeShadowBalance,
} from './shadowRemoval';

export { DEFAULT_SHADOW_BALANCE, normalizeShadowBalance };

export function mergePageAndCellOverrides(
  pageOverrides?: PagePerPageOverrides,
  cellEffects?: CellEffectsOverride
): PagePerPageOverrides | undefined {
  if (!pageOverrides && !cellEffects) return undefined;
  if (!cellEffects) return pageOverrides;
  const mergedShadow =
    pageOverrides?.shadowBalance || cellEffects.shadowBalance
      ? {
          ...(pageOverrides?.shadowBalance ?? {}),
          ...(cellEffects.shadowBalance ?? {}),
        }
      : undefined;
  return {
    ...(pageOverrides ?? {}),
    ...(cellEffects.invert !== undefined ? { invert: cellEffects.invert } : {}),
    ...(cellEffects.grayscale !== undefined ? { grayscale: cellEffects.grayscale } : {}),
    ...(cellEffects.threshold !== undefined ? { threshold: cellEffects.threshold } : {}),
    ...(cellEffects.thresholdValue !== undefined ? { thresholdValue: cellEffects.thresholdValue } : {}),
    ...(cellEffects.blackText !== undefined ? { blackText: cellEffects.blackText } : {}),
    ...(cellEffects.brightness !== undefined ? { brightness: cellEffects.brightness } : {}),
    ...(cellEffects.contrast !== undefined ? { contrast: cellEffects.contrast } : {}),
    ...(cellEffects.gamma !== undefined ? { gamma: cellEffects.gamma } : {}),
    ...(cellEffects.sharpness !== undefined ? { sharpness: cellEffects.sharpness } : {}),
    ...(mergedShadow !== undefined ? { shadowBalance: mergedShadow } : {}),
  };
}

export function resolveShadowBalanceFromSettings(
  effects: EffectsSettings,
  pageOverrides?: PageItem['overrides'],
  scopeMatch = true
): ShadowBalanceSettings {
  const globalActive = effects.enabled && scopeMatch;
  const base = globalActive && effects.shadowBalance
    ? normalizeShadowBalance(effects.shadowBalance)
    : DEFAULT_SHADOW_BALANCE;
  const pagePatch = pageOverrides?.shadowBalance;
  if (!pagePatch) return base;
  return normalizeShadowBalance({
    ...base,
    ...pagePatch,
  });
}

export function resolvePageShadowBalance(
  page: PageItem,
  effects: EffectsSettings,
  cellEffects?: CellEffectsOverride
): ShadowBalanceSettings {
  return resolveShadowBalanceFromSettings(
    effects,
    mergePageAndCellOverrides(page.overrides, cellEffects),
    isPageInEffectScope(page, effects)
  );
}

export function isPageInEffectScope(
  page: PageItem,
  effects: EffectsSettings
): boolean {
  if (!effects.enabled) return false;
  if (effects.scope === 'all') return true;
  return effects.targetPageIds !== undefined
    ? effects.targetPageIds.includes(page.id)
    : page.isHighlighted;
}

export function shouldApplyEffectsToPage(
  page: PageItem,
  effects: EffectsSettings,
  cellEffects?: CellEffectsOverride
): {
  applyGlobal: boolean;
  effectiveInvert: boolean;
  effectiveGrayscale: boolean;
  effectiveBlackAndWhite: boolean;
} {
  const merged = mergePageAndCellOverrides(page.overrides, cellEffects);
  const pageOverrideInvert = merged?.invert;
  const scopeMatch = isPageInEffectScope(page, effects);

  const effectiveInvert =
    pageOverrideInvert !== undefined
      ? pageOverrideInvert
      : scopeMatch && effects.invert;

  const effectiveGrayscale =
    merged?.grayscale !== undefined
      ? merged.grayscale
      : scopeMatch && (effects.grayscale || effects.blackAndWhite);

  const effectiveBlackAndWhite =
    merged?.threshold !== undefined
      ? merged.threshold
      : scopeMatch && effects.blackAndWhite;

  return {
    applyGlobal: scopeMatch,
    effectiveInvert,
    effectiveGrayscale,
    effectiveBlackAndWhite,
  };
}

export interface ResolvedPageEffects {
  applyGlobal: boolean;
  effectiveInvert: boolean;
  effectiveGrayscale: boolean;
  effectiveBlackAndWhite: boolean;
  brightness: number;
  contrast: number;
  gamma: number;
  blackText: boolean;
  threshold: number;
  sharpness: number;
  shadowBalance: ShadowBalanceSettings;
  hasPixelEffects: boolean;
}

export function resolvePageEffects(
  page: PageItem,
  effects: EffectsSettings,
  cellEffects?: CellEffectsOverride
): ResolvedPageEffects {
  const merged = mergePageAndCellOverrides(page.overrides, cellEffects);
  const {
    applyGlobal,
    effectiveInvert,
    effectiveGrayscale,
    effectiveBlackAndWhite,
  } = shouldApplyEffectsToPage(page, effects, cellEffects);

  const brightness =
    merged?.brightness !== undefined
      ? merged.brightness
      : applyGlobal
        ? effects.brightness
        : 0;
  const contrast =
    merged?.contrast !== undefined
      ? merged.contrast
      : applyGlobal
        ? effects.contrast
        : 0;
  const rawGamma =
    merged?.gamma !== undefined
      ? merged.gamma
      : applyGlobal
        ? effects.gamma
        : 1;
  const gamma = rawGamma > 0 ? rawGamma : 1;
  const blackText =
    merged?.blackText !== undefined
      ? merged.blackText
      : applyGlobal && effects.blackText;
  const threshold =
    merged?.thresholdValue !== undefined
      ? merged.thresholdValue
      : effects.threshold;
  const sharpness =
    merged?.sharpness !== undefined
      ? merged.sharpness
      : applyGlobal
        ? effects.sharpness
        : 0;
  const invertAsRaster = effectiveInvert && effects.invertPdfStrategy === 'raster';
  const shadowBalance = resolveShadowBalanceFromSettings(
    effects,
    merged,
    applyGlobal
  );

  const hasPixelEffects =
    invertAsRaster ||
    effectiveGrayscale ||
    effectiveBlackAndWhite ||
    brightness !== 0 ||
    contrast !== 0 ||
    Math.abs(gamma - 1) > 0.001 ||
    blackText ||
    shadowBalance.enabled;

  return {
    applyGlobal,
    effectiveInvert,
    effectiveGrayscale,
    effectiveBlackAndWhite,
    brightness,
    contrast,
    gamma,
    blackText,
    threshold,
    sharpness,
    shadowBalance,
    hasPixelEffects,
  };
}

/**
 * What this page's inversion would be **without** its own override — the value "inherit" means for this one
 * switch. The scope rule is repeated here instead of routed through `shouldApplyEffectsToPage` because the
 * store needs the counterfactual: "would dropping this override change anything?"
 */
export function inheritedInvert(page: PageItem, effects: EffectsSettings): boolean {
  return Boolean(isPageInEffectScope(page, effects) && effects.invert);
}

/** The inversion the operator actually sees: the page's own override when it has one, else the document. */
export function effectiveInvert(page: PageItem, effects: EffectsSettings, cellEffects?: CellEffectsOverride): boolean {
  const merged = mergePageAndCellOverrides(page.overrides, cellEffects);
  return merged?.invert ?? inheritedInvert(page, effects);
}

/**
 * Generates GPU-accelerated CSS filter string for 60fps Live Preview (E1/E2)
 */
export function buildCssFilterForPage(
  page: PageItem,
  effects: EffectsSettings,
  cellEffects?: CellEffectsOverride
): string {
  const resolved = resolvePageEffects(page, effects, cellEffects);
  const parts: string[] = [];

  // 1. Brightness (-100..+100 -> 0..2)
  if (resolved.brightness !== 0) {
    const b = Math.max(0.1, 1 + resolved.brightness / 100);
    parts.push(`brightness(${b.toFixed(2)})`);
  }

  // 2. Contrast (-100..+100) + Gamma approximation + Black Text boost
  let contrastFactor = 1 + resolved.contrast / 100;
  if (resolved.gamma !== 1) {
    contrastFactor *= 1 / Math.max(0.2, Math.min(3, resolved.gamma));
  }
  if (resolved.blackText) {
    contrastFactor *= 1.25;
  }
  if (resolved.effectiveBlackAndWhite) {
    // High-contrast threshold effect in CSS preview
    const thresholdBias = (128 - resolved.threshold) / 255;
    parts.push(`brightness(${(1 + thresholdBias).toFixed(2)})`);
    contrastFactor *= 6.5;
  }
  if (Math.abs(contrastFactor - 1) > 0.01) {
    parts.push(`contrast(${Math.max(0.1, contrastFactor).toFixed(2)})`);
  }

  // 3. Grayscale
  if (resolved.effectiveGrayscale || resolved.effectiveBlackAndWhite) {
    parts.push('grayscale(1)');
  }

  // 4. Invert (E1: Always last in pipeline so inverted B&W/Grayscale/Color matches raster & PDF Difference blend)
  if (resolved.effectiveInvert) {
    parts.push('invert(1)');
  }

  return parts.length > 0 ? parts.join(' ') : 'none';
}

/**
 * Pixel-exact RGBA buffer processor for Raster Print / Image Export / Canvas rendering.
 * Executes the exact non-destructive pipeline:
 * Spatial Illumination/Shadow Balance -> Brightness/Contrast -> Gamma -> Grayscale -> BlackText -> Threshold -> Invert
 */
export function applyEffectsToRgbaBuffer(
  rgba: Uint8ClampedArray,
  effects: EffectsSettings,
  pageOverrides?: PageItem['overrides'],
  scopeMatch = true,
  width?: number,
  height?: number
): Uint8ClampedArray {
  const shadowBalance = resolveShadowBalanceFromSettings(effects, pageOverrides, scopeMatch);
  const srcRgba =
    shadowBalance.enabled &&
    typeof width === 'number' &&
    typeof height === 'number' &&
    width >= 8 &&
    height >= 8 &&
    rgba.length >= width * height * 4
      ? balanceDocumentIlluminationRgba(rgba, width, height, shadowBalance)
      : rgba;

  const out = new Uint8ClampedArray(srcRgba.length);
  const globalActive = effects.enabled && scopeMatch;

  const invert =
    pageOverrides?.invert !== undefined
      ? pageOverrides.invert
      : globalActive && effects.invert;
  const grayscale =
    pageOverrides?.grayscale !== undefined
      ? pageOverrides.grayscale
      : globalActive && (effects.grayscale || effects.blackAndWhite);
  const bwThreshold =
    pageOverrides?.threshold !== undefined
      ? pageOverrides.threshold
      : globalActive && effects.blackAndWhite;
  const thresholdValue =
    pageOverrides?.thresholdValue !== undefined
      ? pageOverrides.thresholdValue
      : effects.threshold;

  const brightnessVal =
    pageOverrides?.brightness !== undefined
      ? pageOverrides.brightness
      : globalActive
        ? effects.brightness
        : 0;
  const contrastVal =
    pageOverrides?.contrast !== undefined
      ? pageOverrides.contrast
      : globalActive
        ? effects.contrast
        : 0;
  const rawGamma =
    pageOverrides?.gamma !== undefined
      ? pageOverrides.gamma
      : globalActive
        ? effects.gamma
        : 1;
  const applyBlackText =
    pageOverrides?.blackText !== undefined
      ? pageOverrides.blackText
      : globalActive && effects.blackText;

  const hasToneAdjust =
    brightnessVal !== 0 || contrastVal !== 0 || (rawGamma > 0 && Math.abs(rawGamma - 1) > 0.001);
  const brightnessOffset = (brightnessVal / 100) * 255;
  const contrastFactor =
    (259 * (contrastVal + 255)) / (255 * (259 - contrastVal));
  const invGamma = rawGamma > 0 ? 1 / rawGamma : 1;

  for (let i = 0; i < srcRgba.length; i += 4) {
    let r = srcRgba[i];
    let g = srcRgba[i + 1];
    let b = srcRgba[i + 2];
    const a = srcRgba[i + 3];

    if (hasToneAdjust) {
      // Step 1: Brightness & Contrast
      r = Math.max(0, Math.min(255, contrastFactor * (r + brightnessOffset - 128) + 128));
      g = Math.max(0, Math.min(255, contrastFactor * (g + brightnessOffset - 128) + 128));
      b = Math.max(0, Math.min(255, contrastFactor * (b + brightnessOffset - 128) + 128));

      // Step 2: Gamma correction
      if (invGamma !== 1) {
        r = 255 * Math.pow(r / 255, invGamma);
        g = 255 * Math.pow(g / 255, invGamma);
        b = 255 * Math.pow(b / 255, invGamma);
      }
    }

    // Step 3: Grayscale (ITU-R BT.709 luminance)
    if (grayscale || bwThreshold) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = lum;
      g = lum;
      b = lum;
    }

    // Step 4: Force near-black text to pure black
    if (applyBlackText) {
      if (r < 75 && g < 75 && b < 75) {
        r = 0;
        g = 0;
        b = 0;
      }
    }

    // Step 5: Black & White Threshold (1-bit quantization)
    if (bwThreshold) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const bit = lum >= thresholdValue ? 255 : 0;
      r = bit;
      g = bit;
      b = bit;
    }

    // Step 6: Invert (E1)
    if (invert) {
      r = 255 - r;
      g = 255 - g;
      b = 255 - b;
    }

    out[i] = Math.max(0, Math.min(255, Math.round(r)));
    out[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
    out[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
    out[i + 3] = a;
  }

  return out;
}

export interface SvgEffectFilterSpec {
  /** 256 normalized [0..1] LUT entries for Brightness -> Contrast -> Gamma; null if identity. */
  toneTableValues: string | null;
  grayscale: boolean;
  /** 256 discrete entries ('0'/'1') marking channel values >= 75 when blackText is enabled. */
  blackTextTableValues: string | null;
  /** 256 discrete entries ('0'/'1') for 1-bit B&W threshold; null if disabled. */
  thresholdTableValues: string | null;
  invert: boolean;
}

export function needsExactSvgEffectFilter(
  page: PageItem,
  effects: EffectsSettings,
  cellEffects?: CellEffectsOverride
): boolean {
  const resolved = resolvePageEffects(page, effects, cellEffects);
  if (resolved.effectiveBlackAndWhite) return true;
  return (
    resolved.brightness !== 0 ||
    resolved.contrast !== 0 ||
    Math.abs(resolved.gamma - 1) > 0.001 ||
    resolved.blackText
  );
}

export function buildSvgEffectFilterSpec(
  page: PageItem,
  effects: EffectsSettings,
  cellEffects?: CellEffectsOverride
): SvgEffectFilterSpec {
  const resolved = resolvePageEffects(page, effects, cellEffects);

  let toneTableValues: string | null = null;
  const gamma = resolved.gamma > 0 ? resolved.gamma : 1;
  const invGamma = 1 / gamma;
  const hasTone =
    resolved.brightness !== 0 ||
    resolved.contrast !== 0 ||
    Math.abs(invGamma - 1) > 0.001;
  if (hasTone) {
    const brightnessOffset = (resolved.brightness / 100) * 255;
    const contrastFactor =
      (259 * (resolved.contrast + 255)) / (255 * (259 - resolved.contrast));
    const entries: string[] = new Array(256);
    for (let v = 0; v < 256; v++) {
      let out = Math.max(0, Math.min(255, contrastFactor * (v + brightnessOffset - 128) + 128));
      if (invGamma !== 1) {
        out = 255 * Math.pow(out / 255, invGamma);
      }
      entries[v] = (Math.max(0, Math.min(255, out)) / 255).toFixed(6);
    }
    toneTableValues = entries.join(' ');
  }

  let blackTextTableValues: string | null = null;
  if (resolved.blackText) {
    const btEntries: string[] = new Array(256);
    for (let i = 0; i < 256; i++) btEntries[i] = i < 75 ? '0' : '1';
    blackTextTableValues = btEntries.join(' ');
  }

  let thresholdTableValues: string | null = null;
  if (resolved.effectiveBlackAndWhite) {
    const threshold = Math.max(0, Math.min(255, resolved.threshold));
    const thEntries: string[] = new Array(256);
    for (let i = 0; i < 256; i++) thEntries[i] = i < threshold ? '0' : '1';
    thresholdTableValues = thEntries.join(' ');
  }

  return {
    toneTableValues,
    grayscale: resolved.effectiveGrayscale || resolved.effectiveBlackAndWhite,
    blackTextTableValues,
    thresholdTableValues,
    invert: resolved.effectiveInvert,
  };
}

