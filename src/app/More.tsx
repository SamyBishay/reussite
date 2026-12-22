// The two folds the app uses to keep forms and Settings calm. `More` holds a form's optional fields, folded, after the
// essentials. Named groups show a preview of the fields. Other forms show a count ("More · 2 set"), so nothing
// that is set is hidden without a hint. `Fold` is one Settings section, a heading that opens. Both are native
// <details>: the keyboard and screen readers get them for free, and the open state lives in the DOM, so a re-render
// of the form never closes what the person opened.
import type { ComponentChildren } from 'preact';
import { t } from '../i18n';

/** How many of these values are set (anything but empty, false, null, 0 or an empty list). */
export const countSet = (...vs: unknown[]): number => vs.filter(v => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v.trim() !== '' : !!v)).length;

export function More({ n = 0, children, testid = 'more', open, title, preview }: { title?: string; preview?: string; n?: number; children: ComponentChildren; testid?: string; open?: boolean }) {
  return (
    <details class={title ? 'more task-group' : 'more'} data-testid={testid} open={open}>
      <summary>{title ?? t('moreLabel')}{preview && <span class="group-preview">{preview}</span>}{n > 0 && <span class="more-n" data-testid={testid + '-count'}> · {t('moreSet', { n })}</span>}</summary>
      {children}
    </details>
  );
}

/** A Settings section: its heading is the summary. Only the first is open to begin with. */
export function Fold({ title, testid, open, onToggle, children }: { title: string; testid?: string; open?: boolean; onToggle?: (open: boolean) => void; children: ComponentChildren }) {
  return (
    <details class="set fold" data-testid={testid} open={open} onToggle={onToggle ? e => onToggle((e.currentTarget as HTMLDetailsElement).open) : undefined}>
      <summary><h2>{title}</h2></summary>
      <div class="foldbody">{children}</div>
    </details>
  );
}

/**
 * Brings a piece of the screen into view: every fold around it opens (and the piece itself, if it is one), it scrolls to the top, and its first
 * button takes the focus. False when the piece is not on the screen.
 */
export function reveal(testid: string, focus = true): boolean {
  const el = document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  if (!el) return false;
  for (let d: HTMLDetailsElement | null = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  if (focus) el.querySelector<HTMLElement>('button:not([disabled]), input, select, textarea')?.focus({ preventScroll: true });
  return true;
}

/** Opens a Settings section from code (a link that points into it). */
export function openFold(el: Element | null | undefined): void {
  const d = el?.closest('details.fold') ?? (el instanceof HTMLDetailsElement ? el : null);
  if (d) (d as HTMLDetailsElement).open = true;
}
