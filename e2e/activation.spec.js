const { test, expect } = require('@playwright/test');

test('administración genera un enlace y la persona invitada crea su contraseña', async ({page}) => {
  const admin = {id:'admin',role:'ADMIN',name:'Administración'};
  const pupil = {id:'student',role:'STUDENT',name:'Alumno importado',isActive:true,canActivate:true,
    email:'student@alumnado.invalid',schoolId:'school',groupId:'class',birthDate:'2013-04-04'};
  const token = 'a'.repeat(43);
  const sent = {};
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (data) => route.fulfill({ json:{success:true,data} });
    if (path.endsWith('/csrf')) return reply({csrfToken:'test'});
    if (path.endsWith('/users')) return reply({users:[pupil],allowRoleChanges:false,allowGroupAssignment:true});
    if (path.endsWith('/centers')) return reply({centers:[{id:'school',name:'Centro'}]});
    if (path.endsWith('/groups')) return reply({groups:[{id:'class',name:'Grupo',centerId:'school'}]});
    if (path.endsWith('/invitations')) {
      sent.issue = route.request().postDataJSON();
      return reply({token});
    }
    if (path.endsWith('/invitations/activate')) {
      sent.activation = route.request().postDataJSON();
      return reply({user:{...pupil,email:sent.issue.email}});
    }
    return reply({user:admin});
  });
  await page.goto('/users.html');
  await page.getByRole('button',{name:'Editar',exact:true}).click();
  await expect(page.locator('#user-role')).toBeDisabled();
  await expect(page.locator('#user-group')).toHaveValue('class');
  await expect(page.locator('#user-group')).toBeDisabled();
  await page.locator('#user-form-modal button[data-close-modal]').click();
  await page.getByRole('button',{name:'Invitar',exact:true}).click();
  await page.getByLabel('Correo de acceso').fill('prueba@example.test');
  await page.getByRole('button',{name:'Generar enlace'}).click();
  const link = page.getByLabel('Enlace de activación');
  await expect(link).toBeVisible();
  expect(sent.issue).toMatchObject({role:'STUDENT',studentUserId:'student',centerId:'school',groupId:'class',email:'prueba@example.test'});
  const url = await link.inputValue();
  expect(new URL(url).hash).toBe('#activar='+token);
  await page.goto(url);
  const activate = page.getByRole('button',{name:'Activar mi cuenta'});
  await expect(activate).toBeVisible();
  expect(page.url()).not.toContain(token);
  await page.locator('#activation-password').fill('ClaveFicticia2026');
  await activate.click();
  await expect(page.locator('#login-form [name=email]')).toHaveValue('prueba@example.test');
  expect(sent.activation).toEqual({token,password:'ClaveFicticia2026'});
});
