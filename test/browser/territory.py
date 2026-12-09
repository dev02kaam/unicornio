"""Verify transfers in a freshly seeded disposable demo, with the server running on its test port."""
import os
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


origin = os.environ.get("TERRITORY_TEST_ORIGIN", "http://localhost:3197")
assert origin == "http://localhost:3197"


def login(browser, email):
    page = browser.new_page(viewport={"width": 1360, "height": 1000})
    csrf = page.request.get(origin + "/api/auth/csrf").json()["data"]["csrfToken"]
    response = page.request.post(origin + "/api/auth/login", data={"email": email, "password": "Demo1234!"},
                                 headers={"Origin": origin, "X-CSRF-Token": csrf})
    assert response.ok
    page.goto(origin + "/territorio.html")
    return page


def check_tree_actions(page):
    tree = page.locator("#tree")
    expand = page.get_by_role("button", name="Desplegar todo")
    collapse = page.get_by_role("button", name="Contraer todo")
    expect(expand).to_be_visible()
    if collapse.is_enabled():
        collapse.click()
    expect(collapse).to_be_disabled()
    tree.locator("summary").first.click()
    expect(collapse).to_be_enabled()
    expect(expand).to_be_enabled()
    expand.focus()
    page.keyboard.press("Enter")
    expect(tree.locator("details:not([open])")).to_have_count(0)
    expect(expand).to_be_disabled()
    expect(tree.get_by_role("table", name="Alumnado y permisos").first).to_be_visible()
    tree.locator("summary").first.click()
    expect(expand).to_be_enabled()
    expect(collapse).to_be_enabled()
    collapse.focus()
    page.keyboard.press("Space")
    expect(tree.locator("details[open]")).to_have_count(0)
    expect(tree.get_by_role("table")).to_have_count(0)
    expect(collapse).to_be_disabled()


def run(browser):
    output = Path("test-results/territory")
    output.mkdir(parents=True, exist_ok=True)
    page = login(browser, "admin@unicornio.local")
    tree = page.locator("#tree")
    navigation = page.get_by_role("navigation", name="Navegación principal")
    expect(navigation.get_by_role("link", name="Territorio")).to_have_count(1)
    expect(navigation.locator(".app-icon--territory")).to_have_count(1)
    expect(navigation.get_by_role("link", name="Mi centro")).to_have_count(0)
    expect(navigation.get_by_role("link", name="Grupos", exact=True)).to_have_count(0)
    check_tree_actions(page)
    for email in ["profesor@unicornio.local", "profesional@unicornio.local"]:
        staff = login(browser, email)
        roster = staff.get_by_role("table", name="Alumnado y permisos")
        expect(roster.get_by_role("rowheader", name="3", exact=True)).to_be_visible()
        expect(roster.get_by_text("Pendiente", exact=True)).to_be_visible()
        expect(roster.get_by_role("link")).to_have_count(0)
        expect(staff.locator("#tree")).to_contain_text("Primaria")
        expect(staff.locator("#tree")).to_contain_text("2025-2026")
        expect(staff.locator("#tree")).not_to_contain_text("Alumno Unicornio")
        expect(staff.locator("#tree")).not_to_contain_text("2º B")
        assert staff.request.get(origin + "/api/territory/groups/group-2/students").status == 404
        staff.goto(origin + "/centers.html")
        expect(staff).to_have_url(origin + "/territorio.html")
        staff.close()
    for label in ["PaísEspaña", "Comunidad o regiónComunidad de Madrid", "ProvinciaMadrid", "MunicipioMadrid",
                  "CentroColegio Unicornio Centro"]:
        tree.locator("summary").filter(has_text=label).first.click()
    tree.locator("summary").filter(has_text="Grupo").first.click()
    link = tree.locator('a[href*="alumno=3"]').first
    expect(link).to_be_visible()
    page.screenshot(path=output / "01-territorio.png")
    link.click()
    expect(page.locator("#placement")).to_be_visible()
    expect(page.get_by_role("group", name="Controles del árbol de territorio")).to_have_count(0)
    expect(page.get_by_role("heading", level=1)).to_have_text("Alumno · ID 3")
    initial = page.locator("#current-placement").inner_text()
    page.locator("#destination-group").select_option("group-2")
    page.get_by_role("button", name="Registrar traslado").click()
    expect(page.locator("#territory-status")).to_have_text("Traslado registrado.")
    expect(page.locator("#current-placement")).not_to_have_text(initial)
    changed = page.locator("#current-placement").inner_text()
    page.locator("#destination-center").select_option("center-2")
    page.locator("#destination-group").select_option("group-3")
    page.locator("#effective-date").fill((date.today() + timedelta(days=30)).isoformat())
    page.get_by_role("button", name="Registrar traslado").click()
    expect(page.locator("#history li")).to_have_count(2)
    expect(page.locator("#history li").first).to_contain_text("Programado")
    expect(page.locator("#current-placement")).to_have_text(changed)
    page.screenshot(path=output / "02-traslados.png")
    page.reload()
    expect(page.locator("#current-placement")).to_have_text(changed)
    expect(page.locator("#history li")).to_have_count(2)
    school = login(browser, "schoolnorte@unicornio.local")
    school.goto(origin + "/territorio.html?alumno=3")
    expect(school.locator("#placement")).to_be_hidden()
    expect(school.locator("#territory-status")).to_contain_text("ámbito")
    pro = login(browser, "profesional@unicornio.local")
    expect(pro.locator("#tree")).to_contain_text("Colegio Unicornio Centro")
    expect(pro.locator("#tree")).not_to_contain_text("IES Unicornio Norte")
    pro.goto(origin + "/seguimiento-trimestral.html")
    expect(pro.locator("#report-scope option").filter(has_text="País · España")).to_have_count(1)
    print("Tree, group change, future transfer, history and scoped reports passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", headless=True) as chromium:
            run(chromium)
