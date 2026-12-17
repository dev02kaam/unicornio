"""Repeat a fictional enrollment and classroom presentation on a disposable demo."""
import csv
from collections import Counter
from datetime import date
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from enrollment import upload
from territory import login, origin


def api(page, path, method="GET", body=None):
    return page.evaluate("""async ([p,m,b]) => (await apiRequest(p, {
        method:m, ...(b ? {body:JSON.stringify(b)} : {})})).data""", [path,method,body])


def credentials(page, out):
    page.get_by_role("button", name="Credenciales del alumnado").click()
    rows = page.locator("#access-rows tr")
    expect(rows).to_have_count(75)
    page.locator("#access-group").select_option(label="4.º Primaria")
    page.locator("#access-permission").select_option("ACCEPTED")
    expect(rows).to_have_count(20)
    expect(rows.first.locator("code")).to_have_text("••••••••")
    page.screenshot(path=out / "cuentas.png")
    for width in [820,390]:
        page.set_viewport_size({"width":width,"height":920})
        dialog = page.locator("#access-dialog")
        assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth")
        assert dialog.locator(".roster-scroll").evaluate("d=>d.scrollWidth<=d.clientWidth")
        page.screenshot(path=out / f"cuentas-{width}.png")
    page.set_viewport_size({"width":1360,"height":1000})
    page.locator("#access-group").select_option("")
    page.locator("#access-permission").select_option("")
    with page.expect_download() as downloaded:
        page.locator("#access-download").click()
    file = downloaded.value
    with file.path().open(encoding="utf-8-sig", newline="") as stream:
        accounts = list(csv.DictReader(stream,delimiter=";"))
    file.delete()
    assert len({a["Correo"] for a in accounts}) == len({a["Contraseña"] for a in accounts}) == 75
    rows.first.get_by_role("button",name="Mostrar").click()
    assert rows.first.locator("code").inner_text() == accounts[0]["Contraseña"]
    page.locator("#access-close").click()
    expect(rows).to_have_count(0)
    return accounts


def student_login(browser, account):
    page = browser.new_page()
    page.goto(origin+"/login.html")
    page.locator("input[name=email]").fill(account["Correo"])
    page.locator("input[name=password]").fill(account["Contraseña"])
    page.locator("#login-submit").click()
    page.wait_for_url("**/dashboard.html", timeout=15000)
    page.goto(origin+"/questionnaire.html")
    expect(page.locator("#assignment-view")).to_be_visible()
    return page


