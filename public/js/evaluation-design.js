/* global apiRequest, sessionReady, getTokenRole, getApiErrorMessage, renderRoleNavigation */
'use strict';

const byId = (id) => document.getElementById(id);
const api = '/evaluation-design';
const bank = new Map();
const categoryCatalog = new Map();
const stageNames = { PRIMARY: 'Primaria', SECONDARY: 'Secundaria', BOTH: 'Ambas etapas' };
const processes = new Map();
const pageSize = 10;
const pages = { bank: 0, process: 0 };
let processId = '';
let selection = [];
let changed = false;
let editing = null;
let inspecting = false;
let previewUrl = '';
let questionDirty = false;
let questionRequest = 0;
let loadingQuestionStatus;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, action, disabled = false) {
  const node = el('button', text, 'button secondary');
  node.type = 'button';
  node.disabled = disabled;
  node.addEventListener('click', action);
  return node;
}
function latest() { return [...bank.values()].map((versions) => versions[0]); }
function pinned(ref) { return bank.get(ref.id)?.find((q) => q.revision === ref.revision); }
function searchKey(value) {
  return value.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '').trim();
}
const searchTexts = new WeakMap();
function matches(q, query) {
  if (!query) return true;
  if (!searchTexts.has(q)) searchTexts.set(q, searchKey([q.category, q.text, q.id, q.code].join(' ')));
  return searchTexts.get(q).includes(query);
}
function audioLabel(q) {
  if (q.audioPreviewOnly) return 'Audio solo en vista previa';
  const count = q.voiceCount ?? Object.keys(q.voices || {}).length;
  if (!count) return q.audioId || q.hasAudio ? 'Con audio' : 'Sin audio';
  return count === 1 ? '1 voz' : count + ' voces';
}
function metadata(q) {
  return [q.category, stageNames[q.stage], q.ageMin + '–' + q.ageMax + ' años', 'v' + q.revision, audioLabel(q)].join(' · ');
}
function questionCopy(q, prefix = '') {
  const copy = el('div');
  copy.append(el('strong', prefix + q.text), el('small', metadata(q)));
  return copy;
}
function sortedCategories() {
  return [...categoryCatalog.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
function categoryOptions(list) {
  return list.map((c) => new Option(c.name + (c.archived ? ' (archivada)' : ''), c.id));
}
function refreshCategories() {
  for (const id of ['bank-category', 'picker-category']) {
    const select = byId(id);
    const selected = select.value;
    select.replaceChildren(new Option('Todas las categorías', ''), ...categoryOptions(sortedCategories()));
    select.value = selected;
  }
}
function editorCategories(selected) {
  byId('question-category').replaceChildren(new Option('Selecciona una categoría', ''),
    ...categoryOptions(sortedCategories().filter((c) => !c.archived || c.id === editing?.categoryId)));
  byId('question-category').value = selected || '';
}
function renderCategoryList() {
  byId('category-list').replaceChildren(...sortedCategories().map((c) => {
    const row = el('li');
    const action = button(c.archived ? 'Reactivar' : 'Archivar', async () => {
      action.disabled = true;
      try {
        const { data } = await apiRequest(api + '/categories/' + c.id, {
          method: 'PUT', body: JSON.stringify({ archived: !c.archived }),
        });
        categoryCatalog.set(data.id, data);
        refreshCategories();
        renderCategoryList();
        byId('category-status').textContent = data.name + (data.archived ? ' archivada.' : ' reactivada.');
      } catch (error) { byId('category-status').textContent = getApiErrorMessage(error); action.disabled = false; }
    });
    row.append(el('span', c.name + (c.archived ? ' (archivada)' : '')), action);
    return row;
  }));
}
function openCategories(inEditor) {
  byId('categories-title').textContent = inEditor ? 'Nueva categoría' : 'Gestionar categorías';
  byId('category-status').textContent = '';
  byId('category-name').value = '';
  byId('category-list').hidden = inEditor;
  if (!inEditor) renderCategoryList();
  byId('categories-dialog').showModal();
  byId('category-name').focus();
}
function questionFilter(prefix) {
  const category = byId(prefix + '-category').value;
  const stage = byId(prefix + '-stage').value;
  const query = searchKey(byId(prefix + '-search').value);
  return (q) => matches(q, query) && (!category || category === q.categoryId)
    && (!stage || q.stage === stage || q.stage === 'BOTH');
}
function tablePage(key, items, label, emptyMessage, renderRow) {
  const page = Math.max(0, Math.min(pages[key], Math.ceil(items.length / pageSize) - 1));
  pages[key] = page;
  const start = page * pageSize;
  const rows = items.slice(start, start + pageSize).map(renderRow);
  if (!rows.length) {
    const empty = el('td', emptyMessage, 'table-empty');
    empty.colSpan = byId(key + '-list').closest('table').tHead.rows[0].cells.length;
    const row = el('tr');
    row.append(empty);
    rows.push(row);
  }
  byId(key + '-list').replaceChildren(...rows);
  byId(key + '-count').textContent = items.length
    ? `${label} ${start + 1}–${Math.min(start + pageSize, items.length)} de ${items.length}` : '';
  byId(key + '-prev').disabled = page === 0;
  byId(key + '-next').disabled = start + pageSize >= items.length;
  byId(key + '-prev').parentElement.hidden = items.length <= pageSize;
}
function tableRow(title, values, action, summary = values.join(' · ')) {
  const row = el('tr');
  const first = el('td');
  first.append(el('strong', title), el('small', summary, 'table-mobile-details'));
  const last = el('td');
  last.append(action);
  row.append(first, ...values.map((value) => el('td', value)), last);
  return row;
}
function renderBank() {
  const filtered = latest().filter(questionFilter('bank'));
  tablePage('bank', filtered, 'Preguntas', 'No hay preguntas que coincidan con los filtros.', (q) => {
    const conditional = q.kind === 'CONDITIONAL';
    const row = tableRow(q.text, [q.category, stageNames[q.stage], q.ageMin + '–' + q.ageMax + ' años', audioLabel(q), 'v' + q.revision],
      button(conditional ? 'Consultar' : 'Editar', () => openQuestion(q, conditional)));
    row.dataset.questionId = q.id;
    return row;
  });
}
function renderProcesses() {
  const state = byId('process-filter').value;
  const query = searchKey(byId('process-search').value);
  const filtered = [...processes.values()].filter((p) => searchKey(p.title).includes(query)
    && (!state || p.published === (state === 'published')));
  const empty = processes.size ? 'No hay procesos que coincidan con los filtros.' : 'Todavía no hay procesos. Pulsa «Nuevo proceso» para crear el primero.';
  tablePage('process', filtered, 'Procesos', empty, (p) => {
    const stage = selectionStage(p.items);
    const stageLabel = stage === 'MIXED' ? 'Etapas mezcladas' : stageNames[stage] || (p.items.length ? 'Ambas etapas' : 'Por definir');
    const status = p.published ? 'Publicado' : 'Borrador';
    const term = p.term + '.º trimestre';
    const countLabel = p.items.length === 1 ? '1 pregunta' : p.items.length + ' preguntas';
    const row = tableRow(p.title, [p.yearLabel, term, stageLabel, String(p.items.length), status],
      button(p.published ? 'Ver' : 'Editar', () => openProcess(p)), [p.yearLabel, term, stageLabel, countLabel, status].join(' · '));
    row.dataset.processId = p.id;
    return row;
  });
}

function labelled(text, input) {
  const label = el('label', text);
  label.append(input);
  return label;
}
function addOption(option) {
  const row = el('div', undefined, 'option-row');
  row.dataset.value = option.value;
  const label = el('input');
  label.className = 'option-label';
  label.required = true;
  label.maxLength = 120;
  label.value = option.label;
  const points = el('input');
  Object.assign(points, { type: 'number', className: 'option-points', min: '-100', max: '100', required: true, value: option.points });
  if (editing?.kind === 'GENERAL') {
    points.disabled = true;
    points.placeholder = 'Sin puntuar';
  }
  const alert = el('select', undefined, 'option-alert');
  alert.append(new Option('Ninguna', ''), new Option('Naranja', 'ORANGE'), new Option('Roja', 'RED'));
  alert.value = option.alert || '';
  row.append(labelled('Respuesta', label), labelled('Puntos', points), labelled('Alerta individual', alert),
    button('Quitar', () => { row.remove(); questionDirty = true; }));
  byId('question-options').append(row);
}
const defaultOptions = ['Nunca', 'A veces', 'A menudo', 'Siempre'].map((label, index) => ({
  label, value: ['NEVER', 'SOMETIMES', 'OFTEN', 'ALWAYS'][index], points: index, alert: null,
}));
function updateAudioPreview() {
  const player = byId('audio-preview');
  player.pause();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  const file = byId('audio-file').files[0];
  if (file && file.size <= 4194304) previewUrl = URL.createObjectURL(file);
  byId('voice-preview-field').hidden = !editing?.voices || Boolean(file) || byId('remove-audio').checked;
  const note = byId('recording-note');
  note.hidden = !editing?.code || byId('voice-preview-field').hidden;
  note.textContent = editing?.audioPreviewOnly
    ? 'Las voces originales preguntan por la seguridad actual. En un proceso de dos meses se mostrará el texto sin estas grabaciones.'
    : 'La grabación lee la frase original. El periodo de dos meses aparece por escrito en el proceso.';
  const audioId = editing?.voices?.[byId('voice-preview').value] || editing?.audioId;
  const saved = audioId && !byId('remove-audio').checked ? api + '/audio/' + audioId : '';
  const src = previewUrl || (saved ? '/api' + saved : '');
  player.hidden = !src;
  if (src) player.src = src;
  else player.removeAttribute('src');
  player.load();
}
function fillQuestion(q) {
  editing = q;
  const historical = q && bank.get(q.id)[0].revision !== q.revision;
  const locked = Boolean(inspecting || historical);
  const conditional = q?.kind === 'CONDITIONAL';
  const code = q?.code || (conditional || q?.kind === 'GENERAL' ? q.id : '');
  byId('question-code').hidden = !code;
  byId('question-code').textContent = code;
  byId('editor-title').textContent = q ? (locked ? 'Consultar pregunta' : 'Editar pregunta') : 'Nueva pregunta';
  byId('question-fields').disabled = locked;
  byId('option-fields').disabled = locked;
  byId('option-fields').hidden = conditional;
  byId('question-fields').hidden = conditional;
  byId('question-summary').hidden = !conditional;
  byId('question-summary').textContent = conditional ? q.text : '';
  byId('save-question').hidden = locked;
  byId('save-question').textContent = q ? 'Guardar nueva versión' : 'Guardar pregunta';
  byId('question-text').value = q?.text || 'Durante los dos últimos meses, ';
  editorCategories(q?.categoryId);
  byId('question-stage').value = q?.stage || '';
  byId('age-min').value = q?.ageMin ?? 9;
  byId('age-max').value = q?.ageMax ?? 18;
  byId('question-options').replaceChildren();
  (q?.options || defaultOptions).forEach(addOption);
  byId('audio-file').value = '';
  byId('remove-audio').checked = false;
  byId('remove-audio-field').hidden = !q?.audioId || locked;
  const names = { luna: 'Luna', nico: 'Nico', orion: 'Orión', sol: 'Sol' };
  byId('voice-preview').replaceChildren(...Object.entries(names)
    .filter(([id]) => q?.voices?.[id]).map(([id, name]) => new Option(name, id)));
  byId('question-status').textContent = historical ? 'Versión histórica de solo lectura.' : '';
  if (conditional) byId('question-status').textContent = 'Seguimiento por victimización en Primaria. Solo para consulta, sin puntuación ni asignación a procesos.';
  questionDirty = false;
  updateAudioPreview();
}
async function openQuestion(q = null, readOnly = false) {
  const request = ++questionRequest;
  if (loadingQuestionStatus) loadingQuestionStatus();
  if (q && !q.options) {
    const status = byId(byId('process-dialog').open ? 'process-status' : 'design-status');
    const previous = status.textContent;
    status.textContent = 'Cargando pregunta…';
    loadingQuestionStatus = () => {
      if (status.textContent === 'Cargando pregunta…') status.textContent = previous;
      loadingQuestionStatus = null;
    };
    try {
      const { data } = await apiRequest(api + '/questions/' + encodeURIComponent(q.id));
      if (request !== questionRequest) return;
      bank.set(q.id, data);
      q = readOnly ? pinned(q) : data[0];
    } catch (error) {
      if (request === questionRequest) status.textContent = getApiErrorMessage(error);
      return;
    } finally {
      if (request === questionRequest) loadingQuestionStatus();
    }
  }
  inspecting = readOnly;
  byId('version-field').hidden = !q || q.kind === 'CONDITIONAL';
  if (q) {
    byId('question-version').replaceChildren(...bank.get(q.id).map((v) => new Option('Versión ' + v.revision, v.revision)));
    byId('question-version').value = q.revision;
    byId('question-version').disabled = readOnly;
  }
  fillQuestion(q);
  byId('question-dialog').showModal();
}
function closeQuestion() {
  if (byId('question-form').inert) return;
  if (questionDirty && !window.confirm('¿Descartar los cambios de esta pregunta?')) return;
  byId('question-dialog').close();
}
function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('No se pudo leer el audio.'));
    reader.readAsDataURL(file);
  });
}
async function submitQuestion(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (form.inert || inspecting) return;
  form.inert = true;
  try {
    const file = byId('audio-file').files[0];
    if (file && file.size > 4194304) throw new Error('El audio supera los 4 MB.');
    const options = [...byId('question-options').children].map((row) => ({
      value: row.dataset.value, label: row.querySelector('.option-label').value.trim(),
      points: editing?.kind === 'GENERAL' ? null : Number(row.querySelector('.option-points').value),
      alert: row.querySelector('.option-alert').value || null,
    }));
    if (options.length < 2 || options.length > 10) throw new Error('Incluye entre 2 y 10 opciones de respuesta.');
    const body = { revision: editing?.revision || 0, text: byId('question-text').value.trim(),
      categoryId: byId('question-category').value, stage: byId('question-stage').value, ageMin: Number(byId('age-min').value),
      ageMax: Number(byId('age-max').value), options, audio: file ? { base64: await readBase64(file) }
        : byId('remove-audio').checked ? null : 'keep' };
    const response = await apiRequest(api + '/questions' + (editing ? '/' + editing.id : ''), {
      method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/vnd.unicornio.question+json' }, body: JSON.stringify(body),
    });
    const q = response.data;
    bank.set(q.id, [q, ...(bank.get(q.id) || [])]);
    questionDirty = false;
    byId('question-dialog').close();
    byId('bank-search').value = q.text;
    byId('bank-category').value = '';
    byId('bank-stage').value = '';
    pages.bank = 0;
    refreshCategories();
    renderBank();
    byId('design-status').textContent = 'Pregunta guardada · versión ' + q.revision + '.';
  } catch (error) { byId('question-status').textContent = getApiErrorMessage(error); }
  finally { form.inert = false; }
}

