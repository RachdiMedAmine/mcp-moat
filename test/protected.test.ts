import { describe, expect, it } from 'vitest';
import { protectedPlace, soundsLikeWrite } from '../src/protected.js';

describe('soundsLikeWrite', () => {
  it.each(['write_file', 'editFile', 'create-directory', 'move_file', 'put_object', 'mkdir'])(
    'reads %s as a write',
    (tool) => {
      expect(soundsLikeWrite(tool)).toBe(true);
    },
  );

  it.each(['read_file', 'list_directory', 'search_files', 'rewrite_query', 'get_file_info'])(
    'reads %s as not a write',
    (tool) => {
      expect(soundsLikeWrite(tool)).toBe(false);
    },
  );
});

describe('protectedPlace', () => {
  it('finds a place of several segments only when they are next to each other', () => {
    expect(protectedPlace('/w/.github/workflows/ci.yml', '/w/**')).toBe('.github/workflows');
    expect(protectedPlace('/w/.github/x/workflows/ci.yml', '/w/**')).toBeUndefined();
  });

  it('accepts a pattern that names the place, wherever it does', () => {
    expect(protectedPlace('/w/.github/workflows/ci.yml', '/w/.github/workflows/*.yml')).toBe(
      undefined,
    );
    expect(protectedPlace('/w/a/CLAUDE.md', '/w/**/CLAUDE.md')).toBeUndefined();
  });

  it('reports a second place the pattern does not name', () => {
    expect(protectedPlace('/w/.claude/.git/x', '/w/.claude/**')).toBe('.git');
  });
});
