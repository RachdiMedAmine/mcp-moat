import { llms } from 'fumadocs-core/source/llms';
import { basePath, origin } from '@/lib/site';
import { source } from '@/lib/source';

export const revalidate = false;

export function GET() {
  return new Response(llms(source).index().replaceAll('](/', `](${origin}${basePath}/`));
}
