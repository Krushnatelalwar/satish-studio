export const PREVIEW_MODE_CONFIG = {
  badge: 'PREVIEW WEBSITE',
  message:
    'This website is currently under preview. Some features and content may be updated before the official launch.',
} as const;

/**
 * Returns whether the site preview banner should be shown.
 * - Explicitly hides only when VITE_SITE_PREVIEW is "false" (case-insensitive).
 * - Shows when "true" or when the variable is unset/missing (safe default).
 */
export function isPreviewModeEnabled(rawValue: string | undefined = import.meta.env.VITE_SITE_PREVIEW): boolean {
  if (rawValue === undefined || rawValue.trim() === '') return true;
  return rawValue.trim().toLowerCase() !== 'false';
}
