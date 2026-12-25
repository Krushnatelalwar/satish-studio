import { lazy, Suspense, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import App from './App.tsx';
import PreviewBanner from './PreviewBanner.tsx';
import { isAdminUploadRoute } from './gallery-upload.ts';

const AdminUploadPage = lazy(() => import('./AdminUploadPage.tsx'));

function RouteLoadingFallback() {
  return (
    <div className="min-h-screen bg-[#121212] text-[#f5f3ef] flex flex-col items-center justify-center gap-3 p-6">
      <Loader2 className="w-7 h-7 text-[#c8a064] animate-spin" />
      <p className="text-[11px] tracking-[0.2em] uppercase text-[#a8a29e]">
        Loading Studio Portal…
      </p>
    </div>
  );
}

export default function AppRouter() {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  return (
    <>
      <PreviewBanner />
      {isAdminUploadRoute(pathname) ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <AdminUploadPage />
        </Suspense>
      ) : (
        <App />
      )}
    </>
  );
}
