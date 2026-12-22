const studentGate = document.getElementById('student-gate');
const studentGateMessage = document.getElementById('student-gate-message');
const assignmentView = document.getElementById('assignment-view');
const assignmentIntro = document.getElementById('assignment-intro');
const assignmentList = document.getElementById('assignment-list');
const assignmentEmpty = document.getElementById('assignment-empty');
const emptyMessage = assignmentEmpty.textContent;
const runnerView = document.getElementById('runner-view');
const completionView = document.getElementById('completion-view');
const completionMessage = document.getElementById('completion-message');
const helpView = document.getElementById('help-view');
const helpViewMessage = document.getElementById('help-view-message');
const helpReceipt = document.getElementById('help-receipt');
const questionForm = document.getElementById('question-form');
const questionText = document.getElementById('question-text');
const answerOptions = document.getElementById('answer-options');
const runnerQuestionCount = document.getElementById('runner-question-count');
const runnerSaveStatus = document.getElementById('runner-save-status');
const runnerProgressbar = document.getElementById('runner-progressbar');
const runnerProgressFill = document.getElementById('runner-progress-fill');
const questionIndex = document.getElementById('question-index');
const indexPanel = document.getElementById('question-index-panel');
const indexToggle = document.getElementById('toggle-question-index');
const compactRunner = window.matchMedia('(max-width: 1080px), (max-height: 900px)');
const classroomConnection = document.getElementById('classroom-connection');
const finishQuestionnaireButton = document.getElementById('finish-questionnaire-button');
const finishDialog = document.getElementById('finish-dialog');
const finishDialogSummary = document.getElementById('finish-dialog-summary');
const finishDialogNote = document.getElementById('finish-dialog-note');
const finishDialogStatus = document.getElementById('finish-dialog-status');
const confirmFinishButton = document.getElementById('confirm-finish-button');
const previousQuestionButton = document.getElementById('previous-question-button');
const nextQuestionButton = document.getElementById('next-question-button');
const questionCompanionIdleVideo = document.getElementById('question-companion-idle-video');
const questionCompanionVideo = document.getElementById('question-companion-video');
const questionCompanionAudio = document.getElementById('question-companion-audio');
const questionVideoLoader = document.getElementById('question-video-loader');
const replayQuestionButton = document.getElementById('replay-question-button');
const helpButton = document.getElementById('help-button');
const helpDialog = document.getElementById('help-dialog');
const helpDialogStatus = document.getElementById('help-dialog-status');
const confirmHelpButton = document.getElementById('confirm-help-button');
const helpDeliveryWarning = document.getElementById('help-delivery-warning');
const retryHelpButton = document.getElementById('retry-help-button');
const helpViewMark = document.getElementById('help-view-mark');
const helpViewEyebrow = document.getElementById('help-view-eyebrow');
const completionEyebrow = document.getElementById('completion-eyebrow');
const completionTitle = document.getElementById('completion-title');
const studentLogoutButton = document.getElementById('student-logout-button');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const classroomMode = location.pathname === '/aula.html';
function runnerRequest(path, options) {
  return timedApiRequest(classroomMode ? '/aula' + path : path, options, 15000);
}

const QUESTION_AUDIO_ASSETS = Object.freeze({
  orion: Object.freeze({
    'me cuesta disfrutar de las cosas que antes me gustaban': '/assets/companions/orion/question-depressive-mood.mp3',
    'tardo mucho en volver a calmarme cuando me altero': '/assets/companions/orion/question-anger-regulation.mp3',
  }),
  sol: Object.freeze({
    'me siento sola incluso rodeada de gente': '/assets/companions/sol/question-depressive-mood.mp3',
    'me siento solo/a incluso rodeado/a de gente': '/assets/companions/sol/question-depressive-mood.mp3',
    'siento una rabia que a veces no sé explicar': '/assets/companions/sol/question-anger-regulation.mp3',
  }),
});

const state = {
  assignments: [],
  helpParticipantId: null,
  helpRegistered: false,
  helpConfirmed: false,
  attempt: null,
  definition: null,
  answers: new Map(),
  pendingAnswers: new Map(),
  pendingSaves: new Map(),
  currentIndex: 0,
  savePromise: Promise.resolve(),
  savingQuestion: null,
  questionVideoCharacterId: null,
  questionVideoMode: null,
  questionAudioAsset: '',
  questionPresentationId: 0,
};

