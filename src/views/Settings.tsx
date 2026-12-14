// Settings (brief §7), phase 0: Appearance, Method, Language, Data, About.
import { useEffect, useState } from 'preact/hooks';
import { suitsLine, dismissSuitsLine } from '../app/onboarding';
import { settings, saveSettings, places, stays, db, toast, update, readOnly, today } from '../app/store';
import { openSheet, closeSheet, suitName } from '../app/ui';
import { placeIds, placeName, placeOptions } from '../app/sheets';
import { AreaEditor } from '../app/AreaUi';
import { placeRows } from '../domain/areas';
import { addPlace, saveStay, removeStay } from '../app/actions';
import changelog from '../../CHANGELOG.md?raw';
import { t, lang, type Key } from '../i18n';
import { PRESETS, contrast, AA, lightCard } from '../app/theme';
import { More, Fold } from '../app/More';
import { SUIT_ORDER, DEFAULT_SETTINGS, type Settings as S, type ThemeMode, type Celebrations, type TextSize } from '../data/settings';
import { parseBackup, restoreBackup, saveFile } from '../data/backup';
import { importV1, writeImport, type ImportSummary, type V2Data } from '../data/import-v1';
import type { Place, SuitId } from '../data/schema';
import { addDays } from '../domain/dates';
import { ZONES } from '../domain/zones';
import { addCategory, moveCategory, removeCategory, renameCategory } from '../domain/categories';
import { categoryName, addressesOn, placesOn } from '../app/model';
import { everyTabShown, showEveryTab } from '../app/simpleStart';
import { openTrip } from '../ai/ui';
const PRESET_NAME: Record<string, 'presetLilacSea' | 'presetInkCoral' | 'presetForestAmber' | 'presetClassic'> = { 'lilac-sea': 'presetLilacSea', 'ink-coral': 'presetInkCoral', 'forest-amber': 'presetForestAmber', classic: 'presetClassic' };
import { openReview } from '../flows/review';
import { openGoalReview } from '../flows/reviewai';
import { aiOn } from '../ai/ask';
import { offersChat } from '../app/ChatOffer';
import { addresses } from '../app/store';
import { DiagnosticsButton } from '../app/Diagnostics';
import { openLayoutDiagnostics } from '../app/LayoutDiagnostics';
import { UnderstandSettings } from '../app/UnderstandSettings';
import { SyncSettings, saveBackupFile } from '../app/SyncSettings';
import { CalendarSettings } from '../app/CalendarSettings';
import { NotifySettings } from '../app/NotifySettings';
import { markFull, readBackupFile, syncOn } from '../app/sync';

// The manual and its pages are a chunk of their own, fetched the first time it is opened.
const openManual = () => void import('../manual/Manual').then(m => openSheet(<m.ManualSheet />, true));

const set = (p: Partial<S>) => void saveSettings(p);

/** How many of these settings differ from their defaults: the count a folded "More" shows. */
const changedFrom = (s: S, keys: (keyof S)[]): number => keys.filter(k => JSON.stringify(s[k]) !== JSON.stringify(DEFAULT_SETTINGS[k])).length;

function Seg<V extends string>({ value, options, onChange, label }: { value: V; options: [V, Key][]; onChange: (v: V) => void; label: string }) {
  return (
    <div class="seg" role="group" aria-label={label} style="flex-wrap:wrap">
      {options.map(([v, k]) => <button type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{t(k)}</button>)}
    </div>
  );
}

function Contrast({ color }: { color: string }) {
  const r = contrast(color, lightCard(settings.value));
  const txt = r.toFixed(1).replace('.', lang.value === 'fr' ? ',' : '.');
  return r < AA ? <p class="err" style="font-size:13px">{t('contrastWarn', { r: txt })}</p> : <p class="hint" style="font-size:12.5px">{t('contrastOk', { r: txt })}</p>;
}

/** A colour input that saves when the picker closes, not on every drag. */
function ColorField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label>{label}
      <input type="color" value={v} onInput={e => setV((e.target as HTMLInputElement).value.toUpperCase())} onChange={e => onSave((e.target as HTMLInputElement).value.toUpperCase())} />
      <Contrast color={v} />
    </label>
  );
}

