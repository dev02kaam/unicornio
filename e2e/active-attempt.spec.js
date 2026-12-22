const { test, expect } = require('@playwright/test');

async function openAssessment(page) {
  const assignment = { id: 'A', title: 'Sesión inicial', status: 'AVAILABLE', campaignStatus: 'LIVE' };
  const writes = [];
  const release = Promise.withResolvers();
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (data) => route.fulfill({ json: { success: true, data } });
    if (path.endsWith('/auth/session')) return reply({ user: { id: '3', role: 'STUDENT' } });
    if (path.endsWith('/auth/csrf')) return reply({ csrfToken: 'test' });
    if (path.endsWith('/questionnaire-assignments')) return reply({ assignments: [assignment] });
    if (path.endsWith('/attempts')) {
      assignment.status = 'IN_PROGRESS';
      return reply({
        attempt: {id: assignment.id, participantId: assignment.id},
        definition: { questions: [{ number: 1, text: assignment.title }],
          responseScale: [{value:'YES',label:'Sí'}, {value:'NO',label:'No'}] },
        answers: [],
      });
    }
    if (path.endsWith('/answers')) {
      writes.push([path.split('/').at(-2),route.request().postDataJSON().value]);
      if (writes.length === 1) await release.promise;
    }
    return reply({});
  });
  await page.goto('/questionnaire.html');
  await page.getByRole('button', { name: 'Empezar', exact: true }).click();
  await expect(page.locator('#question-text')).toHaveText('Sesión inicial');
  return {assignment, writes, release, refresh: () => page.evaluate(() => window.dispatchEvent(new Event('online')))};
}

test('al cambiar de evaluación las respuestas en cola no se envían a otra sesión', async ({page}) => {
  const { assignment, writes, release, refresh } = await openAssessment(page);
  await page.locator('#answer-options label').first().click();
  await expect.poll(() => writes.length).toBe(1);
  await page.locator('#answer-options label').last().click();
  Object.assign(assignment, {id:'B',title:'Segunda sesión',status:'AVAILABLE'});
  await refresh();
  await page.getByRole('button', {name:'Empezar',exact:true}).click();
  await expect(page.locator('#question-text')).toHaveText('Segunda sesión');
  const response = page.waitForResponse('**/A/answers');
  release.resolve();
  await response;
  await page.locator('#answer-options label').first().click();
  await expect(page.locator('#runner-save-status')).toHaveText('Respuesta guardada');
  expect(writes).toEqual([['A','YES'],['B','YES']]);
});

test('la sesión caducada deja de ofrecer preguntas al alumno', async ({page}) => {
  const { assignment, refresh } = await openAssessment(page);
  assignment.liveExpiresAt = '2020-01-01T00:00:00Z';
  await refresh();
  await expect(page.locator('#assignment-empty')).toContainText('ha terminado',{timeout:8000});
});

test('la entrega desde otra pestaña retira las preguntas y confirma el envío', async ({page}) => {
  const { assignment, refresh } = await openAssessment(page);
  assignment.status = 'SUBMITTED';
  await refresh();
  await expect(page.locator('#completion-view')).toBeVisible({timeout:8000});
  await expect(page.locator('#runner-view')).toBeHidden();
});

test('pedir ayuda no depende de la respuesta de un guardado lento', async ({page}) => {
  const { writes, release } = await openAssessment(page);
  await page.locator('#answer-options label').first().click();
  await expect.poll(() => writes.length).toBe(1);
  await page.locator('#help-button').click();
  await page.locator('#confirm-help-button').click();
  try {
    await expect(page.locator('#help-view')).toBeVisible({timeout:6000});
  } finally {
    release.resolve();
  }
});
