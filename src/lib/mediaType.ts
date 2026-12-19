// David/Claude 2026-12-19: infer media_type from a bare URL string.
//
// properties.images (and the baked window.__PROPERTY_DATA__.images copy of
// it) is just a flat array of URL strings with no media_type field -- the
// walkthrough video's URL sits in that array next to photo URLs with
// nothing to distinguish it. Every place that turns one of those plain
// URLs into a synthetic PropertyImage object was defaulting media_type to
// undefined, which ImageGallery's `sortedImages[currentIndex]?.media_type
// === 'video'` check treats as "not a video" -- so on first paint (before
// the real property_images row, which does have media_type: 'video',
// loads in the background) the auto-advance timer ran as if everything
// were a photo and skipped straight past the video after its normal
// 2-second tick. Slower (mobile) connections hit this far more often
// because the background fetch has more time to lose that race.
//
// Matches the video mime/extension set already validated on upload in
// ImageGallery.tsx's handleFileUpload (video/mp4, video/quicktime,
// video/webm) plus .m4v for good measure.
export function inferMediaType(url: string): 'image' | 'video' {
  return /\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(url) ? 'video' : 'image';
}
