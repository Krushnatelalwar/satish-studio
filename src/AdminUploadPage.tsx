import { ChangeEvent, DragEvent, FormEvent, MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock3,
  Eye,
  EyeOff,
  ExternalLink,
  FolderOpen,
  ImagePlus,
  Images,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deletePublishedGalleryImage,
  getApprovedGalleryImages,
  getGallerySectionUsage,
  getPendingGalleryImages,
  isGalleryAdmin,
  moderateGalleryImage,
  signInGalleryAccount,
  signOutGalleryAccount,
  supabase,
  supabaseConfigurationError,
  uploadAdminGalleryImage,
  type GallerySectionUsage,
  type SharedGalleryImage,
} from './gallery-service';
import {
  formatFileSize,
  galleryCategories,
  getFriendlyErrorMessage,
  getImageUploadCapacity,
  MAX_GALLERY_IMAGES,
  navigateTo,
  validateAdminSelection,
  type GalleryCategory,
} from './gallery-upload';
import {
  ADMIN_UPLOAD_CONCURRENCY,
  optimizeImageForGallery,
  runWithConcurrency,
} from './image-optimizer';

type QueuedFileStatus = 'ready' | 'optimizing' | 'uploading' | 'published' | 'failed';

type QueuedFile = {
  id: string;
  file: File;
  previewUrl: string;
  status: QueuedFileStatus;
  optimizedBytes?: number;
  error?: string;
};

type DashboardTab = 'upload' | 'manage' | 'pending';

type FeedbackBanner = {
  type: 'success' | 'error' | 'info';
  message: string;
};

const formatDisplayDate = (date: Date) =>
  date.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

const formatUploadDate = (iso?: string) => {
  if (!iso) return 'Date unavailable';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Date unavailable';
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
};