function Appearance() {
  const s = settings.value;
  const changed = (...keys: (keyof S)[]) => changedFrom(s, keys);
  const importTheme = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (j?.format !== 'reussite-theme' || typeof j.accent !== 'string' || typeof j.suitColors !== 'object') throw new Error();
      set({ accent: j.accent, suitColors: { ...s.suitColors, ...j.suitColors }, preset: 'custom' });
      toast(t('themeImported'));
    } catch { toast(t('themeInvalid')); }
    (e.target as HTMLInputElement).value = '';
  };
  return (
    <Fold title={t('appearance')} testid="appearance" open>
      <div class="field"><span>{t('theme')}</span>
        <Seg<ThemeMode> label={t('theme')} value={s.theme} onChange={v => set({ theme: v })} options={[['system', 'themeSystem'], ['light', 'themeLight'], ['dark', 'themeDark'], ['time', 'themeTime']]} />
      </div>
      {s.theme === 'time' && (
        <div class="row2">
          <label class="field"><span>{t('lightFrom')}</span><input type="time" value={s.lightAt} onChange={e => set({ lightAt: (e.target as HTMLInputElement).value })} /></label>
          <label class="field"><span>{t('darkFrom')}</span><input type="time" value={s.darkAt} onChange={e => set({ darkAt: (e.target as HTMLInputElement).value })} /></label>
        </div>
      )}
      <label class="field"><span>{t('palette')}</span>
        <select value={s.preset} onChange={e => { const id = (e.target as HTMLSelectElement).value; const p = PRESETS[id]; if (p) set({ preset: id, accent: p.accent, suitColors: { ...p.suitColors } }); }}>
          {Object.entries(PRESETS).map(([id, p]) => <option value={id}>{PRESET_NAME[id] ? t(PRESET_NAME[id]!) : p.name}</option>)}
          {s.preset === 'custom' && <option value="custom">—</option>}
        </select>
      </label>
      <div class="field"><span>{t('textSize')}</span>
        <Seg<TextSize> label={t('textSize')} value={s.textSize} onChange={v => set({ textSize: v })} options={[['S', 'sizeS'], ['M', 'sizeM'], ['L', 'sizeL']]} />
      </div>
      <div class="field"><span>{t('celebrations')}</span>
        <Seg<Celebrations> label={t('celebrations')} value={s.celebrations} onChange={v => set({ celebrations: v })} options={[['off', 'celOff'], ['calm', 'celCalm'], ['lively', 'celLively']]} />
      </div>
      <More n={changed('reduceMotion', 'linksInApp', 'sound', 'volume') + (s.preset === 'custom' ? 1 : 0)} testid="appearance-more">
        <div class="field"><span>{t('accent')} · {t('suitColours')}</span>
          <div class="colors">
            <ColorField label={t('accent')} value={s.accent} onSave={v => set({ accent: v, preset: 'custom' })} />
            {SUIT_ORDER.map(k => <ColorField label={s.suits[k].glyph + ' ' + suitName(k, true)} value={s.suitColors[k]} onSave={v => set({ suitColors: { ...s.suitColors, [k]: v }, preset: 'custom' })} />)}
          </div>
        </div>
        <div class="toggles" style="margin-top:var(--s4)">
          <label class="tog"><input type="checkbox" checked={s.reduceMotion} onChange={e => set({ reduceMotion: (e.target as HTMLInputElement).checked })} /> {t('reduceMotion')}</label>
          <label class="tog"><input type="checkbox" checked={s.linksInApp} onChange={e => set({ linksInApp: (e.target as HTMLInputElement).checked })} /> {t('linksInApp')}</label>
          <label class="tog"><input type="checkbox" checked={s.sound} onChange={e => set({ sound: (e.target as HTMLInputElement).checked })} /> {t('soundLabel')}</label>
        </div>
        {s.sound && <label class="field"><span>{t('volume')}</span><input type="range" min="0" max="1" step="0.1" value={s.volume} onChange={e => set({ volume: Number((e.target as HTMLInputElement).value) })} /></label>}
        <div class="actions">
          <button class="btn small" type="button" onClick={() => saveFile('reussite-theme.json', JSON.stringify({ format: 'reussite-theme', accent: s.accent, suitColors: s.suitColors }, null, 1))}>{t('exportTheme')}</button>
          <label class="btn small">{t('importTheme')}<input type="file" accept="application/json,.json" hidden onChange={importTheme} /></label>
        </div>
      </More>
    </Fold>
  );
}

