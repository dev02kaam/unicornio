/* global apiRequest, getApiErrorMessage */
(() => {
  const button = document.getElementById('prepare-device');
  const status = document.getElementById('prep-status');
  const code = document.getElementById('pairing-code');
  let busy = false;
  function display(value) {
    code.textContent = value ? value.match(/.{4}/g).join('-') : '';
    document.getElementById('prep-instructions').hidden = Boolean(value);
    button.textContent = value ? 'Renovar código' : 'Generar código de conexión';
    status.textContent = value ? 'Introduce este código en Territorio, en la sesión del grupo. Caduca en diez minutos.' : '';
  }
  async function check() {
    if (busy) return;
    busy = true;
    try {
      const { data } = await apiRequest('/aula/conexion');
      if (data.state === 'LINKED') {
        sessionStorage.removeItem('classroom-pairing');
        location.replace('/aula.html');
        return;
      }
      if (data.state !== 'PENDING') sessionStorage.removeItem('classroom-pairing');
      display(sessionStorage.getItem('classroom-pairing'));
    } catch (error) { status.textContent = getApiErrorMessage(error); }
    finally { busy = false; button.disabled = false; }
  }
  button.onclick = async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    try {
      const { data } = await apiRequest('/aula/preparar',{ method:'POST',body:'{}' });
      if (data.linked) location.replace('/aula.html');
      else { sessionStorage.setItem('classroom-pairing',data.code); display(data.code); }
    } catch (error) { status.textContent = getApiErrorMessage(error); }
    finally { busy = false; button.disabled = false; }
  };
  check();
  setInterval(() => { if (!document.hidden && code.textContent) check(); },2200);
  window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
})();
