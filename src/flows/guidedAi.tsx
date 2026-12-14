// The guided set-up of one way of a cloud AI, from Settings → How Réussite understands you, in a sheet: the AI chat app through the
// connector (the same screens as first-run set-up, src/flows/connect.tsx), or a key and then a conversation that ends in a
// change-set. Loaded when asked for (it shares its pieces with Settings).
import { openSheet } from '../app/sheet';
import type { AiProvider } from '../data/settings';

export type Entry = 'key' | 'connector';

export async function openGuidedAi(entry: Entry): Promise<void> {
  const { Guided } = await import('./guided');
  openSheet(<Guided key={'ga' + Date.now()} entry={entry} />, true);
}
export type Provider = Exclude<AiProvider, 'none'>;