function escapeMarkup(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function normalizeQuestionPrompt(value) {
  return String(value || '')
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('es-ES')
    .replace(/[.!?¡¿]+$/gu, '')
    .replace(/\s+/gu, ' ');
}

function questionAudioAsset(characterId, question) {
  const voice = question?.voices?.[characterId];
  const audioRoot = classroomMode ? '/api/aula/audio/' : '/api/evaluation-design/audio/';
  if (voice) return audioRoot + encodeURIComponent(voice);
  if (question?.audioId) return audioRoot + encodeURIComponent(question.audioId);
  const characterAssets = QUESTION_AUDIO_ASSETS[String(characterId || '').toLowerCase()];
  return characterAssets?.[normalizeQuestionPrompt(question?.text)] || '';
}

function setBodyReady({ immediate = false } = {}) {
  if (immediate) {
    window.UnicornioAppLoading?.revealImmediately();
    return;
  }
  window.UnicornioAppLoading?.markPageReady();
}

function showOnly(element) {
  [studentGate, assignmentView, runnerView, completionView, helpView].forEach((view) => {
    view.hidden = view !== element;
  });
  if (element !== runnerView) {
    if (finishDialog.open) finishDialog.close();
    if (helpDialog.open) helpDialog.close();
    state.questionPresentationId += 1;
    questionCompanionIdleVideo?.pause();
    questionCompanionVideo?.pause();
    questionCompanionAudio?.pause();
  }
  document.body.classList.toggle('questionnaire-running', element === runnerView);
  document.getElementById('runner-help-dock').hidden = element !== runnerView;
}

function showGate(message) {
  studentGateMessage.textContent = message;
  showOnly(studentGate);
}

function setCompanionSupport(
  message = 'Estoy aquí contigo. Vamos paso a paso.',
  stateName = 'calm',
  announce = false,
) {
  window.UnicornioCompanion?.setState(stateName, {
    message,
    ttl: 0,
    announce,
    force: true,
  });
}

function handleError(error) {
  if (classroomMode && [401,403].includes(error?.status)) {
    showGate('La sesión ha finalizado en este dispositivo. Avisa al profesional.');
    location.replace('/aula.html?finalizada');
    return true;
  }
  if (error?.status === 401) {
    clearToken();
    window.location.href = '/login.html';
    return true;
  }
  if (error?.status === 503) {
    showGate(getApiErrorMessage(error));
    return true;
  }
  return false;
}

function isAvailable(assignment) {
  return assignment?.campaignStatus === 'LIVE'
    && ['AVAILABLE', 'IN_PROGRESS'].includes(assignment.status)
    && (!assignment.liveExpiresAt || new Date(assignment.liveExpiresAt).getTime() > Date.now());
}

function currentAssignment() {
  const available = state.assignments.filter(isAvailable);
  return available.find((assignment) => assignment.status === 'IN_PROGRESS') || available[0];
}

function renderAssignments() {
  const ended = Boolean(state.attempt);
  state.attempt = null;
  const assignment = currentAssignment();
  assignmentEmpty.textContent = ended && !assignment
    ? 'Esta sesión ha terminado. Si necesitas continuar, habla con el profesional que está contigo.'
    : emptyMessage;
  showOnly(assignmentView);
  assignmentIntro.hidden = !assignment;
  assignmentEmpty.hidden = Boolean(assignment);
  assignmentList.hidden = !assignment;
  if (classroomMode) {
    assignmentIntro.hidden = true;
    assignmentList.replaceChildren();
    if (assignment) {
      const start = document.createElement('button');
      start.type = 'button';
      start.className = 'button primary';
      start.dataset.startParticipant = assignment.id;
      start.textContent = assignment.status === 'IN_PROGRESS' ? 'Continuar evaluación' : 'Empezar evaluación';
      assignmentList.append(start);
    }
    return;
  }
  assignmentList.innerHTML = assignment ? `
      <article class="assignment-item">
        <div>
          <span class="state-badge" data-tone="success">${assignment.status === 'IN_PROGRESS' ? 'Continuar' : 'Disponible ahora'}</span>
          <h2>${escapeMarkup(assignment.title)}</h2>
          <p>${escapeMarkup(assignment.questionnaireTitle || 'Proceso de evaluación experimental')} · ${escapeMarkup(assignment.ageRange || 'Edad no disponible')}</p>
        </div>
        <button class="button primary" type="button" data-start-participant="${escapeMarkup(assignment.id)}">${assignment.status === 'IN_PROGRESS' ? 'Continuar' : 'Empezar'}</button>
      </article>
    ` : '';
}

function setQuestionVideoLoading(isLoading) {
  questionVideoLoader.hidden = !isLoading;
  questionCompanionVideo.classList.toggle('is-loading', isLoading);
}

function setQuestionVideoMode(mode) {
  state.questionVideoMode = mode;
  questionCompanionIdleVideo.classList.toggle('is-active', mode === 'idle');
  questionCompanionVideo.classList.toggle('is-active', mode === 'speaking');
}

function resetMediaPlayback(media) {
  if (!media) return;
  media.pause();
  try {
    media.currentTime = 0;
  } catch (_error) {
    // El recurso puede seguir cargando; load() lo dejará preparado desde el inicio.
  }
}

function playQuestionIdle() {
  if (reducedMotion.matches) {
    questionCompanionIdleVideo.pause();
    if (questionCompanionIdleVideo.readyState >= HTMLMediaElement.HAVE_METADATA) {
      questionCompanionIdleVideo.currentTime = 0;
    }
    return;
  }
  questionCompanionIdleVideo.play().catch(() => {
    // El póster mantiene al compañero visible si el navegador bloquea la reproducción automática.
  });
}

function showQuestionIdle({ replay = Boolean(state.questionAudioAsset), invalidate = true } = {}) {
  if (invalidate) state.questionPresentationId += 1;
  setQuestionVideoLoading(false);
  resetMediaPlayback(questionCompanionVideo);
  resetMediaPlayback(questionCompanionAudio);
  setQuestionVideoMode('idle');
  replayQuestionButton.hidden = !replay;
  playQuestionIdle();
}

function syncQuestionMedia(question) {
  let character = window.UnicornioCompanion?.getCharacter?.() || { id: 'luna', name: 'Luna' };
  if (question.voices && !question.voices[character.id]) {
    const counterpart = { sol: 'luna', luna: 'sol', nico: 'orion', orion: 'nico' };
    const id = counterpart[character.id];
    if (question.voices[id]) character = { id, name: id === 'orion' ? 'Orión' : id[0].toUpperCase() + id.slice(1) };
  }
  if (state.questionVideoCharacterId !== character.id) {
    state.questionVideoCharacterId = character.id;
    const characterAssetRoot = `/assets/companions/${encodeURIComponent(character.id)}`;
    questionCompanionIdleVideo.src = `${characterAssetRoot}/question-idle-transparent.webm`;
    questionCompanionIdleVideo.poster = `${characterAssetRoot}/question-idle-poster.webp`;
    questionCompanionVideo.src = `${characterAssetRoot}/question-speaking-transparent.webm`;
    questionCompanionVideo.poster = `${characterAssetRoot}/question-speaking-poster.webp`;
    questionCompanionVideo.setAttribute('aria-label', `${character.name} presenta la pregunta`);
    questionCompanionIdleVideo.load();
    questionCompanionVideo.load();
  }

  const audioAsset = questionAudioAsset(character.id, question);
  state.questionAudioAsset = audioAsset;
  if (questionCompanionAudio.getAttribute('src') !== audioAsset) {
    if (audioAsset) {
      questionCompanionAudio.src = audioAsset;
    } else {
      questionCompanionAudio.removeAttribute('src');
    }
    questionCompanionAudio.load();
  }
  replayQuestionButton.setAttribute(
    'aria-label',
    audioAsset ? `${character.name} vuelve a leer la pregunta` : 'Volver a escuchar la pregunta',
  );
  return audioAsset;
}

async function presentQuestion({ autoplay = true } = {}) {
  const question = state.definition?.questions?.[state.currentIndex];
  const audioAsset = syncQuestionMedia(question);
  const presentationId = state.questionPresentationId + 1;
  state.questionPresentationId = presentationId;
  resetMediaPlayback(questionCompanionVideo);
  resetMediaPlayback(questionCompanionAudio);

  if (!audioAsset) {
    showQuestionIdle({ replay: false, invalidate: false });
    return;
  }
  if (!autoplay) {
    showQuestionIdle({ replay: true, invalidate: false });
    return;
  }

  questionCompanionIdleVideo.pause();
  setQuestionVideoMode('speaking');
  replayQuestionButton.hidden = true;
  setQuestionVideoLoading(questionCompanionAudio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA);
  try {
    await questionCompanionAudio.play();
    if (presentationId !== state.questionPresentationId) return;
    setQuestionVideoLoading(false);
    if (!reducedMotion.matches) {
      questionCompanionVideo.play().catch(() => {
        // El póster de lectura permanece visible si el vídeo no puede reproducirse.
      });
    }
  } catch (_error) {
    if (presentationId === state.questionPresentationId) {
      showQuestionIdle({ replay: true });
    }
  }
}

function setIndexOpen(open) {
  indexToggle.hidden = !compactRunner.matches;
  indexPanel.hidden = compactRunner.matches && !open;
  indexToggle.setAttribute('aria-expanded', String(!indexPanel.hidden));
}

indexToggle.addEventListener('click', () => setIndexOpen(indexPanel.hidden));
compactRunner.addEventListener('change', () => setIndexOpen(false));

function renderQuestionIndex() {
  if (!state.definition) {
    questionIndex.innerHTML = '';
    return;
  }

  questionIndex.innerHTML = state.definition.questions.map((question, index) => {
    const answered = state.answers.has(question.number);
    const pending = state.pendingAnswers.has(question.number);
    const current = index === state.currentIndex;
    const states = [answered ? 'respondida' : 'sin responder'];
    if (pending) states.push('guardándose');
    if (current) states.push('actual');
    return `
      <button
        class="question-index__button${answered ? ' is-answered' : ''}${pending ? ' is-pending' : ''}${current ? ' is-current' : ''}"
        type="button"
        data-question-index="${index}"
        aria-label="Pregunta ${question.number}, ${states.join(', ')}"
        ${current ? 'aria-current="step"' : ''}
      >${question.number}</button>
    `;
  }).join('');
}

function renderQuestion({ autoplay = true } = {}) {
  const question = state.definition.questions[state.currentIndex];
  const total = state.definition.questions.length;
  const savedValue = state.pendingAnswers.get(question.number) ?? state.answers.get(question.number);
  questionText.textContent = question.text;
  runnerQuestionCount.textContent = `Pregunta ${state.currentIndex + 1} de ${total}${question.required === false ? ' · Opcional' : ''}`;
  runnerProgressbar.setAttribute('aria-valuemax', String(total));
  runnerProgressbar.setAttribute('aria-valuenow', String(state.answers.size));
  runnerProgressFill.style.transform = `scaleX(${state.answers.size / total})`;
  previousQuestionButton.disabled = state.currentIndex === 0;
  nextQuestionButton.textContent = state.currentIndex === total - 1 ? 'Enviar proceso de evaluación' : 'Guardar y continuar';
  answerOptions.innerHTML = (question.options || state.definition.responseScale).map((option) => `
    <label class="answer-choice">
      <input type="radio" name="answer" value="${escapeMarkup(option.value)}" ${savedValue === option.value ? 'checked' : ''} />
      <span>${escapeMarkup(option.label)}</span>
    </label>
  `).join('');
  renderQuestionIndex();
  setIndexOpen(false);
  questionText.focus({ preventScroll: compactRunner.matches });
  if (compactRunner.matches) {
    const bounds = questionText.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > helpButton.getBoundingClientRect().top) {
      questionText.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }
  presentQuestion({ autoplay });
}

async function startAttempt(participantId) {
  if (state.starting) return;
  state.starting = true;
  try {
    const response = await runnerRequest(`/questionnaire-participants/${encodeURIComponent(participantId)}/attempts`, {
      method: 'POST',
      body: '{}',
    });
    const data = response.data;
    if (!state.assignments.some((a) => a.id === participantId && isAvailable(a))) return;
    state.attempt = data.attempt;
    history.replaceState({ ...history.state, questionnaireParticipant: participantId }, '');
    state.helpParticipantId = null;
    state.helpRegistered = false;
    state.helpConfirmed = false;
    state.definition = data.definition;
    state.answers = new Map((data.answers || []).map((answer) => [answer.questionNumber, answer.value]));
    state.pendingAnswers = new Map();
    state.pendingSaves = new Map();
    state.savePromise = Promise.resolve();
    nextQuestionButton.disabled = false;
    finishQuestionnaireButton.disabled = false;
    confirmFinishButton.disabled = false;
    confirmHelpButton.disabled = false;
    runnerSaveStatus.textContent = '';
    const unansweredIndex = state.definition.questions.findIndex(
      (question) => !state.answers.has(question.number),
    );
    state.currentIndex = unansweredIndex >= 0 ? unansweredIndex : 0;
    showOnly(runnerView);
    renderQuestion({ autoplay: true });
    setCompanionSupport();
  } catch (error) {
    if (isConnectionError(error)) {
      showConnectionWarning();
    } else if (!handleError(error)) {
      showGate(getApiErrorMessage(error));
    }
  } finally {
    state.starting = false;
  }
}

function selectedValue() {
  return questionForm.querySelector('input[name="answer"]:checked')?.value || null;
}

function updateProgress() {
  const total = state.definition.questions.length;
  runnerProgressbar.setAttribute('aria-valuenow', String(state.answers.size));
  runnerProgressFill.style.transform = `scaleX(${state.answers.size / total})`;
  renderQuestionIndex();
}

function queueSave(questionNumber, value) {
  const attempt = state.attempt;
  if (!attempt) return Promise.resolve();
  if (!value) {
    return state.savePromise;
  }
  if (state.pendingAnswers.get(questionNumber) === value && state.pendingSaves.has(questionNumber)) {
    return state.pendingSaves.get(questionNumber);
  }
  if (state.answers.get(questionNumber) === value && !state.pendingAnswers.has(questionNumber)) {
    return state.savePromise;
  }

  state.pendingAnswers.set(questionNumber, value);
  renderQuestionIndex();
  runnerSaveStatus.textContent = 'Guardando…';
  state.savingQuestion = questionNumber;
  const operation = state.savePromise
    .then(() => state.attempt === attempt && runnerRequest(`/questionnaire-attempts/${encodeURIComponent(attempt.id)}/answers`, {
      method: 'PUT',
      body: JSON.stringify({ questionNumber, value }),
    }))
    .then(() => {
      if (state.attempt !== attempt) return;
      state.answers.set(questionNumber, value);
      if (state.pendingSaves.get(questionNumber) === operation) {
        state.pendingAnswers.delete(questionNumber);
        runnerSaveStatus.textContent = 'Respuesta guardada';
        classroomConnection.hidden = true;
      }
      updateProgress();
    })
    .catch((error) => {
      if (state.attempt !== attempt) return;
      if (state.pendingSaves.get(questionNumber) !== operation) throw error;
      if (isConnectionError(error)) {
        runnerSaveStatus.textContent = 'Pendiente de guardar';
        showConnectionWarning();
      } else {
        state.pendingAnswers.delete(questionNumber);
        runnerSaveStatus.textContent = 'No se pudo guardar';
      }
      throw error;
    })
    .finally(() => {
      if (state.attempt !== attempt) return;
      if (state.pendingSaves.get(questionNumber) === operation) {
        state.pendingSaves.delete(questionNumber);
      }
      state.savingQuestion = null;
      renderQuestionIndex();
    });
  state.pendingSaves.set(questionNumber, operation);
  state.savePromise = operation.catch(() => undefined);
  return operation;
}

async function saveCurrentAnswer(required = true) {
  const attempt = state.attempt;
  if (!attempt) return false;
  const question = state.definition.questions[state.currentIndex];
  const value = selectedValue();
  if (!value) {
    if (!required || question.required === false) return true;
    runnerSaveStatus.textContent = 'Elige una respuesta para continuar';
    questionForm.querySelector('input[name="answer"]')?.focus();
    return false;
  }
  try {
    await queueSave(question.number, value);
    return state.attempt === attempt && state.definition.questions[state.currentIndex] === question
      && selectedValue() === value && !state.pendingAnswers.has(question.number);
  } catch (error) {
    if (state.attempt !== attempt) return false;
    if (!isConnectionError(error) && !handleError(error)) {
      runnerSaveStatus.textContent = getApiErrorMessage(error);
    }
    return false;
  }
}

function showCompletion(data) {
  const isComplete = data.isComplete !== false;
  completionEyebrow.textContent = isComplete ? 'Respuestas guardadas' : 'Respuestas enviadas';
  completionTitle.textContent = isComplete ? 'Has terminado' : 'Has terminado por ahora';
  completionMessage.textContent = data.message;
  questionCompanionIdleVideo.pause();
  questionCompanionVideo.pause();
  questionCompanionAudio.pause();
  showOnly(completionView);
  completionView.focus({ preventScroll: true });
  setCompanionSupport(
    isComplete
      ? '¡Lo has conseguido! Me alegra haber estado contigo.'
      : 'Lo que habías respondido ya está enviado. Has hecho bien en decidir terminar.',
    'success',
    true,
  );
}

async function sendAttempt(attempt) {
  return runnerRequest(`/questionnaire-attempts/${encodeURIComponent(attempt.id)}/submit`, {
    method: 'POST',
    body: '{}',
  });
}

function showSubmissionError(error, status) {
  if (classroomMode && isConnectionError(error)) {
    showConnectionWarning();
    status.textContent = 'No hemos podido confirmar el envío. Espera a recuperar la conexión y vuelve a intentarlo.';
  } else if (!handleError(error)) {
    status.textContent = getApiErrorMessage(error);
  }
}

async function submitCurrentQuestion(event) {
  event.preventDefault();
  const attempt = state.attempt;
  nextQuestionButton.disabled = true;
  const saved = await saveCurrentAnswer();
  if (!saved) {
    nextQuestionButton.disabled = false;
    return;
  }

  if (state.currentIndex < state.definition.questions.length - 1) {
    state.currentIndex += 1;
    renderQuestion({ autoplay: true });
    nextQuestionButton.disabled = false;
    return;
  }

  const firstMissing = state.definition.questions.findIndex(
    (question) => question.required !== false && !state.answers.has(question.number),
  );
  if (firstMissing >= 0) {
    state.currentIndex = firstMissing;
    runnerSaveStatus.textContent = 'Completa las preguntas que faltan antes de enviar';
    renderQuestion({ autoplay: true });
    nextQuestionButton.disabled = false;
    return;
  }

  try {
    runnerSaveStatus.textContent = 'Enviando…';
    const response = await sendAttempt(attempt);
    if (state.attempt === attempt) showCompletion(response.data);
  } catch (error) {
    if (state.attempt === attempt) showSubmissionError(error, runnerSaveStatus);
  } finally {
    nextQuestionButton.disabled = false;
  }
}

async function openFinishDialog() {
  const attempt = state.attempt;
  finishQuestionnaireButton.disabled = true;
  finishDialogStatus.textContent = '';
  try {
    if (!await saveCurrentAnswer(false)) return;
    await state.savePromise;
    if (state.attempt !== attempt || runnerView.hidden) return;
    const answeredCount = state.answers.size;
    const totalQuestions = state.definition.questions.length;
    const missingCount = Math.max(0, totalQuestions - answeredCount);
    finishDialogSummary.textContent = missingCount === 0
      ? `Has respondido las ${totalQuestions} preguntas.`
      : `Has respondido ${answeredCount} de ${totalQuestions} preguntas. Faltan ${missingCount}.`;
    finishDialogNote.hidden = answeredCount > 0 && state.definition.questions.every(
      (q) => q.required === false || state.answers.has(q.number),
    );
    confirmFinishButton.textContent = missingCount === 0
      ? 'Enviar proceso de evaluación'
      : 'Enviar respuestas y terminar';
    finishDialog.showModal();
  } finally {
    finishQuestionnaireButton.disabled = false;
  }
}

async function finishQuestionnaire() {
  const attempt = state.attempt;
  if (!attempt) return;
  confirmFinishButton.disabled = true;
  finishDialogStatus.textContent = 'Enviando tus respuestas…';
  try {
    await state.savePromise;
    if (state.attempt !== attempt) return;
    const response = await sendAttempt(attempt);
    if (state.attempt !== attempt) return;
    finishDialog.close();
    showCompletion(response.data);
  } catch (error) {
    if (state.attempt === attempt) showSubmissionError(error, finishDialogStatus);
  } finally {
    confirmFinishButton.disabled = false;
  }
}

async function goPrevious() {
  if (state.currentIndex === 0) {
    return;
  }
  if (!await saveCurrentAnswer(false)) return;
  state.currentIndex -= 1;
  renderQuestion({ autoplay: false });
}

function showRegisteredHelp(participantId, received) {
  const alreadyConfirmed = state.helpParticipantId === participantId && state.helpConfirmed;
  state.helpParticipantId = participantId;
  state.helpRegistered = true;
  state.helpConfirmed = Boolean(received || alreadyConfirmed);
  if (!retryHelpButton.hidden) helpDeliveryWarning.hidden = true;
  retryHelpButton.hidden = true;
  helpViewMark.textContent = '✓';
  helpViewEyebrow.textContent = 'Has pedido ayuda';
  helpViewMessage.textContent = 'Tu petición de ayuda ha quedado registrada. Puedes acercarte al profesional que está contigo.';
  const message = state.helpConfirmed
    ? 'El profesional ha confirmado que ha recibido tu petición.'
    : 'Pendiente de confirmación del profesional.';
  if (helpReceipt.textContent !== message) helpReceipt.textContent = message;
  if (helpView.hidden) showOnly(helpView);
}

async function requestHelp() {
  const attempt = state.attempt;
  if (!attempt) return;
  confirmHelpButton.disabled = true;
  retryHelpButton.disabled = true;
  state.helpParticipantId = state.attempt.participantId;

  helpDialogStatus.textContent = 'Guardando tus respuestas y avisando al profesional…';
  // Give an in-flight save a brief chance to finish without blocking the alert.
  const question = state.definition.questions[state.currentIndex];
  const save = queueSave(question.number, selectedValue());
  let timer;
  const saved = await Promise.race([
    save.then(() => true, () => false),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), 1000); }),
  ]);
  clearTimeout(timer);
  if (state.attempt !== attempt) return;

  try {
    await runnerRequest(`/questionnaire-attempts/${encodeURIComponent(attempt.id)}/help`, {
      method: 'POST',
      body: '{}',
    });
    if (state.attempt !== attempt) return;
    helpDialog.close();
    showRegisteredHelp(state.helpParticipantId, false);
    helpDeliveryWarning.hidden = saved;
    helpDeliveryWarning.textContent = !saved
      ? 'No hemos podido confirmar que se guardara la última respuesta.'
      : '';
    setCompanionSupport(
      'Has sido muy valiente. Me quedo aquí contigo.',
      'reassuring',
      true,
    );
  } catch (error) {
    if (state.attempt !== attempt) return;
    if (classroomMode && [401, 403].includes(error.status)) return handleError(error);
    if (state.helpRegistered) { helpDialog.close(); return; }
    helpViewMark.textContent = 'i';
    helpViewEyebrow.textContent = 'Seguimos contigo';
    helpViewMessage.textContent = 'No has hecho nada mal. Acércate al profesional que está contigo para que pueda escucharte.';
    helpReceipt.textContent = '';
    helpDeliveryWarning.textContent = 'No hemos podido confirmar el envío. Acércate al profesional o vuelve a intentarlo.';
    helpDeliveryWarning.hidden = false;
    retryHelpButton.hidden = false;
    helpDialog.close();
    showOnly(helpView);
    setCompanionSupport(
      'Me quedo contigo. Busca ahora a la persona que está cerca de ti.',
      'reassuring',
      true,
    );
  } finally {
    confirmHelpButton.disabled = false;
    retryHelpButton.disabled = false;
  }
}

