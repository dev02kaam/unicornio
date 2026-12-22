const profileButton = document.getElementById('profile-button');
const profileModal = document.getElementById('profile-modal');
const profileCloseButton = document.getElementById('profile-close-button');
const modalLogoutButton = document.getElementById('modal-logout-button');
const profileNameElement = document.getElementById('profile-name');
const profileEmailElement = document.getElementById('profile-email');
const usersFeedback = document.getElementById('users-feedback');
const usersHead = document.getElementById('users-head');
const usersBody = document.getElementById('users-body');
const usersCount = document.getElementById('users-count');
const userGlobalSearch = document.getElementById('user-global-search');
const userFiltersList = document.getElementById('user-filters-list');
const addUserFilterButton = document.getElementById('add-user-filter');
const clearUserFiltersButton = document.getElementById('clear-user-filters');
const refreshUsersButton = document.getElementById('refresh-users');
const userForm = document.getElementById('user-form');
const userFormTitle = document.getElementById('user-form-title');
const userFormSubmit = document.getElementById('user-form-submit');
const userRole = document.getElementById('user-role');
const userCenterField = document.getElementById('user-center-field');
const userStudentField = document.getElementById('user-student-field');
const userBirthDateField = document.getElementById('user-birth-date-field');
const userBirthDate = document.getElementById('user-birth-date');
const userCenter = document.getElementById('user-center');
const userStudent = document.getElementById('user-student');
const userFormError = document.getElementById('user-form-error');
const userFormSuccess = document.getElementById('user-form-success');
const guardianForm = document.getElementById('student-family-form');
const guardianAccount = document.getElementById('guardian-account');
const guardianRelationship = document.getElementById('guardian-relationship');
const guardianStatus = document.getElementById('guardian-status');

let currentUser = null;
let users = [];
let visibleUsers = [];
let centers = [];
let groups = [];
let allowRoleChanges = true;
let allowGroupAssignment = false;
const userGroup = document.getElementById('user-group');
let userFilters = [];
let filterSeed = 0;

function escapeUserMarkup(value) {
  return window.escapeHtml(value);
}

const getUserDataWarning = window.getDataQualityWarning;
const showDestructiveActionConfirm = window.confirmDestructiveAction;

const roleLabels = {
  ADMIN: 'Administrador',
  SCHOOL: 'Centro',
  TEACHER: 'Profesor',
  PROFESSIONAL: 'Profesional autorizado',
  STUDENT: 'Alumno',
  FAMILY: 'Familia',
};

const operatorLabels = {
  contains: 'Contiene',
  equals: 'Es exactamente',
  startsWith: 'Empieza por',
  before: 'Es anterior a',
  after: 'Es posterior a',
};

const userColumns = setupColumnManager({
  modalId: 'user-columns-modal',
  listId: 'user-columns-list',
  triggerSelector: '[data-open-modal="user-columns-modal"]',
  storageKey: 'unicornio-user-columns',
  defaultColumns: [
    { id: 'name', label: 'Nombre', visible: true },
    { id: 'email', label: 'Email', visible: true },
    { id: 'role', label: 'Rol', visible: true },
    { id: 'birthDate', label: 'Nacimiento', visible: true },
    { id: 'school', label: 'Centro', visible: true },
    { id: 'linkedStudent', label: 'Estudiante vinculado', visible: true },
    { id: 'status', label: 'Estado', visible: true },
    { id: 'actions', label: 'Acciones', visible: true },
  ],
  onChange: () => renderUsers(),
});

function setMessage(element, message, isError = false) {
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle('error', isError);
  element.classList.toggle('success', !isError);
}

function showFeedback(message, isError = false) {
  if (!usersFeedback) return;
  usersFeedback.textContent = message;
  usersFeedback.hidden = !message;
  usersFeedback.className = `status-banner status-banner--${isError ? 'error' : 'success'}`;
  if (!isError && message) {
    window.setTimeout(() => {
      usersFeedback.hidden = true;
      usersFeedback.textContent = '';
    }, 3000);
  }
}

function getCenterLabel(centerId) {
  const center = centers.find((item) => item.id === centerId);
  return center?.name || 'Sin vincular';
}

function getStudentLabel(studentId) {
  const student = users.find((item) => item.id === studentId);
  return student?.name || 'Sin vincular';
}

