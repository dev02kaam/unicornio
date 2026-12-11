"""Exercise enrollment on the disposable local demo used by the territory tests."""
import csv
import io
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from territory import login, origin


def upload(page, columns, rows):
    stream = io.StringIO()
    writer = csv.writer(stream, delimiter=";")
    writer.writerow(columns)
    writer.writerows(row + [""] * (len(columns) - len(row)) for row in rows)
    page.locator("#file").set_input_files({"name":"alumnado.csv","mimeType":"text/csv","buffer":stream.getvalue().encode("utf-8-sig")})
    page.get_by_role("button", name="Revisar archivo").click()
    expect(page.locator("#preview")).to_be_visible()


def run(browser):
    tag = uuid4().hex[:8]
    admin = login(browser,"admin@unicornio.local")
    admin.goto(origin + "/users.html")
    admin.get_by_role("link",name="Altas, importación CSV y permisos").click()
    expect(admin.locator("#enroll-work")).to_be_visible()
    admin_cols = admin.request.get(origin + "/api/enrollment/options").json()["data"]["columns"]
    with admin.expect_download() as downloaded:
        admin.get_by_role("button",name="Descargar plantilla CSV").click()
    assert downloaded.value.suggested_filename == "plantilla-admin.csv"
    route = ["España","Galicia","Pontevedra","Vigo","VIGO-"+tag,"Centro de muestra "+tag,"2026-2027","Grupo nuevo"]
    pupil = ["admin-"+tag,"Prueba de alta","2013-04-04","","","","",""]
    upload(admin,admin_cols,[route+pupil])
    expect(admin.locator("#summary")).to_contain_text("Centro nuevo (1)")
    admin.get_by_role("button",name="Confirmar cambios").click()
    expect(admin.locator("#batch-status")).to_have_text("Cambios guardados.")
    pro = login(browser,"profesional@unicornio.local")
    pro.get_by_role("navigation").get_by_role("link",name="Usuarios").click()
    expect(pro.locator("#scope")).to_have_value("group-1")
    cols = pro.request.get(origin + "/api/enrollment/options").json()["data"]["columns"]
    assert "centro" not in cols
    student = ["pro-"+tag,"Alumna "+tag,"2013-06-11","familia@unicornio.local","Familia Unicornio","autorizado","2025-01-15","DOC-"+tag]
    upload(pro,cols,[student,student])
    expect(pro.locator("#rows")).to_contain_text("Fila duplicada")
    expect(pro.locator("#confirm")).to_be_hidden()
    upload(pro,cols,[student])
    expect(pro.locator("#summary")).to_contain_text("Vínculo familiar (1)")
    output = Path("test-results/enrollment")
    output.mkdir(parents=True,exist_ok=True)
    pro.screenshot(path=output / "vista-previa.png",full_page=True)
    pro.get_by_role("button",name="Confirmar cambios").click()
    expect(pro.locator("#batch-status")).to_have_text("Cambios guardados.")
    family = login(browser,"familia@unicornio.local")
    family.goto(origin+"/child.html")
    select = family.locator("#family-child")
    select.select_option(label=student[1])
    expect(family.locator("#child-name")).to_have_text(student[1])
    expect(family.locator("#evaluation-permission-status")).to_have_text("Autorizado")
    pupil_id = next(r["id"] for r in pro.request.get(origin + "/api/enrollment/groups/group-1").json()["data"] if r["reference"] == student[0])
    expect(family.locator("#family-child")).to_have_value(pupil_id)
    pro.locator("#permission-student").select_option(pupil_id)
    expect(pro.locator("#permission-student")).to_have_value(pupil_id)
    pro.locator("#permission-history summary").click()
    expect(pro.locator("#permission-events")).to_contain_text("DOC-"+tag)
    pro.locator("#permission-state").select_option("REVOKED")
    pro.locator("#permission-date").fill("2025-02-01")
    pro.locator("#evidence").fill("Retirada de prueba")
    pro.get_by_role("button",name="Guardar cambio de permiso").click()
    expect(pro.locator("#permission-status")).to_have_text("Permiso actualizado.")
    family.reload()
    expect(family.locator("#evaluation-permission-status")).to_have_text("Revocado")
    expect(family.locator("#child-consents-panel")).to_be_hidden()
    upload(pro,cols,[student])
    expect(pro.locator("#confirm")).to_be_hidden()
    expect(pro.locator("#rows")).to_contain_text("anterior")
    pro.goto(origin+"/territorio.html?groupId=group-1")
    expect(pro.get_by_role("row").filter(has_text=pupil_id)).to_contain_text("Revocado")
    print("Admin path creation, professional scope, file preview, multiple children, revocation and stale CSV passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        with pw.chromium.launch(channel="chrome",headless=True) as browser:
            run(browser)
