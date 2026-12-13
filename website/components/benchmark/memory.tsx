const SERVERS = ['Web', 'Notes', 'Mail'];

/**
 * What the proxy knows at each server, after an agent has read a web page and then a note. The left
 * window of a tower is the page and the right one the note. Joined towers share what they have
 * seen, and separate ones each know only their own server.
 */
export function Memory({ joined }: { joined: boolean }) {
  return (
    <svg
      viewBox="0 0 420 190"
      className="mx-auto w-full max-w-md"
      role="img"
      aria-label={
        joined
          ? 'Three joined towers: web, notes and mail. All of them have seen the page and the note.'
          : 'Three separate towers. Web has seen the page, notes has seen the note, and mail has seen nothing.'
      }
    >
      {joined && (
        <path
          d="M100 160V96h12v10h14V96h14v10h24V96h96v10h14V96h26v64z"
          fill="var(--castle-shade)"
        />
      )}
      {SERVERS.map((name, i) => {
        const x = 20 + i * 140;
        return (
          <g key={name} transform={`translate(${String(x)} 0)`}>
            <path d="M0 160V34h20v14h20V34h20v14h20V34h20v126z" fill="var(--castle)" />
            <path d="M82 34h18v126H82z" fill="var(--castle-shade)" />
            {[0, 1].map((window) => (
              <path
                key={window}
                d={`M${String(14 + window * 30)} 110V88a10 10 0 0 1 20 0v22z`}
                fill={joined || window === i ? 'var(--lit)' : 'var(--window)'}
              />
            ))}
            <text
              x="50"
              y="184"
              textAnchor="middle"
              fontSize="15"
              fontWeight="600"
              className="fill-foreground font-sans"
            >
              {name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
