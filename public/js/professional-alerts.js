/* global apiRequest */
(() => {
  const card = document.createElement('aside');
  card.id = 'professional-alert';
  card.setAttribute('aria-label', 'Aviso profesional');
  card.hidden = true;
  if (typeof card.showPopover === 'function') card.setAttribute('popover', 'manual');
  card.innerHTML = `
    <strong class="professional-alert-title" role="status"></strong>
    <p class="professional-alert-message"></p>
    <div class="professional-alert-actions">
      <a class="button secondary">Abrir alerta</a>
      <button class="button primary" type="button">Confirmar recepción</button>
    </div>
    <p class="professional-alert-error" role="status" hidden></p>`;
  document.body.append(card);
  const title = card.querySelector('strong');
  const message = card.querySelector('.professional-alert-message');
  const errorMessage = card.querySelector('.professional-alert-error');
  const link = card.querySelector('a');
  const confirm = card.querySelector('button');
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('unicornio-alert-updates') : null;
  let pending = null;
  let revision = 0;
  let reading = false;
  let refreshAgain = false;
  let confirming = false;

  function hide() {
    pending = null;
    if (!card.hidden) card.hidePopover?.();
    card.hidden = true;
    link.removeAttribute('href');
    errorMessage.hidden = true;
  }

  async function refresh() {
    if (!navigator.onLine || document.hidden || confirming) return;
    if (reading) {
      refreshAgain = true;
      return;
    }
    const request = revision;
    reading = true;
    try {
      const { data } = await apiRequest('/me/pending-alerts', { companionSilent: true });
      if (request !== revision) return;
      const alert = data.pending;
      if (!alert) return hide();
      if (pending?.id === alert.id && pending.receipt === alert.receipt && pending.total === alert.total) return;
      pending = alert;
      title.textContent = alert.type === 'MANUAL_HELP' ? 'Un alumno ha pedido ayuda' : 'Alerta de evaluación';
      message.textContent = alert.total > 1 ? `Tienes ${alert.total} avisos pendientes de confirmar.` : 'Pendiente de tu confirmación.';
      link.href = '/questionnaires.html?' + new URLSearchParams({campaignId: alert.campaignId, alertId: alert.id});
      errorMessage.hidden = true;
      if (card.hidden) {
        card.hidden = false;
        card.showPopover?.();
      }
    } catch (error) {
      if (request === revision && ([401,403,404,503].includes(error.status) || !navigator.onLine)) hide();
    } finally {
      reading = false;
      if (refreshAgain) {
        refreshAgain = false;
        refresh();
      }
    }
  }

  confirm.addEventListener('click', async () => {
    if (!pending || confirming) return;
    const {id, receipt} = pending;
    confirming = true;
    confirm.disabled = true;
    ++revision;
    try {
      await apiRequest(`/questionnaire-alerts/${encodeURIComponent(id)}/acknowledge`, {
        method: 'POST', body: JSON.stringify({receipt}), companionSilent: true,
      });
      hide();
      window.dispatchEvent(new Event('unicornio:alert-updated'));
    } catch (error) {
      if ([401,403,404].includes(error.status)) hide();
      else {
        errorMessage.textContent = 'No se ha podido confirmar la recepción. Vuelve a intentarlo.';
        errorMessage.hidden = false;
      }
    } finally {
      confirm.disabled = false;
      confirming = false;
      refresh();
    }
  });
  window.addEventListener('unicornio:alert-updated', () => {
    ++revision;
    channel?.postMessage('refresh');
    refresh();
  });
  channel?.addEventListener('message', () => { ++revision; refresh(); });
  window.addEventListener('online', refresh);
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', refresh);
  for (const event of ['offline', 'pagehide']) window.addEventListener(event, () => { ++revision; hide(); });
  setInterval(refresh, 4000);
  refresh();
})();
