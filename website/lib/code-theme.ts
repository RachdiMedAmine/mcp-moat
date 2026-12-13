import type { ThemeRegistration } from 'shiki';

// Code in the site's own colours: water for names, lantern for values, everything else quiet.
const theme = (
  name: string,
  type: 'dark' | 'light',
  c: { text: string; quiet: string; name: string; value: string },
): ThemeRegistration => ({
  name,
  type,
  colors: { 'editor.foreground': c.text, 'editor.background': '#00000000' },
  settings: [
    { settings: { foreground: c.text } },
    { scope: ['comment', 'punctuation'], settings: { foreground: c.quiet } },
    {
      scope: [
        'entity.name.tag',
        'support.type.property-name',
        'entity.name.function',
        'support.function',
        'keyword',
        'storage',
      ],
      settings: { foreground: c.name },
    },
    {
      scope: [
        'string.quoted',
        'constant.other.option',
        'constant.numeric',
        'variable.other.normal',
        'punctuation.definition.string',
      ],
      settings: { foreground: c.value },
    },
    { scope: ['support.type.property-name punctuation'], settings: { foreground: c.name } },
  ],
});

export const night = theme('moat-night', 'dark', {
  text: '#e8f0ff',
  quiet: '#8c9fc7',
  name: '#8fc4ff',
  value: '#f4cf95',
});

export const day = theme('moat-day', 'light', {
  text: '#0b1a38',
  quiet: '#5b6c92',
  name: '#1f5cc0',
  value: '#8a5200',
});