function getUserFilterFields() {
  return {
    name: {
      label: 'Nombre',
      type: 'text',
      operators: ['contains', 'equals', 'startsWith'],
    },
    email: {
      label: 'Email',
      type: 'text',
      operators: ['contains', 'equals', 'startsWith'],
    },
    role: {
      label: 'Rol',
      type: 'select',
      operators: ['equals'],
      options: Object.entries(roleLabels).map(([value, label]) => ({ value, label })),
    },
    schoolId: {
      label: 'Centro',
      type: 'select',
      operators: ['equals'],
      options: centers.map((center) => ({ value: center.id, label: center.name })),
    },
    linkedStudentId: {
      label: 'Estudiante vinculado',
      type: 'select',
      operators: ['equals'],
      options: users
        .filter((user) => String(user.role || '').toUpperCase() === 'STUDENT')
        .map((student) => ({ value: student.id, label: student.name })),
    },
    status: {
      label: 'Estado',
      type: 'select',
      operators: ['equals'],
      options: [
        { value: 'ACTIVE', label: 'Activo' },
        { value: 'INACTIVE', label: 'Inactivo' },
      ],
    },
    birthDate: {
      label: 'Fecha de nacimiento',
      type: 'date',
      operators: ['equals', 'before', 'after'],
      valueLabel: 'Fecha',
      hint: 'Elige el día directamente en el calendario.',
    },
  };
}

function isStudentRole(role) {
  return String(role || '').toUpperCase() === 'STUDENT';
}

function formatDateOnly(value) {
  if (!value) return 'Sin fecha';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium' }).format(date);
}

