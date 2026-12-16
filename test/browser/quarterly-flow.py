"""Check tablet numbering and quarterly privacy on a freshly seeded disposable demo."""
from datetime import date

from playwright.sync_api import expect, sync_playwright

from enrollment import upload
from territory import login, origin


def api(page, path, method="GET", body=None):
    return page.evaluate("""async ([path, method, data]) => (await apiRequest(path, {
      method, ...(data ? {body: JSON.stringify(data)} : {})
    })).data""", [path, method, body])


def enroll(staff):
    staff.goto(origin + "/altas.html")
    expect(staff.locator("#scope")).to_have_value("group-1")
    columns = api(staff, "/enrollment/options")["columns"]
    rows = []
    for key, name, status in [
        ("z", "Zoe", "autorizado"), ("s", "Sara", "pendiente"),
        ("b", "Berta", "autorizado"), ("t", "Tomás", "revocado"),
        ("n", "Nora", "autorizado"), ("v", "Vera", "autorizado"),
        ("a", "Álvaro", "autorizado"), ("j", "Juan", "autorizado"),
        ("i", "Irene", "autorizado"),
    ]:
        age = 8 if key == "j" else 14
        born = f"{date.today().year - age}-01-01"
        row = ["qa-" + key, name, born, "", "", status]
        if status != "pendiente":
            row.extend(["2025-01-15", "DOC-" + key])
        rows.append(row)
    upload(staff, columns, rows)
    staff.locator("#confirm").click()
    expect(staff.locator("#batch-status")).to_have_text("Cambios guardados.")
    roster = api(staff, "/enrollment/groups/group-1")
    return {p["reference"]: p for p in roster if p.get("reference")}


def open_term(staff, workspace, term, version):
    question = next(q for q in workspace["questions"] if q.get("code") == "ESP_SEC_DEP_001")
    draft = api(staff, "/evaluation-design/processes", "POST", {
        "academicYearId": workspace["years"][0]["id"], "revision": 0, "term": term,
        "title": f"Evaluación de prueba T{term}", "items": [{"id": question["id"], "revision": version}],
    })
    api(staff, "/evaluation-design/processes/" + draft["id"] + "/publish", "POST",
        {"revision": draft["revision"], "approved": True})
    campaign = api(staff, "/questionnaire-campaigns", "POST", {
        "groupId": "group-1", "questionnaireVersionIds": ["process-" + draft["id"]],
        "title": f"Prueba de trimestre {term}",
    })["campaign"]
    api(staff, "/questionnaire-campaigns/" + campaign["id"] + "/open", "POST", {})
    return campaign["id"]


def check_order(staff, plan, roster, expected):
    assigned = [s for s in api(staff, plan)["students"] if s["eligible"]]
    assert [(s["studentId"], s["number"]) for s in assigned] == [
        (roster["qa-" + key]["id"], number) for number, key in enumerate(expected, 1)
    ]
    return assigned


def submit_on_tablet(browser, staff, plan, pupil, version, answer):
    with browser.new_context() as context:
        page = context.new_page()
        page.goto(origin + "/preparar-tableta.html")
        device = api(page, "/aula/preparar", "POST", {})
        api(staff, plan + "/asignacion", "PUT", {
            "studentId": pupil["studentId"], "revision": None,
            "number": pupil["number"], "code": device["code"],
        })
        page.goto(origin + "/aula.html")
        expect(page.locator("[data-start-participant]").first).to_be_visible(timeout=7000)
        state = api(page, "/aula/estado")
        assert state["state"] == "READY"
        assignment = state["assignments"][0]["id"]
        started = api(page, "/aula/questionnaire-participants/" + assignment + "/attempts", "POST", {})
        assert started["definition"]["questions"][0]["revision"] == version
        path = "/aula/questionnaire-attempts/" + started["attempt"]["id"]
        api(page, path + "/answers", "PUT", {"questionNumber": 1, "value": answer})
        api(page, path + "/submit", "POST", {})


def check_report(staff):
    options = api(staff, "/evaluation-design/reports/options")
    year = options["years"][0]["key"]
    report = api(staff, "/evaluation-design/reports/quarterly?year=" + year)
    for field in ("questions", "processes"):
        [row] = report[field]
        assert row["audioOnlyChange"]
        assert row["terms"] == [
            {"status": "AVAILABLE", "count": 5, "mean": 0},
            {"status": "AVAILABLE", "count": 5, "mean": 1},
            {"status": "PROTECTED"},
        ]
    staff.goto(origin + "/seguimiento-trimestral.html")
    tables = staff.locator("#report-tables")
    expect(tables).to_contain_text("Versiones 2 y 3")
    expect(tables).to_contain_text("solo cambia el audio")
    group = next(s for s in options["scopes"] if s["key"].startswith("group:"))
    staff.locator("#report-scope").select_option(group["key"])
    expect(staff.locator("#report-status")).to_contain_text(group["name"])
    expect(tables).to_contain_text("Dato protegido")


def run(browser):
    staff = login(browser, "profesional@unicornio.local")
    roster = enroll(staff)
    workspace = api(staff, "/evaluation-design/workspace?view=processes")
    for term, version, count, answer in [
        (1, 2, 5, "NEVER"), (2, 3, 5, "SOMETIMES"), (3, 3, 4, "SOMETIMES"),
    ]:
        campaign = open_term(staff, workspace, term, version)
        plan = "/tabletas/sesiones/" + campaign
        if term == 1:
            check_order(staff, plan, roster, ["a", "b", "i", "n", "v", "z"])
            pupil = roster["qa-b"]
            api(staff, "/enrollment/permission", "PUT", {
                "groupId": "group-1", "studentId": pupil["id"], "revision": pupil["revision"],
                "status": "REVOKED", "date": date.today().isoformat(), "evidence": "Revocación de prueba",
            })
        assigned = check_order(staff, plan, roster, ["a", "i", "n", "v", "z"])
        for pupil in assigned[:count]:
            submit_on_tablet(browser, staff, plan, pupil, version, answer)
        api(staff, "/questionnaire-campaigns/" + campaign + "/close", "POST", {})
    check_report(staff)
    print("Orden, revocación, reparto de tabletas e informes de tres trimestres verificados.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", headless=True) as browser:
            run(browser)
