const test = require('node:test');
const assert = require('node:assert/strict');
const { compileProcess } = require('../server/services/evaluation-design.service');
const { evaluateQuestionnaire } = require('../server/services/questionnaire-scoring.service');
const { evaluateQuestionnaireSubmission } = require('../server/services/questionnaire-scoring.service');
const generalGroups = require('../server/data/questionnaires/general-questions.json');
const { questionnaireVersions } = require('../server/data/questionnaires/catalog');
const { specificAudio, specificAudioSource, conditionalRows } = require('../server/data/questionnaires/specific');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

const question = {
  id: 'bank-example', revision: 3, text: 'Durante los dos últimos meses, he disfrutado de las actividades.',
  category: 'Participación', ageMin: 9, ageMax: 16, audioId: null,
  options: [{ value: 'YES', label: 'Sí', points: 2, alert: null }, { value: 'NO', label: 'No', points: 2, alert: 'ORANGE' }],
};

test('publicar fija el orden y las alertas por opción aunque dos respuestas puntúen lo mismo', () => {
  const definition = compileProcess([{ ...question, id: 'first', ageMin: 13 }, question]);
  assert.deepEqual([definition.ageMin, definition.ageMax], [13, 16]);
  assert.deepEqual(definition.questions.map((q) => [q.bankId, q.revision, q.number]),
    [['first', 3, 1], ['bank-example', 3, 2]]);
  const result = evaluateQuestionnaire(definition, [{ questionNumber: 1, value: 'YES' }, { questionNumber: 2, value: 'NO' }]);
  assert.equal(result.totalScore, 4);
  assert.equal(result.band, null);
  assert.deepEqual(result.triggeredRules.map((r) => [r.questionNumber, r.severity]), [[2, 'ORANGE']]);
});

test('la publicación rechaza un proceso vacío, enunciados históricos o edades incompatibles', () => {
  assert.throws(() => compileProcess([]), /al menos una pregunta/);
  assert.throws(() => compileProcess([{ ...question, text: 'Texto original' }]), /dos meses/);
  assert.throws(() => compileProcess([{ ...question, ageMax: 12 }, { ...question, ageMin: 13 }]), /franja de edad/);
});

test('la etapa explícita impide mezclar preguntas aunque compartan la edad de 12 años', () => {
  const primary = { ...question, stage: 'PRIMARY', ageMax: 12 };
  const secondary = { ...question, stage: 'SECONDARY', ageMin: 12 };
  const both = { ...question, stage: 'BOTH' };
  for (const pair of [[primary, secondary], [secondary, primary]]) {
    assert.throws(() => compileProcess([both, ...pair]), /Primaria y Secundaria/);
  }
  for (const q of [primary, secondary, both]) {
    assert.equal(compileProcess([both, q]).questions[1].stage, q.stage);
  }
});

test('la entrega general incluye 70 preguntas consecutivas y 140 locuciones íntegras', () => {
  const directory = join(__dirname, '../server/data/questionnaires/general-audio');
  const filenames = [];
  for (const [index, group] of generalGroups.entries()) {
    const stage = index < 2 ? 'PRI' : 'SEC';
    const block = index % 2 === 0 ? 'CTX' : 'HAB';
    assert.equal(group.stage, stage === 'PRI' ? 'PRIMARY' : 'SECONDARY');
    assert.equal(group.category, block === 'CTX' ? 'Contexto' : 'Hábitos');
    const voices = stage === 'PRI' ? ['luna', 'nico'] : ['orion', 'sol'];
    assert.equal(group.questions.length, block === 'CTX' ? 15 : 20);
    for (const [position, q] of group.questions.entries()) {
      assert.equal(q.id, ['GEN', stage, block, String(position + 1).padStart(3, '0')].join('_'));
      assert.equal(new Set(q.options).size, 4);
      assert.deepEqual(Object.keys(q.audio).sort(), voices);
      for (const voice of voices) {
        const name = q.id + '_' + voice.toUpperCase() + '.mp3';
        filenames.push(name);
        // Packaged file names and codes are verified above.
        // eslint-disable-next-line security/detect-non-literal-fs-filename
        const bytes = readFileSync(join(directory, name));
        assert.equal(createHash('sha256').update(bytes).digest('hex'), q.audio[voice]);
      }
    }
  }
  assert.equal(filenames.length, 140);
  assert.deepEqual(readdirSync(directory).sort(), filenames.sort());
});

test('una respuesta general conserva sus voces y se puede omitir sin alterar la puntuación del proceso', () => {
  const general = { ...question, id: 'GEN_PRI_CTX_002', kind: 'GENERAL', text: '¿Tienes hermanos o hermanas?',
    options: question.options.map((o) => ({ ...o, points: null, alert: null })), voices: { luna: 'a', nico: 'b' } };
  const definition = compileProcess([general, question]);
  assert.deepEqual(definition.questions[0].voices, general.voices);
  const mixed = evaluateQuestionnaireSubmission(definition, [{ questionNumber: 2, value: 'YES' }]);
  assert.equal(mixed.completion.status, 'COMPLETE');
  assert.equal(mixed.totalScore, 2);
  const contextual = evaluateQuestionnaireSubmission(compileProcess([general]), [{ questionNumber: 1, value: 'YES' }]);
  assert.equal(contextual.totalScore, null);
  assert.equal(contextual.answers[0].points, null);
});

test('las 320 preguntas específicas conservan la numeración, las dos voces de su etapa y sus MP3', () => {
  const directory = join(__dirname, '../server/data/questionnaires/specific-audio');
  const files = [];
  function verify(code, voices, expected) {
    assert.deepEqual(Object.keys(voices).sort(), expected, code);
    for (const [voice, digest] of Object.entries(voices)) {
      const name = code + '_' + voice.toUpperCase() + '.mp3';
      files.push(name);
      // The codes and voices are checked against the delivery below.
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      const bytes = readFileSync(join(directory, name));
      assert.equal(bytes.toString('ascii', 0, 3), 'ID3', name);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, name);
    }
  }
  const codes = ['DEP', 'ANS', 'IRA', 'DIS', 'AUT', 'SUI', 'ACO'];
  for (const [index, version] of questionnaireVersions.entries()) {
    const stage = index % 2 === 0 ? 'PRI' : 'SEC';
    const family = codes[Math.floor(index / 2)];
    for (const { number, text } of version.questions) {
      const { code, voices } = specificAudio(version.id, { number, text });
      assert.equal(code, ['ESP', stage, family, String(number).padStart(3, '0')].join('_'));
      verify(code, voices, stage === 'PRI' ? ['luna', 'nico'] : ['orion', 'sol']);
      for (const id of Object.values(voices)) {
        assert.deepEqual(specificAudioSource(id), { definitionId: version.id, number, text });
      }
      assert.equal(specificAudio(version.id, { number, text: 'Otra redacción' }), null);
    }
  }
  assert.equal(files.length, 640);
  assert.deepEqual(conditionalRows.map((q) => q.id), ['ESP_PRI_ACO_COND_VICT_001', 'ESP_PRI_ACO_COND_VICT_002']);
  for (const row of conditionalRows) {
    verify(row.id, row.content.voices, ['nico']);
    assert.equal(specificAudioSource(row.audioId), undefined);
    assert.throws(() => compileProcess([row.content]), /condicionales/);
  }
  assert.deepEqual(readdirSync(directory).sort(), files.sort());
});
