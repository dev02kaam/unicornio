/* global apiRequest, sessionReady, getTokenRole, renderRoleNavigation, getApiErrorMessage, populateRelationshipSelect, formatGuardian */
(() => {
  const el = (id) => document.getElementById(id);
  const fields = {pais:'País',region:'Comunidad o región',provincia:'Provincia',municipio:'Municipio',codigo_centro:'Código del centro',
    centro:'Nombre del centro',curso_academico:'Curso académico',grupo:'Nombre del grupo',id_alumno:'ID del alumno',nombre_alumno:'Nombre del alumno',
    fecha_nacimiento:'Fecha de nacimiento',email_tutor:'Email del tutor',nombre_tutor:'Nombre del tutor',autorizacion:'Autorización',
    fecha_autorizacion:'Fecha de autorización o retirada',referencia_documento:'Referencia del documento',procedencia:'Procedencia del documento'};
  const labels = {year:'Curso académico nuevo',center:'Centro nuevo',group:'Grupo nuevo',student:'Alta de alumno',updateStudent:'Ficha actualizada',
    family:'Alta de tutor',link:'Vínculo familiar',updateRelationship:'Parentesco actualizado',permission:'Cambio de permiso'};
  const statuses = {PENDING:'Pendiente de verificar',ACCEPTED:'Autorizado',REVOKED:'Revocado'};
  let config, staged, result, students = [], version = 0, rosterVersion = 0;
  const csvLine = (cells) => cells.map((v) => '"' + String(v).replaceAll('"','""') + '"').join(';');
  function download(name,contents) {
    const url = URL.createObjectURL(new Blob(['\uFEFF',contents],{type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a'); a.href=url; a.download=name; a.click();
    setTimeout(() => URL.revokeObjectURL(url),2000);
  }
  function invalidate() {
    version++; staged=null; result=null; el('preview').hidden=true; el('batch-status').textContent='';
  }
  function reportText(row) {
    return row.error || row.actions.map((v) => labels[v]).join(' · ') || 'Sin cambios';
  }
  async function review(csv) {
    invalidate();
    const current = version;
    const body = {csv,groupId:config.role === 'ADMIN' ? null : el('scope').value || null};
    el('batch-status').textContent='Revisando…';
    try {
      const {data} = await apiRequest('/enrollment/preview',{method:'POST',headers:{'Content-Type':'application/vnd.unicornio.enrollment+json'},body:JSON.stringify(body)});
      if (current !== version) return;
      result=data; staged=data.valid ? {...body,token:data.token} : null;
      el('summary').textContent=data.valid ? Object.entries(data.counts).map(([k,n]) => labels[k]+' ('+n+')').join(' · ') || 'Todo está actualizado.' : 'Corrige las filas indicadas y vuelve a revisar el archivo.';
      el('rows').replaceChildren(...data.results.map((r) => {
        const li=document.createElement('li');
        const title=document.createElement('strong');
        title.textContent='Fila '+r.line+(r.reference?' · ID '+r.reference:'');
        li.append(title,document.createTextNode(' · '+reportText(r)));
        if (r.guardian) {
          const family = document.createElement('small');
          family.textContent = formatGuardian(r.guardian);
          li.append(family);
        }
        if(r.path){const path=document.createElement('small');path.textContent=r.path;li.append(path);}
        return li;
      }));
      el('confirm').hidden=!staged || !Object.keys(data.counts).length;
      el('preview').hidden=false; el('batch-status').textContent='';
    } catch (e) { if (current === version) el('batch-status').textContent=getApiErrorMessage(e); }
  }
  async function listStudents(message='') {
    const current=++rosterVersion, g=el('permission-group').value;
    students=[]; el('permission-form').reset(); el('permission-form').hidden=true;
    el('permission-history').hidden=true; el('permission-events').replaceChildren();
    el('permission-status').textContent=g ? 'Cargando alumnado…' : 'Selecciona un grupo.';
    if (!g) return;
    try {
      const {data}=await apiRequest('/enrollment/groups/'+encodeURIComponent(g));
      if (current!==rosterVersion) return;
      students=data;
      el('permission-student').replaceChildren(new Option('Selecciona un alumno',''),...data.map((s) => new Option(
        'ID '+s.id+(s.reference?' · Ref. '+s.reference:'')+' · '+statuses[s.status]+(s.date?' · '+s.date:''),s.id)));
      el('permission-form').hidden=!data.length; el('permission-status').textContent=message || (data.length?'':'Este grupo aún no tiene alumnado.');
    } catch(e) {if(current===rosterVersion)el('permission-status').textContent=getApiErrorMessage(e);}
  }
  el('permission-form').onsubmit=async (event) => {
    event.preventDefault();
    const s=students.find((s) => s.id===el('permission-student').value);
    if (!s) return;
    const groupId=el('permission-group').value;
    const button=event.submitter; button.disabled=true;
    try {
      await apiRequest('/enrollment/permission',{method:'PUT',body:JSON.stringify({groupId,studentId:s.id,revision:s.revision,
        status:el('permission-state').value,date:el('permission-date').value,evidence:el('evidence').value,source:el('source').value})});
      invalidate(); await listStudents('Permiso actualizado.');
    } catch(e) {if(e.status===409)await listStudents(getApiErrorMessage(e)); else el('permission-status').textContent=getApiErrorMessage(e);}
    finally {button.disabled=false;}
  };
  el('permission-group').onchange=() => listStudents();
  el('permission-student').onchange=async () => {
    const select=el('permission-student'), id=select.value, current=rosterVersion, history=el('permission-history');
    history.hidden=!id; history.open=false;
    const list=el('permission-events'); list.textContent='Cargando…';
    if(!id)return;
    try {
      const {data}=await apiRequest('/enrollment/groups/'+encodeURIComponent(el('permission-group').value)+'/students/'+encodeURIComponent(id)+'/history');
      if(current!==rosterVersion || select.value!==id)return;
      list.replaceChildren(...data.map((r)=>{const li=document.createElement('li');li.textContent=[r.date,statuses[r.status],r.source,r.evidence].join(' · ');return li;}));
      if(!data.length)list.textContent='Todavía no hay autorizaciones externas registradas.';
    }catch(e){if(current===rosterVersion && select.value===id)list.textContent=getApiErrorMessage(e);}
  };
  el('file').onchange=invalidate; el('scope').onchange=invalidate; el('manual-form').oninput=invalidate;
  el('preview-file').onclick=async () => {
    const f=el('file').files[0];
    if (!f || f.size>512000) {invalidate();el('batch-status').textContent='Selecciona un CSV de hasta 512 KB.';return;}
    const current=version;
    try {const csv=await f.text(); if(current===version) await review(csv);} catch(e) {el('batch-status').textContent=getApiErrorMessage(e);}
  };
  const guardianFields = ['nombre_tutor','email_tutor','parentesco'];
  function addGuardian() {
    const row = el('manual-guardian').content.firstElementChild.cloneNode(true);
    populateRelationshipSelect(row.querySelector('select'),'','Conservar el parentesco actual');
    const remove = row.querySelector('[data-remove-guardian]');
    remove.hidden = !el('manual-guardians').children.length;
    remove.onclick = () => { row.remove(); invalidate(); };
    el('manual-guardians').append(row);
    return row;
  }
  el('add-guardian').onclick = () => { addGuardian().querySelector('input').focus(); invalidate(); };
  el('manual-form').onsubmit = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const guardians = [...el('manual-guardians').children].map((row) =>
      Object.fromEntries(guardianFields.map((name) => [name,row.querySelector('[name="'+name+'"]').value.trim()])))
      .filter((guardian) => Object.values(guardian).some(Boolean));
    if (!guardians.length) guardians.push({});
    const rows = guardians.map((guardian) => csvLine(config.columns.map((field) =>
      guardianFields.includes(field) ? guardian[field] || '' : data.get(field) || '')));
    review([csvLine(config.columns),...rows].join('\n'));
  };
  el('report').onclick=() => {if(result) download('informe-altas.csv',csvLine(['fila','resultado'])+'\r\n'+result.results.map((r)=>csvLine([r.line,reportText(r)])).join('\r\n'));};
  el('confirm').onclick=async () => {
    if(!staged)return;
    const current=version; el('confirm').disabled=true;
    try {
      await apiRequest('/enrollment/confirm',{method:'POST',headers:{'Content-Type':'application/vnd.unicornio.enrollment+json'},body:JSON.stringify(staged)});
      if(current===version){staged=null;el('confirm').hidden=true;}
      await loadGroups(); await listStudents();
      if(current===version)el('batch-status').textContent='Cambios guardados.';
    } catch(e){if(current===version){if(e.status===409)invalidate();el('batch-status').textContent=getApiErrorMessage(e);}}
    finally{el('confirm').disabled=false;}
  };
  async function loadGroups() {
    config=(await apiRequest('/enrollment/options')).data;
    for(const id of ['scope','permission-group']) {
      const select=el(id), prior=select.value;
      select.replaceChildren(new Option('Selecciona un grupo',''),...config.groups.map((g)=>new Option(g.label,g.id)));
      select.value=config.groups.some((g)=>g.id===prior)?prior:config.groups.length===1?config.groups[0].id:'';
    }
  }
  async function init() {
    await sessionReady; const role=getTokenRole();
    if(!role){location.replace('/login.html');return;}
    renderRoleNavigation(el('enroll-nav'),role);
    try {
      await loadGroups();
      el('scope-field').hidden=role==='ADMIN';
      el('source-note').textContent=role==='ADMIN'?'Indica la ruta territorial en cada fila. La vista previa muestra los centros, grupos y cursos que se crearán.':'Elige el grupo de destino. Su centro y su curso académico se aplican a toda la carga.';
      addGuardian();
      for(const field of config.columns.filter((name) => !guardianFields.includes(name))) {
        const label=document.createElement('label');label.textContent=fields[field];
        const input=document.createElement(field==='autorizacion'?'select':'input');input.name=field;
        if(field==='autorizacion')input.append(new Option('Conservar estado',''),new Option('Autorizado','autorizado'),new Option('Revocado','revocado'));
        else input.type=field.startsWith('fecha_')?'date':'text';
        input.required=!['autorizacion','fecha_autorizacion','referencia_documento','procedencia'].includes(field);
        label.append(input);el('manual-fields').append(label);
      }
      el('template').onclick=()=>download('plantilla-'+role.toLowerCase()+'.csv',config.columns.join(';')+'\r\n');
      el('enroll-work').hidden=false;el('enroll-status').textContent='';await listStudents();
    }catch(e){el('enroll-status').textContent=getApiErrorMessage(e);}
  }
  init();
})();
