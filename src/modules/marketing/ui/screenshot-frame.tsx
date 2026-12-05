import { cn } from '@/shared/ui/cn';

/** Intrinsic sizes of the shipped marketing PNGs (desktop 1440×900, hero phone 390×844, employee phone 390×900). */
function screenshotDimensions(src: string, mobile: boolean): { width: number; height: number } {
  if (src.includes('employee-app-mobile')) return { width: 390, height: 900 };
  if (mobile || src.includes('-mobile')) return { width: 390, height: 844 };
  return { width: 1440, height: 900 };
}

export function ScreenshotFrame({
  src,
  alt,
  caption,
  className,
  priority = false,
  mobile = false,
  width,
  height,
}: {
  src: string;
  alt: string;
  caption?: string;
  className?: string;
  priority?: boolean;
  mobile?: boolean;
  width?: number;
  height?: number;
}) {
  const dimensions = screenshotDimensions(src, mobile);
  const frameWidth = width ?? dimensions.width;
  const frameHeight = height ?? dimensions.height;

  return (
    <figure
      className={cn('min-w-0 max-w-full', className)}
      data-pf-screenshot-frame={mobile ? 'mobile' : 'desktop'}
      data-pf-slot="marketing-stage"
    >
      <div
        className={cn(
          'max-w-full overflow-hidden border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] shadow-[var(--pf-shadow-sm)]',
          mobile ? 'mx-auto max-w-[280px] rounded-[1.25rem]' : 'rounded-xl',
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- SVG marketing placeholders; swap to next/image when raster shots land */}
        <img
          src={src}
          alt={alt}
          width={frameWidth}
          height={frameHeight}
          className="block h-auto w-full max-w-full"
          decoding="async"
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
        />
      </div>
      {caption ? (
        <figcaption className="mt-3 text-center text-sm text-[var(--pf-text-secondary)]">{caption}</figcaption>
      ) : null}
    </figure>
  );
}
