import { Cost } from '@/components/home/cost';
import { Hero } from '@/components/home/hero';
import { Install } from '@/components/home/install';
import { Need } from '@/components/home/need';
import { Policy } from '@/components/home/policy';
import { Replay } from '@/components/home/replay';

export default function Home() {
  return (
    <>
      <Hero />
      <Replay />
      <Need />
      <Policy />
      <Cost />
      <Install />
    </>
  );
}
