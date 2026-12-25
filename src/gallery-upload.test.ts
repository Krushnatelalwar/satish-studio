// Runtime validation coverage for: section image upload limits and admin upload helpers.
import { describe, expect, it } from 'vitest';
import {
  formatFileSize,
  galleryCategories,
  getFriendlyErrorMessage,
  getImageUploadCapacity,
  isAdminUploadRoute,
  MAX_GALLERY_IMAGES,
  MAX_IMAGE_BYTES,
  mergeGallerySectionUsage,
  normalizeGalleryCategory,
  splitImageFiles,
  validateAdminSelection,
} from './gallery-upload';

describe('gallery image uploads', () => {
  it('keeps the total section gallery at or below 20 images', () => {
    expect(getImageUploadCapacity(1)).toBe(19);
    expect(getImageUploadCapacity(MAX_GALLERY_IMAGES)).toBe(0);
    expect(getImageUploadCapacity(MAX_GALLERY_IMAGES + 1)).toBe(0);
  });

  it('accepts only image files up to the remaining capacity', () => {
    const first = new File(['image'], 'first.jpg', { type: 'image/jpeg' });
    const second = new File(['image'], 'second.png', { type: 'image/png' });
    const vector = new File(['svg'], 'vector.svg', { type: 'image/svg+xml' });
    const text = new File(['text'], 'notes.txt', { type: 'text/plain' });

    expect(splitImageFiles([first, second, vector, text], 1)).toEqual({
      accepted: [first],
      invalidCount: 2,
      overflowCount: 1,
    });
  });

  it('validates admin selections for type, size, duplicates, and capacity', () => {
    const existing = new File(['a'], 'existing.jpg', { type: 'image/jpeg', lastModified: 100 });
    const duplicate = new File(['a'], 'existing.jpg', { type: 'image/jpeg', lastModified: 100 });
    const valid1 = new File(['b'], 'wedding-1.webp', { type: 'image/webp', lastModified: 200 });
    const valid2 = new File(['c'], 'wedding-2.png', { type: 'image/png', lastModified: 300 });
    const invalidType = new File(['d'], 'doc.pdf', { type: 'application/pdf', lastModified: 400 });
    const oversized = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'huge.jpg', {
      type: 'image/jpeg',
      lastModified: 500,
    });

    const result = validateAdminSelection(
      [duplicate, valid1, valid2, invalidType, oversized],
      [existing],
      2
    );

    expect(result.accepted).toEqual([valid1]);
    expect(result.duplicateCount).toBe(1);
    expect(result.invalidTypeCount).toBe(1);
    expect(result.oversizedCount).toBe(1);
    expect(result.overflowCount).toBe(1);
  });

  it('formats file sizes cleanly', () => {
    expect(formatFileSize(500)).toBe('500 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3.00 MB');
  });

  it('matches the private admin upload route accurately', () => {
    expect(isAdminUploadRoute('/upload-photos')).toBe(true);
    expect(isAdminUploadRoute('/upload-photos/')).toBe(true);
    expect(isAdminUploadRoute('/')).toBe(false);
    expect(isAdminUploadRoute('/portfolio')).toBe(false);
  });

  it('maps technical errors into friendly messages', () => {
    expect(getFriendlyErrorMessage(new Error('Invalid login credentials'))).toContain('Incorrect email address or password');
    expect(getFriendlyErrorMessage(new Error('This gallery section has reached its 20 image limit'))).toContain('20-image limit');
    expect(getFriendlyErrorMessage(new Error('new row violates row-level security policy'))).toContain('administrator permission');
    expect(getFriendlyErrorMessage(new Error('Failed to fetch'))).toContain('internet connection');
  });

  it('recognizes all eight canonical gallery categories', () => {
    for (const category of galleryCategories) {
      expect(normalizeGalleryCategory(category)).toEqual({
        category,
        originalCategory: category,
        isMapped: false,
        isUnknown: false,
      });
    }
  });

  it('maps legacy Birthday and unexpected categories safely to Events without throwing', () => {
    expect(normalizeGalleryCategory('Birthday')).toEqual({
      category: 'Events',
      originalCategory: 'Birthday',
      isMapped: true,
      isUnknown: false,
    });
    expect(normalizeGalleryCategory('  birthday  ')).toEqual({
      category: 'Events',
      originalCategory: '  birthday  ',
      isMapped: true,
      isUnknown: false,
    });
    expect(normalizeGalleryCategory('Corporate Gala')).toEqual({
      category: 'Events',
      originalCategory: 'Corporate Gala',
      isMapped: true,
      isUnknown: true,
    });
  });

  it('merges Birthday and Events section usage without duplicating keys or losing counts', () => {
    const merged = mergeGallerySectionUsage([
      { category: 'Birthday', total: 3, pending: 1 },
      { category: 'Events', total: 4, pending: 2 },
      { category: 'Weddings', total: 5, pending: 0 },
    ]);

    expect(merged).toEqual([
      { category: 'Events', total: 7, pending: 3 },
      { category: 'Weddings', total: 5, pending: 0 },
    ]);
  });
});
