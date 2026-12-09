const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const groups = require('./general-questions.json');

const questions = groups.flatMap(({ category, stage, ageMin, ageMax, questions }) =>
  questions.map(({ id, text, options, audio }) => ({
    id,
    revision: 1,
    audioId: Object.values(audio)[0],
    content: {
      kind: 'GENERAL', category, stage, ageMin, ageMax, text, voices: audio,
      options: options.map((label, index) => ({ value: 'OPTION_' + (index + 1), label, points: null, alert: null })),
    },
  })));
const ids = new Set(questions.map((q) => q.id));

async function loadGeneralBankRows(client) {
  const assets = questions.flatMap((q) => Object.entries(q.content.voices).map(([voice, id]) => ({
    id, filename: q.id + '_' + voice.toUpperCase() + '.mp3',
  })));
  const result = await client.query('select id from unicornio_question_audio where id=any($1::text[])', [assets.map((a) => a.id)]);
  const existing = new Set(result.rows.map((row) => row.id));
  for (const asset of assets) {
    if (existing.has(asset.id)) continue;
    // Both filename components come from the packaged production manifest.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const bytes = await readFile(path.join(__dirname, 'general-audio', asset.filename));
    if (createHash('sha256').update(bytes).digest('hex') !== asset.id) throw new Error('Audio incompleto: ' + asset.filename);
    await client.query(`insert into unicornio_question_audio (id, mime, content)
      values ($1, 'audio/mpeg', $2) on conflict do nothing`, [asset.id, bytes]);
  }
  return questions;
}

module.exports = { loadGeneralBankRows, isGeneralQuestionId: (id) => ids.has(id) };