function getSearchableUserText(user) {
  return [
    user.name,
    user.email,
    roleLabels[user.role] || user.role,
    formatDateOnly(user.birthDate),
    getCenterLabel(user.schoolId),
    userFamilyLinks(user).map(getStudentLabel).join(', ') || 'Sin vincular',
    user.isActive ? 'Activo' : 'Inactivo',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function getFilterFieldValue(user, field) {
  if (field === 'role') {
    return String(user.role || '').toUpperCase();
  }
  if (field === 'schoolId') {
    return String(user.schoolId || '');
  }
  if (field === 'status') {
    return user.isActive ? 'ACTIVE' : 'INACTIVE';
  }
  if (field === 'birthDate') {
    return `${String(user.birthDate || '').toLowerCase()} ${formatDateOnly(user.birthDate).toLowerCase()}`;
  }

  return String(user[field] || '').toLowerCase();
}

function matchesUserFilter(user, filter) {
  const fields = getUserFilterFields();
  const config = fields[filter.field];
  if (!config || !filter.operator) {
    return true;
  }

  const userValue = getFilterFieldValue(user, filter.field);
  const filterValue = String(filter.value || '').trim();
  if (!filterValue) {
    return true;
  }

  if (config.type === 'select') {
    return filter.field === 'linkedStudentId' ? userFamilyLinks(user).includes(filterValue) : userValue === filterValue;
  }

  if (config.type === 'date') {
    const dateValue = String(user.birthDate || '').slice(0, 10);
    if (!dateValue) {
      return false;
    }
    if (filter.operator === 'before') {
      return dateValue < filterValue;
    }
    if (filter.operator === 'after') {
      return dateValue > filterValue;
    }
    return dateValue === filterValue;
  }

  const normalizedValue = filterValue.toLowerCase();
  if (filter.operator === 'startsWith') {
    return userValue.startsWith(normalizedValue);
  }
  if (filter.operator === 'equals') {
    return userValue === normalizedValue;
  }

  return userValue.includes(normalizedValue);
}

function matchesUserSearch(user, query) {
  const normalizedQuery = String(query || '').trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  return getSearchableUserText(user).includes(normalizedQuery);
}

function renderFilterBuilder() {
  if (!userFiltersList) {
    return;
  }

  if (userFilters.length === 0) {
    userFiltersList.innerHTML = `
      <article class="filter-empty">
        <strong>Sin filtros activos</strong>
        <p>Usa la búsqueda global o añade condiciones para afinar los resultados.</p>
      </article>
    `;
    return;
  }

  const fields = getUserFilterFields();
  userFiltersList.innerHTML = userFilters.map((filter) => {
    const config = fields[filter.field] || fields.name;
    const fieldOptions = Object.entries(fields)
      .map(([key, fieldConfig]) => `<option value="${escapeUserMarkup(key)}" ${filter.field === key ? 'selected' : ''}>${escapeUserMarkup(fieldConfig.label)}</option>`)
      .join('');
    const operatorOptions = config.operators
      .map((operator) => `<option value="${escapeUserMarkup(operator)}" ${filter.operator === operator ? 'selected' : ''}>${escapeUserMarkup(operatorLabels[operator])}</option>`)
      .join('');

    let valueControl = `
      <input type="text" data-filter-value value="${escapeUserMarkup(filter.value || '')}" placeholder="Escribe un valor" />
    `;

    if (config.type === 'select') {
      const options = config.options
        .map((option) => `<option value="${escapeUserMarkup(option.value)}" ${String(filter.value || '') === String(option.value) ? 'selected' : ''}>${escapeUserMarkup(option.label)}</option>`)
        .join('');
      valueControl = `
        <select data-filter-value>
          <option value="">Selecciona...</option>
          ${options}
        </select>
      `;
    }

    if (config.type === 'date') {
      valueControl = `
        <input
          type="date"
          data-filter-value
          value="${escapeUserMarkup(filter.value || '')}"
          max="${new Date().toISOString().slice(0, 10)}"
        />
      `;
    }

    const valueLabel = config.valueLabel || 'Valor';
    const valueHint = config.hint ? `<small class="filter-row__hint">${escapeUserMarkup(config.hint)}</small>` : '';

    return `
      <article class="filter-row" data-filter-id="${escapeUserMarkup(filter.id)}" data-filter-type="${escapeUserMarkup(config.type)}">
        <label class="filter-row__field">
          <span>Campo</span>
          <select data-filter-field>${fieldOptions}</select>
        </label>
        <label class="filter-row__field">
          <span>Operador</span>
          <select data-filter-operator>${operatorOptions}</select>
        </label>
        <label class="filter-row__field filter-row__field--value">
          <span>${escapeUserMarkup(valueLabel)}</span>
          ${valueControl}
          ${valueHint}
        </label>
        <div class="filter-row__actions">
          <button class="button ghost button-small" type="button" data-filter-remove="${escapeUserMarkup(filter.id)}">Quitar</button>
        </div>
      </article>
    `;
  }).join('');
}

function createFilter(partial = {}) {
  const fields = getUserFilterFields();
  const field = partial.field || 'name';
  const config = fields[field] || fields.name;

  userFilters.push({
    id: `user-filter-${++filterSeed}`,
    field,
    operator: partial.operator || config.operators[0],
    value: partial.value || '',
  });

  renderFilterBuilder();
  applyUserFilters();
}

function updateFilter(id, patch, { render = true } = {}) {
  const fields = getUserFilterFields();
  userFilters = userFilters.map((filter) => {
    if (filter.id !== id) {
      return filter;
    }

    const next = { ...filter, ...patch };
    const config = fields[next.field] || fields.name;
    if (!config.operators.includes(next.operator)) {
      next.operator = config.operators[0];
    }

    return next;
  });

  if (render) {
    renderFilterBuilder();
  }
  applyUserFilters();
}

function removeFilter(id) {
  userFilters = userFilters.filter((filter) => filter.id !== id);
  renderFilterBuilder();
  applyUserFilters();
}

function clearFilters() {
  userFilters = [];
  if (userGlobalSearch) {
    userGlobalSearch.value = '';
  }
  renderFilterBuilder();
  applyUserFilters();
}

function fieldModeForRole(role) {
  const normalizedRole = String(role || '').toUpperCase();
  if (normalizedRole === 'FAMILY') return 'student';
  if (['STUDENT', 'TEACHER', 'PROFESSIONAL'].includes(normalizedRole)) return 'center';
  return 'none';
}

function updateGroupOptions() {
  const field = document.getElementById('user-group-field');
  field.hidden = !allowGroupAssignment || fieldModeForRole(userRole.value) !== 'center';
  if (field.hidden) return;
  const current = users.find((item) => item.id === userForm.elements.id.value);
  const selected = current?.schoolId === userCenter.value ? current.groupId : null;
  userGroup.replaceChildren(new Option('Sin grupo', ''));
  for (const group of groups) {
    if (group.centerId !== userCenter.value || group.isActive === false) continue;
    userGroup.add(new Option(group.name, group.id));
  }
  if (selected) userGroup.value = selected;
  userGroup.disabled = !userCenter.value || Boolean(selected && (current.role === 'STUDENT' || !userGroup.value));
}

function updateFieldVisibility() {
  const mode = fieldModeForRole(userRole?.value);
  const needsBirthDate = isStudentRole(userRole?.value);
  updateGroupOptions();
  if (userCenter) userCenter.disabled = Boolean(needsBirthDate && users.find((u) => u.id === userForm.elements.id.value && u.role === 'STUDENT' && u.schoolId));
  if (userCenterField) {
    userCenterField.hidden = mode !== 'center';
    userCenterField.style.display = mode === 'center' ? '' : 'none';
  }
  if (userStudentField) {
    userStudentField.hidden = mode !== 'student';
    userStudentField.style.display = mode === 'student' ? '' : 'none';
  }
  if (userBirthDateField) {
    userBirthDateField.hidden = !needsBirthDate;
    userBirthDateField.style.display = needsBirthDate ? '' : 'none';
  }
  if (userBirthDate) {
    userBirthDate.required = needsBirthDate;
    if (!needsBirthDate) userBirthDate.value = '';
  }
}

function renderSelects() {
  if (userCenter) {
    userCenter.innerHTML = `
      <option value="">Selecciona un centro</option>
      ${centers.map((center) => `<option value="${escapeUserMarkup(center.id)}">${escapeUserMarkup(center.name)}</option>`).join('')}
    `;
  }

  renderFamilyCheckboxes(userStudent, users);
}

function renderUsers() {
  if (!usersHead || !usersBody) return;

  const columns = userColumns.getColumns().filter((column) => column.visible !== false).sort((a, b) => a.order - b.order);
  usersHead.innerHTML = `<tr>${columns.map((column) => `<th scope="col">${escapeUserMarkup(column.label)}</th>`).join('')}</tr>`;

  if (!visibleUsers.length) {
    usersBody.innerHTML = `
      <tr>
        <td colspan="99">
          <article class="empty-state">
            <strong>No hay usuarios que coincidan</strong>
            <p>Prueba a quitar filtros o a buscar por otro campo.</p>
          </article>
        </td>
      </tr>
    `;
    return;
  }

  usersBody.innerHTML = visibleUsers.map((user, index) => {
    const cells = columns.map((column) => {
      if (column.id === 'name') {
        return `
          <td>
            <div class="table-cell-title">
              <strong>${getUserDataWarning('user', user, user.name || 'Este usuario', { users, centers, groups })}${escapeUserMarkup(user.name)}</strong>
              <span>${escapeUserMarkup(user.id)}</span>
            </div>
          </td>
        `;
      }
      if (column.id === 'email') {
        return `<td>${escapeUserMarkup(user.email)}</td>`;
      }
      if (column.id === 'role') {
        return `<td><span class="table-badge">${escapeUserMarkup(roleLabels[user.role] || user.role)}</span></td>`;
      }
      if (column.id === 'birthDate') {
        return `<td>${escapeUserMarkup(isStudentRole(user.role) ? formatDateOnly(user.birthDate) : '-')}</td>`;
      }
      if (column.id === 'school') {
        return `<td>${escapeUserMarkup(getCenterLabel(user.schoolId))}</td>`;
      }
      if (column.id === 'linkedStudent') {
        return `<td>${escapeUserMarkup(userFamilyLinks(user).map(getStudentLabel).join(', ') || 'Sin vincular')}</td>`;
      }
      if (column.id === 'status') {
        return `<td>${user.isActive ? 'Activo' : 'Inactivo'}</td>`;
      }
      if (column.id === 'actions') {
        return `
          <td class="table-cell-actions">
            ${user.isActive ? `<button class="button ghost table-row-action" type="button" data-edit-user="${escapeUserMarkup(user.id)}">Editar</button>` : ''}
            ${user.canActivate ? `<button class="button ghost table-row-action" type="button" data-invite-user="${escapeUserMarkup(user.id)}">Invitar</button>` : ''}
            ${user.role === 'STUDENT' && user.isActive ? `<button class="button ghost table-row-action" type="button" data-student-family="${escapeUserMarkup(user.id)}">Familia</button>
            <a class="button ghost table-row-action" href="/territorio.html?alumno=${encodeURIComponent(user.id)}">Traslados</a>` : ''}
            ${user.isActive && user.role !== 'ADMIN' ? `<button class="button ghost table-row-action" type="button" data-delete-user="${escapeUserMarkup(user.id)}">Dar de baja</button>` : ''}
          </td>
        `;
      }

      return '<td>-</td>';
    });

    return `<tr style="animation-delay:${index * 45}ms">${cells.join('')}</tr>`;
  }).join('');
}

function applyUserFilters() {
  const query = userGlobalSearch?.value || '';
  visibleUsers = users.filter((user) => {
    if (!matchesUserSearch(user, query)) {
      return false;
    }

    return userFilters.every((filter) => matchesUserFilter(user, filter));
  });

  if (usersCount) {
    usersCount.textContent = `${visibleUsers.length} ${visibleUsers.length === 1 ? 'usuario' : 'usuarios'}`;
  }

  renderUsers();
}

function resetForm() {
  if (!userForm) return;
  userForm.reset();
  userRole.disabled = false;
  userRole.querySelector('option[value="SCHOOL"]')?.remove();
  userForm.elements.id.value = '';
  if (userFormTitle) userFormTitle.textContent = 'Crear usuario';
  if (userFormSubmit) userFormSubmit.textContent = 'Crear usuario';
  setMessage(userFormError, '', true);
  setMessage(userFormSuccess, '', false);
  updateFieldVisibility();
}

function openCreateForm(studentId) {
  resetForm();
  userForm.dataset.sourceStudent = studentId || '';
  if (studentId) {
    userRole.value = 'FAMILY';
    updateFieldVisibility();
  }
  renderFamilyCheckboxes(userStudent, users, studentId ? [studentId] : []);
  openModalById('user-form-modal');
}

function openEditForm(userId) {
  const user = users.find((item) => item.id === userId);
  if (!user || !userForm) return;

  resetForm();
  userForm.dataset.sourceStudent = '';
  userForm.elements.id.value = user.id;
  userForm.elements.name.value = user.name || '';
  userForm.elements.email.value = user.email || '';
  userForm.elements.password.value = '';
  if (user.role === 'SCHOOL') userRole.add(new Option('Centro','SCHOOL'));
  userRole.disabled = !allowRoleChanges || user.role === 'SCHOOL';
  userRole.value = user.role || 'STUDENT';
  if (userCenter) userCenter.value = user.schoolId || '';
  updateFieldVisibility();
  renderFamilyCheckboxes(userStudent, users, userFamilyLinks(user),user.familyRelationships);
  if (userBirthDate) userBirthDate.value = user.birthDate || '';
  if (userFormTitle) userFormTitle.textContent = `Editar ${user.name}`;
  if (userFormSubmit) userFormSubmit.textContent = 'Guardar cambios';
  openModalById('user-form-modal');
}

async function loadData() {
  const [usersResponse, centersResponse, groupsResponse] = await Promise.all([
    apiRequest('/users'),
    apiRequest('/centers'),
    apiRequest('/groups'),
  ]);
  users = usersResponse.data.users || [];
  allowRoleChanges = usersResponse.data.allowRoleChanges !== false;
  allowGroupAssignment = usersResponse.data.allowGroupAssignment === true;
  centers = centersResponse.data.centers || [];
  groups = groupsResponse.data.groups || [];
  renderSelects();
  renderFilterBuilder();
  applyUserFilters();
}

function selectedGuardian() {
  return users.find((user) => user.id === guardianAccount.value);
}

function guardianLabel(family) {
  return family?.familyRelationships?.find((r) => r.studentId === guardianForm.dataset.studentId)?.relationship || null;
}

function renderStudentFamily(studentId) {
  guardianForm.dataset.studentId = studentId;
  const student = users.find((u) => u.id === studentId);
  document.getElementById('student-family-title').textContent = 'Familia de ' + student.name;
  const families = users.filter((u) => u.role === 'FAMILY' && u.isActive).sort((a,b) => a.name.localeCompare(b.name,'es'));
  guardianAccount.replaceChildren(new Option('Selecciona una cuenta',''),...families.map((u) => new Option(u.name + ' · ' + u.email,u.id)));
  populateRelationshipSelect(guardianRelationship);
  const list = document.getElementById('student-family-list');
  list.replaceChildren(...families.filter((u) => userFamilyLinks(u).includes(studentId)).map((family) => {
    const item = document.createElement('li');
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'button ghost table-row-action';
    edit.textContent = 'Editar';
    edit.setAttribute('aria-label','Editar parentesco de ' + family.name);
    edit.onclick = () => {
      guardianAccount.value = family.id;
      guardianRelationship.value = guardianLabel(family) || '';
      guardianRelationship.focus();
    };
    item.append(document.createTextNode(family.name + ' · ' + (guardianLabel(family) || 'Sin especificar') + ' '),edit);
    return item;
  }));
  if (!list.children.length) {
    const empty = document.createElement('li');
    empty.textContent = 'Sin familiares vinculados.';
    list.append(empty);
  }
}

guardianAccount.addEventListener('change',() => {
  guardianRelationship.value = guardianLabel(selectedGuardian()) || '';
  setMessage(guardianStatus,'');
});

guardianForm.addEventListener('submit',async (event) => {
  event.preventDefault();
  const family = selectedGuardian();
  if (!family) return;
  const studentId = guardianForm.dataset.studentId;
  const previous = userFamilyLinks(family);
  const button = event.submitter;
  button.disabled = true;
  try {
    await apiRequest('/users/' + encodeURIComponent(family.id),{method:'PATCH',body:JSON.stringify({
      linkedStudentIds:[...new Set([...previous,studentId])], previousLinkedStudentIds:previous,
      familyRelationships:[{ studentId, relationship:guardianRelationship.value || null, previousRelationship:guardianLabel(family) }],
    })});
    await loadData();
    renderStudentFamily(studentId);
    setMessage(guardianStatus,'Vínculo guardado.');
  } catch (error) {
    if (error.status === 409) { await loadData(); renderStudentFamily(studentId); }
    setMessage(guardianStatus,getApiErrorMessage(error),true);
  } finally { button.disabled = false; }
});

document.getElementById('create-guardian').addEventListener('click',() => {
  closeModalById('student-family-modal');
  openCreateForm(guardianForm.dataset.studentId);
});

async function loadProfile() {
  const response = await apiRequest('/auth/me');
  currentUser = response.data.user;
  if (currentUser.role === 'PROFESSIONAL') {
    window.location.replace('/altas.html');
    return;
  }
  if (String(currentUser.role || '').toUpperCase() !== 'ADMIN') {
    window.location.replace('/dashboard.html');
    return;
  }
  if (profileNameElement) profileNameElement.textContent = currentUser.name || '-';
  if (profileEmailElement) profileEmailElement.textContent = currentUser.email || '-';
}

async function submitUserForm(event) {
  event.preventDefault();
  setMessage(userFormError, '', true);
  setMessage(userFormSuccess, '', false);

  const formData = new FormData(userForm);
  const userId = formData.get('id');
  const role = userRole.value;
  const mode = fieldModeForRole(role);
  const isStudent = isStudentRole(role);
  const payload = {
    name: formData.get('name'),
    email: formData.get('email'),
    ...(role === 'SCHOOL' ? {} : {role}),
  };

  if (mode === 'center') {
    payload.schoolId = userCenter.value || null;
    if (allowGroupAssignment && !userGroup.disabled) payload.groupId = userGroup.value || null;
  } else if (mode === 'none' && role !== 'SCHOOL') {
    payload.schoolId = null;
  }

  if (mode === 'student') {
    payload.linkedStudentIds = formData.getAll('linkedStudentIds');
    payload.familyRelationships = familyRelationshipEdits(userStudent);
    if (userId) payload.previousLinkedStudentIds = userFamilyLinks(users.find((u) => u.id === userId));
  }

  if (isStudent) {
    payload.birthDate = formData.get('birthDate') || null;
  } else if (userId) {
    payload.birthDate = null;
  }

  const password = String(formData.get('password') || '').trim();
  if (!userId || password) payload.password = password;

  if (!userId && !password) {
    setMessage(userFormError, 'La contraseña es obligatoria al crear un usuario.', true);
    return;
  }
  if (mode === 'center' && !payload.schoolId) {
    setMessage(userFormError, 'Selecciona un centro para este usuario.', true);
    return;
  }
  if (isStudent && !payload.birthDate) {
    setMessage(userFormError, 'Indica la fecha de nacimiento del alumno.', true);
    return;
  }
  if (mode === 'student' && !userId && !payload.linkedStudentIds.length) {
    setMessage(userFormError, 'Selecciona al menos un hijo para la familia.', true);
    return;
  }

  try {
    await apiRequest(userId ? `/users/${userId}` : '/users', {
      method: userId ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    });
    await loadData();
    closeModalById('user-form-modal');
    if (userForm.dataset.sourceStudent && role === 'FAMILY') {
      renderStudentFamily(userForm.dataset.sourceStudent);
      setMessage(guardianStatus,'Cuenta familiar creada.');
      openModalById('student-family-modal');
    } else {
      showFeedback(userId ? 'Usuario actualizado correctamente.' : 'Usuario creado correctamente.');
    }
  } catch (error) {
    setMessage(userFormError, getApiErrorMessage(error), true);
  }
}

const inviteForm = document.getElementById('invite-form');
const inviteResult = document.getElementById('invite-result');
const inviteNote = document.getElementById('invite-note');
const inviteError = document.getElementById('invite-error');
const issueButton = inviteForm.querySelector('button[type="submit"]');

function openInvitation(id) {
  const user = users.find((item) => item.id === id && item.canActivate);
  if (!user) return;
  document.getElementById('invite-title').textContent = `Invitar a ${user.name}`;
  inviteForm.dataset.userId = id;
  const placeholder = user.role === 'STUDENT' && user.email.endsWith('@alumnado.invalid');
  inviteForm.elements.email.value = placeholder ? '' : user.email;
  inviteForm.elements.email.readOnly = !placeholder;
  inviteResult.hidden = inviteNote.hidden = inviteError.hidden = true;
  issueButton.hidden = false;
  openModalById('invite-modal');
}

document.getElementById('invite-modal').addEventListener('unicornio:modal-closed', () => {
  inviteForm.reset();
  delete inviteForm.dataset.userId;
});

inviteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const user = users.find((item) => item.id === inviteForm.dataset.userId);
  if (!user || issueButton.disabled || issueButton.hidden) return;
  const placement = user.role === 'STUDENT'
    ? { centerId:user.schoolId, groupId:user.groupId, studentUserId:user.id }
    : { studentUserId:userFamilyLinks(user).find((id) => users.some((u) => u.id === id && u.isActive)) };
  const email = inviteForm.elements.email.value.trim();
  issueButton.disabled = true;
  inviteForm.setAttribute('aria-busy','true');
  inviteError.hidden = true;
  try {
    const { data } = await apiRequest('/invitations', {
      method:'POST', body:JSON.stringify({role:user.role,email,...placement}),
    });
    if (inviteForm.dataset.userId !== user.id) return;
    inviteForm.elements.email.value = email;
    inviteForm.elements.email.readOnly = true;
    inviteForm.elements.link.value = `${location.origin}/login.html#activar=${data.token}`;
    issueButton.hidden = true;
    inviteResult.hidden = inviteNote.hidden = false;
    inviteForm.elements.link.focus();
    inviteForm.elements.link.select();
  } catch (error) {
    setMessage(inviteError,error.status === 404 ? 'Revisa el correo, el grupo y los vínculos de la ficha.' : getApiErrorMessage(error),true);
  } finally {
    inviteForm.removeAttribute('aria-busy');
    issueButton.disabled = false;
  }
});

