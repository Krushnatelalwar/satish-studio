export const MAX_GALLERY_IMAGES = 20;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const galleryCategories = [
  'Weddings',
  'Pre-Weddings',
  'Maternity',
  'Newborn',
  'Family',
  'Portraits',
  'Events',
  'Photo Frames',
] as const;

export type GalleryCategory = typeof galleryCategories[number];

export const legacyCategoryAliases: Readonly<Record<string, GalleryCategory>> = {
  birthday: 'Events',
  birthdays: 'Events',
};

export type NormalizedCategoryResult = {
  category: GalleryCategory;
  originalCategory: string;
  isMapped: boolean;
  isUnknown: boolean;
};

export function normalizeGalleryCategory(rawCategory: string): NormalizedCategoryResult {
  const trimmed = rawCategory.trim();
  const exact = galleryCategories.find((item) => item === trimmed);
  if (exact) {
    return { category: exact, originalCategory: rawCategory, isMapped: false, isUnknown: false };
  }

  const lower = trimmed.toLowerCase();
  const caseInsensitive = galleryCategories.find((item) => item.toLowerCase() === lower);
  if (caseInsensitive) {
    return { category: caseInsensitive, originalCategory: rawCategory, isMapped: true, isUnknown: false };
  }

  const alias = legacyCategoryAliases[lower];
  if (alias) {
    return { category: alias, originalCategory: rawCategory, isMapped: true, isUnknown: false };
  }

  return { category: 'Events', originalCategory: rawCategory, isMapped: true, isUnknown: true };
}

export type RawSectionUsage = {
  category: string;
  total: number | string;
  pending: number | string;
};

export function mergeGallerySectionUsage(
  rows: RawSectionUsage[]
): { category: GalleryCategory; total: number; pending: number }[] {
  const merged = new Map<GalleryCategory, { category: GalleryCategory; total: number; pending: number }>();

  for (const row of rows) {
    const normalized = normalizeGalleryCategory(row.category);
    const existing = merged.get(normalized.category);
    const total = Number(row.total) || 0;
    const pending = Number(row.pending) || 0;

    if (existing) {
      existing.total += total;
      existing.pending += pending;
    } else {
      merged.set(normalized.category, {
        category: normalized.category,
        total,
        pending,
      });
    }
  }

  return Array.from(merged.values());
}

export function getImageUploadCapacity(currentCount: number): number {
  return Math.max(0, MAX_GALLERY_IMAGES - currentCount);
}

export function isSupportedImageMimeType(mimeType: string): boolean {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType);
}

export function splitImageFiles(files: File[], remaining: number) {
  const supportedFiles = files.filter((file) => isSupportedImageMimeType(file.type));
  const capacity = Math.max(0, remaining);

  return {
    accepted: supportedFiles.slice(0, capacity),
    invalidCount: files.length - supportedFiles.length,
    overflowCount: Math.max(0, supportedFiles.length - capacity),
  };
}

export function getFileFingerprint(file: File): string {
  return `${file.name.toLowerCase()}::${file.size}::${file.lastModified}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type AdminSelectionResult = {
  accepted: File[];
  invalidTypeCount: number;
  oversizedCount: number;
  duplicateCount: number;
  overflowCount: number;
};

export function validateAdminSelection(
  incomingFiles: File[],
  existingFiles: File[],
  remainingCapacity: number
): AdminSelectionResult {
  const seen = new Set(existingFiles.map(getFileFingerprint));
  const accepted: File[] = [];
  let invalidTypeCount = 0;
  let oversizedCount = 0;
  let duplicateCount = 0;
  let overflowCount = 0;

  const availableSlots = Math.max(0, remainingCapacity - existingFiles.length);

  for (const file of incomingFiles) {
    if (!isSupportedImageMimeType(file.type)) {
      invalidTypeCount += 1;
      continue;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      oversizedCount += 1;
      continue;
    }
    const fingerprint = getFileFingerprint(file);
    if (seen.has(fingerprint)) {
      duplicateCount += 1;
      continue;
    }
    if (accepted.length >= availableSlots) {
      overflowCount += 1;
      continue;
    }
    seen.add(fingerprint);
    accepted.push(file);
  }

  return {
    accepted,
    invalidTypeCount,
    oversizedCount,
    duplicateCount,
    overflowCount,
  };
}

export function isAdminUploadRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === '/upload-photos';
}

export function navigateTo(path: string): void {
  if (window.location.pathname === path) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0, behavior: 'auto' });
}

export function getFriendlyErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();

  if (!raw) return 'Something went wrong. Please try again.';
  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email address or password. Please check your credentials and try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Your email address has not been confirmed yet. Please confirm it in Supabase Auth before signing in.';
  }
  if (lower.includes('jwt expired') || lower.includes('session') && lower.includes('expired')) {
    return 'Your session has expired. Please sign in again to continue.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('fetch failed')) {
    return 'Unable to connect to the studio server. Please check your internet connection and try again.';
  }
  if (lower.includes('20 image limit')) {
    return 'This gallery category has reached its 20-image limit. Delete an existing image or choose another category.';
  }
  if (lower.includes('row-level security') || lower.includes('permission denied') || lower.includes('not authorized')) {
    return 'You do not have administrator permission to perform this action.';
  }
  if (lower.includes('duplicate key')) {
    return 'A photograph with this storage identifier already exists. Please try uploading again.';
  }
  if (lower.includes('payload too large') || lower.includes('exceeded the maximum allowed size')) {
    return 'This image exceeds the 10 MB file size limit.';
  }

  return raw;
}
