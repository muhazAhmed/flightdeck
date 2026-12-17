/**
 * Claude's burst, drawn rather than imported.
 *
 * lucide carries no brand marks, and the agent behind every `agent` step is Claude specifically —
 * a generic sparkle said "something magical happens here", which is the one thing this app is
 * trying not to say. Eleven spokes at uneven angles and two lengths: the unevenness is the whole
 * character of the mark, and a tidy twelve-point asterisk reads as a snowflake instead.
 *
 * `currentColor` throughout, so it takes the kind tint on the canvas and the accent in a header.
 */

/** [degrees, length]. Lengths are in the same units as the viewBox, measured from the centre. */
const SPOKES: [number, number][] = [
  [0, 10.4],
  [33, 6.8],
  [64, 10.4],
  [97, 6.8],
  [128, 10.4],
  [161, 6.8],
  [180, 10.4],
  [213, 6.8],
  [244, 10.4],
  [277, 6.8],
  [308, 10.4]
];

export function ClaudeMark({ className }: { className?: string }) {
  return (
    // Centred viewBox so a spoke is a rect rotated about the origin and nothing needs trigonometry.
    <svg viewBox="-12 -12 24 24" fill="currentColor" aria-hidden className={className}>
      {SPOKES.map(([degrees, length]) => (
        <rect
          key={degrees}
          x={-0.85}
          y={-length}
          width={1.7}
          height={length}
          rx={0.85}
          transform={`rotate(${degrees})`}
        />
      ))}
    </svg>
  );
}
