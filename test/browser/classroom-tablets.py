"""Use two independent devices against a freshly seeded disposable demo on port 3197."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from territory import login, origin


def api(page, path, method="GET", body=None):
    return page.evaluate("""async ([p,m,b]) => (await apiRequest(p, {
      method:m, ...(b ? {body:JSON.stringify(b)} : {})})).data""", [path, method, body])


def prepare(browser):
    page = browser.new_page(viewport={"width": 900, "height": 900})
    page.goto(origin + "/preparar-tableta.html")
    page.get_by_role("button", name="Generar código de conexión").click()
    code = page.locator("#pairing-code")
    expect(code).not_to_be_empty()
    return page, code.inner_text()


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
    first, first_code = prepare(browser)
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
    option = first.locator("#answer-options input").first
    value = option.input_value()
    with first.expect_response(lambda r: "/answers" in r.url and r.request.method == "PUT" and r.ok):
        first.locator("#answer-options label").first.click()
    row.get_by_label("Número de tableta").fill("9")
    row.get_by_label("Código del nuevo dispositivo").fill(second_code)
    row.get_by_role("button", name="Guardar cambio").click()
    expect(second).to_have_url(origin + "/aula.html", timeout=12000)
    expect(first).to_have_url(origin + "/aula.html?finalizada", timeout=12000)
    second.get_by_role("button", name="Continuar evaluación").click()
    expect(second.locator("#runner-question-count")).to_contain_text("2")
    second.locator("#question-index button").first.click()
    expect(second.locator('#answer-options input:checked')).to_have_value(value)
    assert first.request.get(origin + "/api/aula/estado").status == 403
    assert "tableta" not in second.locator("body").inner_text().lower()
    expect(staff.locator("#tablet-session option:checked")).to_contain_text("Abierta")
    output = Path("test-results/territory")
    output.mkdir(parents=True, exist_ok=True)
    staff.screenshot(path=output / "03-asignacion-de-tabletas.png")
    second.locator("#help-button").click()
    second.locator("#confirm-help-button").click()
    expect(second.locator("#help-view")).to_be_visible()
    api(staff,path + "/close","POST",{})
    expect(second).to_have_url(origin + "/aula.html?finalizada", timeout=12000)
    history = api(staff,"/tabletas/sesiones/" + campaign)
    assert not history["editable"] and [a["number"] for a in history["history"]] == [9,4]
    assert all(a["endedAt"] for a in history["history"])
    print("Pairing, waiting room, session-only access, device replacement, saved answer, help and history passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        with pw.chromium.launch(channel="chrome", headless=True) as browser:
            run(browser)