function NumberField({ label, value, min, max, onSave }: { label: string; value: number; min: number; max: number; onSave: (n: number) => void }) {
  return (
    <label class="field"><span>{label}</span>
      <input type="number" inputMode="numeric" min={min} max={max} value={value}
        onChange={e => { const n = Math.round(Number((e.target as HTMLInputElement).value)); if (n >= min && n <= max) onSave(n); }} />
    </label>
  );
}


function PlacesEditor() {
  const ps = placeRows(places.value).filter(r => !r.area).map(r => places.value.get(r.id)!);
  const add = async (e: Event) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    const name = (f.elements.namedItem('name') as HTMLInputElement).value.trim();
    if (!name) return;
    f.reset();
    await addPlace(name);
    toast(t('placeAdded', { name }));
  };
  const on = placesOn(), forced = on && settings.value.placesTrips === false;
  return (
    <div class="field" data-testid="places"><span>{t('places')}</span>
      <label class="tog"><input type="checkbox" checked={on} disabled={forced} onChange={e => set({ placesTrips: (e.target as HTMLInputElement).checked })} data-testid="places-switch" /> {t('placesSwitch')}</label>
      <p class="hint">{forced ? t('placesForced') : t('placesSwitchHint')}</p>
      {on && <>
      <p class="hint">{t('placesHint')}</p>
      <p class="hint">{t('areasHint')}</p>
      {ps.map(p => (
        <>
          <div class="placerow">
            <input type="text" aria-label={t('placeName')} defaultValue={p.name} onChange={e => update<Place>('places', p.id, { name: (e.target as HTMLInputElement).value.trim() || p.name })} />
            <select aria-label={t('timeZone')} value={p.timeZone} onChange={e => update<Place>('places', p.id, { timeZone: (e.target as HTMLSelectElement).value })}>
              {(ZONES.includes(p.timeZone) ? ZONES : [p.timeZone, ...ZONES]).map(z => <option value={z}>{z.replace(/_/g, ' ')}</option>)}
            </select>
          </div>
          <AreaEditor placeId={p.id} />
        </>
      ))}
      <form class="addplace" onSubmit={add}>
        <input type="text" name="name" placeholder={t('newPlaceName')} aria-label={t('newPlaceName')} autocomplete="off" required />
        <button class="btn" type="submit" data-testid="add-place">{t('addPlaceBtn')}</button>
      </form>
      <label class="field"><span>{t('currentPlace')}</span>
        <select value={settings.value.here} onChange={e => set({ here: (e.target as HTMLSelectElement).value })}>
          {placeOptions()}
        </select>
      </label>
      <p class="hint">{t('currentPlaceHint')}</p>
      </>}
    </div>
  );
}