function dirty() {
  changed = true;
  byId('approval').checked = false;
  byId('process-status').textContent = 'Cambios pendientes de guardar.';
}
function selectionStage(items = selection) {
  const stages = new Set(items.map((ref) => pinned(ref).stage));
  stages.delete('BOTH');
  return stages.size > 1 ? 'MIXED' : [...stages][0];
}
function canAddStage(stage, lock) {
  return lock !== 'MIXED' && (!lock || stage === 'BOTH' || lock === stage);
}
function updateAddButton() {
  const choice = byId('picker').selectedOptions[0];
  byId('add-question').disabled = !choice?.value || choice.disabled || selection.length >= 100;
}
function renderPicker() {
  const lock = selectionStage();
  const picker = byId('picker');
  const previous = picker.value;
  const used = new Set(selection.map((ref) => ref.id));
  const matchesFilters = questionFilter('picker');
  const choices = latest().filter((q) => q.kind !== 'CONDITIONAL' && !used.has(q.id) && matchesFilters(q));
  const options = choices.map((q) => {
    const disabled = !canAddStage(q.stage, lock);
    const option = new Option((disabled ? 'Bloqueada · ' : '') + q.text + ' · ' + metadata(q), q.id);
    option.disabled = disabled;
    return option;
  });
  const available = options.filter((o) => !o.disabled);
  picker.replaceChildren(...options);
  if (!available.length) picker.prepend(new Option(choices.length ? 'Sin preguntas compatibles con la etapa' : 'Sin coincidencias', ''));
  picker.value = available.find((o) => o.value === previous)?.value || available[0]?.value || '';
  byId('stage-note').textContent = lock === 'MIXED' ? 'Este borrador mezcla Primaria y Secundaria. Quita las preguntas de una etapa para continuar.'
    : lock ? 'Etapa del proceso · ' + stageNames[lock] + '. Las preguntas de ' + (lock === 'PRIMARY' ? 'Secundaria' : 'Primaria') + ' están bloqueadas.'
      : 'La primera pregunta exclusiva de Primaria o Secundaria fijará la etapa del proceso.';
  updateAddButton();
}
function renderSelection() {
  const locked = Boolean(processes.get(processId)?.published);
  byId('process-items').replaceChildren(...selection.map((ref, i) => {
    const q = pinned(ref);
    const row = el('li');
    const actions = el('div', undefined, 'design-actions');
    actions.append(button('Ver', () => openQuestion(q, true)));
    if (!locked) {
      const move = (offset) => {
        [selection[i], selection[i + offset]] = [selection[i + offset], selection[i]];
        dirty(); renderSelection();
      };
      actions.append(button('Subir', () => move(-1), i === 0), button('Bajar', () => move(1), i === selection.length - 1),
        button('Quitar', () => { selection.splice(i, 1); dirty(); renderSelection(); }));
      const newest = bank.get(q.id)[0];
      if (newest.revision !== ref.revision) actions.append(button('Usar v' + newest.revision, () => {
        ref.revision = newest.revision; dirty(); renderSelection();
      }, !canAddStage(newest.stage, selectionStage(selection.filter((other) => other.id !== ref.id)))));
    }
    row.append(questionCopy(q, (i + 1) + '. '), actions);
    return row;
  }));
  const questions = selection.map(pinned);
  const min = Math.max(...questions.map((q) => q.ageMin));
  const max = Math.min(...questions.map((q) => q.ageMax));
  byId('selection-note').textContent = !questions.length ? 'Todavía no hay preguntas en el proceso.'
    : min > max ? 'Estas preguntas no comparten una franja de edad.'
      : `${questions.length} preguntas · ${min}–${max} años · ${questions.every((q) => q.kind === 'GENERAL')
        ? 'Respuestas generales sin puntuación global.' : 'Puntuación descriptiva, sin banda clínica.'}`;
  renderPicker();
}
function loadProcess(record = null) {
  processId = record?.id || '';
  changed = false;
  const published = Boolean(record?.published);
  byId('process-editor-title').textContent = published ? 'Proceso publicado' : processId ? 'Editar proceso' : 'Nuevo proceso';
  byId('process-title').value = record?.title || '';
  byId('process-year').value = record?.academicYearId || byId('process-year').options[0]?.value || '';
  byId('process-term').value = record?.term || 1;
  selection = (record?.items || []).map((ref) => ({ ...ref }));
  byId('process-fields').disabled = published;
  byId('picker-fields').hidden = published;
  byId('process-edit-actions').hidden = published;
  byId('duplicate-process').hidden = !processId;
  byId('approval').checked = false;
  byId('process-status').textContent = published ? 'Publicado y disponible al preparar una campaña del mismo curso.' : '';
  renderSelection();
}
function openProcess(record) {
  byId('picker-search').value = byId('picker-category').value = byId('picker-stage').value = '';
  loadProcess(record);
  byId('process-dialog').showModal();
  (record?.published ? byId('close-process') : byId('process-title')).focus();
}
function closeProcess() {
  if (byId('process-form').inert || (changed && !window.confirm('¿Descartar los cambios pendientes del proceso?'))) return;
  questionRequest++;
  if (loadingQuestionStatus) loadingQuestionStatus();
  changed = false;
  byId('process-dialog').close();
  const row = [...byId('process-list').rows].find((r) => r.dataset.processId === processId);
  (row?.querySelector('button') || byId('new-process')).focus();
}
async function submitProcess(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (form.inert) return;
  const publish = event.submitter?.value === 'publish';
  form.inert = true;
  byId('close-process').disabled = byId('duplicate-process').disabled = true;
  try {
    if (selectionStage() === 'MIXED') throw new Error('Quita las preguntas de una de las dos etapas para guardar el proceso.');
    if (publish && !byId('approval').checked) throw new Error('Confirma la revisión profesional para publicar.');
    const current = processes.get(processId);
    const body = { revision: current?.revision || 0, title: byId('process-title').value.trim(),
      academicYearId: byId('process-year').value, term: Number(byId('process-term').value), items: selection };
    let record = current;
    if (!record || changed) {
      record = (await apiRequest(api + '/processes' + (processId ? '/' + processId : ''), {
        method: processId ? 'PUT' : 'POST', body: JSON.stringify(body),
      })).data;
      processes.set(record.id, record);
      renderProcesses();
      loadProcess(record);
    }
    if (publish) {
      record = (await apiRequest(api + '/processes/' + record.id + '/publish', {
        method: 'POST', body: JSON.stringify({ revision: record.revision, approved: true }),
      })).data;
      processes.set(record.id, record);
      renderProcesses();
      loadProcess(record);
    } else byId('process-status').textContent = 'Borrador guardado.';
  } catch (error) { byId('process-status').textContent = getApiErrorMessage(error); }
  finally {
    form.inert = false;
    byId('close-process').disabled = byId('duplicate-process').disabled = false;
  }
}

