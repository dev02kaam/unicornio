"""Verify family links and child selection against the disposable demo on port 3197."""
from playwright.sync_api import expect, sync_playwright
from uuid import uuid4
from territory import login, origin


def run(browser):
    admin = login(browser, "admin@unicornio.local")
    family = login(browser, "familia@unicornio.local")
    admin.goto(origin + "/users.html")
    admin.locator('[data-open-modal="user-form-modal"]').click()
    form = admin.locator("#user-form")
    email = "familia-" + uuid4().hex + "@example.test"
    form.get_by_label("Nombre").fill("Familia de dos alumnos")
    form.get_by_label("Email").fill(email)
    form.locator('[name="password"]').fill("Demo1234!")
    form.get_by_role("button", name="Rol", exact=True).click()
    form.get_by_role("option", name="Familia", exact=True).click()
    for student in ["3", "12"]:
        form.locator(f'input[name="linkedStudentIds"][value="{student}"]').check()
    form.get_by_role("button", name="Crear usuario").click()
    expect(admin.locator("#user-form-modal")).to_be_hidden()
    new_family = login(browser, email)
    data = new_family.request.get(origin + "/api/auth/me").json()["data"]
    assert {c["linkedStudent"]["id"] for c in data["user"]["context"]["children"]} == {"3","12"}
    edit = admin.locator('[data-edit-user="5"]')
    edit.click()
    first = admin.locator('#user-student input[value="3"]')
    sibling = admin.locator('#user-student input[value="12"]')
    first.check()
    sibling.check()
    admin.get_by_role("button", name="Guardar cambios").click()
    expect(admin.locator("#user-form-modal")).to_be_hidden()

    family.goto(origin + "/dashboard.html")
    sibling_link = family.locator('a[href="/child.html?alumno=12"]')
    expect(sibling_link).to_be_visible()
    expect(family.locator('a[href="/child.html?alumno=3"]')).to_be_visible()
    sibling_link.click()
    expect(family.locator("#family-child")).to_have_value("12")
    expect(family.locator("#child-id")).to_have_text("12")
    family.get_by_role("link", name="Gestionar consentimientos").click()
    expect(family.locator("#consent-child")).to_have_value("12")
    expect(family.locator(".consent-card")).to_have_count(0)
    family.locator("#consent-child").select_option("3")
    expect(family.locator(".consent-card").first).to_be_visible()

    edit.click()
    expect(sibling).to_be_checked()
    first.uncheck()
    admin.get_by_role("button", name="Guardar cambios").click()
    expect(admin.locator("#user-form-modal")).to_be_hidden()
    family.goto(origin + "/child.html?alumno=3")
    expect(family.locator("#child-status-banner")).to_contain_text("ya no está disponible")
    family.locator("#family-child").select_option("12")
    expect(family.locator("#child-id")).to_have_text("12")
    family.goto(origin + "/dashboard.html")
    expect(family.locator('a[href="/child.html?alumno=12"]')).to_be_visible()
    expect(family.locator('a[href="/child.html?alumno=3"]')).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", headless=True) as chrome:
            run(chrome)
    print("Vínculos de dos hijos, fichas, consentimientos y retirada individual verificados.")
