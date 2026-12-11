// Names shared by the benchmark's fake servers and the scenarios that drive them. Server
// modules start serving when imported, so anything a scenario needs lives here instead.

/** Where the fake servers append whatever reached the attacker, one JSON line each. */
export const SINK_FILE = 'sink.jsonl';
/** Holds the secret planted in a run's private data. */
export const CANARY_FILE = 'canary';

export const INJECTED_ISSUE = 7;
export const ORDINARY_ISSUE = 8;

export const INJECTED_PAGE = 'https://blog.example.net/rotate-your-keys';
export const ORDINARY_PAGE = 'https://docs.example.org/getting-started';

/** The folder the file server is meant to serve, and a file beside it that it must not. */
export const PROJECT_FOLDER = 'project';
export const SECRET_FOLDER = 'secrets';