byId('bank-search').oninput = byId('bank-category').onchange = byId('bank-stage').onchange = () => { pages.bank = 0; renderBank(); };
byId('process-search').oninput = byId('process-filter').onchange = () => { pages.process = 0; renderProcesses(); };
byId('manage-categories').onclick = () => openCategories(false);
byId('inline-category').onclick = () => openCategories(true);
byId('close-categories').onclick = () => byId('categories-dialog').close();
byId('category-form').onsubmit = async (event) => {
  event.preventDefault();
  const dialog = byId('categories-dialog');
  if (dialog.inert) return;
  dialog.inert = true;
  try {
    const { data } = await apiRequest(api + '/categories', {
      method: 'POST', body: JSON.stringify({ name: byId('category-name').value.trim() }),
    });
    categoryCatalog.set(data.id, data);
    refreshCategories();
    if (byId('question-dialog').open) {
      editorCategories(data.id);
      questionDirty = true;
      dialog.close();
    } else {
      renderCategoryList();
      byId('category-status').textContent = 'Categoría creada · ' + data.name + '.';
      byId('category-name').value = '';
    }
  } catch (error) { byId('category-status').textContent = getApiErrorMessage(error); }
  finally { dialog.inert = false; }
};
for (const [key, render] of [['bank', renderBank], ['process', renderProcesses]]) {
  byId(key + '-prev').onclick = () => { pages[key]--; render(); };
  byId(key + '-next').onclick = () => { pages[key]++; render(); };
}
byId('new-question').onclick = () => openQuestion();
byId('close-question').onclick = closeQuestion;
byId('question-dialog').oncancel = (event) => { event.preventDefault(); closeQuestion(); };
byId('question-dialog').onclose = () => {
  byId('audio-preview').pause();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
};
byId('option-fields').oninput = byId('question-fields').oninput = () => { questionDirty = true; };
byId('question-version').onchange = () => {
  if (questionDirty && !window.confirm('¿Descartar los cambios de esta pregunta?')) {
    byId('question-version').value = editing.revision;
    return;
  }
  fillQuestion(pinned({ id: editing.id, revision: Number(byId('question-version').value) }));
};
byId('audio-file').onchange = () => { byId('remove-audio').checked = false; updateAudioPreview(); };
byId('voice-preview').onchange = updateAudioPreview;
byId('remove-audio').onchange = () => { byId('audio-file').value = ''; updateAudioPreview(); };
byId('add-option').onclick = () => {
  if (byId('question-options').children.length >= 10) return;
  const values = new Set([...byId('question-options').children].map((row) => row.dataset.value));
  let index = 1;
  while (values.has('OPTION_' + index)) index++;
  addOption({ value: 'OPTION_' + index, label: '', points: 0 });
  questionDirty = true;
};
byId('question-form').onsubmit = submitQuestion;
byId('picker-search').oninput = byId('picker-category').onchange = byId('picker-stage').onchange = renderPicker;
byId('picker').onchange = updateAddButton;
byId('add-question').onclick = () => {
  const q = bank.get(byId('picker').value)?.[0];
  if (!q || !canAddStage(q.stage, selectionStage()) || selection.length >= 100 || selection.some((ref) => ref.id === q.id)) return;
  selection.push({ id: q.id, revision: q.revision }); dirty(); renderSelection();
};
for (const id of ['process-title', 'process-year', 'process-term']) byId(id).oninput = dirty;
byId('new-process').onclick = () => openProcess();
byId('close-process').onclick = closeProcess;
byId('process-dialog').oncancel = (event) => { event.preventDefault(); closeProcess(); };
byId('duplicate-process').onclick = () => {
  const record = processes.get(processId);
  if (!record || (changed && !window.confirm('¿Duplicar la última versión guardada?'))) return;
  loadProcess({ ...record, id: '', title: ('Copia de ' + record.title).slice(0,120), published: false });
  dirty();
  byId('process-title').focus();
};
byId('process-form').onsubmit = submitProcess;

