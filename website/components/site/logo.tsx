// The logo from assets/, with its colours taken from the page so that it works in both themes.
const WAVES =
  'C57.68 28.50 54.32 28.50 50 24.50C45.68 20.50 42.32 20.50 38 24.50C33.68 28.50 30.32 28.50 26 24.50C21.68 20.50 18.32 20.50 14 24.50C9.68 28.50 6.32 28.50 2 24.50z';

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 4 64 56" className={className} aria-hidden="true">
      <path className="fill-foreground" d={`M2 6h12v9h12v-9h12v9h12v-9h12V24.5${WAVES}`} />
      <path
        className="fill-(--mark-water)"
        d="M2 29.5C6.32 33.50 9.68 33.50 14 29.50C18.32 25.50 21.68 25.50 26 29.50C30.32 33.50 33.68 33.50 38 29.50C42.32 25.50 45.68 25.50 50 29.50C54.32 33.50 57.68 33.50 62 29.50V58H50V44a6 6 0 0 0-12 0V58H26V44a6 6 0 0 0-12 0V58H2z"
      />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 398 80" className={className} role="img" aria-label="mcp-moat">
      <g transform="scale(1.25)">
        <path className="fill-foreground" d={`M2 6h12v9h12v-9h12v9h12v-9h12V24.5${WAVES}`} />
        <path
          className="fill-(--mark-water)"
          d="M2 29.5C6.32 33.50 9.68 33.50 14 29.50C18.32 25.50 21.68 25.50 26 29.50C30.32 33.50 33.68 33.50 38 29.50C42.32 25.50 45.68 25.50 50 29.50C54.32 33.50 57.68 33.50 62 29.50V58H50V44a6 6 0 0 0-12 0V58H26V44a6 6 0 0 0-12 0V58H2z"
        />
      </g>
      <g
        transform="translate(100 23) scale(.85)"
        fill="none"
        className="stroke-foreground"
        strokeWidth="9"
      >
        <path d="M4.5 0V40M4.5 14.5a10 10 0 0 1 20 0V40M24.5 14.5a10 10 0 0 1 20 0V40" />
        <path transform="translate(57 0)" d="M31.87 10.04A15.5 15.5 0 1 0 31.87 29.96" />
        <path
          transform="translate(99 0)"
          d="M4.5 0V54M4.5 20a15.5 15.5 0 1 0 31 0a15.5 15.5 0 1 0-31 0z"
        />
        <path transform="translate(147 0)" d="M0 21H16" />
        <path
          transform="translate(171 0)"
          d="M4.5 0V40M4.5 14.5a10 10 0 0 1 20 0V40M24.5 14.5a10 10 0 0 1 20 0V40"
        />
        <path transform="translate(228 0)" d="M4.5 20a15.5 15.5 0 1 0 31 0a15.5 15.5 0 1 0-31 0z" />
        <path
          transform="translate(276 0)"
          d="M4.5 20a15.5 15.5 0 1 0 31 0a15.5 15.5 0 1 0-31 0zM35.5 0V40"
        />
        <path transform="translate(324 0)" d="M9.5-12V40M0 4.5H22" />
      </g>
    </svg>
  );
}

export function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.55v-2.1c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.35.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.09-.11-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.19-1.49 3.15-1.18 3.15-1.18.63 1.58.24 2.75.12 3.04.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.18c0 .31.21.67.8.55A11.5 11.5 0 0 0 12 .5z" />
    </svg>
  );
}
