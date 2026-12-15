const { isCatalogAudioRevision } = require('../data/questionnaires/specific');

// Each aggregate is built from whole groups. A hidden group must also be hidden
// in every enclosing total, otherwise subtracting two reports could reveal it.
const minimumStudents = 5;

function measure(title, kind, revision = null) {
  return { title, kind, revision, terms: Array.from({ length: 3 }, () => ({ groups: new Set(), answers: new Map() })) };
}

function cell(term, kind, groups, individual) {
  if (![...term.groups].some((id) => groups.has(id))) return { status: 'UNAVAILABLE' };
  if (kind === 'UNSCORED') return { status: 'UNSCORED' };
  const leaves = new Map();
  for (const { group, value } of term.answers.values()) {
    if (!groups.has(group)) continue;
    if (!leaves.has(group)) leaves.set(group, []);
    leaves.get(group).push(value);
  }
  if (!leaves.size) return { status: 'EMPTY' };
  const counts = new Map();
  let count = 0;
  let sum = 0;
  let answerLabel;
  for (const values of leaves.values()) {
    if (!individual && values.length < minimumStudents) return { status: 'PROTECTED' };
    const local = new Map();
    for (const value of values) {
      if (kind === 'CHOICE') local.set(value, (local.get(value) || 0) + 1);
      else if (kind === 'SCORE') { sum += value.points; answerLabel = value.label; }
      else sum += value;
    }
    for (const [label, n] of local) {
      if (!individual && n < minimumStudents) return { status: 'PROTECTED' };
      counts.set(label, (counts.get(label) || 0) + n);
    }
    count += values.length;
  }
  if (kind === 'CHOICE') return { status: 'AVAILABLE', count, choices: [...counts].map(([label, n]) => ({ label, count: n })) };
  return { status: 'AVAILABLE', count, mean: Math.round(100 * sum / count) / 100,
    ...(individual && kind === 'SCORE' ? { label: answerLabel } : {}) };
}

// Only the catalog's v2 -> v3 voice addition can be equivalent across revisions.
// Compare the published wording, response scale, scores and alert rules as well.
function comparisonKey(q, alerts) {
  if (!isCatalogAudioRevision(q)) return JSON.stringify([q.bankId, q.revision]);
  return JSON.stringify([q.bankId, 'catalog', q.type, q.required, q.stage, q.category, q.text,
    q.options.map((o) => [o.value, o.label, o.points]), alerts.get(q.number) || []]);
}

// Attempts arrive in chronological order. Within a term each learner contributes
// their last recorded answer per comparable question, independently of territory.
function compareQuarters(definitions, attempts, groups, individual = false) {
  const questions = new Map();
  const processes = new Map();
  const byVersion = new Map();
  for (const def of definitions) {
    const term = def.term - 1;
    const byNumber = new Map();
    const keys = [];
    const alerts = new Map();
    for (const rule of def.alerts || []) {
      for (const number of rule.questionNumbers) {
        if (!alerts.has(number)) alerts.set(number, []);
        alerts.get(number).push([rule.value, rule.severity]);
      }
    }
    for (const q of def.questions) {
      const key = comparisonKey(q, alerts);
      keys.push(key);
      if (!questions.has(key)) {
        const row = measure(q.text, q.options.some((o) => Number.isFinite(o.points)) ? 'SCORE' : 'CHOICE', q.revision);
        row.bankId = q.bankId;
        row.revisions = new Set();
        questions.set(key, row);
      }
      const row = questions.get(key);
      if (groups.has(def.group_id)) row.revisions.add(q.revision);
      row.terms[term].groups.add(def.group_id);
      byNumber.set(q.number, { row, options: q.options });
    }
    // Bank revisions freeze response options and scores. Order and title do not
    // alter the descriptive sum of a published bank process.
    const signature = JSON.stringify(keys.sort());
    if (!processes.has(signature)) {
      const row = measure(def.title, [...byNumber.values()].every(({ row: q }) => q.kind === 'CHOICE') ? 'UNSCORED' : 'TOTAL');
      row.titles = new Set();
      row.composition = JSON.stringify(def.questions.map((q) => q.bankId).sort());
      processes.set(signature, row);
    }
    const total = processes.get(signature);
    total.terms[term].groups.add(def.group_id);
    // Use a title from this territory when equivalent questionnaires have different names.
    if (groups.has(def.group_id)) {
      total.titles.add(def.title);
      const revisions = JSON.stringify(def.questions.map((q) => [q.bankId, q.revision]).sort());
      total.firstRevisions ??= revisions;
      if (total.firstRevisions !== revisions) total.audioOnlyChange = true;
    }
    byVersion.set(def.version_id, { term, byNumber, total });
  }
  for (const attempt of attempts) {
    const def = byVersion.get(attempt.version_id);
    if (!def) continue;
    const set = (row, value) => row.terms[def.term].answers.set(attempt.learner, { group: attempt.group_id, value });
    for (const answer of attempt.answers) {
      const question = def.byNumber.get(answer.number);
      const option = question?.options.find((o) => o.value === answer.value);
      if (option) set(question.row, question.row.kind === 'CHOICE' ? option.label : option);
    }
    if (Number.isFinite(attempt.total)) set(def.total, attempt.total);
  }
  function visible(rows) {
    return [...rows.values()].map(({ title, titles, revisions, revision, kind, terms, bankId, composition, audioOnlyChange }) => ({
      title: titles ? [...titles].sort().join(' / ') : title, kind, series: bankId || composition,
      revision: revisions?.size ? Math.min(...revisions) : revision,
      ...(revisions?.size > 1 ? { revisions:[...revisions].sort(), audioOnlyChange:true } : {}),
      ...(audioOnlyChange ? { audioOnlyChange:true } : {}),
      terms: terms.map((t) => cell(t, kind, groups, individual)),
    })).filter((row) => row.terms.some((t) => t.status !== 'UNAVAILABLE'));
  }
  function reportRows(rows) {
    const included = visible(rows);
    const variants = new Map();
    for (const row of included) variants.set(row.series, (variants.get(row.series) || 0) + 1);
    return included.sort((a,b) => a.title.localeCompare(b.title, 'es') || a.revision-b.revision)
      .map(({ series, ...row }) => ({ ...row, changedVersion: variants.get(series) > 1 }));
  }
  return { questions: reportRows(questions), processes: reportRows(processes) };
}

module.exports = { compareQuarters, minimumStudents };