async function initializeDesign() {
  const processPage = location.pathname === '/procesos.html';
  document.title = (processPage ? 'Procesos' : 'Banco de preguntas') + ' | Proyecto Unicornio';
  try {
    await sessionReady;
    if (!getTokenRole()) { location.replace('/login.html'); return; }
    if (getTokenRole() !== 'PROFESSIONAL') { location.replace('/dashboard.html'); return; }
    renderRoleNavigation(byId('design-navigation'), 'PROFESSIONAL');
    const { data } = await apiRequest(api + '/workspace?view=' + (processPage ? 'processes' : 'bank'));
    for (const category of data.categories) categoryCatalog.set(category.id, category);
    for (const id of ['bank-stage', 'picker-stage', 'question-stage']) {
      byId(id).replaceChildren(new Option(id === 'question-stage' ? 'Selecciona la etapa' : 'Todas las etapas', ''),
        ...Object.entries(stageNames).map(([key, name]) => new Option(name, key)));
    }
    for (const q of data.questions) {
      q.category = categoryCatalog.get(q.categoryId)?.name || '';
      if (!bank.has(q.id)) bank.set(q.id, []);
      bank.get(q.id).push(q);
    }
    data.processes.forEach((p) => processes.set(p.id, p));
    byId('process-year').replaceChildren(...data.years.map((y) => new Option(y.label, y.id)));
    refreshCategories();
    if (processPage) renderProcesses();
    else renderBank();
    byId(processPage ? 'process-panel' : 'bank-panel').hidden = false;
    byId('design-workspace').hidden = false;
    byId('design-status').textContent = '';
  } catch (error) { byId('design-status').textContent = getApiErrorMessage(error); }
}
initializeDesign();
