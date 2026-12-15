const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

async function loadQuestionAudio(client, directory, manifest) {
  const assets = Object.entries(manifest).flatMap(([code, voices]) =>
    Object.entries(voices).map(([voice, id]) => ({ id, filename: code + '_' + voice.toUpperCase() + '.mp3' })));
  const result = await client.query('select id from unicornio_question_audio where id=any($1::text[])', [assets.map((a) => a.id)]);
  const existing = new Set(result.rows.map((row) => row.id));
  const missing = assets.filter((a) => !existing.has(a.id));
  // Limit memory and database round trips during the first import.
  const batchSize = 32;
  for (let i = 0; i < missing.length; i += batchSize) {
    const batch = missing.slice(i, i + batchSize);
    const contents = await Promise.all(batch.map(async ({ filename, id }) => {
      // Only packaged manifests and directories are used here.
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      const bytes = await readFile(path.join(__dirname, directory, filename));
      if (createHash('sha256').update(bytes).digest('hex') !== id) throw new Error('Audio incompleto: ' + filename);
      return bytes;
    }));
    await client.query(`insert into unicornio_question_audio (id, mime, content)
      select id, 'audio/mpeg', content from unnest($1::text[], $2::bytea[]) as audio(id, content)
      on conflict do nothing`, [batch.map((a) => a.id), contents]);
  }
}

module.exports = { loadQuestionAudio };
