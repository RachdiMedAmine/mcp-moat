import { defineConfig } from 'fumadocs-mdx/config';
import { day, night } from './lib/code-theme';

export default defineConfig({
  mdxOptions: {
    rehypeCodeOptions: { themes: { light: day, dark: night } },
  },
});
