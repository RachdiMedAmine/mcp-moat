import type { MetadataRoute } from 'next';
import { basePath, origin } from '@/lib/site';
import { source } from '@/lib/source';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/benchmark', '/changelog', ...source.getPages().map((page) => page.url)].map(
    (url) => ({ url: `${origin}${basePath}${url === '/' ? '' : url}/` }),
  );
}
