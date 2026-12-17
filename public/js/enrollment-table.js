/* global formatGuardian */
function enrollmentStudents(results) {
  const pupils = new Map();
  for (const row of results) {
    if (row.error) continue;
    const key = row.reference.normalize('NFC').toLocaleLowerCase('es');
    if (!pupils.has(key)) pupils.set(key,{...row,guardians:[]});
    const pupil = pupils.get(key);
    pupil.status = row.status;
    if (row.guardian) pupil.guardians.push(row.guardian);
  }
  return [...pupils.values()];
}

function renderEnrollmentTable(container, students, edit) {
  const statuses = { ACCEPTED:'Autorizado', PENDING:'Pendiente', REVOKED:'Revocado' };
  const normalize = (s) => s.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').trim();
  const element = (tag,text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const view = document.getElementById('enrollment-table').content.cloneNode(true);
  const group = view.querySelector('[data-filter=group]');
  const status = view.querySelector('[data-filter=status]');
  const search = view.querySelector('[data-filter=search]');
  const body = view.querySelector('tbody');
  const summary = view.querySelector('.roster-summary');
  const counter = view.querySelector('.roster-count');
  const scroll = view.querySelector('.roster-scroll');
  const all = students.map((s) => {
    const relatives = s.guardians.map(formatGuardian);
    return {...s,relatives,match:normalize([s.student,s.reference,...relatives].join(' '))};
  });
  for (const name of new Set(all.map((s) => s.group))) group.add(new Option(name,name));
  all.sort((a,b) => a.student.localeCompare(b.student,'es'));
  function row(pupil) {
    const tr = document.createElement('tr');
    const student = document.createElement('th');
    student.scope = 'row';
    student.append(element('strong',pupil.student),element('small',pupil.reference));
    const relatives = document.createElement('td');
    for (const name of pupil.relatives) relatives.append(element('div',name));
    if (!pupil.relatives.length) relatives.textContent = 'Sin indicar en el archivo';
    const action = document.createElement('td');
    const badge = element('span',statuses[pupil.status]);
    badge.className = 'roster-badge';
    badge.dataset.status = pupil.status;
    action.append(badge);
    if (edit) {
      const button = element('button','Gestionar');
      button.type = 'button';
      button.className = 'roster-edit';
      button.setAttribute('aria-label','Gestionar permiso de ' + pupil.student);
      button.onclick = () => edit(pupil);
      action.append(button);
    }
    tr.append(student,relatives,element('td',pupil.group),action);
    return tr;
  }
  function filter() {
    const term = normalize(search.value);
    const pupils = all.filter((s) => (!group.value || group.value === s.group) && s.match.includes(term));
    const shown = pupils.filter((s) => !status.value || status.value === s.status);
    const counts = { ALL:'Alumnos',ACCEPTED:'Autorizados',PENDING:'Pendientes',REVOKED:'Revocados' };
    summary.replaceChildren(...Object.entries(counts).map(([key,label]) => {
      const block = document.createElement('div');
      block.dataset.status = key;
      const number = key === 'ALL' ? pupils.length : pupils.filter((p) => p.status === key).length;
      block.append(element('strong',number),element('span',label));
      return block;
    }));
    counter.textContent = shown.length ? 'Mostrando ' + shown.length + ' de ' + all.length + ' alumnos'
      : 'No hay alumnos que coincidan con los filtros.';
    body.replaceChildren(...shown.map(row));
    scroll.hidden = !shown.length;
    scroll.scrollTop = 0;
  }
  group.onchange = status.onchange = search.oninput = filter;
  container.replaceChildren(view);
  filter();
}

function showStudentAccess(accounts, download) {
  const el = (id) => document.getElementById(id);
  const dialog = el('access-dialog'), body = el('access-rows');
  const group = el('access-group'), permission = el('access-permission'), save = el('access-download');
  const labels = {ACCEPTED:'Autorizado', PENDING:'Pendiente', REVOKED:'Revocado'};
  const column = (tag,text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  function row(account) {
    const tr = document.createElement('tr');
    const pupil = column('th',account.student);
    pupil.scope = 'row';
    pupil.append(column('small',account.group));
    const status = document.createElement('td');
    const badge = column('span',labels[account.status]);
    badge.className = 'roster-badge';
    badge.dataset.status = account.status;
    status.append(badge);
    const password = document.createElement('td');
    if (account.password) {
      const code = column('code','••••••••');
      const toggle = column('button','Mostrar');
      toggle.type = 'button';
      toggle.className = 'roster-edit';
      toggle.setAttribute('aria-pressed','false');
      toggle.onclick = () => {
        const reveal = toggle.getAttribute('aria-pressed') !== 'true';
        code.textContent = reveal ? account.password : '••••••••';
        toggle.textContent = reveal ? 'Ocultar' : 'Mostrar';
        toggle.setAttribute('aria-pressed',String(reveal));
      };
      password.append(code,toggle);
    } else password.textContent = 'Clave personalizada';
    tr.append(pupil,status,column('td',account.email),password);
    return tr;
  }
  const groups = [...new Set(accounts.map((a) => a.group))];
  group.replaceChildren(new Option('Todos los grupos',''),...groups.map((name) => new Option(name,name)));
  group.value = el('demo-table').querySelector('[data-filter=group]').value || '';
  permission.value = el('demo-table').querySelector('[data-filter=status]').value;
  accounts.sort((a,b) => groups.indexOf(a.group)-groups.indexOf(b.group) || a.student.localeCompare(b.student,'es'));
  function render() {
    const shown = accounts.filter((a) => (!group.value || group.value === a.group)
      && (!permission.value || permission.value === a.status));
    body.replaceChildren(...shown.map(row));
    body.closest('.roster-scroll').scrollTop = 0;
    el('access-count').textContent = 'Mostrando ' + shown.length + ' de ' + accounts.length + ' cuentas de prueba';
    save.disabled = !shown.length;
    save.onclick = () => {
      const safe = (text) => /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
      download([['Grupo','Alumno','Permiso','Correo','Contraseña'],
        ...shown.map((a) => [safe(a.group),safe(a.student),labels[a.status],safe(a.email),a.password || ''])]);
    };
  }
  el('access-login').textContent = location.origin + '/login.html';
  group.onchange = permission.onchange = render;
  el('access-close').onclick = () => dialog.close();
  const dismiss = () => dialog.close();
  window.addEventListener('pagehide',dismiss);
  dialog.onclose = () => {
    window.removeEventListener('pagehide',dismiss);
    body.replaceChildren();
    group.onchange = permission.onchange = save.onclick = el('access-close').onclick = dialog.onclose = null;
  };
  render();
  dialog.showModal();
}
