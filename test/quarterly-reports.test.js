const test = require('node:test');
const assert = require('node:assert/strict');
const { compareQuarters } = require('../server/services/quarterly-comparison');

const score = { bankId: 'q1', revision: 1, number: 1, text: 'Pregunta A', options: [
  { value: 'YES', label: 'Sí', points: 2 }, { value: 'NO', label: 'No', points: 0 },
] };
const choice = { bankId: 'q2', revision: 1, number: 2, text: 'Pregunta B',
  options: score.options.map((o) => ({ ...o, points: null })) };
const def = (version_id, term, group_id, questions = [score, choice]) => ({ version_id, term, group_id, title: version_id, questions });
const attempt = (version_id, group_id, learner, values, total) => ({
  version_id, group_id, learner, total, answers: values.map((value,i) => ({ number: i+1, value })),
});

test('compara duplicados reordenados y separa una revisión aunque el texto siga siendo igual', () => {
  const defs = [def('T1', 1, 'a'), def('T2', 2, 'a', [{ ...choice, number: 1 }, { ...score, number: 2 }]),
    def('T3', 3, 'a', [{ ...score, revision: 2 }, choice])];
  const attempts = [];
  for (let i=0; i<5; i++) {
    attempts.push(attempt('T1','a',i,['YES','NO'],2), attempt('T2','a',i,['YES','NO'],0));
  }
  attempts.push(attempt('T1','a',0,['NO'],null));
  const report = compareQuarters(defs, attempts, new Set(['a']));
  assert.equal(report.processes.length, 2);
  const [first, second] = report.questions.filter((q) => q.title === 'Pregunta A');
  assert.ok(first.changedVersion && second.changedVersion);
  assert.deepEqual(first.terms[0], { status: 'AVAILABLE', count: 5, mean: 1.6 });
  assert.deepEqual(first.terms[1], { status: 'AVAILABLE', count: 5, mean: 0 });
  assert.equal(first.terms[2].status, 'UNAVAILABLE');
  assert.equal(second.terms[2].status, 'EMPTY');
  assert.equal(report.questions.find((q) => q.kind === 'CHOICE').terms[0].choices[0].label,'No');
  assert.deepEqual(report.processes.find((p) => p.terms[0].status === 'AVAILABLE').terms[1], { status: 'AVAILABLE', count: 5, mean: 0 });
});

test('protege hojas pequeñas, su total territorial y opciones infrecuentes sin devolver sus cifras', () => {
  const defs = [def('T1',1,'a'),def('T1',1,'b')];
  const attempts = Array.from({length: 5}, (_,i) => attempt('T1','a',i,['YES',i===0 ? 'NO':'YES'],2));
  attempts.push(attempt('T1','b',8,['NO','NO'],0),attempt('T1','b',8,['YES','NO'],2));
  for (const groups of [['b'], ['a','b']]) {
    const report = compareQuarters(defs,attempts,new Set(groups));
    for (const row of [...report.questions,...report.processes]) assert.deepEqual(row.terms[0], { status: 'PROTECTED' });
  }
  const safe = compareQuarters(defs,attempts,new Set(['a'])).questions;
  assert.equal(safe[0].terms[0].count,5);
  assert.deepEqual(safe[1].terms[0],{ status:'PROTECTED' });
});
