import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Mark } from '../app/Mark';
import { lang, t } from '../i18n';

/** Setup cards are controls. Playing one never puts a task in the person's deck. */
export function SetupCard({ at, total, title, children, headingId }: {
  at: number; total: number; title: string; headingId?: string; children: ComponentChildren;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const h = heading.current;
    if (!h) return;
    const sheet = h.closest('.sheet');
    if (sheet) sheet.scrollTop = 0;
    else window.scrollTo(0, 0);
    h.focus({ preventScroll: true });
  }, [at, title]);
  return (
    <section class="setup-card" data-testid="setup-card">
      <div class="setup-rank">
        <span>{t('obCard', { at, total })}</span>
        <span aria-hidden="true">{Array.from({ length: total }, (_, i) =>
          <i class={i < at ? 'dealt' : ''}>{i < at - 1 ? '✓' : '♥'}</i>)}</span>
      </div>
      <h3 data-testid={headingId} ref={heading} tabIndex={-1}>{title}</h3>
      {children}
    </section>
  );
}

export function SetupLanguage() {
  return (
    <div class="seg small ob-lang" role="group" aria-label={t('language')}>
      {([['en', 'English'], ['fr', 'Français']] as const).map(([l, name]) => (
        <button type="button" lang={l} key={l} aria-pressed={lang.value === l} data-testid={'ob-lang-' + l} onClick={() => { lang.value = l; }}>{name}</button>
      ))}
    </div>
  );
}

export function Welcome({ done, bookmark }: { done: () => void; bookmark: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.primary')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog class="setup-intro" ref={ref} aria-labelledby="setup-title" aria-describedby="setup-plan" onCancel={done} data-testid="ob-welcome">
      <SetupLanguage />
      <Mark size={72} />
      <h2 id="setup-title">{t('obWelcome')}</h2>
      <p id="setup-plan">{t(bookmark ? 'obBookmarkPlan' : 'obPlan')}</p>
      <button type="button" class="btn primary" onClick={done} data-testid="ob-play">{t('obPlay')}</button>
    </dialog>
  );
}
