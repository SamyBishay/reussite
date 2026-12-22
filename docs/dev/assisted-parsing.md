# Assisted parsing

Reviewed 22 December 2026. Recommendation for the PWA is local parsing for everyday capture, with an optional direct request to Scaleway for free-form notes and dictation. One API key per device keeps billing with the person using the app. The provider serves a fixed model through its OpenAI-compatible endpoint, so there is no new server, dependency or database migration.

## Comparison

Prices per million input/output tokens, excluding tax and free allowances. A quick capture assumes 500 input and 100 output tokens (including instructions). A long capture assumes 3,000 input and 1,500 output tokens. These are scenarios, not observed token counts.

| Provider and model | Input / output | 1,000 quick | 1,000 long | Deployment considerations |
| --- | ---: | ---: | ---: | --- |
| Scaleway Mistral Small 3.2 (24B) | €0.15 / €0.35 | €0.110 | €0.975 | Paris today, European hosting commitment, 128k context, JSON schema, browser CORS preflight passed |
| OVHcloud Mistral Small 3.2 (24B) | €0.09 / €0.28 | €0.073 | €0.690 | European infrastructure, 128k, structured output, likely needs a proxy for browser authorization |
| Mistral EU Ministral 3 3B | $0.11 / $0.11 | $0.066 | $0.495 | 256k context, structured output, regional endpoint, confirm availability in account |
| Mistral EU Ministral 3 8B | $0.165 / $0.165 | $0.099 | $0.743 | Regional endpoint, confirm availability in account |
| Mistral EU Small 4 | $0.165 / $0.66 | $0.149 | $1.485 | Regional endpoint, confirm availability in account |

Mistral figures include the documented 10% regional surcharge. At 30 quick captures per day and one long one, 30 days cost about €0.13 per person on Scaleway. If only 10% of the quick captures use assistance, about €0.04. Retries, larger prompts, and more cards increase cost. Dedicated GPU hosting would add fixed costs and operational work at this scale. The 3B and 8B models merit testing if the quality is adequate, especially on mixed French and English or notes where multiple times refer to different actions.

Sources: [Scaleway pricing](https://www.scaleway.com/fr/tarifs/model-as-a-service/), [Scaleway models](https://www.scaleway.com/en/docs/generative-apis/model-capabilities/supported-models/), [OVHcloud catalog](https://www.ovhcloud.com/fr/public-cloud/ai-endpoints/catalog/), [Mistral pricing](https://docs.mistral.ai/inference/pricing), [Mistral regional inference](https://docs.mistral.ai/inference/regional-inference), [Ministral 3B](https://docs.mistral.ai/models/ministral-3-3b-25-12).

## Speed and quality

Scaleway estimates first streamed token in under a second for typical queries under 1,000 input tokens, and generation above 100 tokens/s for its Mistral Small 3.2 offering. At 100 tokens/s, 100 output tokens take roughly one second and 1,500 take 15 seconds, plus network and prefill. The app waits for complete validated JSON. Long notes may take longer. These are provider estimates, with no measured end-to-end inference latency or SLA.

The local timing challenge passed 9 of 22 examples before and 22 of 22 after the change. This is a development regression set, not an independent accuracy estimate. The local parser also has a 381-line corpus. A local Node run averaged 0.18 ms per timing example and 7.9 ms for a synthetic 40-card list. This excludes UI rendering and database writes and varies by device. The current assisted implementation was tested against simulated HTTP replies in Firefox and strict schema tests. No paid provider account or API credentials were available for live testing.

For an actual comparison, use the same synthetic notes with each provider. Run the local tests with npm test -- src/domain/parse.corpus.test.ts src/domain/parse.test.ts src/ai/capture.test.ts. Run node --experimental-strip-types scripts/bench-capture.mjs scaleway with SCW_SECRET_KEY in the environment (or mistral with MISTRAL_API_KEY, or ovh with OVH_AI_ENDPOINTS_ACCESS_TOKEN). The optional paid benchmark uses only invented notes and reports elapsed time, token usage and exact expected card-field matches. Record cold and warm runs, short notes and long ones, omissions, duplicate cards, incorrect day/time/type, and output validity. Compare the time taken to correct the proposals as well as API speed. Choose the smallest model that preserves dates and card meanings reliably. The app's limits are 24,000 characters, 80 cards and 8,192 requested output tokens. Divide larger notes into parts.

Source: [Scaleway FAQ](https://www.scaleway.com/en/docs/generative-apis/faq/).

## Sovereignty and maintenance

Scaleway documents Paris serverless processing today and European hosting in the future. Routine serverless requests have no prompt storage, with a troubleshooting exception allowing temporary access or retention. Its batch service has different retention, so the implementation uses ordinary inference. A specific country guarantee may require dedicated deployment. OVHcloud describes European hosting and operation, no training on requests and retention of billing data. Mistral's global endpoint does not guarantee the location of inference. Its EU regional endpoint covers EU/EFTA locations, with exceptions for control-plane metadata. Normal Mistral API retention is 30 days, and zero data retention requires approval for eligible stateless requests.

Sources: [Scaleway security](https://www.scaleway.com/en/docs/generative-apis/reference-content/security-and-reliability/), [OVHcloud AI Endpoints](https://www.ovhcloud.com/en/public-cloud/ai-endpoints/), [Mistral privacy policy](https://legal.mistral.ai/terms/privacy-policy/), [Mistral zero data retention](https://help.mistral.ai/en/articles/347612-can-i-activate-zero-data-retention-zdr), [Mistral regional inference](https://docs.mistral.ai/inference/regional-inference).

An unauthenticated OPTIONS request with an example origin to the Scaleway and Mistral EU endpoints returned explicit authorization and content-type allowances. OVHcloud's tested endpoint returned a wildcard alone. Browsers require explicit Authorization permission, so revisit this before using it directly. The preflights sent no user text or key. [CORS header rules](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Allow-Headers).

The capture implementation is in src/ai/capture.ts. The exact text and local date, time, and day-start setting go to the selected fixed endpoint only after the user sees and approves the preview. No deck, personal preferences, memory or sync credential is added. The model may only propose new cards. Invalid responses fail as a whole and the draft stays in the box. Approved cards and original input in history follow normal app sync rules. The credential and opt-in flag are local settings, and the full AI can remain disabled. The local usage counter tracks tokens, while euro charges are visible in the provider console. The existing dollar cap cannot account for those charges.

Review the model ID, pricing and terms when changing provider. Keep the response schema and synthetic tests independent of provider. Never embed a shared API key in a PWA. A centrally funded option would require an authenticated, rate-limited EU service with a separate cost budget and privacy review. Existing slot and appointment shapes are kept, so an appointment with a separate deadline on another day must use separate cards. The parser opens a draft for that conflict.
