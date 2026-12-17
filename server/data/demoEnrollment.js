const { columnsFor, readCsv } = require('../utils/enrollment-csv');

const centerName = 'Colegio Horizonte · Demo';
const centerCode = 'UNICORNIO-DEMO-AULA';
const classes = [
  { name:'4.º Primaria', age:9, approved:20, pending:3 },
  { name:'1.º ESO', age:12, approved:21, pending:3 },
  { name:'4.º ESO', age:15, approved:22, pending:2 },
];
const names = 'Adrián Alba Álex Berta Carla Daniel Elena Eric Fátima Gonzalo Hugo Inés Irene Javier Julia Leo Manuel Martina Nora Óscar Pablo Rita Sara Tomás Vera'.split(' ');
const surnames = 'Alonso Blanco Cabrera Díaz Escobar Fuentes García Hernández Iglesias Jiménez López Martín Navarro Ortega Pérez Ramos Santos Torres Ureña Vidal Vega Ruiz Soria Mora Soler'.split(' ');
const mothers = 'María Laura Raquel Ana Patricia Lorena Nuria Cristina Silvia Pilar Carmen Isabel'.split(' ');
const fathers = 'David Marcos Pedro Luis Javier Sergio Miguel José Rubén Carlos Mateo Jaime'.split(' ');

function exampleRows(year, today) {
  const columns = columnsFor('ADMIN');
  const csv = [columns.join(';')];
  const [currentYear, currentMonth] = today.split('-').map(Number);
  for (const [level, group] of classes.entries()) {
    for (let i = 0; i < 25; i++) {
      // Dos familias comparten hijos entre niveles. Los demás hogares tienen un ID propio.
      const household = i < 2 ? i : 25 * level + i;
      const surname = surnames[(household + Math.floor(household / 25) * 7) % surnames.length];
      const reference = 'DEMO-' + (level + 1) + '-' + String(i + 1).padStart(2, '0');
      const month = (i * 5 + level) % 12 + 1;
      const birthYear = currentYear - group.age - Number(month > currentMonth);
      const dob = [birthYear, String(month).padStart(2,'0'), '01'].join('-');
      const position = (i * 7 + 3) % 25;
      const status = position < group.approved ? 'autorizado'
        : position < group.approved + group.pending ? 'pendiente' : 'revocado';
      const student = {
        pais:'España', region:'Comunidad de Madrid', provincia:'Madrid', municipio:'Madrid',
        codigo_centro:centerCode, centro:centerName, curso_academico:year, grupo:group.name,
        id_alumno:reference, nombre_alumno:names[(i + 9 * level) % names.length] + ' ' + surname, fecha_nacimiento:dob,
        autorizacion:status,
        ...(status === 'pendiente' ? {} : {
          fecha_autorizacion:today, referencia_documento:'SIMULACIÓN-' + reference, procedencia:'Demostración ficticia',
        }),
      };
      const relatives = i % 5 === 0 ? ['Madre','Padre'] : [i % 2 ? 'Padre' : 'Madre'];
      for (const parentesco of relatives) {
        const adults = parentesco === 'Padre' ? fathers : mothers;
        const row = { ...student, parentesco,
          email_tutor:'hogar-' + household + '-' + parentesco.toLowerCase() + '@aula.invalid',
          nombre_tutor:adults[household % adults.length] + ' ' + surname };
        csv.push(columns.map((key) => row[key] || '').join(';'));
      }
    }
  }
  return readCsv(csv.join('\n'), 'ADMIN');
}

module.exports = { centerName, centerCode, exampleRows };
