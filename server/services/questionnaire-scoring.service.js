function scoredPoints(rawPoints, reversed) {
  if (rawPoints == null) return null;
  return reversed ? 3 - Number(rawPoints) : Number(rawPoints);
}

function normalizeAnswers(definition, answers) {
  const values = new Map();
  (answers || []).forEach((answer) => {
    values.set(Number(answer.questionNumber), String(answer.value || '').toUpperCase());
  });

  const reverseQuestionNumbers = new Set(
    definition.scoringRules?.reverseQuestionNumbers || [],
  );

  const included = definition.questions.filter((q) => q.required !== false || values.has(q.number));
  return included.map((question) => {
    const value = values.get(question.number);
    const option = (question.options || definition.responseScale).find((item) => item.value === value);
    if (!option) {
      throw new Error(`Falta una respuesta válida para la pregunta ${question.number}.`);
    }
    const rawPoints = option.points === null ? null : Number(option.points);
    return {
      questionNumber: question.number,
      value: option.value,
      label: option.label,
      rawPoints,
      points: scoredPoints(rawPoints, reverseQuestionNumbers.has(question.number)),
    };
  });
}

function getBand(scoringRules, totalScore) {
  return scoringRules.bands.find((band) => totalScore >= band.min && totalScore <= band.max) || null;
}

function matchesSentinelRule(rule, points, value) {
  if (rule.value) return value === rule.value;
  if (Number.isFinite(rule.minimumPoints) && points < rule.minimumPoints) {
    return false;
  }
  if (Number.isFinite(rule.maximumPoints) && points > rule.maximumPoints) {
    return false;
  }
  return Number.isFinite(rule.minimumPoints) || Number.isFinite(rule.maximumPoints);
}

function calculateSubscales(scoringRules, answers) {
  return (scoringRules.subscales || []).map((subscale) => ({
    key: subscale.key,
    label: subscale.label,
    score: answers
      .filter((answer) => subscale.questionNumbers.includes(answer.questionNumber))
      .reduce((sum, answer) => sum + answer.points, 0),
  }));
}

function evaluateQuestionnaire(definition, answers) {
  const normalizedAnswers = normalizeAnswers(definition, answers);
  const scored = normalizedAnswers.filter((answer) => answer.points !== null);
  const totalScore = scored.length ? scored.reduce((sum, answer) => sum + answer.points, 0) : null;
  const subscales = calculateSubscales(definition.scoringRules, normalizedAnswers);
  const riskSubscales = subscales.filter(
    (subscale) => subscale.key !== 'PROTECTIVE_VULNERABILITY',
  );
  const bandScore = definition.scoringRules.bandScoreSource === 'MAX_RISK_SUBSCALE'
    ? Math.max(0, ...riskSubscales.map((subscale) => subscale.score))
    : totalScore;
  const band = bandScore === null ? null : getBand(definition.scoringRules, bandScore);
  if (!band && !definition.scoringRules.descriptiveOnly) {
    throw new Error('La puntuación no corresponde a ninguna banda configurada.');
  }

  const triggeredRules = [];
  const severityRank = { YELLOW: 1, ORANGE: 2, RED: 3 };

  if (
    Number.isFinite(definition.scoringRules.totalAlertThreshold)
    && totalScore >= definition.scoringRules.totalAlertThreshold
  ) {
    triggeredRules.push({
      type: 'TOTAL_THRESHOLD',
      severity: 'ORANGE',
      totalScore,
      threshold: definition.scoringRules.totalAlertThreshold,
    });
  }

  definition.scoringRules.sentinelRules.forEach((rule) => {
    rule.questionNumbers.forEach((questionNumber) => {
      const answer = normalizedAnswers.find((item) => item.questionNumber === questionNumber);
      if (answer && matchesSentinelRule(rule, answer.rawPoints, answer.value)) {
        triggeredRules.push({
          type: 'SENTINEL_ITEM',
          severity: rule.severity,
          questionNumber,
          points: answer.rawPoints,
          minimumPoints: rule.minimumPoints,
          maximumPoints: rule.maximumPoints,
        });
      }
    });
  });

  const alertSeverity = triggeredRules
    .map((rule) => rule.severity)
    .sort((a, b) => (severityRank[b] || 0) - (severityRank[a] || 0))[0] || null;

  return {
    totalScore,
    bandScore,
    band,
    subscales,
    answers: normalizedAnswers,
    triggeredRules,
    alertSeverity,
    pendingClinicalRules: definition.scoringRules.pendingClinicalRules || [],
  };
}

function evaluateQuestionnaireSubmission(definition, answers) {
  const questionNumbers = new Set(definition.questions.map((question) => question.number));
  const answeredQuestionNumbers = new Set(
    (answers || [])
      .map((answer) => Number(answer.questionNumber))
      .filter((questionNumber) => questionNumbers.has(questionNumber)),
  );
  const answeredCount = answeredQuestionNumbers.size;
  const totalQuestions = definition.questions.length;
  const isComplete = answeredCount > 0 && definition.questions.every((q) => q.required === false || answeredQuestionNumbers.has(q.number));
  const completion = {
    status: isComplete ? 'COMPLETE' : 'PARTIAL',
    answeredCount,
    totalQuestions,
  };

  if (isComplete) {
    return {
      ...evaluateQuestionnaire(definition, answers),
      completion,
    };
  }

  return {
    totalScore: null,
    bandScore: null,
    band: null,
    subscales: [],
    answers: [],
    triggeredRules: [],
    alertSeverity: null,
    pendingClinicalRules: [],
    completion,
  };
}

module.exports = {
  scoredPoints,
  normalizeAnswers,
  getBand,
  matchesSentinelRule,
  evaluateQuestionnaire,
  evaluateQuestionnaireSubmission,
};
