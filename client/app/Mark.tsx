/**
 * The product mark: a rocket climbing to the right.
 *
 * Drawn rather than loaded, and entirely in `currentColor`, so it takes the accent the user picked
 * in Settings and stays sharp at every size — the PNG it replaces turned to mush at the 22px it is
 * actually used at. Three parts: the body, the two fins, and the porthole knocked out of the body
 * with `fill-rule: evenodd` so the hole shows the surface behind it rather than a painted dot.
 *
 * `public/favicon.svg` is the same geometry. If one changes, change both.
 */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      {/* Body and nose, with the porthole cut out of it. */}
      <path
        fillRule="evenodd"
        d="M21.3 2.7a9.9 9.9 0 0 0-8.6 2.8L9.4 8.8l5.8 5.8 3.3-3.3a9.9 9.9 0 0 0 2.8-8.6ZM16.4 8.4a1.6 1.6 0 1 1-2.3-2.3 1.6 1.6 0 0 1 2.3 2.3Z"
      />
      {/* Lower fin: the exhaust side, the part that says which way it is going. */}
      <path d="M8.2 10 4.9 11a1.4 1.4 0 0 0-.6 2.3l1.6 1.6 3.6-3.6Z" opacity={0.75} />
      {/* Upper fin. */}
      <path d="M13 15.8l-3.6 3.6 1.6 1.6a1.4 1.4 0 0 0 2.3-.6l1-3.3Z" opacity={0.75} />
      {/* The thrust trail, three strokes falling away from the tail. */}
      <path d="M2.4 17.3a1 1 0 0 1 1.4 1.4l-1.5 1.5a1 1 0 0 1-1.4-1.4ZM5.2 20.1a1 1 0 0 1 1.4 1.4l-.7.7a1 1 0 1 1-1.4-1.4Z" opacity={0.55} />
    </svg>
  );
}