async function initialize() {
  await sessionReady;
  if (classroomMode) return initializeClassroom();

  const role = String(getTokenRole() || '').toUpperCase();
  if (!getToken()) {
    window.location.href = '/login.html';
    return;
  }
  if (role !== 'STUDENT') {
    window.location.href = role === 'PROFESSIONAL' ? '/questionnaires.html' : '/dashboard.html';
    return;
  }
  try {
    const response = await apiRequest('/me/questionnaire-assignments');
    state.assignments = response.data.assignments || [];
    const participantId = new URLSearchParams(window.location.search).get('participantId') || history.state?.questionnaireParticipant;
    const requested = state.assignments.find((assignment) => assignment.id === participantId);
    if (requested && requested.id === currentAssignment()?.id) {
      await startAttempt(requested.id);
    } else if (requested?.status === 'HELP_REQUESTED') {
      showRegisteredHelp(requested.id, requested.helpReceived);
    } else {
      renderAssignments();
    }
  } catch (error) {
    if (!handleError(error)) {
      showGate(getApiErrorMessage(error));
    }
  } finally {
    if (getToken()) setBodyReady();
  }
  let readingAssignments = false;
  async function refreshAssignments() {
    const waitingForReceipt = !helpView.hidden && state.helpParticipantId && !state.helpConfirmed;
    if (readingAssignments || document.hidden || !navigator.onLine
        || (assignmentView.hidden && runnerView.hidden && !waitingForReceipt)) return;
    readingAssignments = true;
    try {
      const {data} = await readLiveStatus('/me/questionnaire-assignments');
      const previous = currentAssignment();
      state.assignments = data.assignments;
      if (!assignmentView.hidden) {
        const next = currentAssignment();
        if (previous?.id !== next?.id || previous?.status !== next?.status
            || assignmentEmpty.hidden !== Boolean(next)) renderAssignments();
      } else if (!runnerView.hidden) {
        const attempt = state.assignments.find((entry) => entry.id === state.attempt?.participantId);
        if (attempt?.status === 'HELP_REQUESTED') showRegisteredHelp(attempt.id, attempt.helpReceived);
        else if (attempt?.status === 'SUBMITTED') {
          state.attempt = null;
          showCompletion({message:'Tus respuestas ya están enviadas.'});
        } else if (!isAvailable(attempt)) renderAssignments();
        else if (attempt.status === 'IN_PROGRESS' && state.pendingAnswers.size && !state.pendingSaves.size && !helpDialog.open) {
          await saveCurrentAnswer(false);
        }
      } else if (waitingForReceipt && !helpView.hidden) {
        const assignment = state.assignments.find((entry) => entry.id === state.helpParticipantId);
        if (assignment?.status === 'HELP_REQUESTED') showRegisteredHelp(assignment.id, assignment.helpReceived);
      }
    } catch (error) {
      if (error.status === 401) handleError(error);
    } finally { readingAssignments = false; }
  }
  setInterval(refreshAssignments, 4000);
  window.addEventListener('online', refreshAssignments);
  document.addEventListener('visibilitychange', refreshAssignments);
}

