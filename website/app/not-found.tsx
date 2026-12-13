import Link from 'next/link';
import { Mark } from '@/components/site/logo';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="dark flex min-h-screen flex-1 flex-col items-start justify-center bg-background px-[max(1.5rem,12vw)] text-foreground">
      <Mark className="h-14 w-auto" />
      <h1 className="display mt-8 text-5xl">No bridge leads here.</h1>
      <p className="mt-4 text-lg text-muted-foreground">
        The page you are looking for does not exist, or has moved.
      </p>
      <div className="mt-8 flex gap-3">
        <Button size="lg" render={<Link href="/" />}>
          Go home
        </Button>
        <Button size="lg" variant="outline" render={<Link href="/docs" />}>
          Read the docs
        </Button>
      </div>
    </main>
  );
}