/** Stays: a place with a first and last day. On the first day the current place switches by itself. */
export function StaysEditor() {
  const list = [...stays.value.values()].sort((a, b) => a.from.localeCompare(b.from)).filter(s => s.to >= addDays(today.value, -60));
  const ps = placeIds();
  const add = async (e: Event) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
    if (!v('placeId') || !v('from') || !v('to')) return;
    const from = v('from'), to = v('to') < from ? from : v('to');
    await saveStay(null, { placeId: v('placeId'), from, to, note: v('note').trim() });
    f.reset();
    toast(t('stayAdded'));
  };
  return (
    <div class="field" data-testid="stays"><span>{t('stays')}</span>
      <p class="hint">{t('staysHint')}</p>
      {list.map(st => (
        <>
        <div class="stayrow">
          <select aria-label={t('placeName')} value={st.placeId} onChange={e => void saveStay(st.id, { ...st, placeId: (e.target as HTMLSelectElement).value })}>{ps.map(id => <option value={id}>{placeName(id)}</option>)}</select>
          <input type="date" aria-label={t('stayFrom')} value={st.from} onChange={e => { const v = (e.target as HTMLInputElement).value; if (v) void saveStay(st.id, { ...st, from: v }); }} />
          <input type="date" aria-label={t('stayTo')} value={st.to} onChange={e => { const v = (e.target as HTMLInputElement).value; if (v) void saveStay(st.id, { ...st, to: v }); }} />
          <button class="btn small ghost" type="button" onClick={() => void removeStay(st.id)} aria-label={t('remove', { what: placeName(st.placeId) })}>×</button>
        </div>
        {addressesOn() && st.to >= today.value && (aiOn.value || offersChat()) && <div class="stayact"><button class="btn small" type="button" onClick={() => openTrip(st.id)} data-testid="plan-trip">{t('tripBtn')}</button></div>}
      </>
      ))}
      {ps.length ? (
        <form class="stayrow" onSubmit={add}>
          <select name="placeId" aria-label={t('placeName')}>{ps.map(id => <option value={id}>{placeName(id)}</option>)}</select>
          <input type="date" name="from" aria-label={t('stayFrom')} required />
          <input type="date" name="to" aria-label={t('stayTo')} required />
          <input type="hidden" name="note" value="" />
          <button class="btn small" type="submit">{t('add')}</button>
        </form>
      ) : <p class="hint">{t('addPlaceFirst')}</p>}
    </div>
  );
}

/** The module's switch and the address categories (brief §5). Off hides every screen, button and offer; what is stored stays. */
function AddressesSettings() {
  const s = settings.value;
  const list = s.addressCategories;
  // A new install starts with the module off; addresses or people that arrive (sync, an import, the connector) keep it on (src/domain/start.ts).
  const on = addressesOn(), forced = on && s.addressesPeople === false;
  const save = (next: S['addressCategories']) => set({ addressCategories: next });
  const add = (e: Event) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    const input = f.elements.namedItem('name') as HTMLInputElement;
    // An id an address still carries (from a category removed earlier) is never reused for another name.
    const next = addCategory(list, input.value, [...addresses.value.values()].map(a => a.category));
    if (next.length === list.length) return;
    save(next);
    f.reset();
  };
  return (
    <div class="field" data-testid="addresses-settings"><span>{t('addrTitle')}</span>
      <label class="tog"><input type="checkbox" checked={on} disabled={forced} onChange={e => set({ addressesPeople: (e.target as HTMLInputElement).checked })} data-testid="addresses-switch" /> {t('addrSwitch')}</label>
      <p class="hint">{forced ? t('addrForced') : t('addrSwitchHint')}</p>
      {on && (
        <>
          <p class="field-label">{t('addrCategories')}</p>
          <ul class="catlist" data-testid="categories">
            {list.map((c, i) => (
              <li key={c.id + lang.value + c.name}>
                <input type="text" aria-label={t('addrCategoryName')} defaultValue={categoryName(c.id)} placeholder={categoryName(c.id)} autocomplete="off"
                  onChange={e => save(renameCategory(list, c.id, (e.target as HTMLInputElement).value))} data-testid="category-name" />
                <button class="btn small ghost" type="button" disabled={i === 0} aria-label={t('moveUp', { what: categoryName(c.id) })} onClick={() => save(moveCategory(list, c.id, -1))}>↑</button>
                <button class="btn small ghost" type="button" disabled={i === list.length - 1} aria-label={t('moveDown', { what: categoryName(c.id) })} onClick={() => save(moveCategory(list, c.id, 1))}>↓</button>
                <button class="btn small ghost" type="button" aria-label={t('remove', { what: categoryName(c.id) })} onClick={() => { save(removeCategory(list, c.id)); toast(t('addrCategoryRemoved')); }} data-testid="category-remove">×</button>
              </li>
            ))}
          </ul>
          <form class="addplace" onSubmit={add}>
            <input type="text" name="name" placeholder={t('addrCategoryNew')} aria-label={t('addrCategoryNew')} autocomplete="off" required />
            <button class="btn" type="submit" data-testid="category-add">{t('add')}</button>
          </form>
          <p class="hint">{t('addrCategoriesHint')}</p>
        </>
      )}
    </div>
  );
}

