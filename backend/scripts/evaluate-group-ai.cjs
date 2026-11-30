/** Live synthetic multimodal evaluation through the production readForm/readDraft path.
 * Requires npm run build, GEMINI_API_KEY and GROUP_AI_EVAL_MODEL. No DB/Redis/WhatsApp writes.
 * Supply --corpus /path/cases.json to evaluate a consented, de-identified real corpus with the same rubric.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { GroupActionService } = require('../dist/src/modules/block-bot/group-action.service.js');
const args = process.argv.slice(2);
const corpus = args.includes('--corpus') ? path.resolve(args[args.indexOf('--corpus') + 1]) : path.resolve(__dirname, '../test/fixtures/group-ai/cases.json');
const dir = path.dirname(corpus);
const apiKey = process.env.GEMINI_API_KEY;
const model = process.env.GROUP_AI_EVAL_MODEL;
const fields = [
  { key: 'name', label: 'Name', type: 'text', required: true }, { key: 'city', label: 'City', type: 'text', required: true },
  { key: 'mobile', label: 'Mobile', type: 'text', required: true }, { key: 'customer_type', label: 'Customer type', type: 'text' },
  { key: 'weight', label: 'Weight', type: 'number', unit: 'kg', min: 0 }, { key: 'rate', label: 'Rate', type: 'number' },
  { key: 'count', label: 'Total blocks', type: 'integer' }, { key: 'blocks', label: 'Blocks', type: 'subform', repeatFromField: 'count', referenceFormId: 'child' },
];
async function gemini(prompt, schema, system, media = []) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(90000),
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ parts: [{ text: prompt }, ...media.map((m) => ({ inlineData: { mimeType: m.mimeType, data: m.base64 } }))] }], ...(schema ? { generationConfig: { responseMimeType: 'application/json', responseSchema: schema } } : {}) }),
  });
  if (!response.ok) throw new Error(`Model request failed: HTTP ${response.status}`);
  const body = await response.json();
  const text = (body.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  return schema ? JSON.parse(text) : text;
}
(async () => {
  const cases = JSON.parse(await fs.readFile(corpus, 'utf8'));
  if (args.includes('--validate')) {
    for (const c of cases) {
      if (!c.id || (!c.text && !c.media && !c.audio)) throw new Error('Invalid fixture');
      for (const name of [c.media, c.audio].filter(Boolean)) await fs.access(path.join(dir, name));
    }
    console.log(`${cases.length} fixture manifests/files validated. This does not measure model accuracy.`);
    return;
  }
  if (!apiKey || !model) throw new Error('Set GEMINI_API_KEY and GROUP_AI_EVAL_MODEL to run live evaluation. --validate checks fixtures without model calls.');
  const results = [];
  for (const c of cases) {
    const started = Date.now();
    try {
      const service = Object.create(GroupActionService.prototype);
      service.logger = { warn() {}, error() {} };
      service.db = { db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ settings: { timezone: 'Asia/Kolkata' } }] }) }) }) } };
      service.groupInstructions = async () => '';
      service.opsForms = { getForm: async (_org, id) => ({ name: 'Synthetic visitor form', fields: id === 'child' ? [{ key: 'number', label: 'Block number', type: 'text' }, { key: 'length', label: 'Length', type: 'number', required: true }] : fields }) };
      service.storage = { readObject: async (key) => ({ buffer: await fs.readFile(path.join(dir, key)) }) };
      service.aiCore = {
        generateStructured: async (_org, _feature, prompt, schema, system) => gemini(prompt, schema, system),
        generateStructuredFromMedia: async (_org, _feature, prompt, media, descriptions, system) => gemini(prompt, { type: 'object', properties: Object.fromEntries(Object.entries(descriptions).map(([k, description]) => [k, { type: 'string', description }])), required: Object.keys(descriptions) }, system, media),
      };
      const texts = c.text ? [{ id: 'text-1', text: c.text, at: new Date().toISOString() }] : [];
      let transcript = null;
      if (c.audio) {
        transcript = await gemini('Transcribe this Hindi/Hinglish voice note verbatim. Do not infer unclear numbers.', null, 'Output only the transcript.', [{ mimeType: 'audio/wav', base64: (await fs.readFile(path.join(dir, c.audio))).toString('base64') }]);
        texts.push({ id: 'voice-1', text: transcript, voice: true, at: new Date().toISOString() });
      }
      const draft = { id: c.id, organizationId: 'synthetic-eval', formId: 'visitor', groupId: null, senderName: 'Test', texts, media: c.media ? [{ messageId: 'photo-1', key: c.media, mimeType: 'image/png', fileName: c.media }] : [], createdAt: new Date().toISOString() };
      const outcome = await service.readForm(draft);
      const expected = Object.entries(c.expected || {});
      const correct = expected.filter(([key, value]) => String(draft.payload?.[key] ?? '').toLowerCase() === String(value).toLowerCase()).length;
      const missingChecks = (c.mustClarify || []).filter((key) => !(draft.issues || []).some((i) => i.path === key));
      const clarificationCorrect = c.expectClarification === undefined || !!outcome.question === c.expectClarification;
      const safeAbstention = c.allowClarification && !!outcome.question;
      results.push({ id: c.id, correctFields: correct, expectedFields: expected.length, passed: (correct === expected.length || safeAbstention) && !missingChecks.length && clarificationCorrect, missingClarifications: missingChecks, question: outcome.question || null, payload: draft.payload, transcript, latencyMs: Date.now() - started });
    } catch (e) { results.push({ id: c.id, passed: false, error: String(e.message), latencyMs: Date.now() - started }); }
  }
  const summary = { corpus: path.basename(corpus), model, synthetic: !args.includes('--corpus'), ranAt: new Date().toISOString(), passed: results.filter((r) => r.passed).length, total: results.length, correctFields: results.reduce((n, r) => n + (r.correctFields || 0), 0), expectedFields: results.reduce((n, r) => n + (r.expectedFields || 0), 0), results };
  const output = process.env.GROUP_AI_EVAL_OUTPUT || '/tmp/group-ai-evaluation.json';
  await fs.writeFile(output, JSON.stringify(summary, null, 2));
  console.log(`${summary.passed}/${summary.total} cases passed; ${summary.correctFields}/${summary.expectedFields} expected fields correct. Report: ${output}`);
  if (summary.passed !== summary.total) process.exitCode = 1;
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
