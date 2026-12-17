/* global apiRequest, sessionReady, getTokenRole, getApiErrorMessage, renderRoleNavigation */
'use strict';

const byId = (id) => document.getElementById(id);
const tree = byId('tree');
const expandTree = byId('expand-tree');
const collapseTree = byId('collapse-tree');
const query = new URLSearchParams(location.search);
const studentId = query.get('alumno');
const endpoint = '/territory';
const profilePath = endpoint + '/students/' + encodeURIComponent(studentId || '');
let centers = [];
let student;
let editCenter;
let requestId;

function node(tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  return element;
}

function branch(parent, label, name) {
  const details = node('details');
  const summary = node('summary');
  const level = node('span', label);
  level.className = 'tree-level';
  summary.append(level, document.createTextNode(name));
  details.append(summary);
  parent.append(details);
  return details;
}

function openLocation(center) {
  editCenter = center.id;
  byId('location-title').textContent = 'Ubicación de ' + center.name;
  for (const field of byId('location-form').querySelectorAll('input')) field.value = center[field.name] || '';
  byId('location-status').textContent = '';
  byId('location-dialog').showModal();
}

const permissionLabels = { ACCEPTED: 'Aceptado', PENDING: 'Pendiente', REJECTED: 'Rechazado',
  REVOKED: 'Revocado', EXPIRED: 'Caducado', UNRECORDED: 'Sin registrar' };

function rosterTable(learners) {
  const table = node('table');
  table.className = 'territory-roster';
  table.append(node('caption', 'Alumnado y permisos'));
  const header = table.createTHead().insertRow();
  for (const title of ['ID del alumno', 'Autorización de evaluación', 'Permiso general del centro', 'Permisos de campañas del grupo']) {
    const th = node('th', title);
    th.scope = 'col';
    header.append(th);
  }
  const body = table.createTBody();
  for (const { id, permissions, evaluationPermission } of learners) {
    const row = body.insertRow();
    const identifier = node('th');
    identifier.scope = 'row';
    if (['ADMIN', 'SCHOOL'].includes(getTokenRole())) {
      const link = node('a', id);
      link.href = '/territorio.html?alumno=' + encodeURIComponent(id);
      link.setAttribute('aria-label', 'Ver traslados del alumno con ID ' + id);
      identifier.append(link);
    } else identifier.textContent = id;
    row.append(identifier);
    row.insertCell().textContent = { ACCEPTED:'Autorizado', REVOKED:'Revocado', PENDING:'Pendiente de verificar' }[evaluationPermission];
    row.insertCell().textContent = permissionLabels[permissions.general];
    row.insertCell().textContent = Object.entries(permissionLabels).filter(([status]) => permissions.campaigns[status])
      .map(([status, label]) => label + ' (' + permissions.campaigns[status] + ')').join(' · ') || 'Sin registrar';
  }
  const wrapper = node('div');
  wrapper.className = 'territory-table-wrap';
  wrapper.append(table);
  return wrapper;
}

function addRoster(container, group, open) {
  const item = branch(container, 'Grupo', group.name);
  const meta = node('dl');
  meta.className = 'territory-group-meta';
  const stages = { PRIMARIA: 'Primaria', SECUNDARIA: 'Secundaria', BACHILLERATO: 'Bachillerato', OTRA: 'Otra' };
  for (const [label, value] of [['Código', group.code], ['Etapa', stages[group.stage] || group.stage],
    ['Curso', group.course], ['Año académico', group.academicYear], ['Turno', group.shift]]) {
    if (!value) continue;
    const pair = node('div');
    pair.append(node('dt', label), node('dd', value));
    meta.append(pair);
  }
  item.append(meta);
  if (getTokenRole() === 'PROFESSIONAL') {
    const button = node('button',group.demoAccounts ? 'Reparto de tabletas' : 'Asignar tabletas');
    button.type = 'button';
    button.className = 'button secondary';
    button.onclick = () => window.openTabletAssignments(group);
    item.append(button);
  }
  let version = 0;
  const roster = node('div');
  roster.setAttribute('aria-live', 'polite');
  item.append(roster);
  item.ontoggle = async () => {
    const current = ++version;
    if (!item.open) { roster.replaceChildren(); return; }
    roster.textContent = 'Cargando alumnado…';
    try {
      const { data } = await apiRequest(endpoint + '/groups/' + encodeURIComponent(group.id) + '/students');
      if (current === version && item.open) roster.replaceChildren(data.length ? rosterTable(data)
        : node('p', 'Este grupo todavía no tiene alumnado asignado.'));
    } catch (error) {
      if (current === version && item.open) roster.textContent = getApiErrorMessage(error);
    }
  };
  item.open = open;
}

function updateTreeActions() {
  expandTree.setAttribute('aria-disabled', String(!tree.querySelector('details:not([open])')));
  collapseTree.setAttribute('aria-disabled', String(!tree.querySelector('details[open]')));
}

function setBranchesOpen(open) {
  for (const branch of tree.querySelectorAll(open ? 'details:not([open])' : 'details[open]')) branch.open = open;
}

