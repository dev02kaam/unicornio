const { test, expect } = require('@playwright/test');

async function loginPage(page, pilot) {
  await page.route('**/api/auth/session', (route) => route.fulfill({ status:401, json:{success:false} }));
  await page.route('**/api/auth/login-methods', (route) => route.fulfill({
    json:{success:true, data:{ oidcEnabled:pilot, adminTotpRequired:pilot }},
  }));
  await page.route('**/api/auth/csrf', (route) => route.fulfill({ json:{success:true,data:{csrfToken:'test-token'}} }));
  await page.route('**/api/auth/login', (route) => route.fulfill({ status:401, json:{success:false,message:'Prueba'} }));
  await page.goto('/login.html');
}

async function submit(page) {
  await page.locator('[name=email]').fill('usuario@example.test');
  await page.locator('[name=password]').fill('PruebaLocal2026');
  const sent = page.waitForRequest('**/api/auth/login');
  await page.locator('#login-submit').click();
  return (await sent).postDataJSON();
}

test('el piloto ofrece acceso del personal y conserva los ceros del código de administración', async ({page}) => {
  await loginPage(page,true);
  const staff = page.getByRole('link',{name:'Acceso del personal'});
  await expect(staff).toBeVisible();
  await expect(staff).toHaveAttribute('href','/api/auth/oidc/start');
  await page.getByLabel('Código de administración').fill('012345');
  expect((await submit(page)).mfaCode).toBe('012345');
  await expect(page.locator('[name=mfaCode]')).toHaveValue('');
  expect(await submit(page)).not.toHaveProperty('mfaCode');
});

test('la demo solo pide el correo y la contraseña', async ({page}) => {
  await loginPage(page,false);
  await expect(page.locator('a[href="/api/auth/oidc/start"]')).toBeHidden();
  await expect(page.locator('[name=mfaCode]')).toBeHidden();
  expect(await submit(page)).toEqual({ email:'usuario@example.test', password:'PruebaLocal2026' });
});
