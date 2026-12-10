const { AppError } = require('./errors');

const territoryFields = ['pais','region','provincia','municipio','codigo_centro','centro','curso_academico','grupo'];
const studentFields = ['id_alumno','nombre_alumno','fecha_nacimiento','email_tutor','nombre_tutor','autorizacion','fecha_autorizacion','referencia_documento','procedencia','parentesco'];
const columnsFor = (role) => role === 'ADMIN' ? [...territoryFields,...studentFields] : [...studentFields];
const fail = (message) => { throw new AppError(message,400); };

function readCsv(raw, role) {
  const csv = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g,'\n');
  const firstLine = csv.split('\n',1)[0];
  const delimiter = firstLine.includes(';') ? ';' : ',';
  const lines = [];
  let cells = [], field = '', quoted = false, closed = false, line = 1, start = 1;
  for (let i=0; i<=csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === undefined) fail('Comillas sin cerrar en la fila ' + start + '.');
      if (ch === '"' && csv[i+1] === '"') { field += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else { field += ch; if (ch === '\n') line++; }
    } else if (ch === undefined || ch === '\n' || ch === delimiter) {
      cells.push(field.trim());
      field = ''; closed = false;
      if (ch !== delimiter) {
        if (cells.some(Boolean)) lines.push({line:start,cells});
        cells = []; line++; start = line;
      }
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (closed || ch === '"') fail('Comillas inesperadas en la fila ' + line + '.');
    else field += ch;
  }
  const header = lines.shift()?.cells || [];
  const allowed = columnsFor(role);
  const required = [...(role === 'ADMIN' ? territoryFields : []),...studentFields.slice(0,3)];
  if (new Set(header).size !== header.length || header.some((c) => !allowed.includes(c)) || required.some((c) => !header.includes(c))) {
    fail('Las columnas no coinciden con la plantilla de tu perfil.');
  }
  if (!lines.length || lines.length > 1000) fail('Incluye entre 1 y 1000 filas por carga.');
  return lines.map(({line,cells}) => ({line, error: cells.length !== header.length ? 'La fila tiene un número de columnas incorrecto.' : null,
    values:Object.fromEntries(header.map((h,i) => [h,cells[i] || '']))}));
}
module.exports = { columnsFor, readCsv };
