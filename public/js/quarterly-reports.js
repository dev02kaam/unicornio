/* global apiRequest, sessionReady, getTokenRole, getApiErrorMessage, renderRoleNavigation */
'use strict';

const reportNode = (id) => document.getElementById(id);
const reportApi = '/evaluation-design/reports';
const reportAlert = new URLSearchParams(location.search).get('alert');
const numberFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
let requestNumber = 0;
let reviewedCampaign = null;

function reportElement(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function describeCell(cell, kind) {
  if (cell.status === 'UNAVAILABLE') return reportAlert ? 'Sin registro autorizado' : 'No se aplicó';
  if (cell.status === 'EMPTY') return kind === 'TOTAL' ? 'Sin resultados completos' : 'Sin respuestas';
  if (cell.status === 'PROTECTED') return 'Dato protegido';
  if (cell.status === 'UNSCORED') return 'Sin puntuación';
  if (cell.choices) return cell.choices.map((o) => reportAlert ? o.label : o.label + ' (' + o.count + ')').join(' · ');
  return (cell.label ? cell.label + ' · ' : '') + numberFormat.format(cell.mean) + ' puntos';
}

function renderReportTable(title, firstColumn, rows) {
  const section = document.createElement('section');
  section.className = 'quarter-section';
  section.append(reportElement('h2', title));
  const wrap = document.createElement('div');
  wrap.className = 'data-table-wrap';
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', title);
  const table = document.createElement('table');
  table.className = 'data-table quarter-table';
  table.setAttribute('aria-label', title);
  const header = table.createTHead().insertRow();
  for (const label of [firstColumn, '1.er trimestre', '2.º trimestre', '3.er trimestre']) {
    const th = reportElement('th', label);
    th.scope = 'col';
    header.append(th);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    const th = reportElement('th', row.title);
    th.scope = 'row';
    if (row.revisions) th.append(reportElement('small', 'Versiones ' + row.revisions.join(' y ')));
    else if (row.revision) th.append(reportElement('small', 'Versión ' + row.revision + (row.changedVersion ? ' · Cambio de versión' : '')));
    else if (row.changedVersion) th.append(reportElement('small', 'Contiene versiones distintas en el curso'));
    if (row.audioOnlyChange) th.append(reportElement('small', 'Agrupadas porque solo cambia el audio.'));
    tr.append(th);
    for (const cell of row.terms) {
      const td = tr.insertCell();
      td.textContent = describeCell(cell, row.kind);
      if (cell.status === 'AVAILABLE' && !reportAlert) td.append(reportElement('small', cell.count + ' alumnos'));
    }
  }
  wrap.append(table);
  section.append(wrap);
  return section;
}

async function loadReport() {
  const current = ++requestNumber;
  reportNode('report-content').hidden = true;
  reportNode('report-status').textContent = 'Cargando el informe…';
  const query = new URLSearchParams({ year: reportNode('report-year').value, scope: reportNode('report-scope').value });
  try {
    const path = reportAlert ? '/alerts/' + encodeURIComponent(reportAlert) : '/quarterly?' + query;
    const { data } = await apiRequest(reportApi + path);
    if (current !== requestNumber) return;
    if (reportAlert) reviewedCampaign = data.campaignId;
    reportNode('report-status').textContent = reportAlert ? 'Seguimiento individual · ' + data.studentName + ' · ' + data.year : 'Informe agregado · ' + data.scope + ' · ' + data.year;
    reportNode('report-method').textContent = reportAlert
      ? 'La alerta asignada permite consultar el historial autorizado de este alumno en el centro y curso de la alerta. Esta consulta queda registrada.'
      : 'Se comparan procesos con trimestre asignado de tus campañas cerradas. Las medias cuentan una vez a cada alumno por pregunta y versión. Se protege cualquier dato con menos de '
        + data.minimumStudents + ' alumnos en un grupo, también en los totales territoriales.';
    const container = reportNode('report-tables');
    container.replaceChildren();
    if (data.processes.length) {
      container.append(reportElement('p', 'Los totales se comparan cuando coinciden las preguntas y sus versiones, aunque cambie el orden.'));
      container.append(renderReportTable('Resultados de procesos equivalentes', 'Proceso', data.processes),
        renderReportTable('Comparación por pregunta y versión', 'Pregunta', data.questions));
    } else container.append(reportElement('p', reportAlert ? 'No hay registros con trimestre asignado para esta consulta.'
      : 'Todavía no hay campañas cerradas con procesos trimestrales en este ámbito y curso.'));
    reportNode('report-content').hidden = false;
  } catch (error) {
    if (current === requestNumber) reportNode('report-status').textContent = getApiErrorMessage(error);
  }
}

async function initializeReport() {
  try {
    await sessionReady;
    if (!getTokenRole()) { location.replace('/login.html'); return; }
    if (getTokenRole() !== 'PROFESSIONAL') { location.replace('/dashboard.html'); return; }
    renderRoleNavigation(reportNode('design-navigation'), 'PROFESSIONAL');
    if (!reportAlert) {
      const { data } = await apiRequest(reportApi + '/options');
      for (const [id, choices] of [['report-year', data.years], ['report-scope', data.scopes]]) {
        reportNode(id).replaceChildren(...choices.map((item) => new Option(item.name, item.key)));
        reportNode(id).onchange = loadReport;
      }
      reportNode('report-filters').hidden = false;
      if (!data.years.length) { reportNode('report-status').textContent = 'Todavía no hay cursos académicos.'; return; }
    }
    await loadReport();
  } catch (error) { reportNode('report-status').textContent = getApiErrorMessage(error); }
}
if (reportAlert) {
  function clearReport(message) {
    requestNumber++;
    reviewedCampaign = null;
    reportNode('report-content').hidden = true;
    reportNode('report-tables').replaceChildren();
    reportNode('report-status').textContent = message;
  }
  let checking = false;
  async function checkAccess() {
    if (checking || !reviewedCampaign || document.hidden) return;
    checking = true;
    const version = requestNumber;
    try {
      const {data} = await apiRequest('/questionnaire-campaigns/' + encodeURIComponent(reviewedCampaign) + '/alerts', {companionSilent:true});
      if (version === requestNumber && !data.alerts.some((alert) => alert.id === reportAlert && alert.canViewQuarterly)) {
        clearReport('La alerta ya no está disponible.');
      }
    } catch (error) {
      if (version === requestNumber) clearReport(getApiErrorMessage(error));
    } finally { checking = false; }
  }
  setInterval(checkAccess, 5000);
  window.addEventListener('focus', checkAccess);
  window.addEventListener('offline', () => clearReport('Sin conexión. El seguimiento volverá a comprobarse al conectar.'));
  window.addEventListener('online', loadReport);
  window.addEventListener('pagehide', () => clearReport(''));
  window.addEventListener('pageshow', (event) => { if (event.persisted) loadReport(); });
}
initializeReport();