function showConnectionWarning() {
  if (!classroomConnection.hidden) return;
  classroomConnection.textContent = 'Estamos recuperando la conexión. Mantén esta página abierta.';
  classroomConnection.hidden = false;
}

async function initializeClassroom() {
  document.querySelectorAll('.questionnaire-page-hero nav,.questionnaire-page-hero .account-trigger,#student-gate a').forEach((el) => el.remove());
  const brand = document.querySelector('.questionnaire-page-hero .app-brand-lockup');
  brand?.removeAttribute('href');
  brand?.removeAttribute('aria-label');
  const next = document.getElementById('completion-primary-action');
  next.href = '/aula.html';
  next.textContent = 'Continuar';
  setBodyReady({ immediate:true });
  if (new URLSearchParams(location.search).has('finalizada')) {
    showGate('La sesión ha finalizado en este dispositivo. Avisa al profesional.');
    return;
  }
  let reading = false;
  let initialized = false;
  async function refresh() {
    if (reading) return;
    reading = true;
    try {
      const { data } = await readLiveStatus('/aula/estado');
      const previous = currentAssignment()?.id;
      state.assignments = data.assignments;
      const receipt = data.help?.find((entry) => entry.id === (state.helpParticipantId || state.attempt?.participantId || history.state?.questionnaireParticipant))
        || (data.state === 'HELP' && data.help?.[0]);
      if (data.state === 'WAITING') showGate('El profesional abrirá la evaluación en unos momentos.');
      else if (receipt) showRegisteredHelp(receipt.id, receipt.received);
      else if (data.state === 'FINISHED') {
        if (completionView.hidden) showCompletion({message:'Tus respuestas ya están guardadas.'});
        next.hidden = true;
      } else if (!initialized || !studentGate.hidden || (state.attempt && !data.assignments.some((p) => p.id === state.attempt.participantId) && !runnerView.hidden)
        || (!assignmentView.hidden && previous !== currentAssignment()?.id)) renderAssignments();
      // Reintentar solo la selección actual mientras el servidor confirme el intento activo.
      if (runnerView.hidden || !state.pendingAnswers.size) {
        classroomConnection.hidden = true;
      } else if (!state.pendingSaves.size
          && data.assignments.some((p) => p.id === state.attempt?.participantId && p.status === 'IN_PROGRESS')) {
        await saveCurrentAnswer(false);
      }
      initialized = true;
    } catch (error) {
      if (isConnectionError(error)) showConnectionWarning();
      else if (!handleError(error) && !initialized) showGate(getApiErrorMessage(error));
    } finally { reading = false; }
  }
  await refresh();
  setInterval(() => { if (!document.hidden) refresh(); },4000);
  window.addEventListener('offline', showConnectionWarning);
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',() => { if (!document.hidden) refresh(); });
  window.addEventListener('pageshow',(event) => { if (event.persisted) location.reload(); });
}