export default function AdminUploadPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [adminChecking, setAdminChecking] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Dashboard state
  const [activeTab, setActiveTab] = useState<DashboardTab>('upload');
  const [approvedImages, setApprovedImages] = useState<SharedGalleryImage[]>([]);
  const [pendingImages, setPendingImages] = useState<SharedGalleryImage[]>([]);
  const [sectionUsage, setSectionUsage] = useState<Record<string, GallerySectionUsage>>({});
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  // Upload state
  const [selectedCategory, setSelectedCategory] = useState<GalleryCategory>('Weddings');
  const [queuedFiles, setQueuedFiles] = useState<QueuedFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ current: 0, total: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const queuedFilesRef = useRef<QueuedFile[]>([]);

  // Manage Gallery state
  const [manageCategory, setManageCategory] = useState<'All' | GalleryCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewImage, setPreviewImage] = useState<SharedGalleryImage | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<SharedGalleryImage | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [moderationBusyId, setModerationBusyId] = useState<string | null>(null);

  // Keep ref synced for unmount cleanup of object URLs
  useEffect(() => {
    queuedFilesRef.current = queuedFiles;
  }, [queuedFiles]);

  useEffect(() => {
    return () => {
      for (const item of queuedFilesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  // Auth session bootstrap & persistence
  useEffect(() => {
    if (!supabase) {
      setAuthChecking(false);
      return;
    }

    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      if (!session?.user) {
        setIsAdmin(false);
        setApprovedImages([]);
        setPendingImages([]);
      }
    });

    supabase.auth.getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setLoginError(getFriendlyErrorMessage(error));
        }
        setUser(data.session?.user ?? null);
        setAuthChecking(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoginError(getFriendlyErrorMessage(error));
        setAuthChecking(false);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const loadDashboardData = useCallback(async () => {
    if (!supabase) return;
    setDataLoading(true);
    setDataError('');
    try {
      const [approved, pending, usage] = await Promise.all([
        getApprovedGalleryImages(),
        getPendingGalleryImages(),
        getGallerySectionUsage(),
      ]);
      setApprovedImages(approved);
      setPendingImages(pending);
      setSectionUsage(Object.fromEntries(usage.map((entry) => [entry.category, entry])));
    } catch (error) {
      setDataError(getFriendlyErrorMessage(error));
    } finally {
      setDataLoading(false);
    }
  }, []);

  // Recheck administrator authorization against gallery_admins whenever user changes
  useEffect(() => {
    if (!supabase || !user) {
      setAdminChecking(false);
      setIsAdmin(false);
      return;
    }

    let active = true;
    setAdminChecking(true);
    setDataError('');

    isGalleryAdmin()
      .then((authorized) => {
        if (!active) return;
        setIsAdmin(authorized);
        if (authorized) {
          void loadDashboardData();
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setIsAdmin(false);
        setDataError(getFriendlyErrorMessage(error));
      })
      .finally(() => {
        if (active) setAdminChecking(false);
      });

    return () => {
      active = false;
    };
  }, [user, loadDashboardData]);

  // Close dialogs with Escape key
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (deleteCandidate && !deleteBusy) setDeleteCandidate(null);
        else if (previewImage) setPreviewImage(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteCandidate, deleteBusy, previewImage]);

  const selectedCategoryUsage = sectionUsage[selectedCategory];
  const selectedCategoryCount = selectedCategoryUsage?.total ?? 0;
  const selectedCategoryRemaining = getImageUploadCapacity(selectedCategoryCount);

  const recentUploadCount = useMemo(() => {
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return approvedImages.filter((item) => {
      if (!item.createdAt) return false;
      const timestamp = new Date(item.createdAt).getTime();
      return !Number.isNaN(timestamp) && timestamp >= sevenDaysAgo;
    }).length;
  }, [approvedImages]);

  const filteredManagedImages = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();
    return approvedImages.filter((item) => {
      const matchesCategory = manageCategory === 'All' || item.category === manageCategory;
      const matchesSearch = !normalizedSearch || item.title.toLowerCase().includes(normalizedSearch);
      return matchesCategory && matchesSearch;
    });
  }, [approvedImages, manageCategory, searchQuery]);

  const readyOrFailedCount = useMemo(
    () => queuedFiles.filter((item) => item.status === 'ready' || item.status === 'failed').length,
    [queuedFiles]
  );

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError('');
    try {
      await signInGalleryAccount(email.trim(), password);
      setPassword('');
    } catch (error) {
      setLoginError(getFriendlyErrorMessage(error));
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    setFeedback(null);
    setLoginError('');
    try {
      for (const item of queuedFilesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
      setQueuedFiles([]);
      await signOutGalleryAccount();
    } catch (error) {
      setFeedback({ type: 'error', message: getFriendlyErrorMessage(error) });
    }
  };

  const addIncomingFiles = (incoming: File[]) => {
    if (!incoming.length) return;
    setFeedback(null);

    const activeExisting = queuedFiles
      .filter((item) => item.status !== 'published')
      .map((item) => item.file);

    const { accepted, invalidTypeCount, oversizedCount, duplicateCount, overflowCount } =
      validateAdminSelection(incoming, activeExisting, selectedCategoryRemaining);

    const warnings: string[] = [];
    if (invalidTypeCount > 0) {
      warnings.push(`${invalidTypeCount} unsupported file${invalidTypeCount === 1 ? '' : 's'} skipped (use JPG, PNG, or WebP).`);
    }
    if (oversizedCount > 0) {
      warnings.push(`${oversizedCount} file${oversizedCount === 1 ? '' : 's'} skipped (exceeds 10 MB limit).`);
    }
    if (duplicateCount > 0) {
      warnings.push(`${duplicateCount} duplicate file${duplicateCount === 1 ? '' : 's'} skipped.`);
    }
    if (overflowCount > 0) {
      warnings.push(
        `${overflowCount} file${overflowCount === 1 ? '' : 's'} skipped — ${selectedCategory} only has ${selectedCategoryRemaining} slot${selectedCategoryRemaining === 1 ? '' : 's'} remaining (max ${MAX_GALLERY_IMAGES}).`
      );
    }

    if (accepted.length > 0) {
      const additions: QueuedFile[] = accepted.map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'ready',
      }));
      setQueuedFiles((current) => [...current, ...additions]);
    }

    if (warnings.length > 0) {
      setFeedback({
        type: accepted.length > 0 ? 'info' : 'error',
        message: warnings.join(' '),
      });
    }
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    addIncomingFiles(files);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!isUploading) setIsDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (isUploading) return;
    const files = Array.from(event.dataTransfer.files ?? []);
    addIncomingFiles(files);
  };

  const removeQueuedFile = (id: string) => {
    setQueuedFiles((current) => {
      const target = current.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return current.filter((item) => item.id !== id);
    });
  };

  const clearQueuedFiles = () => {
    for (const item of queuedFiles) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setQueuedFiles([]);
    setUploadProgress({ current: 0, total: 0 });
  };

  const handleCategoryChange = (category: GalleryCategory) => {
    if (isUploading || category === selectedCategory) return;
    setSelectedCategory(category);
    setFeedback(null);
  };

  const handlePublishAll = async () => {
    if (!user || isUploading) return;
    const toUpload = queuedFiles.filter((item) => item.status === 'ready' || item.status === 'failed');
    if (!toUpload.length) return;

    setIsUploading(true);
    setFeedback(null);
    setUploadProgress({ current: 0, total: toUpload.length });

    let successCount = 0;
    let failureCount = 0;

    try {
      const authorized = await isGalleryAdmin();
      if (!authorized) {
        setIsAdmin(false);
        setFeedback({
          type: 'error',
          message: 'Administrator access could not be verified. Please sign in again.',
        });
        return;
      }

      let completed = 0;

      await runWithConcurrency(toUpload, ADMIN_UPLOAD_CONCURRENCY, async (item) => {
        setQueuedFiles((current) =>
          current.map((entry) =>
            entry.id === item.id ? { ...entry, status: 'optimizing', error: undefined } : entry
          )
        );

        try {
          const optimized = await optimizeImageForGallery(item.file);

          setQueuedFiles((current) =>
            current.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    status: 'uploading',
                    optimizedBytes: optimized.wasOptimized ? optimized.optimizedBytes : undefined,
                    error: undefined,
                  }
                : entry
            )
          );

          await uploadAdminGalleryImage(selectedCategory, optimized.file, user);
          successCount += 1;
          setQueuedFiles((current) =>
            current.map((entry) =>
              entry.id === item.id ? { ...entry, status: 'published', error: undefined } : entry
            )
          );
        } catch (error) {
          failureCount += 1;
          const message = getFriendlyErrorMessage(error);
          setQueuedFiles((current) =>
            current.map((entry) =>
              entry.id === item.id ? { ...entry, status: 'failed', error: message } : entry
            )
          );
        } finally {
          completed += 1;
          setUploadProgress({ current: completed, total: toUpload.length });
        }
      });

      await loadDashboardData();

      if (failureCount === 0) {
        setFeedback({
          type: 'success',
          message: `${successCount} photograph${successCount === 1 ? '' : 's'} published to ${selectedCategory} and live on the website.`,
        });
      } else if (successCount > 0) {
        setFeedback({
          type: 'info',
          message: `${successCount} published, ${failureCount} failed. Failed items remain in the queue so you can retry.`,
        });
      } else {
        setFeedback({
          type: 'error',
          message: `Upload failed for ${failureCount} photograph${failureCount === 1 ? '' : 's'}. Review the error on each item and try again.`,
        });
      }
    } catch (error) {
      setFeedback({ type: 'error', message: getFriendlyErrorMessage(error) });
    } finally {
      setIsUploading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteCandidate || deleteBusy) return;
    setDeleteBusy(true);
    setFeedback(null);
    try {
      await deletePublishedGalleryImage(deleteCandidate);
      const removedTitle = deleteCandidate.title;
      setDeleteCandidate(null);
      await loadDashboardData();
      setFeedback({
        type: 'success',
        message: `"${removedTitle}" was permanently removed from storage and the gallery.`,
      });
    } catch (error) {
      setFeedback({ type: 'error', message: getFriendlyErrorMessage(error) });
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleModeration = async (image: SharedGalleryImage, approve: boolean) => {
    setModerationBusyId(image.id);
    setFeedback(null);
    try {
      await moderateGalleryImage(image, approve);
      await loadDashboardData();
      setFeedback({
        type: 'success',
        message: approve
          ? `"${image.title}" approved and published to ${image.category}.`
          : `"${image.title}" rejected and removed from storage.`,
      });
    } catch (error) {
      setFeedback({ type: 'error', message: getFriendlyErrorMessage(error) });
      await loadDashboardData();
    } finally {
      setModerationBusyId(null);
    }
  };

  const handleViewWebsite = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    navigateTo('/');
  };

  const progressPercent = uploadProgress.total > 0
    ? Math.round((uploadProgress.current / uploadProgress.total) * 100)
    : 0;

  // --- Render: Supabase not configured ---
  if (!supabase) {
    return (
      <div className="min-h-screen bg-[#121212] text-[#f5f3ef] flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-[#c8a064]/30 bg-[#1a1a1a] p-8 text-center">
          <AlertCircle className="w-10 h-10 text-[#c8a064] mx-auto mb-4" />
          <p className="text-[10px] tracking-[0.22em] uppercase text-[#c8a064] mb-2">Studio Console</p>
          <h1 className="font-serif text-3xl text-white mb-3">Configuration Required</h1>
          <p className="text-sm text-[#a8a29e]">
            {supabaseConfigurationError || 'Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment configuration to enable the private admin upload portal.'}
          </p>
        </div>
      </div>
    );
  }

  // --- Render: Checking auth / admin status ---
  if (authChecking || (user && adminChecking)) {
    return (
      <div className="min-h-screen bg-[#121212] text-[#f5f3ef] flex flex-col items-center justify-center gap-4 p-6">
        <Loader2 className="w-8 h-8 text-[#c8a064] animate-spin" />
        <p className="text-xs tracking-[0.2em] uppercase text-[#a8a29e]">
          {authChecking ? 'Checking studio session…' : 'Verifying administrator access…'}
        </p>
      </div>
    );
  }

  // --- Render: Unauthenticated Login Screen ---
  if (!user) {
    return (
      <div className="min-h-screen bg-[#121212] text-[#f5f3ef] flex flex-col items-center justify-center px-4 py-10 relative overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            background: 'radial-gradient(circle at 50% 0%, rgba(200,160,100,0.28), transparent 55%)',
          }}
        />
        <div className="relative w-full max-w-md">
          <div className="text-center mb-8">
            <p className="font-serif text-3xl sm:text-4xl tracking-[0.22em] text-white">SATISH</p>
            <p className="mt-2 text-[10px] tracking-[0.28em] uppercase text-[#c8a064]">
              Photo Frame &amp; Photo Studio
            </p>
          </div>

          <div className="bg-[#1a1a1a]/95 border border-white/10 shadow-2xl p-7 sm:p-9">
            <div className="flex items-center gap-2.5 text-[#c8a064] mb-5">
              <Lock className="w-4 h-4" />
              <span className="text-[10px] font-medium tracking-[0.22em] uppercase">
                Private Admin Portal
              </span>
            </div>

            <h1 className="font-serif text-3xl text-white mb-2">Administrator Sign In</h1>
            <p className="text-xs text-[#a8a29e] mb-7">
              Authorized studio access only. Public registration is disabled.
            </p>

            <form onSubmit={handleLogin} className="space-y-5">
              <div>
                <label htmlFor="admin-email" className="block text-[10px] tracking-[0.18em] uppercase text-[#b8b2a8] mb-2">
                  Email Address
                </label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="admin@satishstudio.com"
                  className="w-full bg-[#121212] border border-white/15 px-3.5 py-3 text-sm text-white placeholder-[#5c5852] focus:outline-none focus:border-[#c8a064] transition-colors"
                />
              </div>

              <div>
                <label htmlFor="admin-password" className="block text-[10px] tracking-[0.18em] uppercase text-[#b8b2a8] mb-2">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Enter your password"
                    className="w-full bg-[#121212] border border-white/15 px-3.5 py-3 pr-11 text-sm text-white placeholder-[#5c5852] focus:outline-none focus:border-[#c8a064] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-0 bottom-0 px-3 text-[#8c867e] hover:text-[#c8a064] transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {loginError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 bg-red-950/50 border border-red-500/30 px-3.5 py-3 text-xs text-red-200"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                  <span>{loginError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full flex items-center justify-center gap-2 bg-[#c8a064] hover:bg-[#d8b47c] disabled:opacity-60 disabled:cursor-wait text-[#121212] font-semibold text-xs tracking-[0.18em] uppercase py-3.5 transition-colors"
              >
                {loginBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Signing In…
                  </>
                ) : (
                  'Login to Dashboard'
                )}
              </button>
            </form>
          </div>

          <p className="text-center text-[11px] text-[#6d6861] mt-6">
            Protected by Supabase Authentication &amp; Row-Level Security
          </p>
          <div className="text-center mt-4">
            <a
              href="/"
              onClick={handleViewWebsite}
              className="inline-flex items-center gap-1.5 text-[11px] tracking-[0.16em] uppercase text-[#a8a29e] hover:text-[#c8a064] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              View Website
            </a>
          </div>
        </div>
      </div>
    );
  }

  // --- Render: Authenticated Non-Admin Access Denied ---
  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#121212] text-[#f5f3ef] flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-[#1a1a1a] border border-red-500/30 p-8 text-center">
          <div className="w-12 h-12 mx-auto mb-5 flex items-center justify-center rounded-full bg-red-950/60 border border-red-500/30">
            <ShieldAlert className="w-6 h-6 text-red-400" />
          </div>
          <p className="text-[10px] tracking-[0.22em] uppercase text-red-400 mb-2">Access Denied</p>
          <h1 className="font-serif text-3xl text-white mb-3">Administrator Only</h1>
          <p className="text-sm text-[#a8a29e] mb-2">
            Signed in as <strong className="text-white">{user.email}</strong>.
          </p>
          <p className="text-xs text-[#8c867e] mb-6">
            This account is not registered in the studio administrators list. If you believe this is a mistake, ask the studio owner to grant access in Supabase.
          </p>
          {dataError && (
            <p className="text-xs text-red-300 bg-red-950/40 border border-red-500/20 px-3 py-2 mb-5">
              {dataError}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-2 bg-[#c8a064] hover:bg-[#d8b47c] text-[#121212] font-semibold text-xs tracking-[0.16em] uppercase px-5 py-3 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
            <a
              href="/"
              onClick={handleViewWebsite}
              className="inline-flex items-center justify-center gap-2 border border-white/15 hover:border-white/40 text-xs tracking-[0.16em] uppercase px-5 py-3 text-[#d6d2cb] transition-colors"
            >
              View Website
            </a>
          </div>
        </div>
      </div>
    );
  }

  // --- Render: Authorized Admin Dashboard ---
  return (
    <div className="min-h-screen bg-[#121212] text-[#f5f3ef]">
      {/* Header */}
      <header
        className="sticky z-30 bg-[#121212]/95 backdrop-blur-md border-b border-white/10"
        style={{ top: 'var(--preview-banner-height, 0px)' }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div>
              <div className="font-serif text-2xl sm:text-[26px] leading-none tracking-[0.2em] text-white">
                SATISH
              </div>
              <div className="mt-1 text-[9px] tracking-[0.22em] uppercase text-[#c8a064]">
                Photo Frame &amp; Photo Studio
              </div>
            </div>
            <div className="hidden sm:block h-8 w-px bg-white/10" />
            <div className="hidden sm:block min-w-0">
              <p className="text-xs font-medium text-white truncate">Welcome, Administrator</p>
              <p className="text-[11px] text-[#8c867e] truncate">{formatDisplayDate(new Date())}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <a
              href="/"
              onClick={handleViewWebsite}
              className="inline-flex items-center gap-2 border border-[#c8a064]/45 hover:border-[#c8a064] hover:bg-[#c8a064]/10 px-3 py-2 text-[11px] tracking-[0.12em] uppercase text-[#e3c48e] hover:text-white transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">View Website</span>
              <span className="sm:hidden">Site</span>
            </a>
            <button
              type="button"
              onClick={() => void loadDashboardData()}
              disabled={dataLoading}
              aria-label="Refresh gallery data"
              className="inline-flex items-center gap-2 border border-white/15 hover:border-[#c8a064]/60 px-3 py-2 text-[11px] tracking-[0.12em] uppercase text-[#d6d2cb] hover:text-white transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-2 bg-white/10 hover:bg-[#c8a064] hover:text-[#121212] px-3.5 py-2 text-[11px] tracking-[0.12em] uppercase text-white transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>
        <div className="sm:hidden px-4 pb-3 flex items-center justify-between text-[11px] text-[#8c867e] border-t border-white/5 pt-2">
          <span className="text-white/90 font-medium">Welcome, Administrator</span>
          <span>{formatDisplayDate(new Date())}</span>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-7">
        {/* Global Feedback Banner */}
        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            className={`flex items-start justify-between gap-3 px-4 py-3.5 border text-sm ${
              feedback.type === 'success'
                ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-100'
                : feedback.type === 'error'
                ? 'bg-red-950/50 border-red-500/35 text-red-100'
                : 'bg-[#c8a064]/10 border-[#c8a064]/40 text-[#f3e3c6]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              ) : (
                <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${feedback.type === 'error' ? 'text-red-400' : 'text-[#c8a064]'}`} />
              )}
              <span>{feedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Dismiss notification"
              className="text-white/60 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {dataError && (
          <div role="alert" className="flex items-start gap-2.5 bg-red-950/50 border border-red-500/35 px-4 py-3.5 text-sm text-red-100">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>Could not sync latest gallery data: {dataError}</span>
          </div>
        )}

        {/* Real-time Statistics */}
        <section aria-label="Studio statistics" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-[#1a1a1a] border border-white/10 p-4 sm:p-5">
            <div className="flex items-center justify-between text-[#c8a064] mb-3">
              <span className="text-[10px] tracking-[0.18em] uppercase text-[#a8a29e]">Published</span>
              <Images className="w-4 h-4" />
            </div>
            <p className="font-serif text-3xl sm:text-4xl text-white">
              {dataLoading ? '—' : approvedImages.length}
            </p>
            <p className="text-[11px] text-[#8c867e] mt-1">Approved photographs</p>
          </div>

          <div className="bg-[#1a1a1a] border border-white/10 p-4 sm:p-5">
            <div className="flex items-center justify-between text-[#c8a064] mb-3">
              <span className="text-[10px] tracking-[0.18em] uppercase text-[#a8a29e]">Pending</span>
              <ShieldCheck className="w-4 h-4" />
            </div>
            <p className="font-serif text-3xl sm:text-4xl text-white">
              {dataLoading ? '—' : pendingImages.length}
            </p>
            <p className="text-[11px] text-[#8c867e] mt-1">Community submissions</p>
          </div>

          <div className="bg-[#1a1a1a] border border-white/10 p-4 sm:p-5">
            <div className="flex items-center justify-between text-[#c8a064] mb-3">
              <span className="text-[10px] tracking-[0.18em] uppercase text-[#a8a29e]">Categories</span>
              <FolderOpen className="w-4 h-4" />
            </div>
            <p className="font-serif text-3xl sm:text-4xl text-white">{galleryCategories.length}</p>
            <p className="text-[11px] text-[#8c867e] mt-1">Gallery collections</p>
          </div>

          <div className="bg-[#1a1a1a] border border-white/10 p-4 sm:p-5">
            <div className="flex items-center justify-between text-[#c8a064] mb-3">
              <span className="text-[10px] tracking-[0.18em] uppercase text-[#a8a29e]">Last 7 Days</span>
              <Clock3 className="w-4 h-4" />
            </div>
            <p className="font-serif text-3xl sm:text-4xl text-white">
              {dataLoading ? '—' : recentUploadCount}
            </p>
            <p className="text-[11px] text-[#8c867e] mt-1">Recently uploaded</p>
          </div>
        </section>

        {/* Navigation Tabs */}
        <nav className="flex flex-wrap gap-2 border-b border-white/10 pb-px" aria-label="Dashboard sections">
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`inline-flex items-center gap-2 px-4 py-3 text-xs tracking-[0.16em] uppercase border-b-2 transition-colors ${
              activeTab === 'upload'
                ? 'border-[#c8a064] text-[#c8a064] bg-[#c8a064]/5'
                : 'border-transparent text-[#9c968e] hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Photos
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manage')}
            className={`inline-flex items-center gap-2 px-4 py-3 text-xs tracking-[0.16em] uppercase border-b-2 transition-colors ${
              activeTab === 'manage'
                ? 'border-[#c8a064] text-[#c8a064] bg-[#c8a064]/5'
                : 'border-transparent text-[#9c968e] hover:text-white'
            }`}
          >
            <Images className="w-3.5 h-3.5" />
            Manage Gallery
            <span className="text-[10px] px-1.5 py-0.5 bg-white/10 text-white/80 rounded-sm">
              {approvedImages.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('pending')}
            className={`inline-flex items-center gap-2 px-4 py-3 text-xs tracking-[0.16em] uppercase border-b-2 transition-colors ${
              activeTab === 'pending'
                ? 'border-[#c8a064] text-[#c8a064] bg-[#c8a064]/5'
                : 'border-transparent text-[#9c968e] hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Pending Review
            {pendingImages.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 bg-[#c8a064] text-[#121212] font-semibold rounded-sm">
                {pendingImages.length}
              </span>
            )}
          </button>
        </nav>

        {/* --- TAB 1: UPLOAD PHOTOS --- */}
        {activeTab === 'upload' && (
          <section className="space-y-6" aria-label="Upload and publish photographs">
            {/* Step 1: Category Selector */}
            <div className="bg-[#1a1a1a] border border-white/10 p-5 sm:p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                <div>
                  <p className="text-[10px] tracking-[0.2em] uppercase text-[#c8a064] mb-1">Step 1</p>
                  <h2 className="font-serif text-2xl sm:text-3xl text-white">Select Gallery Category</h2>
                </div>
                <div className="text-xs text-[#a8a29e]">
                  Selected:{' '}
                  <strong className="text-[#c8a064]">{selectedCategory}</strong>
                  {' · '}
                  <span>
                    {selectedCategoryRemaining > 0
                      ? `${selectedCategoryRemaining} of ${MAX_GALLERY_IMAGES} slots left`
                      : 'Category full (20/20)'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                {galleryCategories.map((category) => {
                  const usage = sectionUsage[category]?.total ?? 0;
                  const remaining = getImageUploadCapacity(usage);
                  const isSelected = category === selectedCategory;
                  const isFull = remaining === 0;

                  return (
                    <button
                      key={category}
                      type="button"
                      disabled={isUploading}
                      onClick={() => handleCategoryChange(category)}
                      className={`text-left p-3.5 border transition-all disabled:opacity-60 ${
                        isSelected
                          ? 'bg-[#c8a064]/15 border-[#c8a064] text-white'
                          : 'bg-[#141414] border-white/10 hover:border-white/30 text-[#d6d2cb]'
                      }`}
                    >
                      <div className="text-sm font-medium truncate">{category}</div>
                      <div className="mt-1 flex items-center justify-between text-[10px]">
                        <span className={isSelected ? 'text-[#e3c48e]' : 'text-[#8c867e]'}>
                          {usage}/{MAX_GALLERY_IMAGES} used
                        </span>
                        <span className={isFull ? 'text-red-400 font-medium' : 'text-[#9c968e]'}>
                          {isFull ? 'Full' : `${remaining} left`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Capacity Bar */}
              <div className="mt-4 h-1.5 w-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    selectedCategoryRemaining === 0 ? 'bg-red-500' : 'bg-[#c8a064]'
                  }`}
                  style={{ width: `${Math.min(100, (selectedCategoryCount / MAX_GALLERY_IMAGES) * 100)}%` }}
                />
              </div>
            </div>

            {/* Step 2: Drag & Drop Upload Zone */}
            <div className="bg-[#1a1a1a] border border-white/10 p-5 sm:p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                <div>
                  <p className="text-[10px] tracking-[0.2em] uppercase text-[#c8a064] mb-1">Step 2</p>
                  <h2 className="font-serif text-2xl sm:text-3xl text-white">Add Photographs</h2>
                </div>
                <p className="text-[11px] text-[#8c867e]">JPG, PNG, or WebP · Max 10 MB · Auto-optimized to WebP (max 1600px)</p>
              </div>

              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`border-2 border-dashed p-8 sm:p-12 text-center transition-colors ${
                  isDragging
                    ? 'border-[#c8a064] bg-[#c8a064]/10'
                    : 'border-white/15 hover:border-[#c8a064]/60 bg-[#141414]'
                }`}
              >
                <ImagePlus className="w-10 h-10 text-[#c8a064] mx-auto mb-3" />
                <p className="font-serif text-2xl text-white mb-1">
                  Drag &amp; drop photographs here
                </p>
                <p className="text-xs text-[#8c867e] mb-5">
                  Publishing directly to <span className="text-[#c8a064]">{selectedCategory}</span> ({selectedCategoryRemaining} slot{selectedCategoryRemaining === 1 ? '' : 's'} available)
                </p>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={isUploading || selectedCategoryRemaining === 0}
                  onChange={handleFileInputChange}
                  className="sr-only"
                  id="admin-photo-file-input"
                />

                <button
                  type="button"
                  disabled={isUploading || selectedCategoryRemaining === 0}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 bg-[#c8a064] hover:bg-[#d8b47c] disabled:opacity-50 disabled:cursor-not-allowed text-[#121212] font-semibold text-xs tracking-[0.16em] uppercase px-6 py-3.5 transition-colors w-full sm:w-auto"
                >
                  <ImagePlus className="w-4 h-4" />
                  Select Photos from Device
                </button>
              </div>

              {/* Selected Previews Queue */}
              {queuedFiles.length > 0 && (
                <div className="mt-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-[#d6d2cb]">
                      <strong className="text-white">{queuedFiles.length}</strong> photograph{queuedFiles.length === 1 ? '' : 's'} selected
                    </p>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={clearQueuedFiles}
                      className="text-[11px] tracking-[0.14em] uppercase text-[#9c968e] hover:text-red-300 transition-colors disabled:opacity-40"
                    >
                      Clear All
                    </button>
                  </div>

                  {/* Upload Progress Bar */}
                  {isUploading && (
                    <div className="bg-[#121212] border border-[#c8a064]/30 p-3.5">
                      <div className="flex items-center justify-between text-xs mb-2">
                        <span className="text-[#c8a064] font-medium flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Uploading {uploadProgress.current} of {uploadProgress.total} to {selectedCategory}…
                        </span>
                        <span className="text-white">{progressPercent}%</span>
                      </div>
                      <div className="h-1.5 w-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#c8a064] transition-all duration-300"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                    {queuedFiles.map((item) => (
                      <div
                        key={item.id}
                        className="group bg-[#141414] border border-white/10 overflow-hidden flex flex-col"
                      >
                        <div className="relative aspect-[4/3] bg-black/40 overflow-hidden">
                          <img
                            src={item.previewUrl}
                            alt={item.file.name}
                            className="w-full h-full object-cover"
                          />
                          {item.status !== 'uploading' && item.status !== 'optimizing' && (
                            <button
                              type="button"
                              onClick={() => removeQueuedFile(item.id)}
                              aria-label={`Remove ${item.file.name}`}
                              className="absolute top-2 right-2 w-7 h-7 flex items-center justify-center bg-black/75 hover:bg-red-600 text-white transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {(item.status === 'optimizing' || item.status === 'uploading') && (
                            <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-1.5">
                              <Loader2 className="w-6 h-6 text-[#c8a064] animate-spin" />
                              <span className="text-[9px] tracking-[0.14em] uppercase text-[#e3c48e]">
                                {item.status === 'optimizing' ? 'Optimizing' : 'Uploading'}
                              </span>
                            </div>
                          )}
                          {item.status === 'published' && (
                            <div className="absolute inset-0 bg-emerald-950/60 flex flex-col items-center justify-center text-emerald-200 gap-1">
                              <CheckCircle2 className="w-6 h-6 text-emerald-400" />
                              <span className="text-[10px] tracking-[0.14em] uppercase font-medium">Published</span>
                            </div>
                          )}
                        </div>
                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-1">
                          <p className="text-xs text-white truncate" title={item.file.name}>
                            {item.file.name}
                          </p>
                          <div className="flex items-center justify-between text-[10px] text-[#8c867e]">
                            <span>
                              {item.optimizedBytes
                                ? `${formatFileSize(item.file.size)} → ${formatFileSize(item.optimizedBytes)}`
                                : formatFileSize(item.file.size)}
                            </span>
                            <span
                              className={
                                item.status === 'published'
                                  ? 'text-emerald-400'
                                  : item.status === 'failed'
                                  ? 'text-red-400'
                                  : item.status === 'uploading' || item.status === 'optimizing'
                                  ? 'text-[#c8a064]'
                                  : 'text-[#9c968e]'
                              }
                            >
                              {item.status === 'ready'
                                ? 'Ready'
                                : item.status === 'optimizing'
                                ? 'Optimizing'
                                : item.status === 'uploading'
                                ? 'Uploading'
                                : item.status === 'published'
                                ? 'Live'
                                : 'Failed'}
                            </span>
                          </div>
                          {item.error && (
                            <p className="text-[10px] text-red-300 mt-1 leading-snug">{item.error}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Publish Button */}
                  <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-white/10">
                    <p className="text-[11px] text-[#8c867e]">
                      Published photographs are immediately visible in the public <strong className="text-white">{selectedCategory}</strong> gallery.
                    </p>
                    <button
                      type="button"
                      disabled={isUploading || readyOrFailedCount === 0}
                      onClick={() => void handlePublishAll()}
                      className="inline-flex items-center justify-center gap-2 bg-[#c8a064] hover:bg-[#d8b47c] disabled:opacity-50 disabled:cursor-not-allowed text-[#121212] font-semibold text-xs tracking-[0.18em] uppercase px-7 py-3.5 transition-colors w-full sm:w-auto"
                    >
                      {isUploading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Publishing…
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4" />
                          Upload &amp; Publish ({readyOrFailedCount})
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* --- TAB 2: MANAGE GALLERY --- */}
        {activeTab === 'manage' && (
          <section className="space-y-5" aria-label="Manage published gallery">
            <div className="bg-[#1a1a1a] border border-white/10 p-4 sm:p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-[#8c867e] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search photographs by title…"
                    className="w-full bg-[#121212] border border-white/15 pl-9 pr-3 py-2.5 text-sm text-white placeholder-[#5c5852] focus:outline-none focus:border-[#c8a064]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="manage-category-filter" className="text-[10px] tracking-[0.16em] uppercase text-[#8c867e]">
                    Category
                  </label>
                  <select
                    id="manage-category-filter"
                    value={manageCategory}
                    onChange={(event) => setManageCategory(event.target.value as 'All' | GalleryCategory)}
                    className="bg-[#121212] border border-white/15 px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#c8a064]"
                  >
                    <option value="All">All Categories ({approvedImages.length})</option>
                    {galleryCategories.map((category) => {
                      const count = approvedImages.filter((item) => item.category === category).length;
                      return (
                        <option key={category} value={category}>
                          {category} ({count})
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter gallery by category">
                <button
                  type="button"
                  onClick={() => setManageCategory('All')}
                  className={`px-3 py-1.5 text-[10px] tracking-[0.14em] uppercase border transition-colors ${
                    manageCategory === 'All'
                      ? 'bg-[#c8a064] border-[#c8a064] text-[#121212] font-semibold'
                      : 'bg-[#121212] border-white/15 text-[#c8c3ba] hover:border-[#c8a064]/60 hover:text-white'
                  }`}
                >
                  All ({approvedImages.length})
                </button>
                {galleryCategories.map((category) => {
                  const count = approvedImages.filter((item) => item.category === category).length;
                  const active = manageCategory === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => setManageCategory(category)}
                      className={`px-3 py-1.5 text-[10px] tracking-[0.14em] uppercase border transition-colors ${
                        active
                          ? 'bg-[#c8a064] border-[#c8a064] text-[#121212] font-semibold'
                          : 'bg-[#121212] border-white/15 text-[#c8c3ba] hover:border-[#c8a064]/60 hover:text-white'
                      }`}
                    >
                      {category} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {dataLoading && approvedImages.length === 0 ? (
              <div className="bg-[#1a1a1a] border border-white/10 p-12 text-center">
                <Loader2 className="w-7 h-7 text-[#c8a064] animate-spin mx-auto mb-3" />
                <p className="text-xs text-[#8c867e]">Loading published photographs…</p>
              </div>
            ) : filteredManagedImages.length === 0 ? (
              <div className="bg-[#1a1a1a] border border-white/10 p-12 text-center">
                <Images className="w-9 h-9 text-[#5c5852] mx-auto mb-3" />
                <p className="font-serif text-2xl text-white mb-1">No photographs found</p>
                <p className="text-xs text-[#8c867e]">
                  {approvedImages.length === 0
                    ? 'Upload your first photographs in the Upload Photos tab.'
                    : 'Try adjusting your category filter or search query.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {filteredManagedImages.map((image) => (
                  <article
                    key={image.id}
                    className="bg-[#1a1a1a] border border-white/10 overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewImage(image)}
                      className="relative aspect-[4/3] bg-black/40 overflow-hidden group text-left"
                    >
                      <img
                        src={image.image}
                        alt={image.title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <span className="absolute top-2.5 left-2.5 bg-black/75 border border-white/15 px-2 py-0.5 text-[9px] tracking-[0.14em] uppercase text-[#e3c48e]">
                        {image.category}
                      </span>
                      <span className="absolute top-2.5 right-2.5 bg-emerald-950/85 border border-emerald-500/40 px-2 py-0.5 text-[9px] tracking-[0.14em] uppercase text-emerald-300">
                        Published
                      </span>
                    </button>
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-medium text-white truncate" title={image.title}>
                          {image.title}
                        </h3>
                        <p className="text-[11px] text-[#8c867e] mt-0.5">
                          Uploaded {formatUploadDate(image.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPreviewImage(image)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 border border-white/15 hover:border-[#c8a064]/60 px-2.5 py-2 text-[10px] tracking-[0.14em] uppercase text-[#d6d2cb] hover:text-white transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteCandidate(image)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 border border-red-500/30 hover:bg-red-600 hover:border-red-600 px-2.5 py-2 text-[10px] tracking-[0.14em] uppercase text-red-300 hover:text-white transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* --- TAB 3: PENDING COMMUNITY SUBMISSIONS --- */}
        {activeTab === 'pending' && (
          <section className="space-y-5" aria-label="Pending community submissions">
            {pendingImages.length === 0 ? (
              <div className="bg-[#1a1a1a] border border-white/10 p-12 text-center">
                <CheckCircle2 className="w-9 h-9 text-emerald-500/70 mx-auto mb-3" />
                <p className="font-serif text-2xl text-white mb-1">Moderation queue is clear</p>
                <p className="text-xs text-[#8c867e]">
                  New community photo submissions requiring review will appear here.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {pendingImages.map((image) => (
                  <article
                    key={image.id}
                    className="bg-[#1a1a1a] border border-[#c8a064]/30 overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewImage(image)}
                      className="relative aspect-[4/3] bg-black/40 overflow-hidden"
                    >
                      <img
                        src={image.image}
                        alt={image.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-2.5 left-2.5 bg-[#c8a064] text-[#121212] font-semibold px-2 py-0.5 text-[9px] tracking-[0.14em] uppercase">
                        {image.category}
                      </span>
                    </button>
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-medium text-white truncate" title={image.title}>
                          {image.title}
                        </h3>
                        <p className="text-[11px] text-[#8c867e] mt-0.5">
                          Submitted {formatUploadDate(image.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={moderationBusyId === image.id}
                          onClick={() => void handleModeration(image, true)}
                          className="flex-1 bg-[#c8a064] hover:bg-[#d8b47c] disabled:opacity-50 text-[#121212] font-semibold px-2.5 py-2 text-[10px] tracking-[0.14em] uppercase transition-colors"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={moderationBusyId === image.id}
                          onClick={() => void handleModeration(image, false)}
                          className="flex-1 border border-white/15 hover:border-red-500/60 hover:text-red-300 disabled:opacity-50 px-2.5 py-2 text-[10px] tracking-[0.14em] uppercase text-[#d6d2cb] transition-colors"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Preview Lightbox Modal */}
      {previewImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview of ${previewImage.title}`}
          className="fixed inset-0 z-50 bg-black/92 flex flex-col items-center justify-center p-4"
          onClick={() => setPreviewImage(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewImage(null)}
            aria-label="Close preview"
            className="absolute top-5 right-5 text-white/80 hover:text-[#c8a064] p-2"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={previewImage.image}
            alt={previewImage.title}
            className="max-w-full max-h-[80vh] object-contain"
            onClick={(event) => event.stopPropagation()}
          />
          <div className="mt-4 text-center">
            <p className="text-[10px] tracking-[0.2em] uppercase text-[#c8a064]">{previewImage.category}</p>
            <p className="font-serif text-2xl text-white mt-0.5">{previewImage.title}</p>
            <p className="text-xs text-[#8c867e] mt-1">{formatUploadDate(previewImage.createdAt)}</p>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteCandidate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#1a1a1a] border border-red-500/35 p-6 space-y-5">
            <div>
              <p className="text-[10px] tracking-[0.2em] uppercase text-red-400 mb-1">Confirm Deletion</p>
              <h2 id="delete-dialog-title" className="font-serif text-2xl text-white">
                Are you sure you want to permanently delete this photograph?
              </h2>
            </div>

            <div className="flex items-center gap-3 bg-[#121212] border border-white/10 p-3">
              <img
                src={deleteCandidate.image}
                alt={deleteCandidate.title}
                className="w-16 h-16 object-cover shrink-0"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate">{deleteCandidate.title}</p>
                <p className="text-[11px] text-[#c8a064]">{deleteCandidate.category}</p>
                <p className="text-[10px] text-[#8c867e]">{formatUploadDate(deleteCandidate.createdAt)}</p>
              </div>
            </div>

            <p className="text-xs text-[#a8a29e]">
              This will permanently remove the photograph from Supabase Storage and delete its record from the public gallery. This action cannot be undone.
            </p>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5 sm:justify-end">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteCandidate(null)}
                className="border border-white/15 hover:border-white/40 px-4 py-2.5 text-xs tracking-[0.14em] uppercase text-[#d6d2cb] transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center justify-center gap-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold px-5 py-2.5 text-xs tracking-[0.14em] uppercase transition-colors"
              >
                {deleteBusy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Deleting…
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Permanently
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
