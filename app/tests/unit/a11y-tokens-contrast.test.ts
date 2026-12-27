import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssVarsBlock(css: string, selectorMarker: string): Record<string, string> {
  const start = css.indexOf(selectorMarker);
  expect(start).toBeGreaterThanOrEqual(0);
  const openBrace = css.indexOf('{', start);
  const closeBrace = css.indexOf('}', openBrace);
  const block = css.slice(openBrace + 1, closeBrace);
  const vars: Record<string, string> = {};
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

describe('Astryx unified tokens, WCAG 2.2 AA contrast & reduced motion (E-01, E-02, E-03, E-10)', () => {
  const tokensCss = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf-8');
  const baseCss = readFileSync(resolve(process.cwd(), 'src/styles/base.css'), 'utf-8');

  it('uses unified [data-astryx-colors="Dark"] without !important color overrides, data-admin-theme, or Antropik', () => {
    expect(tokensCss).not.toContain('!important');
    expect(tokensCss).not.toContain('data-admin-theme');
    expect(tokensCss).not.toMatch(/Antropik/i);
    expect(baseCss).not.toContain('data-admin-theme');
    expect(baseCss).not.toMatch(/Antropik/i);
    expect(tokensCss).toContain("[data-astryx-colors='Dark']");
    expect(baseCss).toContain('prefers-reduced-motion: reduce');
  });

  it('defines official Astryx Motion duration/easing tokens and fine+coarse reduced-motion rules', () => {
    const light = extractCssVarsBlock(tokensCss, ':root');
    expect(light['--duration-fast-min']).toBe('130ms');
    expect(light['--duration-fast']).toBe('175ms');
    expect(light['--duration-fast-max']).toBe('230ms');
    expect(light['--duration-medium-min']).toBe('310ms');
    expect(light['--duration-medium']).toBe('410ms');
    expect(light['--duration-medium-max']).toBe('550ms');
    expect(light['--duration-slow-min']).toBe('730ms');
    expect(light['--duration-slow']).toBe('975ms');
    expect(light['--duration-slow-max']).toBe('1300ms');
    expect(light['--duration-exit']).toBe('175ms');

    expect(light['--ease-standard']).toBe('cubic-bezier(0.24, 1, 0.4, 1)');
    expect(light['--ease-entrance']).toBe('cubic-bezier(0.24, 1, 0.4, 1)');
    expect(light['--ease-move']).toBe('cubic-bezier(0.24, 1, 0.4, 1)');
    expect(light['--ease-exit']).toBe('cubic-bezier(0.3, 0, 0.6, 0.6)');

    expect(light['--motion-fast']).toBe('150ms');
    expect(light['--motion-base']).toBe('240ms');
    expect(light['--motion-slow']).toBe('340ms');
    expect(light['--ease-spring']).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(light['--ease-snappy']).toBe('cubic-bezier(0.2, 0.8, 0.2, 1)');

    expect(baseCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(baseCss).toContain('@media (prefers-reduced-motion: reduce) and (pointer: coarse)');
    expect(baseCss).toContain('opacity 200ms linear');
    expect(baseCss).toContain('@keyframes ax-ken-burns');
    expect(baseCss).toContain('@keyframes ax-live-pulse');
    expect(baseCss).toContain('@keyframes ax-shimmer');
    expect(baseCss).toContain('.ax-live-dot::after');
    expect(baseCss).toContain('.ax-skeleton::after');
  });

  it('meets WCAG 2.2 AA contrast (>= 4.5:1 normal text, >= 3:1 semantic badges) in both Light and Dark themes', () => {
    const light = extractCssVarsBlock(tokensCss, ':root');
    const dark = extractCssVarsBlock(tokensCss, "[data-astryx-colors='Dark']");

    // Light mode text & brand accent pairs (>= 4.5:1)
    expect(contrastRatio(light['--color-text-primary'], light['--color-bg-body'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-primary'], light['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-secondary'], light['--color-bg-body'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-secondary'], light['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-on-accent'], light['--color-accent'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-on-accent'], light['--color-accent-hover'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-accent'], light['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-accent'], light['--color-bg-body'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-accent'], light['--color-accent-muted'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-on-accent-secondary'], light['--color-accent-secondary'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-accent-secondary'], light['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-text-accent-secondary'], light['--color-accent-secondary-muted'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-on-hero'], light['--color-hero-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-on-hero'], light['--color-hero-tint'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-on-sunflare'], light['--color-sunflare'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-error'], light['--color-error-muted'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light['--color-warning'], light['--color-warning-muted'])).toBeGreaterThanOrEqual(4.5);

    // Dark mode text & brand accent pairs (>= 4.5:1)
    expect(contrastRatio(dark['--color-text-primary'], dark['--color-bg-body'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-primary'], dark['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-primary'], dark['--color-bg-popover'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-secondary'], dark['--color-bg-body'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-secondary'], dark['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-on-accent'], dark['--color-accent'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-on-accent'], dark['--color-accent-hover'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-accent'], dark['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-accent'], dark['--color-bg-body'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-accent'], dark['--color-accent-muted'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-on-accent-secondary'], dark['--color-accent-secondary'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-accent-secondary'], dark['--color-bg-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-text-accent-secondary'], dark['--color-accent-secondary-muted'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-on-hero'], dark['--color-hero-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-on-hero'], dark['--color-hero-tint'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-on-sunflare'], dark['--color-sunflare'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-success'], dark['--color-success-muted'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark['--color-error'], dark['--color-error-muted'])).toBeGreaterThanOrEqual(4.5);
  });
});
