/**
 * The product mark: a paper dart, folded down the middle.
 *
 * Drawn rather than loaded, and entirely in `currentColor`, so it takes the accent the user picked
 * in Settings and stays sharp at every size — the PNG it replaces turned to mush at 22px, which is
 * the size it is actually used at. The two halves are the same colour at different opacities: that
 * is the fold, and it is the only reason the shape reads as paper and not as a triangle.
 *
 * `public/favicon.svg` is the same geometry. If one changes, change both.
 */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M12 2.2 3.4 21.4 12 17.2Z" opacity={0.65} />
      <path d="M12 2.2 20.6 21.4 12 17.2Z" />
    </svg>
  );
}
