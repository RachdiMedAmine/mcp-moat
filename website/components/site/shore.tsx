/** Ends the water in a wave, in the colour of the section below. */
export function Shore() {
  return (
    <svg
      className="relative -mb-px block h-4 w-full bg-sea-deep text-background"
      aria-hidden="true"
    >
      <defs>
        <pattern id="shore" width="120" height="16" patternUnits="userSpaceOnUse">
          <path d="M0 8q15 9 30 0t30 0t30 0t30 0V16H0z" fill="currentColor" />
        </pattern>
      </defs>
      <rect width="100%" height="16" fill="url(#shore)" />
    </svg>
  );
}
