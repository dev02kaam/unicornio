/* global apiRequest, getApiErrorMessage, readLiveStatus, isConnectionError */
(() => {
  const button = document.getElementById('prepare-device');
  const status = document.getElementById('prep-status');
  const code = document.getElementById('pairing-code');
  let busy = false;
  let reconnecting = false;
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
      const { data } = await readLiveStatus('/aula/conexion');
      reconnecting = false;
      if (data.state === 'LINKED') {
        sessionStorage.removeItem('classroom-pairing');
        location.replace('/aula.html');
        return;
      }
      if (data.state !== 'PENDING') sessionStorage.removeItem('classroom-pairing');
      display(sessionStorage.getItem('classroom-pairing'));
    } catch (error) {
      reconnecting = isConnectionError(error);
      status.textContent = reconnecting
        ? 'No hay conexión con el aula. Volveremos a comprobarla.'
        : getApiErrorMessage(error);
    } finally { busy = false; button.disabled = false; }
  }
  button.onclick = async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    try {
      const { data } = await apiRequest('/aula/preparar',{ method:'POST',body:'{}' });
      if (data.linked) location.replace('/aula.html');
      else { sessionStorage.setItem('classroom-pairing',data.code); display(data.code); }
    } catch (error) {
      status.textContent = isConnectionError(error)
        ? 'No se pudo obtener el código. Comprueba la conexión e inténtalo de nuevo.'
        : getApiErrorMessage(error);
    }
    finally { busy = false; button.disabled = false; }
  };
  check();
  window.addEventListener('online', check);
  setInterval(() => { if (!document.hidden && (code.textContent || reconnecting)) check(); },2200);
  window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
})();
