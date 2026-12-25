import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { Database } from './database.types';
import {
  MAX_IMAGE_BYTES,
  mergeGallerySectionUsage,
  normalizeGalleryCategory,
  type GalleryCategory,
} from './gallery-upload';

const bucketName = 'community-gallery';
const maxImageBytes = MAX_IMAGE_BYTES;
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 24;
const SIGNED_URL_CACHE_MS = 60 * 60 * 6 * 1000; // Reuse signed URLs for 6h within the session
const IMMUTABLE_CACHE_CONTROL = '31536000'; // 1 year for immutable UUID storage paths

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

export function invalidateGalleryUrlCache(storagePath?: string) {
  if (storagePath) {
    signedUrlCache.delete(storagePath);
  } else {
    signedUrlCache.clear();
  }
}
const allowedImageTypes = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

let configuredClient: SupabaseClient<Database> | null = null;
let configurationError = '';

if (supabaseUrl && supabaseAnonKey) {
  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('The Supabase URL must start with https://.');
    }
    configuredClient = createClient<Database>(supabaseUrl, supabaseAnonKey);
  } catch (error) {
    configurationError = error instanceof Error ? error.message : 'The Supabase configuration is invalid.';
  }
} else if (supabaseUrl || supabaseAnonKey) {
  configurationError = 'Set both the Supabase URL and publishable key in .env.local.';
}

export const supabase = configuredClient;
export const supabaseConfigurationError = configurationError;

export type GalleryImageRow = {
  id: string;
  category: string;
  title: string;
  status: 'pending' | 'approved';
  storagePath: string;
  createdAt?: string;
};

export type SharedGalleryImage = GalleryImageRow & {
  category: GalleryCategory;
  image: string;
  originalCategory?: string;
};

export type GallerySectionUsage = {
  category: GalleryCategory;
  total: number;
  pending: number;
};

function requireSupabase() {
  if (!supabase) {
    throw new Error(supabaseConfigurationError || 'Shared gallery is not configured. Add the Supabase URL and publishable key to .env.local, then restart the website.');
  }
  return supabase;
}