def run(browser):
    out = Path("test-results/enrollment")
    out.mkdir(parents=True, exist_ok=True)
    staff = login(browser, "profesional@unicornio.local")
    staff.goto(origin + "/altas.html")
    panel = staff.locator("#demo-panel")
    table = panel.locator("tbody tr")
    staff.get_by_role("button", name="Cargar datos de ejemplo").click()
    expect(table).to_have_count(75)
    expect(panel.locator(".roster-summary strong")).to_have_text(["75", "63", "8", "4"])
    expect(panel.get_by_role("row").filter(has_text="Adrián Alonso")).to_contain_text("Madre")
    expect(panel.get_by_role("row").filter(has_text="Adrián Alonso")).to_contain_text("Padre")
    initial = api(staff, "/enrollment/options")
    assert not initial["demo"].get("scenarioId")
    assert staff.evaluate("""async () => {
        try { await apiRequest('/enrollment/demo/confirm',{method:'POST',body:JSON.stringify({token:'0'.repeat(64)})}); }
        catch(e) { return e.status; }
    }""") == 409
    panel.locator("[data-filter=group]").select_option(label="4.º Primaria")
    panel.locator("[data-filter=status]").select_option("PENDING")
    expect(table).to_have_count(3)
    panel.get_by_role("button", name="Cancelar").click()
    expect(table).to_have_count(0)
    staff.locator("#demo-load").click()
    expect(table).to_have_count(75)
    staff.screenshot(path=out / "demo-previa.png")
    token = api(staff, "/enrollment/demo/preview")["token"]
    staff.get_by_role("button", name="Confirmar importación").click()
    expect(staff.locator("#demo-status")).to_contain_text("Importación confirmada", timeout=15000)
    staff.reload()
    expect(table).to_have_count(75)
    staff.screenshot(path=out / "demo-cargada.png")
    for width, height in [(820, 1180), (390, 844)]:
        staff.set_viewport_size({"width":width, "height":height})
        assert staff.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert panel.locator(".roster-scroll").evaluate("el=>el.scrollWidth <= el.clientWidth")
        panel.scroll_into_view_if_needed()
        staff.screenshot(path=out / f"demo-{width}.png")
    staff.set_viewport_size({"width":1360,"height":1000})
    duplicate = staff.evaluate("""async token => {
        try { await apiRequest('/enrollment/demo/confirm',{method:'POST',body:JSON.stringify({token})}); }
        catch(e) { return e.status; }
    }""", token)
    assert duplicate == 409
    scenario = api(staff, "/enrollment/options")["demo"]
    assert all("password" not in p and "passwordHash" not in p for p in scenario["students"])
    accounts = credentials(staff,out)
    staff.locator("#demo-campaigns").click()
    expect(staff.locator("#campaign-center-select")).to_be_visible(timeout=12000)
    expect(staff.locator("#campaign-center-select")).to_have_value(scenario["centerId"])
    expect(staff.locator("#campaign-group-select option")).to_have_count(3)
    staff.goto(origin + "/altas.html")
    expect(table).to_have_count(75)
    pupils = scenario["students"]
    assert Counter(p["status"] for p in pupils) == {"ACCEPTED":63, "PENDING":8, "REVOKED":4}
    other = login(browser, "profesional.norte@unicornio.local")
    assert api(other, "/enrollment/options")["demo"] is None
    assert other.request.get(origin + "/api/enrollment/demo/preview").status == 404
    assert other.evaluate("""async scenarioId => {
        try { await apiRequest('/enrollment/demo/credentials',{method:'POST',body:JSON.stringify({scenarioId})}); }
        catch(e) { return e.status; }
    }""",scenario["scenarioId"]) == 404
    admin = login(browser, "admin@unicornio.local")
    assert api(admin, "/enrollment/options")["demo"]["scenarioId"] == scenario["scenarioId"]
    definitions = api(staff, "/questionnaire-definitions")["definitions"]
    for group, age, size in [("4.º Primaria",9,20),("1.º ESO",12,21),("4.º ESO",15,22)]:
        selected = [p for p in pupils if p["group"] == group and p["status"] == "ACCEPTED"]
        version = next(v for v in definitions if v["ageMin"] <= age <= v["ageMax"])
        cid = api(staff, "/questionnaire-campaigns", "POST", {"groupId":selected[0]["groupId"],
            "title":"Ensayo de aula", "questionnaireVersionIds":[version["id"]]})["campaign"]["id"]
        plan = "/tabletas/sesiones/" + cid
        assignments = api(staff, plan)["students"]
        assert {a["studentId"] for a in assignments} == {p["id"] for p in selected}
        assert [a["number"] for a in assignments] == list(range(1, size+1))
    first = assignments[0]
    pupil = next(p for p in selected if p["id"] == first["studentId"])
    account = next(a for a in accounts if a["Correo"] == first["email"])
    assert first["name"] == account["Alumno"] and first["revision"] is None
    device = student_login(browser,account)
    expect(device.locator("#assignment-empty")).to_be_visible()
    api(staff, "/questionnaire-campaigns/" + cid + "/open", "POST", {})
    device.get_by_role("button", name="Empezar").click(timeout=15000)
    device.locator("#answer-options label").first.click()
    expect(device.locator("#runner-save-status")).to_have_text("Respuesta guardada")
    for status in ("Pendiente","Revocado"):
        blocked = student_login(browser,next(a for a in accounts if a["Grupo"]==group and a["Permiso"]==status))
        expect(blocked.locator("#assignment-empty")).to_be_visible()
        expect(blocked.locator("[data-start-participant]")).to_have_count(0)
        blocked.context.close()
    staff.goto(origin + "/territorio.html?groupId="+pupil["groupId"])
    staff.get_by_role("button",name="Reparto de tabletas").first.click()
    expect(staff.locator(".tablet-account")).to_have_count(22)
    expect(staff.locator(".tablet-account").first).to_contain_text(account["Correo"])
    expect(staff.locator("#tablet-content input")).to_have_count(0)
    staff.screenshot(path=out / "reparto-cuentas.png")
    staff.goto(origin+"/altas.html")
    panel.locator("input[type=search]").fill(pupil["student"])
    expect(table).to_have_count(1)
    table.get_by_role("button",name="Gestionar permiso de " + pupil["student"]).click()
    expect(staff.locator("#permission-student")).to_have_value(pupil["id"])
    staff.locator("#permission-state").select_option("REVOKED")
    staff.locator("#permission-date").fill(date.today().isoformat())
    staff.locator("#evidence").fill("Retirada de demostración")
    staff.get_by_role("button",name="Guardar cambio de permiso").click()
    expect(panel.locator(".roster-summary strong")).to_have_text(["75","62","8","5"])
    expect(device.locator("#assignment-empty")).to_be_visible(timeout=12000)
    assert not api(staff,plan)["history"]
    assert len(api(staff, plan)["students"]) == 21
    api(device,"/auth/change-password","POST",{"currentPassword":account["Contraseña"],"newPassword":"Prueba-cambio-2026"})
    after_edit = api(staff,"/enrollment/demo/credentials","POST",{"scenarioId":scenario["scenarioId"]})
    assert next(a for a in after_edit if a["email"] == account["Correo"])["password"] is None
    staff.locator("#demo-reset").click()
    staff.locator("#demo-keep").click()
    expect(table).to_have_count(75)
    staff.locator("#demo-reset").click()
    staff.locator("#demo-remove").click()
    expect(staff.locator("#demo-status")).to_contain_text("restablecida")
    assert api(staff, "/enrollment/options")["groups"] == initial["groups"]
    assert staff.request.get(origin + "/api" + plan).status in (403,404)
    staff.locator("#demo-load").click()
    staff.locator("#demo-confirm").click()
    expect(staff.locator("#demo-status")).to_contain_text("Importación confirmada", timeout=15000)
    expect(panel.locator(".roster-summary strong")).to_have_text(["75","63","8","4"])
    new_id = api(staff, "/enrollment/options")["demo"]["scenarioId"]
    assert new_id != scenario["scenarioId"]
    fresh = api(staff,"/enrollment/demo/credentials","POST",{"scenarioId":new_id})
    assert not {p["password"] for p in fresh}.intersection(a["Contraseña"] for a in accounts)
    assert staff.evaluate("""async scenarioId => {
        try { await apiRequest('/enrollment/demo/reset',{method:'POST',body:JSON.stringify({scenarioId})}); }
        catch(e) { return e.status; }
    }""",scenario["scenarioId"]) == 409
    # A subsequent manual enrollment must block removal of a mixed group.
    mixed_group = api(staff, "/enrollment/options")["demo"]["students"][0]["groupId"]
    staff.locator("#scope").select_option(mixed_group)
    upload(staff,initial["columns"],[["outside-sample","Ficha ajena","2013-01-01"]])
    staff.locator("#confirm").click()
    expect(staff.locator("#batch-status")).to_have_text("Cambios guardados.")
    staff.locator("#demo-reset").click()
    staff.locator("#demo-remove").click()
    expect(staff.locator("#demo-status")).to_contain_text("Se ha conservado todo")
    group = staff.locator("#scope").input_value()
    assert len(api(staff, "/enrollment/groups/" + group)) == 26
    assert len(api(staff,"/enrollment/demo/credentials","POST",{"scenarioId":new_id})) == 75
    print("75 cuentas, permisos, reparto sin vincular tabletas, retirada, restablecimiento y recarga verificados.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        with pw.chromium.launch(channel="chrome", headless=True) as browser:
            run(browser)
