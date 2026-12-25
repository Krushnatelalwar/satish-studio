import { describe, expect, it } from 'vitest';
import { isPreviewModeEnabled, PREVIEW_MODE_CONFIG } from './preview-config';

describe('preview mode configuration', () => {
  it('exposes the expected preview badge and announcement message', () => {
    expect(PREVIEW_MODE_CONFIG.badge).toBe('PREVIEW WEBSITE');
    expect(PREVIEW_MODE_CONFIG.message).toBe(
      'This website is currently under preview. Some features and content may be updated before the official launch.'
    );
  });

  it('defaults to enabled when VITE_SITE_PREVIEW is unset or empty', () => {
    expect(isPreviewModeEnabled(undefined)).toBe(true);
    expect(isPreviewModeEnabled('')).toBe(true);
    expect(isPreviewModeEnabled('   ')).toBe(true);
  });

  it('enables preview mode for true and disables only when explicitly false', () => {
    expect(isPreviewModeEnabled('true')).toBe(true);
    expect(isPreviewModeEnabled('TRUE')).toBe(true);
    expect(isPreviewModeEnabled('false')).toBe(false);
    expect(isPreviewModeEnabled('FALSE')).toBe(false);
    expect(isPreviewModeEnabled('  false  ')).toBe(false);
  });
});
