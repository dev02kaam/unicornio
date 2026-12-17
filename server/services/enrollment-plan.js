const { createHash } = require('node:crypto');
const { AppError } = require('../utils/errors');
const { csvRelationship } = require('../utils/family-relationships');
const { key, validDate, permissionChange } = require('./external-permissions.service');

const fold = (v) => String(v || '').normalize('NFC').trim().toLocaleLowerCase('es');
const issue = (s) => { throw new AppError(s,400); };
const required = (v,n) => typeof v === 'string' && v.length > 0 && v.length <= n;
const permissionStates = { autorizado:'ACCEPTED', revocado:'REVOKED', pendiente:null };

function planEnrollment(actor, data, selectedGroup, rows) {
  const ops = [], results = [], seen = new Set(), pupils = new Map(), declarations = new Map();
  const declaredRelationships = new Map();
  const { groups, centers, years, users, links, refs, permissions, memberships } = data;
  const group = data.allowed.find((g) => g.id === selectedGroup);
  if (actor.role === 'PROFESSIONAL' && !group) throw new AppError('Selecciona uno de tus grupos activos.',403);
  if (actor.role === 'ADMIN' && selectedGroup) issue('La plantilla de administrador indica el destino en cada fila.');
  function add(type, fields) {
    const item = {id:'@' + ops.length,...fields};
    ops.push({type,item});
    return item;
  }
  function destination(v) {
    if (group) return group;
    const loc = {country:v.pais,region:v.region,province:v.provincia,city:v.municipio};
    if (!Object.values(loc).every((s) => required(s,120)) || !required(v.centro,160) || !required(v.codigo_centro,64) || !required(v.grupo,120)) {
      issue('Completa la ruta territorial, el código del centro y el grupo.');
    }
    const [y,z] = v.curso_academico.split('-').map(Number);
    if (!/^\d{4}-\d{4}$/.test(v.curso_academico) || z !== y+1 || y < 1900 || y > 2199) issue('Usa un curso académico como 2026-2027.');
    let year = years.find((i) => i.label === v.curso_academico);
    if (!year) { year = add('year',{label:v.curso_academico}); years.push(year); }
    if (year.isActive === false) issue('El curso académico está cerrado.');
    let c = centers.find((i) => fold(i.code) === fold(v.codigo_centro));
    if (c && (c.isActive === false || fold(c.name) !== fold(v.centro) || Object.entries(loc).some(([k,val]) => fold(c[k]) !== fold(val)))) {
      issue('El código del centro ya existe con otro nombre, ubicación o estado. Revisa la ruta territorial.');
    }
    if (!c) {
      if (centers.some((i) => fold(i.name) === fold(v.centro) && Object.entries(loc).every(([k,val]) => fold(i[k]) === fold(val)))) issue('Ese centro existe con otro código.');
      c = add('center',{...loc,name:v.centro,code:v.codigo_centro,academicYearId:year.id}); centers.push(c);
    }
    const matches = groups.filter((i) => i.centerId === c.id && i.academicYearId === year.id && fold(i.name) === fold(v.grupo));
    if (matches.length > 1 || matches[0]?.isActive === false) issue('El grupo es ambiguo o está inactivo.');
    if (matches.length) return matches[0];
    const g = add('group',{centerId:c.id,academicYearId:year.id,name:v.grupo}); groups.push(g); return g;
  }
  for (const {line,values:v,error} of rows) {
    const start = ops.length;
    try {
      if (error) issue(error);
      if (!required(v.id_alumno,100) || !required(v.nombre_alumno,120) || !validDate(v.fecha_nacimiento)) issue('Revisa el ID, el nombre y la fecha de nacimiento del alumno (AAAA-MM-DD).');
      if (v.id_alumno.startsWith('@')) issue('ID de alumno no válido.');
      const fingerprint = JSON.stringify(v);
      if (seen.has(fingerprint)) issue('Fila duplicada en el archivo.');
      seen.add(fingerprint);
      const g = destination(v);
      const ref = fold(v.id_alumno);
      const signature = JSON.stringify([v.nombre_alumno,v.fecha_nacimiento,g.id]);
      if (pupils.has(ref) && pupils.get(ref) !== signature) issue('El mismo ID tiene datos o destinos distintos en este archivo.');
      pupils.set(ref,signature);
      let u = users.get(refs.get(ref) || v.id_alumno);
      if (!u && refs.has(ref)) issue('El identificador ya está en uso.');
      if (u) {
        if (u.role !== 'STUDENT' || u.isActive === false || !memberships.has(key(u.id,g.id))) issue('El identificador no corresponde a un alumno activo de este grupo. Revisa el ID o tramita un traslado.');
        if (u.name !== v.nombre_alumno || u.birthDate !== v.fecha_nacimiento) {
          add('updateStudent',{id:u.id,name:v.nombre_alumno,birthDate:v.fecha_nacimiento,previous:[u.name,u.birthDate]});
          users.set(u.id,{...u,name:v.nombre_alumno,birthDate:v.fecha_nacimiento});
        }
      } else {
        u = add('student',{name:v.nombre_alumno,birthDate:v.fecha_nacimiento,groupId:g.id,centerId:g.centerId,reference:ref,role:'STUDENT'});
        users.set(u.id,u); refs.set(ref,u.id); memberships.add(key(u.id,g.id));
      }
      let guardian;
      if (v.email_tutor || v.nombre_tutor || v.parentesco) {
        const relationship = csvRelationship(v.parentesco);
        guardian = {name:v.nombre_tutor,relationship};
        const email = fold(v.email_tutor);
        if (!required(email,254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !required(v.nombre_tutor,120)) issue('Indica un email y un nombre válidos para el tutor.');
        let family = data.byEmail.get(email);
        if (family && (family.role !== 'FAMILY' || family.isActive === false || fold(family.name) !== fold(v.nombre_tutor))) issue('Revisa los datos del tutor.');
        if (!family) { family = add('family',{name:v.nombre_tutor,email,role:'FAMILY'}); data.byEmail.set(email,family); }
        const link = key(family.id,u.id);
        if (relationship && declaredRelationships.has(link) && declaredRelationships.get(link) !== relationship) {
          issue('El mismo familiar tiene dos parentescos distintos con este alumno en el archivo.');
        }
        if (relationship) declaredRelationships.set(link,relationship);
        const previous = links.get(link);
        if (!links.has(link)) {
          add('link',{family:family.id,student:u.id,relationship});
          links.set(link,relationship);
        } else if (relationship && previous !== relationship) {
          add('updateRelationship',{family:family.id,student:u.id,relationship,previous});
          links.set(link,relationship);
        }
      }
      const rawStatus = fold(v.autorizacion);
      if (rawStatus && !Object.hasOwn(permissionStates,rawStatus)) issue('Autorización válida: autorizado, revocado o pendiente.');
      const status = permissionStates[rawStatus];
      if (!status && (v.fecha_autorizacion || v.referencia_documento || v.procedencia)) issue('Indica el estado de la autorización que estás documentando.');
      if (status) {
        if (v.procedencia?.length > 120) issue('La procedencia debe ocupar como máximo 120 caracteres.');
        const next = {status,date:v.fecha_autorizacion,evidence:v.referencia_documento,source:v.procedencia || 'Centro'};
        const k = key(u.id,g.centerId), previous = permissions.get(k);
        if (declarations.has(k) && declarations.get(k) !== JSON.stringify(next)) issue('La autorización del mismo alumno difiere entre filas.');
        declarations.set(k,JSON.stringify(next));
        if (permissionChange(previous,next)) {
          add('permission',{student:u.id,center:g.centerId,...next,previous:previous?.revision || null});
          permissions.set(k,next);
        }
      }
      const path = actor.role === 'ADMIN' ? [v.pais,v.region,v.provincia,v.municipio,v.centro+' ('+v.codigo_centro+')',v.curso_academico,v.grupo].join(' → ') : g.name;
      results.push({line,reference:v.id_alumno,path,guardian,student:v.nombre_alumno,group:g.name,
        status:permissions.get(key(u.id,g.centerId))?.status || 'PENDING',actions:ops.slice(start).map((o) => o.type)});
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      results.push({line,error:e.message});
    }
  }
  const counts = {};
  for (const {type} of ops) counts[type] = (counts[type] || 0)+1;
  const valid = !results.some((r) => r.error);
  const token = valid ? createHash('sha256').update(JSON.stringify([actor.id,selectedGroup,rows,ops,results])).digest('hex') : null;
  return {ops,preview:{results,counts:valid ? counts : {},token,valid}};
}
module.exports = { planEnrollment };
