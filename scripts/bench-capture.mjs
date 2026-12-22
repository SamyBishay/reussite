// Optional paid benchmark. Only synthetic fixtures are used. No private files or deck data.
import { isDeepStrictEqual } from 'node:util';
import { capturePrompt, captureFormat, captureSchema, CAPTURE_URL, CAPTURE_MODEL } from '../src/ai/capture.ts';

const candidates = {
  scaleway: { url: CAPTURE_URL, model: CAPTURE_MODEL, key: 'SCW_SECRET_KEY' },
  ovh: { url: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', model: 'Mistral-Small-3.2-24B-Instruct-2506', key: 'OVH_AI_ENDPOINTS_ACCESS_TOKEN' },
  mistral: { url: 'https://api.eu.mistral.ai/v1', model: 'ministral-3b-2512', key: 'MISTRAL_API_KEY' },
};
const provider = candidates[process.argv[2]];
if (!provider || !process.env[provider.key]) {
  console.error('Usage: node --experimental-strip-types scripts/bench-capture.mjs scaleway|ovh|mistral [model] [runs]');
  process.exit(1);
}
const day = '2026-11-14';
const cases = [
  { text: 'Dentist Friday at 14:00', cards: [{ title: 'Dentist', appointment: { day: '2026-11-20', at: '14:00' } }] },
  { text: 'Écrire le rapport jeudi de 14h à 15h, à rendre vendredi à 17h', cards: [{ title: 'Écrire le rapport', slot: { day: '2026-11-19', at: '14:00', dur: 60 }, due: '2026-11-20', dueAt: '17:00' }] },
  { text: 'Send invoice by Monday at noon', cards: [{ title: 'Send invoice', due: '2026-11-16', dueAt: '12:00' }] },
];
const long = {
  text: Array.from({ length: 12 }, (_, i) =>
    'For client ' + (i + 1) + ', I have a meeting at 10:00 on Monday and need to prepare slides on Sunday at 14:00 for 45 minutes. Submit the invoice before 17:00 on Tuesday.').join('\n'),
  cards: Array.from({ length: 12 }, (_, i) => [
    { title: 'Meeting with client ' + (i + 1), appointment: { day: '2026-11-16', at: '10:00' } },
    { title: 'Prepare slides for client ' + (i + 1), slot: { day: '2026-11-15', at: '14:00', dur: 45 } },
    { title: 'Submit invoice for client ' + (i + 1), due: '2026-11-17', dueAt: '17:00' },
  ]).flat(),
};
const model = process.argv[3] || provider.model;
const runs = Number(process.argv[4] || 1);
if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error('Runs must be 1–10.');
const fields = ({ title, ...timing }) => timing;
for (let run = 1; run <= runs; run++) {
  for (const [i, fixture] of [...cases, long].entries()) {
    const start = performance.now();
    const response = await fetch(provider.url + '/chat/completions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + process.env[provider.key], 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 8192, response_format: captureFormat(),
        messages: [{ role: 'system', content: capturePrompt(day, '10:00', '05:00') }, { role: 'user', content: fixture.text }] }),
      signal: AbortSignal.timeout(120000),
    });
    const elapsedMs = Math.round(performance.now() - start);
    if (!response.ok) { console.log({ model, run, fixture: i, status: response.status, elapsedMs }); continue; }
    const reply = await response.json();
    let result;
    try { result = captureSchema.safeParse(JSON.parse(reply.choices[0].message.content)); } catch { /* invalid reply */ }
    const cards = result?.success ? result.data.cards : [];
    const matchingTiming = fixture.cards.filter((card, j) => cards[j] && isDeepStrictEqual(fields(card), fields(cards[j]))).length;
    console.log({ model, run, fixture: i, elapsedMs, valid: !!result?.success, expected: fixture.cards.length,
      count: cards.length, matchingTiming, exact: isDeepStrictEqual(cards, fixture.cards), usage: reply.usage });
  }
}
