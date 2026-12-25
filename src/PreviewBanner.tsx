import { useEffect, useRef } from 'react';
import { Eye } from 'lucide-react';
import { isPreviewModeEnabled, PREVIEW_MODE_CONFIG } from './preview-config';

const BANNER_HEIGHT_VAR = '--preview-banner-height';

export default function PreviewBanner() {
  const enabled = isPreviewModeEnabled();
  const bannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (!enabled) {
      root.style.setProperty(BANNER_HEIGHT_VAR, '0px');
      return;
    }

    const element = bannerRef.current;
    if (!element) return;

    const syncHeight = () => {
      root.style.setProperty(BANNER_HEIGHT_VAR, `${Math.ceil(element.getBoundingClientRect().height)}px`);
    };

    syncHeight();

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(syncHeight);
      observer.observe(element);
      return () => {
        observer.disconnect();
        root.style.setProperty(BANNER_HEIGHT_VAR, '0px');
      };
    }

    window.addEventListener('resize', syncHeight);
    return () => {
      window.removeEventListener('resize', syncHeight);
      root.style.setProperty(BANNER_HEIGHT_VAR, '0px');
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div
      ref={bannerRef}
      className="preview-banner"
      role="status"
      aria-live="polite"
    >
      <div className="preview-banner-inner">
        <span className="preview-badge">
          <Eye size={13} strokeWidth={2} aria-hidden="true" />
          <span>{PREVIEW_MODE_CONFIG.badge}</span>
        </span>
        <p className="preview-message">{PREVIEW_MODE_CONFIG.message}</p>
      </div>
    </div>
  );
}