assignmentList?.addEventListener('click', (event) => {
  const startButton = event.target.closest('[data-start-participant]');
  if (startButton) {
    startAttempt(startButton.dataset.startParticipant);
    return;
  }
});

answerOptions?.addEventListener('change', () => {
  saveCurrentAnswer(false);
});

questionIndex?.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-question-index]');
  if (!target) return;
  const nextIndex = Number(target.dataset.questionIndex);
  if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= state.definition.questions.length) {
    return;
  }
  if (!await saveCurrentAnswer(false)) return;
  state.currentIndex = nextIndex;
  renderQuestion({ autoplay: false });
});

questionCompanionVideo?.addEventListener('loadeddata', () => setQuestionVideoLoading(false));
questionCompanionVideo?.addEventListener('canplay', () => setQuestionVideoLoading(false));
questionCompanionVideo?.addEventListener('playing', () => {
  setQuestionVideoLoading(false);
  replayQuestionButton.hidden = true;
});
questionCompanionVideo?.addEventListener('waiting', () => {
  if (!questionCompanionVideo.paused) setQuestionVideoLoading(true);
});
questionCompanionVideo?.addEventListener('error', () => {
  setQuestionVideoLoading(false);
});
questionCompanionIdleVideo?.addEventListener('loadeddata', () => {
  if (state.questionVideoMode === 'idle') playQuestionIdle();
});
questionCompanionAudio?.addEventListener('playing', () => setQuestionVideoLoading(false));
questionCompanionAudio?.addEventListener('waiting', () => {
  if (!questionCompanionAudio.paused) setQuestionVideoLoading(true);
});
questionCompanionAudio?.addEventListener('ended', () => showQuestionIdle({ replay: true }));
questionCompanionAudio?.addEventListener('error', () => showQuestionIdle({ replay: false }));
replayQuestionButton?.addEventListener('click', () => presentQuestion({ autoplay: true }));

questionForm?.addEventListener('submit', submitCurrentQuestion);
previousQuestionButton?.addEventListener('click', goPrevious);
finishQuestionnaireButton?.addEventListener('click', openFinishDialog);
confirmFinishButton?.addEventListener('click', finishQuestionnaire);
helpButton?.addEventListener('click', () => {
  helpDialogStatus.textContent = '';
  setCompanionSupport(
    'Estoy contigo. Si quieres, pedimos ayuda juntos.',
    'listening',
    true,
  );
  helpDialog.showModal();
});
confirmHelpButton?.addEventListener('click', requestHelp);
retryHelpButton?.addEventListener('click', requestHelp);
document.querySelectorAll('[data-close-dialog]').forEach((button) => {
  button.addEventListener('click', () => {
    const dialog = button.closest('dialog');
    dialog?.close();
    if (dialog === helpDialog) {
      setCompanionSupport();
    }
  });
});
studentLogoutButton?.addEventListener('click', async () => {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } finally {
    clearToken();
    window.location.href = '/login.html';
  }
});

initialize();