/** Show every tab: on a new install, while some tab has not arrived yet (src/app/simpleStart.ts). Once every tab shows, there is nothing to switch. */
function TabsSettings() {
  if (everyTabShown()) return null;
  return (
    <Fold title={t('tabsTitle')} testid="tabs-settings">
      <label class="tog"><input type="checkbox" checked={false} onChange={() => void showEveryTab()} data-testid="tabs-every" /> {t('tabsEvery')}</label>
      <p class="hint">{t('tabsEveryHint')}</p>
    </Fold>
  );
}

function Method() {
  const s = settings.value;
  const saveSuit = (k: SuitId, field: 'name' | 'short' | 'glyph' | 'desc', v: string) => {
    const cur = s.suits[k];
    const next = field === 'glyph' ? { ...cur, glyph: v || cur.glyph } : field === 'desc' ? { ...cur, desc: { en: cur.desc?.en ?? '', fr: cur.desc?.fr ?? '', [lang.value]: v } } : { ...cur, [field]: { ...cur[field], [lang.value]: v || cur[field][lang.value] } };
    set({ suits: { ...s.suits, [k]: next } });
  };
  const placeCount = placeRows(places.value).filter(r => !r.area).length;
  const stayCount = [...stays.value.values()].filter(x => x.to >= addDays(today.value, -60)).length;
  return (
    <Fold title={t('method')} testid="method">
      <div class="row2">
        <label class="field"><span>{t('dayStartsAt')}</span><input type="time" value={s.dayStart} onChange={e => set({ dayStart: (e.target as HTMLInputElement).value || '05:00' })} /></label>
        <NumberField label={t('maxWorkSteps')} value={s.maxWorkSteps} min={1} max={10} onSave={n => set({ maxWorkSteps: n })} />
      </div>
      <label class="field"><span>{t('dayEndsAt')}</span><input type="time" value={s.dayEnd} onChange={e => set({ dayEnd: (e.target as HTMLInputElement).value || '19:00' })} /></label>
      <p class="hint">{t('dayEndsHint')}</p>
      <label class="field"><span>{t('reviewDay')}</span>
        <select value={String(s.reviewDay)} onChange={e => set({ reviewDay: Number((e.target as HTMLSelectElement).value) })}>
          {[1, 2, 3, 4, 5, 6, 7].map(d => <option value={d}>{new Date(Date.UTC(2026, 9, 4 + d)).toLocaleDateString(lang.value === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', timeZone: 'UTC' })}</option>)}
        </select>
      </label>
      <div class="actions"><button class="btn small ghost" type="button" data-testid="start-review-now" onClick={openReview}>{t('startReview')}</button>{aiOn.value && <button class="btn small ghost" type="button" data-testid="start-review-ai" onClick={openGoalReview}>{t('reviewGoalsAi')}</button>}</div>
      <More n={changedFrom(s, ['urgencyDays', 'planningMin', 'suits', 'obligationAt', 'reviewTime', 'morningAt', 'eveningAt', 'placesTrips', 'addressesPeople', 'addressCategories']) + placeCount + stayCount} testid="method-more">
        <div class="row2">
          <NumberField label={t('urgencyWindow')} value={s.urgencyDays} min={1} max={120} onSave={n => set({ urgencyDays: n })} />
          <NumberField label={t('planningTime')} value={s.planningMin} min={0} max={120} onSave={n => set({ planningMin: n })} />
        </div>
        <div class="row2">
          <label class="field"><span>{t('obligationAt')}</span><input type="time" value={s.obligationAt} onChange={e => set({ obligationAt: (e.target as HTMLInputElement).value || '18:00' })} /></label>
          <label class="field"><span>{t('reviewTime')}</span><input type="time" value={s.reviewTime} onChange={e => set({ reviewTime: (e.target as HTMLInputElement).value || '18:00' })} /></label>
        </div>
        <div class="row2">
          <label class="field"><span>{t('morningAt')}</span><input type="time" value={s.morningAt} onChange={e => set({ morningAt: (e.target as HTMLInputElement).value || '08:30' })} /></label>
          <label class="field"><span>{t('eveningAt')}</span><input type="time" value={s.eveningAt} onChange={e => set({ eveningAt: (e.target as HTMLInputElement).value || '21:00' })} /></label>
        </div>
        <p class="hint">{t('remindersLater')}</p>
        <div class="field"><span>{t('suits')}</span>
          {SUIT_ORDER.map(k => (
            <div class="suitrow" key={k + lang.value}>
              <label class="field" style="margin:0"><span>{t('suitGlyph')}</span><input type="text" maxLength={2} defaultValue={s.suits[k].glyph} onChange={e => saveSuit(k, 'glyph', (e.target as HTMLInputElement).value.trim())} /></label>
              <label class="field" style="margin:0"><span>{t('suitName')}</span><input type="text" defaultValue={s.suits[k].name[lang.value]} onChange={e => saveSuit(k, 'name', (e.target as HTMLInputElement).value.trim())} /></label>
              <label class="field" style="margin:0"><span>{t('suitShort')}</span><input type="text" defaultValue={s.suits[k].short[lang.value]} onChange={e => saveSuit(k, 'short', (e.target as HTMLInputElement).value.trim())} /></label>
              <label class="field suitdesc" style="margin:0"><span>{t('suitDesc')}</span><input type="text" defaultValue={s.suits[k].desc?.[lang.value] ?? ''} data-testid={'suit-desc-' + k} onChange={e => saveSuit(k, 'desc', (e.target as HTMLInputElement).value.trim())} /></label>
            </div>
          ))}
        </div>
        <PlacesEditor />
        {placesOn() && <StaysEditor />}
        <AddressesSettings />
      </More>
    </Fold>
  );
}

// ---------- import from v1 ----------
const COLL_KEY: Record<string, Key> = { tasks: 'collTasks', sessions: 'collSessions', projects: 'collProjects', days: 'collDays', decisions: 'collDecisions', places: 'collPlaces', stays: 'collStays', meta: 'collMeta' };

function ImportSheet() {
  const [state, setState] = useState<{ data: V2Data; summary: ImportSummary } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const choose = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try { setErr(''); setState(importV1(JSON.parse(await f.text()))); } catch (x) { setState(null); setErr(t('importError', { msg: (x as Error).message })); }
  };
  const go = async () => {
    if (!state) return;
    setBusy(true);
    await writeImport(db, state.data);
    void markFull();
    void navigator.storage?.persist?.().catch(() => undefined);
    closeSheet();
    toast(t('importDone'));
  };
  const s = state?.summary;
  return (
    <div data-testid="import">
      <h3>{t('importTitle')}</h3>
      <p class="hint">{t('importHint')}</p>
      <div class="actions"><label class="btn">{t('chooseFile')}<input type="file" accept="application/json,.json" hidden onChange={choose} data-testid="import-file" /></label></div>
      {err && <><p class="err" style="margin-top:var(--s3)">{err}</p><div class="actions"><DiagnosticsButton /></div></>}
      {s && (
        <>
          <div class="counts" data-testid="import-summary">
            <b /> <b>{t('importFound')}</b><b>{t('importWillWrite')}</b>
            {Object.keys(s.produced).filter(c => s.produced[c] || s.found[c]).map(c => (
              <><span>{t(COLL_KEY[c] ?? 'collMeta')}</span><span class="n">{s.found[c] ?? '—'}</span><span class="n">{s.produced[c]}</span></>
            ))}
          </div>
          <p class="hint" style="margin-top:var(--s3)">{s.skipped.length ? t('importSkipped', { n: s.skipped.length }) + ': ' + s.skipped.map(x => x.collection + ' ' + x.id + ' (' + x.reason + ')').join('; ') : t('importNothingSkipped')}</p>
          <div class="actions"><button class="btn primary" type="button" disabled={busy || readOnly.value} onClick={go}>{t('importConfirm')}</button><button class="btn ghost" type="button" onClick={closeSheet}>{t('cancel')}</button></div>
        </>
      )}
    </div>
  );
}

function Data() {
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => { navigator.storage?.persisted?.().then(setPersisted, () => setPersisted(null)); }, []);
  // Asked on a tap, never on load: Firefox shows a permission prompt for it.
  const keep = () => navigator.storage.persist().then(setPersisted, () => undefined);

  const restore = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!f) return;
    try {
      const file = parseBackup(await readBackupFile(JSON.parse(await f.text())));
      if (!confirm(t('restoreConfirm'))) return;
      await restoreBackup(db, file);
      void markFull();
      toast(t('restored'));
    } catch (x) {
      const m = (x as Error).message;
      toast(m === 'needs-key' ? t('backupNeedsKey') : /cannot decrypt/.test(m) ? t('backupWrongKey') : t('importError', { msg: m }));
    }
  };
  return (
    <Fold title={t('data')} testid="data">
      <div class="actions" style="margin-top:var(--s2)">
        <button class="btn" type="button" onClick={() => void saveBackupFile()} data-testid="export-backup">{t('exportBackup')}</button>
        <label class="btn">{t('importBackup')}<input type="file" accept="application/json,.json" hidden onChange={restore} /></label>
      </div>
      <More n={persisted === false ? 1 : 0} testid="data-more">
        <div class="actions" style="margin-top:var(--s2)">
          {syncOn.value && <button class="btn" type="button" onClick={() => void saveBackupFile(true)} data-testid="export-encrypted">{t('backupEncrypted')}</button>}
          <button class="btn" type="button" onClick={() => openSheet(<ImportSheet key={'imp' + Date.now()} />)} data-testid="open-import">{t('importV1')}</button>
        </div>
        {syncOn.value && <p class="hint" style="margin-top:var(--s3)">{t('backupEncryptedHint')}</p>}
        {persisted !== null && <p class="hint" style="margin-top:var(--s3)" data-testid="storage">{t('storage')}: {persisted ? t('storagePersisted') : t('storageNotPersisted')}</p>}
        {persisted === false && <div class="actions" style="margin-top:var(--s2)"><button class="btn small" type="button" onClick={keep}>{t('keepData')}</button></div>}
      </More>
    </Fold>
  );
}