expandTree.onclick = () => setBranchesOpen(true);
collapseTree.onclick = () => setBranchesOpen(false);
new MutationObserver(updateTreeActions).observe(tree, { subtree: true, attributes: true, attributeFilter: ['open'] });

function renderTree(focusCenter, focusGroup) {
  tree.replaceChildren();
  const paths = new Map();
  if (getTokenRole() === 'ADMIN') {
    const link = node('a', 'Administrar centros');
    link.href = '/centers.html?gestion=1';
    tree.append(link);
  }
  for (const center of centers) {
    let parent = tree;
    const expand = center.id === focusCenter || center.groups.some((g) => g.id === focusGroup)
      || (centers.length === 1 && !focusCenter && !focusGroup);
    for (const part of center.path) {
      if (!paths.has(part.key)) paths.set(part.key, branch(parent, part.label, part.name));
      parent = paths.get(part.key);
      if (expand) parent.open = true;
    }
    const item = branch(parent, 'Centro', center.name);
    item.open = expand;
    if (getTokenRole() === 'ADMIN') {
      const button = node('button', 'Editar ubicación');
      button.className = 'button secondary';
      button.type = 'button';
      button.onclick = () => openLocation(center);
      item.append(button);
      if (center.id === editCenter && focusCenter === editCenter) button.focus();
    }
    if (center.canManageGroups) {
      const link = node('a', 'Gestionar grupos');
      link.className = 'territory-manage';
      link.href = '/groups.html?gestion=1&centerId=' + encodeURIComponent(center.id);
      item.append(link);
    }
    for (const group of center.groups) {
      addRoster(item, group, focusGroup === group.id || (expand && center.groups.length === 1 && !focusGroup));
    }
    if (!center.groups.length) item.append(node('p', 'Sin grupos activos.'));
  }
  if (!centers.length) tree.append(node('p', 'No tienes centros ni grupos asignados.'));
  byId('tree-actions').hidden = !centers.length;
  updateTreeActions();
}

function renderGroups() {
  const center = centers.find((c) => c.id === byId('destination-center').value);
  byId('destination-group').replaceChildren(new Option('Selecciona un grupo', ''),
    ...(center?.groups || []).map((g) => new Option(g.name, g.id)));
}

async function loadProfile() {
  student = (await apiRequest(profilePath)).data;
  const title = 'Alumno · ID ' + student.id;
  byId('page-title').textContent = title;
  document.title = title + ' · Traslados | Proyecto Unicornio';
  byId('current-placement').textContent = 'Asignación actual · ' + student.current;
  byId('history').replaceChildren(...student.history.map((item) => {
    const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(item.date + 'T12:00:00Z'));
    return node('li', date + (item.scheduled ? ' · Programado' : '') + ' · ' + item.origin + ' → ' + item.destination);
  }));
  byId('no-history').hidden = Boolean(student.history.length);
  byId('destination-center').replaceChildren(new Option('Selecciona un centro', ''),
    ...centers.filter((c) => c.groups.length).map((c) => new Option(c.name, c.id)));
  byId('destination-center').value = student.centerId || '';
  renderGroups();
  byId('effective-date').value = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  requestId = crypto.randomUUID();
  byId('placement').hidden = false;
}

byId('destination-center').onchange = renderGroups;
byId('transfer-form').onsubmit = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    await apiRequest(profilePath + '/transfers', { method: 'POST', body: JSON.stringify({ requestId,
      revision: student.revision, originCenter: student.centerId, originGroup: student.groupId,
      centerId: byId('destination-center').value, groupId: byId('destination-group').value, date: byId('effective-date').value }) });
    await loadProfile();
    byId('territory-status').textContent = 'Traslado registrado.';
  } catch (error) {
    byId('territory-status').textContent = getApiErrorMessage(error);
    if (error.status === 409) await loadProfile().catch(() => { byId('placement').hidden = true; });
  } finally { button.disabled = false; }
};

byId('cancel-location').onclick = () => byId('location-dialog').close();
byId('location-form').onsubmit = async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    await apiRequest(endpoint + '/centers/' + encodeURIComponent(editCenter) + '/location', {
      method: 'PUT', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
    });
    centers = (await apiRequest(endpoint)).data;
    byId('location-dialog').close();
    renderTree(editCenter);
    byId('territory-status').textContent = 'Ubicación guardada.';
  } catch (error) { byId('location-status').textContent = getApiErrorMessage(error); }
  finally { button.disabled = false; }
};

async function initialize() {
  try {
    await sessionReady;
    const role = getTokenRole();
    if (!role) { location.replace('/login.html'); return; }
    renderRoleNavigation(byId('design-navigation'), role);
    centers = (await apiRequest(endpoint)).data;
    if (studentId) {
      byId('back-tree').hidden = false;
      await loadProfile();
    } else renderTree(query.get('centerId'), query.get('groupId'));
    byId('territory-status').textContent = '';
  } catch (error) { byId('territory-status').textContent = getApiErrorMessage(error); }
}
initialize();
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