async function deleteUser(userId) {
  const user = users.find((item) => item.id === userId);
  if (!user) return;

  try {
    const response = await apiRequest(`/deletion-impact/users/${encodeURIComponent(userId)}`);
    const disable = response.data.impact.action === 'desactivar';
    const confirmed = await showDestructiveActionConfirm({
      title: `${disable ? 'Desactivar' : 'Eliminar'} a ${user.name}`,
      description: disable ? 'La cuenta dejará de tener acceso. Se conservarán su historial y sus vínculos.'
        : 'Esta cuenta se eliminará definitivamente. Los registros vinculados que permanezcan mostrarán un aviso de referencia eliminada.',
      effects: response.data.impact.effects || [],
      confirmLabel: disable ? 'Sí, desactivar cuenta' : 'Sí, eliminar usuario',
    });
    if (!confirmed) return;

    await apiRequest(`/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    await loadData();
    showFeedback(disable ? `Cuenta de ${user.name} desactivada.` : `${user.name} se ha eliminado correctamente.`);
  } catch (error) {
    showFeedback(error.message || 'No se pudo eliminar el usuario.', true);
  }
}

async function doLogout() {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch (_error) {
    // Demo logout local.
  } finally {
    clearToken();
    window.location.href = '/login.html';
  }
}

async function init() {
  await sessionReady;
  if (!getToken()) {
    window.location.replace('/login.html');
    return;
  }

  try {
    await loadProfile();
    await loadData();
    window.UnicornioAppLoading?.markPageReady();
  } catch (_error) {
    clearToken();
    window.location.href = '/login.html';
  }
}

document.querySelector('[data-open-modal="user-form-modal"]')?.addEventListener('click', () => openCreateForm());
refreshUsersButton?.addEventListener('click', loadData);
addUserFilterButton?.addEventListener('click', () => createFilter());
clearUserFiltersButton?.addEventListener('click', clearFilters);
userGlobalSearch?.addEventListener('input', applyUserFilters);
userRole?.addEventListener('change', updateFieldVisibility);
userCenter?.addEventListener('change', updateGroupOptions);
userForm?.addEventListener('submit', submitUserForm);
usersBody?.addEventListener('click', (event) => {
  const inviteButton = event.target.closest('[data-invite-user]');
  if (inviteButton) return openInvitation(inviteButton.dataset.inviteUser);
  const familyButton = event.target.closest('[data-student-family]');
  if (familyButton) {
    renderStudentFamily(familyButton.dataset.studentFamily);
    setMessage(guardianStatus,'');
    openModalById('student-family-modal');
    return;
  }
  const editButton = event.target.closest('[data-edit-user]');
  if (editButton) {
    openEditForm(editButton.getAttribute('data-edit-user'));
    return;
  }

  const deleteButton = event.target.closest('[data-delete-user]');
  if (deleteButton) deleteUser(deleteButton.getAttribute('data-delete-user'));
});

userFiltersList?.addEventListener('click', (event) => {
  const removeButton = event.target.closest('[data-filter-remove]');
  if (!removeButton) {
    return;
  }

  removeFilter(removeButton.getAttribute('data-filter-remove'));
});

userFiltersList?.addEventListener('change', (event) => {
  const row = event.target.closest('[data-filter-id]');
  if (!row) {
    return;
  }

  const fields = getUserFilterFields();
  const filterId = row.getAttribute('data-filter-id');
  const field = row.querySelector('[data-filter-field]')?.value || 'name';
  const operator = row.querySelector('[data-filter-operator]')?.value || fields[field].operators[0];
  const isFieldChange = event.target.matches('[data-filter-field]');
  const value = isFieldChange ? '' : (row.querySelector('[data-filter-value]')?.value || '');

  updateFilter(filterId, { field, operator, value });
});

userFiltersList?.addEventListener('input', (event) => {
  const row = event.target.closest('[data-filter-id]');
  if (!row) {
    return;
  }

  const fields = getUserFilterFields();
  const filterId = row.getAttribute('data-filter-id');
  const field = row.querySelector('[data-filter-field]')?.value || 'name';
  const operator = row.querySelector('[data-filter-operator]')?.value || fields[field].operators[0];
  const value = row.querySelector('[data-filter-value]')?.value || '';

  updateFilter(filterId, { field, operator, value }, { render: false });
});

profileButton?.addEventListener('click', () => openModalById('profile-modal'));
profileCloseButton?.addEventListener('click', () => closeModalById('profile-modal'));
profileModal?.querySelector('[data-close-profile]')?.addEventListener('click', () => closeModalById('profile-modal'));
modalLogoutButton?.addEventListener('click', doLogout);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (profileModal && !profileModal.hidden) closeModalById('profile-modal');
  }
});

init();
