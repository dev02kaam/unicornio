"""Verify family links and child selection against the disposable demo on port 3197."""
from playwright.sync_api import expect, sync_playwright
from uuid import uuid4
from territory import login, origin


def record_permission(page, group_id, student_id, status, date):
    roster = page.request.get(origin + "/api/enrollment/groups/" + group_id).json()["data"]
    row = next(student for student in roster if student["id"] == student_id)
    page.evaluate("""async input => apiRequest('/enrollment/permission', {
      method:'PUT', body:JSON.stringify(input)
    })""", {"groupId":group_id, "studentId":student_id, "status":status, "date":date,
            "evidence":"Referencia interna " + status, "revision":row["revision"]})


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
    form.locator('select[data-student-id="3"]').select_option("Padre")
    form.locator('select[data-student-id="12"]').select_option("Tutor/a legal")
    form.get_by_role("button", name="Crear usuario").click()
    expect(admin.locator("#user-form-modal")).to_be_hidden()
    new_family = login(browser, email)
    data = new_family.request.get(origin + "/api/auth/me").json()["data"]
    assert {c["linkedStudent"]["id"] for c in data["user"]["context"]["children"]} == {"3","12"}
    assert {c["linkedStudent"]["id"]: c["relationship"] for c in data["user"]["context"]["children"]} == {"3":"Padre","12":"Tutor/a legal"}
    admin.locator('[data-student-family="3"]').click()
    panel = admin.locator("#student-family-modal")
    expect(panel.locator("#student-family-list")).to_contain_text("Familia de dos alumnos · Padre")
    panel.locator("#guardian-account").select_option("5")
    panel.locator("#guardian-relationship").select_option("Madre")
    panel.get_by_role("button", name="Guardar vínculo").click()
    expect(panel.locator("#guardian-status")).to_have_text("Vínculo guardado.")
    expect(panel.locator("#student-family-list")).to_contain_text("Familia Unicornio · Madre")
    panel.get_by_role("button", name="Crear cuenta familiar").click()
    expect(form.locator('input[name="linkedStudentIds"][value="3"]')).to_be_checked()
    form.get_by_label("Nombre").fill("Segunda madre")
    form.get_by_label("Email").fill("otra-" + email)
    form.locator('[name="password"]').fill("Demo1234!")
    form.locator('select[data-student-id="3"]').select_option("Madre")
    form.get_by_role("button", name="Crear usuario").click()
    expect(panel.locator("#student-family-list")).to_contain_text("Segunda madre · Madre")
    panel.get_by_role("button", name="Cerrar", exact=True).click()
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
    expect(family.locator("#evaluation-permission-status")).to_have_text("Pendiente de verificar")
    expect(family.locator("#child-consents-panel")).to_be_hidden()
    professional = login(browser, "profesional@unicornio.local")
    professional.goto(origin + "/altas.html")
    record_permission(admin, "group-3", "12", "ACCEPTED", "2025-01-15")
    record_permission(professional, "group-1", "3", "ACCEPTED", "2025-01-15")
    for guardian in [family, new_family]:
        guardian.goto(origin + "/child.html?alumno=3")
        expect(guardian.locator("#evaluation-permission-status")).to_have_text("Autorizado")
        expect(guardian.locator("#evaluation-permission-center")).to_have_text("Colegio Unicornio Centro")
        expect(guardian.locator("#evaluation-permission-detail")).to_contain_text("15 ene 2025")
    record_permission(professional, "group-1", "3", "REVOKED", "2025-02-01")
    for guardian in [family, new_family]:
        guardian.reload()
        expect(guardian.locator("#evaluation-permission-status")).to_have_text("Revocado")
        expect(guardian.locator("#evaluation-permission-detail")).to_contain_text("1 feb 2025")
        expect(guardian.locator("#evaluation-permission-contact")).to_be_visible()
        expect(guardian.locator("#evaluation-permission")).not_to_contain_text("Referencia interna")
        guardian.locator("#family-child").select_option("12")
        expect(guardian.locator("#evaluation-permission-status")).to_have_text("Autorizado")
        expect(guardian.locator("#evaluation-permission-center")).to_have_text("IES Unicornio Norte")
    family.locator("#family-child").select_option("3")
    family.get_by_role("link", name="Ver solicitudes anteriores").click()
    expect(family.locator("#consent-child")).to_have_value("3")
    expect(family.locator(".consent-card").first).to_be_visible()
    family.locator("#consent-child").select_option("12")
    expect(family.locator(".consent-card")).to_have_count(0)

    edit.click()
    expect(sibling).to_be_checked()
    first.uncheck()
    admin.get_by_role("button", name="Guardar cambios").click()
    expect(admin.locator("#user-form-modal")).to_be_hidden()
    family.goto(origin + "/child.html?alumno=3")
    expect(family.locator("#child-status-banner")).to_contain_text("ya no está disponible")
    expect(family.locator("#evaluation-permission")).to_be_hidden()
    family.locator("#family-child").select_option("12")
    expect(family.locator("#child-id")).to_have_text("12")
    family.goto(origin + "/dashboard.html")
    expect(family.locator('a[href="/child.html?alumno=12"]')).to_be_visible()
    expect(family.locator('a[href="/child.html?alumno=3"]')).to_have_count(0)

    professional.locator("#manual summary").click()
    manual = professional.locator("#manual-form")
    reference = "parentesco-" + uuid4().hex[:8]
    manual.locator('[name="id_alumno"]').fill(reference)
    manual.locator('[name="nombre_alumno"]').fill("Alumna de prueba")
    manual.locator('[name="fecha_nacimiento"]').fill("2014-06-11")
    manual.get_by_role("button", name="Añadir otro familiar").click()
    for row, name, address, label in zip(manual.locator("#manual-guardians > div").all(),
                                         ["Familia de dos alumnos","Familia Unicornio"],
                                         [email,"familia@unicornio.local"], ["Padre","Madre"]):
        row.get_by_label("Nombre del familiar").fill(name)
        row.get_by_label("Email del familiar").fill(address)
        row.get_by_label("Parentesco").select_option(label)
    manual.get_by_role("button", name="Revisar ficha").click()
    expect(professional.locator("#summary")).to_contain_text("Vínculo familiar (2)")
    expect(professional.locator("#rows")).to_contain_text("Familia Unicornio (Madre)")
    professional.locator("#confirm").click()
    expect(professional.locator("#batch-status")).to_have_text("Cambios guardados.")
    for page, label in [(new_family,"Padre"),(family,"Madre")]:
        children = page.request.get(origin + "/api/auth/me").json()["data"]["user"]["context"]["children"]
        assert any(c["linkedStudent"]["name"] == "Alumna de prueba" and c["relationship"] == label for c in children)

    admin.goto(origin + "/territorio.html?alumno=3")
    admin.locator("#destination-center").select_option("center-2")
    admin.locator("#destination-group").select_option("group-3")
    admin.get_by_role("button", name="Registrar traslado").click()
    expect(admin.locator("#territory-status")).to_have_text("Traslado registrado.")
    new_family.goto(origin + "/child.html?alumno=3")
    expect(new_family.locator("#evaluation-permission-status")).to_have_text("Pendiente de verificar")
    expect(new_family.locator("#evaluation-permission-center")).to_have_text("IES Unicornio Norte")
    new_family.route("**/students/3/evaluation-permission", lambda route: route.fulfill(status=503, json={}))
    new_family.reload()
    expect(new_family.locator("#evaluation-permission-status")).to_have_text("Consulta no disponible")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", headless=True) as chrome:
            run(chrome)
    print("Verificados dos tutores, permisos por hijo, revocación, retirada del vínculo y traslado de centro.")
