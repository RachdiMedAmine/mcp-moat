import path from 'node:path';
import { createMDX } from 'fumadocs-mdx/next';

// GitHub Pages serves the site from /mcp-moat. The deploy workflow sets this; local runs use /.
const basePath = process.env.SITE_BASE_PATH ?? '';

/** @type {import('next').NextConfig} */
const config = {
  output: 'export',
  basePath,
  trailingSlash: true,
  reactStrictMode: true,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  turbopack: { root: path.resolve(import.meta.dirname) },
};

export default createMDX()(config);
