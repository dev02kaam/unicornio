/* global apiRequest, getApiErrorMessage */
(() => {
  const el = (id) => document.getElementById(id);
  const dialog = el('tablet-dialog');
  const select = el('tablet-session');
  const content = el('tablet-content');
  const notice = el('tablet-notice');
  const statuses = { LIVE:'Abierta', READY:'Preparada', CONSENT_PENDING:'Pendiente de permisos',
    CANCELLED:'Cancelada', CLOSED:'Cerrada', EXPIRED:'Caducada' };
  let version = 0;
  const node = (tag,text) => { const result = document.createElement(tag); result.textContent = text; return result; };
  const endpoint = () => '/tabletas/sesiones/' + encodeURIComponent(select.value);
  function field(label, input) {
    const wrapper = node('label',label);
    wrapper.append(input);
    return wrapper;
  }
  function studentRow(pupil) {
    const form = node('form','');
    form.className = 'tablet-row';
    form.append(node('strong','ID ' + pupil.studentId));
    const number = document.createElement('input');
    number.type = 'number';
    number.min = '1';
    number.max = '9999';
    number.required = true;
    number.value = pupil.number;
    const code = document.createElement('input');
    code.autocomplete = 'off';
    code.maxLength = 32;
    code.required = !pupil.revision;
    const save = node('button',pupil.revision ? 'Guardar cambio' : 'Asignar');
    save.type = 'submit';
    save.className = 'button primary';
    if (pupil.eligible) form.append(field('Número de tableta',number),
      field(pupil.revision ? 'Código del nuevo dispositivo' : 'Código de conexión',code),save);
    else form.append(node('span','Tableta ' + pupil.number + ' · Participación no disponible'));
    async function change(release) {
      const current = version;
      const payload = { studentId:pupil.studentId, revision:pupil.revision };
      if (!release) {
        payload.number = Number(number.value);
        const key = code.value.replace(/[\s\u2010-\u2015-]/g,'').toUpperCase();
        if (key && !/^[A-F0-9]{12}$/.test(key)) { notice.textContent = 'El código de conexión tiene 12 caracteres.'; code.focus(); return; }
        if (key) payload.code = key;
      }
      for (const control of form.elements) control.disabled = true;
      try {
        await apiRequest(endpoint() + '/asignacion',{ method:release ? 'DELETE' : 'PUT', body:JSON.stringify(payload) });
        if (version === current) await loadPlan(release ? 'Tableta liberada.' : 'Asignación guardada.');
      } catch (error) {
        if (version === current) {
          notice.textContent = getApiErrorMessage(error);
          if (error.status === 409) await loadPlan(notice.textContent);
        }
      } finally { for (const control of form.elements) control.disabled = false; }
    }
    form.onsubmit = (event) => { event.preventDefault(); change(false); };
    if (pupil.revision) {
      const release = node('button','Liberar');
      release.type = 'button';
      release.className = 'button secondary';
      release.onclick = () => change(true);
      form.append(release);
    }
    return form;
  }
  async function loadPlan(message = '') {
    const current = ++version;
    content.replaceChildren();
    notice.textContent = 'Cargando reparto…';
    try {
      const { data } = await apiRequest(endpoint());
      if (current !== version) return;
      select.selectedOptions[0].textContent = data.title + ' · ' + (statuses[data.status] || data.status);
      notice.textContent = message;
      if (data.editable && data.byAccount) {
        content.append(node('p','Entrega las tabletas en este orden. Cada alumno inicia sesión con su propia cuenta. Puedes consultar sus credenciales en Usuarios.'));
        for (const pupil of data.students) {
          const row = node('div','');
          row.className = 'tablet-account';
          row.append(node('strong','Tableta '+pupil.number),node('span',pupil.name),node('span',pupil.email));
          content.append(row);
        }
        if (!data.students.length) content.append(node('p','Todavía no hay alumnado con permiso para esta sesión.'));
      } else if (data.editable) {
        const prep = node('a',location.origin + '/preparar-tableta.html');
        prep.href = '/preparar-tableta.html';
        prep.target = '_blank';
        prep.rel = 'noopener';
        content.append(node('p','Abre este enlace en la tableta que vas a entregar e introduce aquí su código.'),prep,
          node('p','Los números se proponen por orden alfabético. Para cambiar solo el número, deja vacío el código del nuevo dispositivo.'));
        for (const pupil of data.students) content.append(studentRow(pupil));
        if (!data.students.length) content.append(node('p','Todavía no hay alumnado con permiso para esta sesión.'));
      }
      if (data.history.length) {
        const heading = node('h3','Historial de esta sesión');
        const list = node('ul','');
        const format = (date) => new Date(date).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'});
        for (const a of data.history) list.append(node('li','ID ' + a.studentId + ' · Tableta ' + a.number + ' · '
          + format(a.assignedAt) + (a.endedAt ? ' → ' + format(a.endedAt) : data.editable ? ' · En uso' : ' · Fin de sesión')));
        content.append(heading,list);
      } else if (!data.editable) content.append(node('p','Esta sesión no tiene asignaciones registradas.'));
    } catch (error) { if (current === version) notice.textContent = getApiErrorMessage(error); }
  }
  window.openTabletAssignments = async (group) => {
    const current = ++version;
    el('tablet-title').textContent = (group.demoAccounts ? 'Reparto de tabletas · ' : 'Asignación de tabletas · ') + group.name;
    select.replaceChildren();
    content.replaceChildren();
    notice.textContent = 'Cargando sesiones…';
    dialog.showModal();
    try {
      const { data } = await apiRequest('/tabletas/grupos/' + encodeURIComponent(group.id) + '/sesiones');
      if (current !== version) return;
      select.replaceChildren(...data.map((c) => new Option(c.title + ' · ' + (statuses[c.status] || c.status),c.id)));
      if (data.length) await loadPlan();
      else notice.textContent = 'Todavía no tienes sesiones de evaluación preparadas para este grupo.';
    } catch (error) { if (current === version) notice.textContent = getApiErrorMessage(error); }
  };
  select.onchange = () => loadPlan();
  el('close-tablets').onclick = () => dialog.close();
  dialog.onclose = () => { version++; content.replaceChildren(); };
})();
