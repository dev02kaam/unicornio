const { test, expect } = require('@playwright/test');

test('Inicio muestra cada permiso y las solicitudes pendientes sin esperar a los demás hijos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let pending = true;
  const redundantReads = [];
  page.on('request', (req) => {
    if (new URL(page.url()).pathname === '/dashboard.html' && ['/api/auth/me', '/api/consents'].includes(new URL(req.url()).pathname)) {
      redundantReads.push(req.url());
    }
  });
  await page.route('**/api/auth/session', async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const json = await response.json();
    if (!pending) json.data.user.context.children[0].requestSummary.pending = 0;
    json.data.user.context.children.push({ linkedStudent: { id: '12', name: 'Segunda alumna' } });
    await route.fulfill({ response, json });
  });
  const slow = Promise.withResolvers();
  await page.route('**/api/enrollment/family/evaluation-permissions', (route) => route.fulfill({ status:503, json:{} }));
  await page.route('**/students/12/evaluation-permission', async (route) => {
    await slow.promise;
    await route.fulfill({ status: 503, json: {} });
  });
  await page.route('**/students/3/evaluation-permission', (route) => route.fulfill({
    json: { data: { status: 'ACCEPTED', centerName: 'Colegio de prueba', date: '2025-01-15' } },
  }));
  await page.goto('/login.html');
  await page.getByLabel(/correo|email/i).fill('familia@unicornio.local');
  await page.getByLabel(/contrase/i).fill('Demo1234!');
  await page.getByRole('button', { name: /entrar/i }).click();
  const first = page.locator('#family-permission-list a[href="/child.html?alumno=3"]');
  const second = page.locator('#family-permission-list a[href="/child.html?alumno=12"]');
  try {
    await expect(first).toBeVisible();
    await expect(first).toContainText('Autorizado');
    await expect(first).toContainText('Colegio de prueba');
    await expect(second).toContainText('Consultando');
    await expect(page.locator('#family-requests')).toContainText('una solicitud pendiente');
  } finally {
    slow.resolve();
  }
  await expect(second).toContainText('Consulta no disponible');
  await expect(first).toContainText('Autorizado');
  await page.getByRole('link', { name: 'Revisar solicitudes' }).click();
  await expect(page.locator('[data-accept-consent]').first()).toBeVisible();
  await expect(page.locator('[data-reject-consent]').first()).toBeVisible();

  pending = false;
  await page.route('**/api/enrollment/family/evaluation-permissions', (route) => route.fulfill({
    json: { data: [{ studentId:'3', status: 'REVOKED', centerName: 'Colegio de prueba', date: '2025-02-01' }] },
  }));
  await page.goto('/dashboard.html');
  await expect(first).toContainText('Revocado');
  await expect(second).toHaveCount(0);
  await expect(page.locator('#family-requests')).toBeHidden();
  await expect(page.locator('#family-permissions-empty')).toBeHidden();

  await page.route('**/api/enrollment/family/evaluation-permissions', (route) => route.fulfill({ json: { data:[] } }));
  await page.reload();
  await expect(page.locator('#family-permissions-empty')).toBeVisible();
  await expect(page.locator('#family-permission-list')).toBeHidden();
  expect(redundantReads).toEqual([]);
});
