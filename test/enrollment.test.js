const test = require('node:test');
const assert = require('node:assert/strict');
const { readCsv } = require('../server/utils/enrollment-csv');
const { permissionChange } = require('../server/services/external-permissions.service');
const { exampleRows } = require('../server/data/demoEnrollment');
const { allowed } = require('../server/services/enrollment-example');

test('el ejemplo queda aislado del perfil de producción, del piloto real y de otros profesionales', () => {
  const admin = { role:'ADMIN' };
  const staff = { role:'PROFESSIONAL',id:'6',email:'profesional@unicornio.local',isActive:true };
  const demo = {appProfile:'demo',realDataPilotEnabled:false};
  for (const actor of [admin,staff]) {
    assert.ok(allowed(actor,demo));
    assert.equal(allowed(actor,{...demo,appProfile:'production'}),false);
    assert.equal(allowed(actor,{...demo,realDataPilotEnabled:true}),false);
  }
  for (const actor of [{role:'FAMILY'}, {...staff,id:'9'}, {...staff,isActive:false}]) assert.equal(allowed(actor,demo),false);
});

test('el CSV ficticio agrupa 75 alumnos de tres edades, hermanos y dos tutores por ficha cuando procede', () => {
  for (const today of ['2026-01-01','2026-12-17']) {
    const records = exampleRows('2025-2026',today).map((r) => r.values);
    const pupils = new Map(records.map((r) => [r.id_alumno,r]));
    assert.equal(pupils.size,75);
    assert.equal(records.length,90);
    assert.equal(new Set(records.map((r) => r.email_tutor)).size,84);
    assert.ok(records.every((r) => r.email_tutor.endsWith('.invalid')));
    const counts = {};
    for (const r of pupils.values()) {
      const age = Number(today.slice(0,4))-Number(r.fecha_nacimiento.slice(0,4))-Number(today.slice(5)<r.fecha_nacimiento.slice(5));
      counts[age] ||= {autorizado:0,pendiente:0,revocado:0};
      counts[age][r.autorizacion]++;
      assert.equal(r.fecha_autorizacion,r.autorizacion==='pendiente' ? '' : today);
    }
    assert.deepEqual(counts,{
      9:{autorizado:20,pendiente:3,revocado:2},12:{autorizado:21,pendiente:3,revocado:1},15:{autorizado:22,pendiente:2,revocado:1},
    });
  }
});

test('el CSV admite BOM, comas, punto y coma y campos entrecomillados con saltos de línea', () => {
  const csv = '\uFEFFid_alumno,nombre_alumno,fecha_nacimiento\r\n1,"Pérez, Ana",2013-04-04\r\n2,"Otro\r\nNombre",2014-05-05\r\n3,Tres,2015-03-03';
  const rows = readCsv(csv,'PROFESSIONAL');
  assert.deepEqual(rows.map((r) => r.line),[2,3,5]);
  assert.equal(rows[0].values.nombre_alumno,'Pérez, Ana');
  assert.equal(readCsv('id_alumno;nombre_alumno;fecha_nacimiento\n1;"A; ""B""";2013-05-05','PROFESSIONAL')[0].values.nombre_alumno,'A; "B"');
  assert.throws(() => readCsv(csv.replace('id_alumno','centro'),'PROFESSIONAL'),/columnas/);
  assert.throws(() => readCsv(csv+'"','PROFESSIONAL'),/Comillas/);
});

test('una retirada solo se reactiva manualmente con evidencia nueva y fecha vigente', () => {
  const previous = {status:'REVOKED',date:'2025-03-03',evidence:'Documento A',source:'Colegio'};
  const renewal = {status:'ACCEPTED',date:'2025-03-04',evidence:'Documento B',source:'Colegio'};
  assert.throws(() => permissionChange(previous,renewal),/revocada/);
  assert.throws(() => permissionChange(previous,{...renewal,evidence:'Documento A'},true),/revocada/);
  assert.throws(() => permissionChange(previous,{...renewal,date:'2025-02-01'},true),/anterior/);
  assert.throws(() => permissionChange(previous,{...renewal,date:'2025-02-30'},true),/fecha/);
  assert.equal(permissionChange(previous,previous),false);
  assert.equal(permissionChange(previous,renewal,true),true);
});
