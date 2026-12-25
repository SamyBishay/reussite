// What a sheet's Save writes: what the person changed in it. While it is open the card can change elsewhere (another device, an AI app, a save still
// being written), and the form still holds the values it opened with: those are not the person's to put back.
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Whether a form's value is the person's: no longer as the form opened with it, nor as it is stored now. */
export const wasEdited = (value: unknown, opened: unknown, now: unknown) => !same(value, opened) && !same(value, now);

/** The fields of a form the person changed. */
export function edited<T extends object>(form: Partial<T>, opened: T, now: T): Partial<T> {
  const p: Partial<T> = {};
  for (const k of Object.keys(form) as (keyof T)[]) if (wasEdited(form[k], opened[k], now[k])) p[k] = form[k];
  return p;
}
