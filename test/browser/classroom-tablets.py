"""Use two independent devices against a freshly seeded disposable demo on port 3197."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from territory import login, origin


def api(page, path, method="GET", body=None):
    return page.evaluate("""async ([p,m,b]) => (await apiRequest(p, {
      method:m, ...(b ? {body:JSON.stringify(b)} : {})})).data""", [path, method, body])


def prepare(browser, interrupt=False):
    page = browser.new_page(viewport={"width": 900, "height": 900})
    if interrupt:
        page.route("**/api/aula/conexion", lambda route: route.abort("connectionreset"), times=1)
    page.goto(origin + "/preparar-tableta.html")
    icon = page.locator('link[rel="icon"]').get_attribute("href")
    assert icon and page.request.get(origin + icon).ok
    page.get_by_role("button", name="Generar código de conexión").click()
    code = page.locator("#pairing-code")
    expect(code).not_to_be_empty()
    return page, code.inner_text()


def check_compact_layout(page):
    expect(page.locator("#runner-view")).to_be_visible()
    for width, height in [(740, 520), (520, 740)]:
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("document.fonts.ready")
        page.evaluate("window.scrollTo({top: 0, behavior: 'instant'})")
        expect(page.locator("#question-index")).to_be_hidden()
        expect(page.locator("#help-button")).to_be_in_viewport(ratio=1)
        assert page.evaluate("""() => {
            const dock = document.querySelector('#runner-help-dock').getBoundingClientRect();
            const controls = document.querySelectorAll('#question-text,.answer-choice,#next-question-button');
            return document.documentElement.scrollWidth <= innerWidth && [...controls].every(el => {
                const r = el.getBoundingClientRect();
                return r.top >= 0 && r.bottom <= dock.top && (el.id === 'question-text' || r.height >= 44);
            });
        }"""), (width, height)


def check_reconnection(page):
    page.context.set_offline(True)
    labels = page.locator("#answer-options label")
    status = page.locator("#runner-save-status")
    labels.nth(1).click()
    expect(status).to_have_text("Pendiente de guardar")
    labels.first.click()
    expect(status).to_have_text("Pendiente de guardar")
    expect(page.locator("#classroom-connection")).to_be_visible()
    page.locator("#next-question-button").click()
    expect(page.locator("#runner-question-count")).to_contain_text("Pregunta 1 de")
    output = Path("test-results/territory")
    output.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=output / "04-sin-conexion.png")
    with page.expect_response(lambda r: r.url.endswith("/answers") and r.request.method == "PUT" and r.ok,
                              timeout=12000):
        page.context.set_offline(False)
    expect(status).to_have_text("Respuesta guardada")
    expect(page.locator("#classroom-connection")).to_be_hidden()
    page.locator("#finish-questionnaire-button").click()
    page.context.set_offline(True)
    page.locator("#confirm-finish-button").click()
    expect(page.locator("#finish-dialog-status")).to_contain_text("No hemos podido confirmar el envío")
    page.context.set_offline(False)
    expect(page.locator("#classroom-connection")).to_be_hidden(timeout=12000)
    expect(page.locator("#finish-dialog")).to_be_visible()
    page.get_by_role("button", name="Seguir respondiendo").click()


def run(browser):
    staff = login(browser, "profesional@unicornio.local")
    catalog = api(staff, "/questionnaire-definitions")["definitions"]
    definition = next(v for v in catalog if v["familyKey"] == "depressive-mood" and v["ageMin"] <= 13 <= v["ageMax"])
    campaign = api(staff, "/questionnaire-campaigns", "POST", {"groupId": "group-1",
        "questionnaireVersionIds": [definition["id"]], "title": "Sesión de aula"})["campaign"]["id"]
    path = "/questionnaire-campaigns/" + campaign
    pupil = next(p for p in api(staff, path + "/monitor")["participants"] if p["student"]["id"] == "3")
    record = next(s for s in api(staff, "/enrollment/groups/group-1") if s["id"] == pupil["student"]["id"])
    api(staff, "/enrollment/permission", "PUT", {"groupId":"group-1","studentId":record["id"],"revision":record["revision"],
        "status":"ACCEPTED","date":"2025-01-15","evidence":"Permiso de aula de prueba"})
    staff.get_by_role("button", name="Asignar tabletas").click()
    staff.locator("#tablet-session").select_option(campaign)
    row = staff.locator(".tablet-row").filter(has_text="ID 3")
    expect(row.get_by_label("Número de tableta")).to_have_value("1")
    first, first_code = prepare(browser, interrupt=True)
    second, second_code = prepare(browser)
    row.get_by_label("Número de tableta").fill("4")
    row.get_by_label("Código de conexión").fill(first_code)
    row.get_by_role("button", name="Asignar", exact=True).click()
    expect(first).to_have_url(origin + "/aula.html", timeout=12000)
    expect(first.locator("#student-gate-message")).to_contain_text("abrirá")
    api(staff,path + "/open","POST",{})
    start = first.get_by_role("button", name="Empezar evaluación")
    expect(start).to_be_visible(timeout=12000)
    assert first.request.get(origin + "/api/auth/me").status == 401
    assert "tableta" not in first.locator("body").inner_text().lower()
    start.click()
    check_compact_layout(first)
    option = first.locator("#answer-options input").first
    value = option.input_value()
    check_reconnection(first)
    row.get_by_label("Número de tableta").fill("9")
    row.get_by_label("Código del nuevo dispositivo").fill(second_code)
    row.get_by_role("button", name="Guardar cambio").click()
    expect(second).to_have_url(origin + "/aula.html", timeout=12000)
    expect(first).to_have_url(origin + "/aula.html?finalizada", timeout=12000)
    second.get_by_role("button", name="Continuar evaluación").click()
    expect(second.locator("#runner-question-count")).to_contain_text("2")
    second.locator("#toggle-question-index").click()
    expect(second.locator("#toggle-question-index")).to_have_attribute("aria-expanded", "true")
    second.locator("#question-index button").first.click()
    expect(second.locator("#question-index")).to_be_hidden()
    expect(second.locator('#answer-options input:checked')).to_have_value(value)
    assert first.request.get(origin + "/api/aula/estado").status == 403
    assert "tableta" not in second.locator("body").inner_text().lower()
    expect(staff.locator("#tablet-session option:checked")).to_contain_text("Abierta")
    output = Path("test-results/territory")
    output.mkdir(parents=True, exist_ok=True)
    staff.screenshot(path=output / "03-asignacion-de-tabletas.png")
    staff.goto(origin + "/banco-de-preguntas.html")
    staff.context.set_offline(True)
    second.set_viewport_size({"width": 740, "height": 520})
    help_button = second.get_by_role("button", name="Pedir ayuda", exact=True)
    for position in ["0","document.body.scrollHeight"]:
        second.evaluate("window.scrollTo(0," + position + ")")
        expect(help_button).to_be_in_viewport()
    alert_images = Path("test-results/alertas")
    alert_images.mkdir(parents=True, exist_ok=True)
    second.locator("#question-text").evaluate("el => el.scrollIntoView({block:'start',behavior:'instant'})")
    second.screenshot(path=alert_images / "01-ayuda-tableta.png")
    second.context.set_offline(True)
    help_button.click()
    second.locator("#confirm-help-button").click()
    expect(second.locator("#help-delivery-warning")).to_contain_text("No hemos podido confirmar el envío")
    expect(second.locator("#help-receipt")).to_be_empty()
    second.context.set_offline(False)
    second.locator("#retry-help-button").click()
    expect(second.locator("#help-receipt")).to_contain_text("Pendiente de confirmación")
    second.reload()
    expect(second.locator("#help-receipt")).to_contain_text("Pendiente de confirmación")
    expect(staff.locator("#professional-alert")).not_to_be_visible()
    staff.context.set_offline(False)
    card = staff.locator("#professional-alert")
    expect(card).to_contain_text("Un alumno ha pedido ayuda", timeout=12000)
    expect(card).not_to_contain_text("Alumno Unicornio")
    staff.reload()
    expect(card).to_be_visible(timeout=12000)
    assert card.count() == 1
    expect(card.get_by_role("button", name="Confirmar recepción")).to_have_css("background-color","rgb(73, 53, 154)")
    staff.screenshot(path=alert_images / "02-aviso-profesional.png")
    card.get_by_role("link", name="Abrir alerta").click()
    expect(staff.locator("#result-dialog-title")).to_have_text("Alumno Unicornio")
    expect(staff.locator("#result-content .result-answer")).to_have_count(1)
    alert_id = staff.locator("#result-dialog").get_attribute("data-alert")
    staff.goto(origin + "/territorio.html")
    expect(card).to_be_visible(timeout=12000)
    acknowledgements = []

    def lose_first_ack(route):
        acknowledgements.append(route.request.post_data_json)
        if len(acknowledgements) == 1:
            # The server recorded the receipt, but the response never reached the browser.
            assert route.fetch().ok
            route.abort("connectionreset")
        else:
            route.continue_()

    staff.route("**/questionnaire-alerts/*/acknowledge", lose_first_ack)
    card.get_by_role("button", name="Confirmar recepción").click()
    expect(card).not_to_be_visible(timeout=12000)
    assert len(acknowledgements) == 2 and acknowledgements[0] == acknowledgements[1]
    assert acknowledgements[0]["receipt"]
    expect(second.locator("#help-receipt")).to_contain_text("ha confirmado", timeout=12000)
    staff.reload()
    assert api(staff,"/me/pending-alerts")["pending"] is None
    api(staff,"/questionnaire-alerts/" + alert_id + "/resolve","POST",{"note":"Atención de prueba finalizada."})
    assert staff.request.get(origin + "/api/questionnaire-alerts/" + alert_id + "/detail").status == 404
    api(staff,path + "/close","POST",{})
    expect(second).to_have_url(origin + "/aula.html?finalizada", timeout=12000)
    history = api(staff,"/tabletas/sesiones/" + campaign)
    assert not history["editable"] and [a["number"] for a in history["history"]] == [9,4]
    assert all(a["endedAt"] for a in history["history"])
    print("Pairing, waiting room, session-only access, device replacement, saved answer, offline retry and recovery, audited review, receipt and history passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        with pw.chromium.launch(channel="chrome", headless=True) as browser:
            run(browser)
