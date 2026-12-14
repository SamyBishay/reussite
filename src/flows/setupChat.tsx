// The setup conversation (Settings → How Réussite understands you → My own key → Get a key, step by step): after the key, the AI asks
// about the person's days and ends in a change-set on the review screen. First-run set-up does not use it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AiError, useAi } from '../ai/ui';
import { ask } from '../ai/ask';
import { ReviewList, prepareReview } from '../ai/Review';
import { setupPrompt, SetupReply, readSetup, type Turn } from '../ai/setup';
import type { Plan } from '../ai/apply';
import type { ChangeSet } from '../ai/changeset';
import { t } from '../i18n';

export function SetupChat({ reviewed, back }: { back: () => void; reviewed: (n: number) => void | Promise<void> }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [say, setSay] = useState('');
  const [review, setReview] = useState<{ plan: Plan; cs: ChangeSet } | null>(null);
  const ai = useAi();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => () => ai.stop(), []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [turns.length, review, ai.busy]);

  const send = async (e?: Event) => {
    e?.preventDefault();
    const m = say.trim();
    if (!m || ai.busy) return;
    const now: Turn[] = [...turns, { who: 'me', text: m }];
    setTurns(now); setSay('');
    const { system, user, notes } = setupPrompt(now);
    const r = await ai.run(signal => ask('setup', 'quick', system, user, SetupReply, { signal, notes }));
    if (!r) return;
    const got = readSetup(r);
    if (got.say) setTurns(x => [...x, { who: 'you', text: got.say }]);
    if (got.cs) {
      const plan = prepareReview(got.cs);
      if (plan) setReview({ plan, cs: got.cs });
    }
  };

  return (
    <div class="flow ob" data-testid="ob-chat">
      <h3>{t('obChatQ')}</h3>
      <div class="obchat" role="log" aria-live="polite" data-testid="ob-chat-log">
        <p class="bubble you" data-testid="ob-chat-first">{t('obChatFirst')}</p>
        {turns.map(x => <p class={'bubble ' + x.who} data-testid={'ob-chat-' + x.who}>{x.text}</p>)}
        {ai.busy && <p class="bubble you hint" data-testid="ob-chat-busy">{t('obChatThinking')} <button class="btn small" type="button" onClick={ai.stop}>{t('stop')}</button></p>}
        <div ref={end} />
      </div>
      {ai.err && !ai.busy && <AiError {...ai.err} />}
      {review ? (
        <ReviewList plan={review.plan} note="" inline onApplied={n => { if (n > 0) void reviewed(n); else setReview(null); }} />
      ) : (
        <form class="morn-say obsay" onSubmit={send}>
          <textarea rows={3} value={say} onInput={e => setSay((e.target as HTMLTextAreaElement).value)} placeholder={t('obChatPh')} aria-label={t('obChatLabel')} disabled={ai.busy} data-testid="ob-chat-say"
            onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send(e); }} />
          <button class="btn primary" type="submit" disabled={ai.busy || !say.trim()} data-testid="ob-chat-send">{t('obChatSend')}</button>
        </form>
      )}
      <div class="actions ob-actions"><button class="btn ghost" type="button" onClick={back} data-testid="ob-back">{t('back')}</button></div>
    </div>
  );
}
