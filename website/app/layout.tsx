import './global.css';
import type { Metadata, Viewport } from 'next';
import { Mona_Sans, Spline_Sans_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { Providers } from '@/components/site/providers';
import { basePath, description, origin, title } from '@/lib/site';

const mona = Mona_Sans({ subsets: ['latin'], axes: ['wdth'], variable: '--font-mona' });
const mono = Spline_Sans_Mono({ subsets: ['latin'], variable: '--font-spline-mono' });

export const metadata: Metadata = {
  metadataBase: new URL(`${origin}${basePath}/`),
  title: {
    default: 'mcp-moat: your AI agent asks before private data leaves',
    template: `%s | ${title}`,
  },
  description,
  openGraph: { siteName: title, type: 'website', images: 'social.png' },
  twitter: { card: 'summary_large_image' },
  icons: { icon: `${basePath}/icon.svg` },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#071433' },
    { media: '(prefers-color-scheme: dark)', color: '#071433' },
  ],
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${mona.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