function throwIfError(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

const warnedCategories = new Set<string>();

function resolveGalleryCategory(category: string): GalleryCategory {
  const result = normalizeGalleryCategory(category);
  if (result.isMapped && !warnedCategories.has(category)) {
    warnedCategories.add(category);
    if (result.isUnknown) {
      console.warn(
        `[gallery-service] Unknown gallery section "${category}" mapped to "${result.category}" to preserve existing records.`
      );
    } else {
      console.info(
        `[gallery-service] Legacy gallery section "${category}" mapped to "${result.category}".`
      );
    }
  }
  return result.category;
}

async function addSignedImageUrls(client: NonNullable<typeof supabase>, rows: GalleryImageRow[]): Promise<SharedGalleryImage[]> {
  if (!rows.length) return [];

  const now = Date.now();
  const missingIndices: number[] = [];
  const missingPaths: string[] = [];
  const resolvedUrls = new Array<string>(rows.length);

  rows.forEach((row, index) => {
    const cached = signedUrlCache.get(row.storagePath);
    if (cached && cached.expiresAt > now) {
      resolvedUrls[index] = cached.url;
    } else {
      missingIndices.push(index);
      missingPaths.push(row.storagePath);
    }
  });

  if (missingPaths.length > 0) {
    const { data, error } = await client.storage.from(bucketName)
      .createSignedUrls(missingPaths, SIGNED_URL_TTL_SECONDS);
    throwIfError(error);
    if (!data) throw new Error('Could not create image URLs.');

    missingIndices.forEach((rowIndex, dataIndex) => {
      const signedImage = data[dataIndex];
      const row = rows[rowIndex];
      if (!signedImage || signedImage.error || !signedImage.signedUrl) {
        throw new Error(signedImage?.error || `Could not create an image URL for "${row.title}".`);
      }
      signedUrlCache.set(row.storagePath, {
        url: signedImage.signedUrl,
        expiresAt: now + SIGNED_URL_CACHE_MS,
      });
      resolvedUrls[rowIndex] = signedImage.signedUrl;
    });
  }

  return rows.map((row, index) => {
    const resolvedCategory = resolveGalleryCategory(row.category);
    return {
      ...row,
      category: resolvedCategory,
      originalCategory: resolvedCategory !== row.category ? row.category : undefined,
      image: resolvedUrls[index],
    };
  });
}

export async function signUpGalleryAccount(email: string, password: string) {
  const { data, error } = await requireSupabase().auth.signUp({ email, password });
  throwIfError(error);
  return data;
}

export async function signInGalleryAccount(email: string, password: string) {
  const { data, error } = await requireSupabase().auth.signInWithPassword({ email, password });
  throwIfError(error);
  return data;
}

export async function signOutGalleryAccount() {
  const { error } = await requireSupabase().auth.signOut();
  throwIfError(error);
}

export async function isGalleryAdmin() {
  const { data, error } = await requireSupabase()
    .from('gallery_admins')
    .select('user_id')
    .maybeSingle();
  throwIfError(error);
  return data !== null;
}

export async function getGallerySectionUsage(): Promise<GallerySectionUsage[]> {
  const { data, error } = await requireSupabase().rpc('get_gallery_section_usage');
  throwIfError(error);
  if (!data) throw new Error('Could not load gallery section counts.');
  for (const row of data) {
    resolveGalleryCategory(row.category);
  }
  return mergeGallerySectionUsage(data);
}

export async function getApprovedGalleryImages(): Promise<SharedGalleryImage[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('gallery_images')
    .select('id, category, title, storage_path, status, created_at')
    .eq('status', 'approved')
    .order('created_at', { ascending: false });
  throwIfError(error);
  if (!data) throw new Error('Could not load approved gallery images.');

  return addSignedImageUrls(client, data.map((row) => ({
    id: row.id,
    category: row.category,
    title: row.title,
    storagePath: row.storage_path,
    status: 'approved' as const,
    createdAt: row.created_at,
  })));
}

export async function getPendingGalleryImages(): Promise<SharedGalleryImage[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('gallery_images')
    .select('id, category, title, storage_path, status, created_at')
    .eq('status', 'pending')
    .order('created_at', { ascending: true });
  throwIfError(error);
  if (!data) throw new Error('Could not load pending gallery images.');

  return addSignedImageUrls(client, data.map((row) => ({
    id: row.id,
    category: row.category,
    title: row.title,
    storagePath: row.storage_path,
    status: 'pending' as const,
    createdAt: row.created_at,
  })));
}

export async function uploadGalleryImage(category: GalleryCategory, file: File, user: User) {
  const client = requireSupabase();
  const extension = allowedImageTypes.get(file.type);
  if (!extension) {
    throw new Error('Use a JPG, PNG, or WebP image.');
  }
  if (file.size > maxImageBytes) {
    throw new Error('Images must be 10 MB or smaller.');
  }

  const imageId = crypto.randomUUID();
  const storagePath = `${user.id}/${imageId}.${extension}`;
  const { error: insertError } = await client.from('gallery_images').insert({
    category,
    title: file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Untitled image',
    storage_path: storagePath,
    submitted_by: user.id,
    status: 'pending',
  });
  throwIfError(insertError);

  const { error: uploadError } = await client.storage.from(bucketName).upload(storagePath, file, {
    contentType: file.type,
    upsert: false,
  });
  if (uploadError) {
    const { error: cleanupError } = await client
      .from('gallery_images')
      .delete()
      .eq('storage_path', storagePath);
    if (cleanupError) {
      throw new Error(`Image upload failed: ${uploadError.message}. Pending record cleanup failed: ${cleanupError.message}`);
    }
    throw new Error(`Image upload failed: ${uploadError.message}`);
  }
}

export async function moderateGalleryImage(image: SharedGalleryImage, approve: boolean) {
  const client = requireSupabase();
  const { data, error } = await client
    .from('gallery_images')
    .update({ status: approve ? 'approved' : 'rejected' })
    .eq('id', image.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  throwIfError(error);
  if (!data) throw new Error('This image is no longer waiting for approval. Refresh the moderation queue.');

  if (!approve) {
    const { error: removeError } = await client.storage.from(bucketName).remove([image.storagePath]);
    throwIfError(removeError);
    invalidateGalleryUrlCache(image.storagePath);
  }
}

export async function uploadAdminGalleryImage(
  category: GalleryCategory,
  file: File,
  user: User
): Promise<{ id: string; storagePath: string }> {
  const client = requireSupabase();
  const extension = allowedImageTypes.get(file.type);
  if (!extension) {
    throw new Error('Use a JPG, PNG, or WebP image.');
  }
  if (file.size > maxImageBytes) {
    throw new Error('Images must be 10 MB or smaller.');
  }

  const imageId = crypto.randomUUID();
  const storagePath = `${user.id}/${imageId}.${extension}`;
  const title = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 120) || 'Untitled photograph';

  const { data: inserted, error: insertError } = await client
    .from('gallery_images')
    .insert({
      category,
      title,
      storage_path: storagePath,
      submitted_by: user.id,
      status: 'approved',
    })
    .select('id')
    .single();
  throwIfError(insertError);
  if (!inserted) {
    throw new Error('Could not create the gallery database record.');
  }

  const { error: uploadError } = await client.storage.from(bucketName).upload(storagePath, file, {
    contentType: file.type,
    cacheControl: IMMUTABLE_CACHE_CONTROL,
    upsert: false,
  });

  if (uploadError) {
    const { error: cleanupError } = await client
      .from('gallery_images')
      .delete()
      .eq('id', inserted.id);
    if (cleanupError) {
      throw new Error(`Storage upload failed: ${uploadError.message}. Record cleanup also failed: ${cleanupError.message}`);
    }
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  return { id: inserted.id, storagePath };
}

export async function deletePublishedGalleryImage(image: SharedGalleryImage): Promise<void> {
  const client = requireSupabase();
  const admin = await isGalleryAdmin();
  if (!admin) {
    throw new Error('You do not have administrator permission to delete gallery photographs.');
  }

  // Fetch the exact database record so we always delete the authoritative storage path.
  const { data: existingRecord, error: fetchError } = await client
    .from('gallery_images')
    .select('id, storage_path')
    .eq('id', image.id)
    .maybeSingle();
  throwIfError(fetchError);
  if (!existingRecord) {
    invalidateGalleryUrlCache(image.storagePath);
    throw new Error('This photograph record no longer exists. Refreshing the gallery.');
  }

  // Remove the storage object BEFORE deleting the DB row because the storage
  // DELETE RLS policy checks that the matching gallery_images row exists.
  const { error: storageError } = await client
    .storage
    .from(bucketName)
    .remove([existingRecord.storage_path]);
  if (storageError) {
    throw new Error(
      `Could not delete the image file from storage: ${storageError.message}. The gallery record was kept intact.`
    );
  }
  invalidateGalleryUrlCache(existingRecord.storage_path);

  const { data: deleted, error: deleteError } = await client
    .from('gallery_images')
    .delete()
    .eq('id', existingRecord.id)
    .select('id')
    .maybeSingle();
  if (deleteError) {
    throw new Error(
      `The image file was removed from storage, but its database record could not be deleted: ${deleteError.message}. Please refresh and retry deletion or remove the entry in Supabase.`
    );
  }
  if (!deleted) {
    throw new Error(
      'The image file was removed from storage, but the database record was already deleted. Refreshing the gallery.'
    );
  }
}