export function Settings() {
  // Set-up's one line about the suits (src/app/onboarding.ts) says they can be changed here: it has done its job.
  useEffect(() => { void dismissSuitsLine(); }, [suitsLine.value]);
  return (
    <div data-testid="settings">
      <Appearance />
      <TabsSettings />
      <Method />
      <NotifySettings />
      <CalendarSettings />
      <UnderstandSettings />
      <SyncSettings />
      <Data />
      <Fold title={t('language')} testid="language">
        <div class="seg" role="group" aria-label={t('language')} style="margin-top:var(--s2)">
          <button type="button" aria-pressed={settings.value.language === 'en'} onClick={() => set({ language: 'en' })} lang="en">English</button>
          <button type="button" aria-pressed={settings.value.language === 'fr'} onClick={() => set({ language: 'fr' })} lang="fr">Français</button>
        </div>
      </Fold>
      <Fold title={t('about')} testid="about">
        <p class="hint">{t('version', { v: __APP_VERSION__ })}</p>
        {settings.value.credit?.[lang.value] && <p>{settings.value.credit[lang.value]}</p>}
        <p class="hint">{t('manualHint')}</p>
        <div class="actions"><button class="btn" type="button" onClick={openManual} data-testid="open-manual">{t('manualOpen')}</button></div>
        <More testid="about-more">
          <p class="hint" data-testid="paintings-credit">{t('paintingsCredit')}</p>
          <p class="hint">{t('notTherapy')}</p>
          <div data-testid="privacy"><h3 class="privacy-h">{t('privacyTitle')}</h3>
            <p>{t('privacyRelay')}</p>
            <p>{t('privacyAi')}</p>
            <p>{t('privacyLoss')}</p>
          </div>
          <div class="actions"><DiagnosticsButton ghost={false} /></div>
          <details class="more"><summary>{t('changelog')}</summary><pre class="changelog">{changelog}</pre></details>
        </More>
      </Fold>
      <button type="button" class="setrow" onClick={openLayoutDiagnostics} data-testid="layout-diag-open"><b>{t('diagLRow')}</b><small>{t('diagLRowHint')}</small></button>
    </div>
  );
}
