const test = require('node:test');
const assert = require('node:assert/strict');
const { readCsv } = require('../server/utils/enrollment-csv');
const { permissionChange } = require('../server/services/external-permissions.service');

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
