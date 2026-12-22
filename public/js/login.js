const form = document.getElementById('login-form');
const errorBox = document.getElementById('login-error');
const submitButton = document.getElementById('login-submit');
const adminCode = form.elements.mfaCode;

function prepareActivation() {
  let token = new URLSearchParams(location.hash.slice(1)).get('activar');
  if (token === null) return;
  history.replaceState(null, '', location.pathname);
  form.before(document.getElementById('activation-template').content.cloneNode(true));
  const activation = document.getElementById('activation-form');
  const button = activation.querySelector('button');
  const password = document.getElementById('activation-password');
  const error = document.getElementById('activation-error');
  const title = document.getElementById('login-title');
  const intro = document.getElementById('login-intro');
  title.textContent = 'Activa tu cuenta';
  intro.textContent = 'Crea una contraseña para la cuenta que ha preparado tu centro.';
  form.hidden = true;
  activation.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!token || button.disabled) return;
    button.disabled = true;
    error.hidden = true;
    try {
      const {data} = await apiRequest('/invitations/activate', {
        method:'POST', body:JSON.stringify({token,password:password.value}),
      });
      token = null;
      activation.remove();
      title.textContent = 'Tu cuenta está activa';
      intro.textContent = 'Ya puedes entrar con la contraseña que acabas de crear.';
      form.elements.email.value = data.user.email;
      form.hidden = false;
      form.elements.password.focus();
    } catch (failure) {
      error.textContent = [400,410].includes(failure.status)
        ? 'Este enlace ya no sirve. Pide a tu centro una nueva invitación.'
        : 'No hemos podido activar la cuenta. Inténtalo de nuevo.';
      error.hidden = false;
    } finally {
      password.value = '';
      button.disabled = false;
    }
  });
}

prepareActivation();

apiRequest('/auth/login-methods', { companionSilent:true }).then(({ data }) => {
  document.getElementById('login-staff').hidden = !data.oidcEnabled;
  document.getElementById('login-admin').hidden = !data.adminTotpRequired;
  adminCode.disabled = !data.adminTotpRequired;
}).catch(() => {
  document.getElementById('login-methods-note').hidden = false;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitButton?.disabled) {
    return;
  }

  errorBox.hidden = true;
  errorBox.textContent = '';
  const previousLabel = submitButton?.textContent || 'Entrar';
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
    submitButton.textContent = 'Entrando…';
  }
  form.setAttribute('aria-busy', 'true');

  const formData = new FormData(form);
  const payload = {
    email: formData.get('email'),
    password: formData.get('password'),
    ...(formData.get('mfaCode') ? { mfaCode:formData.get('mfaCode') } : {}),
  };

  try {
    const response = await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const studentId = String(response.data?.user?.id || '');
    if (studentId && String(response.data?.user?.role || '').toUpperCase() === 'STUDENT') {
      try {
        sessionStorage.removeItem(`unicornio_student_instructions_seen:${studentId}`);
      } catch (_error) {
        // La secuencia sigue funcionando aunque el navegador bloquee sessionStorage.
      }
    }

    window.location.href = '/dashboard.html';
  } catch (error) {
    const wait = error.payload?.data?.retryAfterMinutes;
    errorBox.textContent = wait
      ? `${error.message} Podrás volver a intentarlo en aproximadamente ${wait} minuto(s).`
      : error.message;
    errorBox.hidden = false;
    errorBox.focus();
  } finally {
    adminCode.value = '';
    form.removeAttribute('aria-busy');
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.textContent = previousLabel;
    }
  }
});
