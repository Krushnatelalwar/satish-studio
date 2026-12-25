import { useMemo, useState } from 'react';
import { ArrowUpRight, Camera, MessageCircle } from 'lucide-react';
import { galleryCategories, type GalleryCategory } from './gallery-upload';
import type { SharedGalleryImage } from './gallery-service';

type ExploreMoreMemoriesProps = {
  currentCategory?: GalleryCategory | null;
  approvedImages: SharedGalleryImage[];
  fallbackImages?: Readonly<Partial<Record<GalleryCategory, string>>>;
  getCategoryHref: (category: GalleryCategory) => string;
  onSelectCategory?: (category: GalleryCategory) => void;
  onWhatsAppBooking: (message: string) => void;
};

const relatedCategoryMap: Readonly<Record<GalleryCategory, readonly GalleryCategory[]>> = {
  Weddings: ['Pre-Weddings', 'Family', 'Photo Frames'],
  'Pre-Weddings': ['Weddings', 'Portraits', 'Events'],
  Maternity: ['Newborn', 'Family', 'Portraits'],
  Newborn: ['Maternity', 'Family', 'Photo Frames'],
  Family: ['Maternity', 'Newborn', 'Photo Frames'],
  Portraits: ['Pre-Weddings', 'Family', 'Photo Frames'],
  Events: ['Weddings', 'Family', 'Portraits'],
  'Photo Frames': ['Weddings', 'Family', 'Newborn'],
};

const defaultFeaturedCategories: readonly GalleryCategory[] = [
  'Weddings',
  'Maternity',
  'Photo Frames',
];

export default function ExploreMoreMemories({
  currentCategory,
  approvedImages,
  fallbackImages,
  getCategoryHref,
  onSelectCategory,
  onWhatsAppBooking,
}: ExploreMoreMemoriesProps) {
  const [failedCategories, setFailedCategories] = useState<Set<string>>(() => new Set());

  const recommendedCategories = useMemo(() => {
    const preferred = currentCategory
      ? relatedCategoryMap[currentCategory]
      : defaultFeaturedCategories;

    const filtered = preferred.filter((cat) => cat !== currentCategory);
    if (filtered.length >= 3) return filtered.slice(0, 3);

    const extras = galleryCategories.filter(
      (cat) => cat !== currentCategory && !filtered.includes(cat)
    );
    return [...filtered, ...extras].slice(0, 3);
  }, [currentCategory]);

  const getCategoryVisual = (category: GalleryCategory) => {
    const supabasePhoto = approvedImages.find((item) => item.category === category);
    if (supabasePhoto) {
      return {
        src: supabasePhoto.image,
        alt: `${category} — ${supabasePhoto.title}`,
        count: approvedImages.filter((item) => item.category === category).length,
      };
    }

    const fallback = fallbackImages?.[category];
    if (fallback) {
      return {
        src: fallback,
        alt: `${category} photography by Satish Photo Studio`,
        count: 0,
      };
    }

    return { src: '', alt: category, count: 0 };
  };

  const handleImageError = (category: GalleryCategory) => {
    setFailedCategories((prev) => {
      if (prev.has(category)) return prev;
      const next = new Set(prev);
      next.add(category);
      return next;
    });
  };

  return (
    <section className="explore-more-section" aria-labelledby="explore-more-heading">
      <div className="explore-more-header">
        <p className="eyebrow">Curated collections</p>
        <h3 id="explore-more-heading">
          Explore More <em>Memories</em>
        </h3>
      </div>

      <div className="explore-more-grid">
        {recommendedCategories.map((category) => {
          const visual = getCategoryVisual(category);
          const showFallback = !visual.src || failedCategories.has(category);

          return (
            <a
              key={category}
              href={getCategoryHref(category)}
              className="explore-more-card"
              onClick={() => onSelectCategory?.(category)}
            >
              {showFallback ? (
                <div className="explore-more-fallback" aria-hidden="true">
                  <Camera size={26} />
                  <span>Satish Studio</span>
                </div>
              ) : (
                <img
                  src={visual.src}
                  alt={visual.alt}
                  loading="lazy"
                  decoding="async"
                  onError={() => handleImageError(category)}
                />
              )}
              <div className="explore-more-overlay">
                <small>
                  {visual.count > 0
                    ? `${visual.count} published photo${visual.count === 1 ? '' : 's'}`
                    : 'View collection'}
                </small>
                <strong>{category}</strong>
                <span className="explore-more-arrow" aria-hidden="true">
                  <ArrowUpRight size={17} />
                </span>
              </div>
            </a>
          );
        })}
      </div>

      <div className="booking-cta-card">
        <div className="booking-cta-copy">
          <p className="eyebrow light">Satish Photo Frame &amp; Photo Studio</p>
          <h4>Planning Your Next Photoshoot?</h4>
          <p>Let&apos;s capture your beautiful moments with creativity and care.</p>
        </div>
        <div className="booking-cta-actions">
          <a className="button button-gold" href="#contact">
            Book Your Photoshoot <ArrowUpRight size={15} />
          </a>
          <button
            type="button"
            className="button button-ghost-light"
            onClick={() =>
              onWhatsAppBooking(
                'Hello Satish Photo Frame & Photo Studio, I would like to book a photoshoot. Please share available dates and details.'
              )
            }
          >
            <MessageCircle size={15} /> WhatsApp Us
          </button>
        </div>
      </div>
    </section>
  );
}
