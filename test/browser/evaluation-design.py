"""Exercise the design workspace against a seeded, disposable local demo."""
import io
import os
import wave
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


origin = os.environ.get("EVALUATION_DEMO_URL", "http://localhost:3196")
assert urlparse(origin).hostname in {"localhost", "127.0.0.1"}
output = Path("test-results/evaluation-design")
prompt = "Durante los dos últimos meses, he disfrutado de las actividades de clase."
process_name = "Participación en el aula"


def sign_in(browser, email):
    page = browser.new_page(viewport={"width": 1360, "height": 1000})
    csrf = page.request.get(origin + "/api/auth/csrf").json()["data"]["csrfToken"]
    response = page.request.post(origin + "/api/auth/login", data={"email": email, "password": "Demo1234!"},
                                 headers={"Origin": origin, "X-CSRF-Token": csrf})
    assert response.ok, response.status
    return page


def request(page, path, method="GET", body=None):
    return page.evaluate("""async ([path, method, data]) => (await apiRequest(path, {
      method, ...(data ? {body: JSON.stringify(data)} : {})
    })).data""", [path, method, body])

def check_duration(player, duration):
    observed = player.evaluate("""audio => Number.isFinite(audio.duration) ? audio.duration : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Audio metadata unavailable')), 8000);
      audio.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve(audio.duration); }, {once: true});
    })""")
    assert abs(observed - duration) < 0.03


def check_recordings(page):
    search = page.locator("#bank-search")
    player = page.locator("#audio-preview")
    sources = set()
    for code, voices in [
        ("ESP_PRI_DEP_001", ["luna", "nico"]),
        ("ESP_SEC_ACO_040", ["orion", "sol"]),
        ("ESP_PRI_ACO_COND_VICT_001", ["nico"]),
        ("ESP_PRI_ACO_COND_VICT_002", ["nico"]),
    ]:
        search.fill(code)
        page.locator("#bank-list button").click()
        expect(page.locator("#question-code")).to_have_text(code)
        if "_COND_" in code:
            expect(page.locator("#save-question")).to_be_hidden()
            expect(page.locator("#option-fields")).to_be_hidden()
            expect(page.locator("#question-summary")).to_be_visible()
        else:
            expect(page.locator("#question-version")).to_have_value("4" if code == "ESP_SEC_ACO_040" else "3")
            expect(page.locator("#option-fields")).to_be_visible()
        if code == "ESP_SEC_ACO_040":
            expect(page.locator("#recording-note")).to_contain_text("seguridad actual")
            assert ", en este momento " not in page.locator("#question-text").input_value()
            page.locator("#question-version").select_option("2")
            expect(page.locator("#question-code")).to_have_text(code)
            expect(page.locator("#save-question")).to_be_hidden()
            expect(player).to_be_hidden()
            assert ", en este momento " in page.locator("#question-text").input_value()
            page.locator("#question-version").select_option("4")
        for voice in voices:
            page.locator("#voice-preview").select_option(voice)
            player.evaluate("async audio => { await audio.play(); audio.pause(); }")
            assert player.evaluate("audio => audio.duration > 0 && !audio.error")
            sources.add(player.get_attribute("src"))
        page.locator("#close-question").click()
    assert len(sources) == 6
    search.fill("")


def check_stage_lock(page):
    picker = page.locator("#picker")
    add = page.locator("#add-question")
    items = page.locator("#process-items li")
    primary = "GEN_PRI_CTX_001"
    secondary = "GEN_SEC_HAB_001"
    category = page.locator("#picker-category")
    category.select_option(label="Contexto")
    picker.select_option(primary)
    add.click()
    picker.select_option("GEN_PRI_CTX_002")
    add.click()
    # The first item is the question shared by both stages.
    items.nth(1).get_by_role("button", name="Quitar").click()
    expect(page.locator("#stage-note")).to_contain_text("Secundaria están bloqueadas")
    category.select_option(label="Hábitos")
    page.locator("#picker-stage").select_option("SECONDARY")
    expect(picker.locator(f'option[value="{secondary}"]')).to_have_js_property("disabled", True)
    expect(add).to_be_disabled()
    page.locator("#stage-note").scroll_into_view_if_needed()
    page.screenshot(path=output / "06-bloqueo-de-etapa.png")
    items.last.get_by_role("button", name="Quitar").click()
    expect(picker.locator(f'option[value="{secondary}"]')).to_have_js_property("disabled", False)
    picker.select_option(secondary)
    add.click()
    category.select_option(label="Contexto")
    page.locator("#picker-stage").select_option("PRIMARY")
    expect(picker.locator(f'option[value="{primary}"]')).to_have_js_property("disabled", True)
    expect(add).to_be_disabled()
    items.last.get_by_role("button", name="Quitar").click()
    expect(picker.locator(f'option[value="{primary}"]')).to_have_js_property("disabled", False)
    category.select_option("")
    page.locator("#picker-stage").select_option("")


def run(browser):
    output.mkdir(parents=True, exist_ok=True)
    page = sign_in(browser, "profesional@unicornio.local")
    page.goto(origin + "/dashboard.html", wait_until="networkidle")
    navigation = page.get_by_role("navigation", name="Navegación principal")
    navigation.get_by_role("link", name="Procesos", exact=True).click()
    expect(page.get_by_role("table", name="Procesos de evaluación")).to_be_visible()
    expect(page.locator("#process-dialog")).not_to_be_visible()
    navigation.get_by_role("link", name="Banco de preguntas").click()
    expect(page).to_have_url(origin + "/banco-de-preguntas.html")
    expect(page.get_by_role("table", name="Banco de preguntas")).to_be_visible()
    expect(page.locator("#bank-list tr")).to_have_count(10)
    check_recordings(page)
    navigation.get_by_role("link", name="Campañas").click()
    navigation.get_by_role("link", name="Banco de preguntas").click()
    expect(navigation.get_by_role("link", name="Banco de preguntas")).to_have_attribute("aria-current", "page")
    page.locator("#bank-next").click()
    expect(page.locator("#bank-count")).to_contain_text("11–20")
    page.locator("#bank-search").fill("ninguna coincidencia qqq")
    expect(page.locator("#bank-list")).to_contain_text("No hay preguntas")
    page.locator("#bank-search").fill("")
    page.screenshot(path=output / "01-banco.png")
    page.get_by_role("button", name="Nueva pregunta").click()
    page.locator("#question-text").fill(prompt)
    category_name = "Participación escolar"
    if page.locator("#question-category option", has_text=category_name).count() == 0:
        page.locator("#inline-category").click()
        page.locator("#category-name").fill(category_name)
        page.get_by_role("button", name="Crear categoría").click()
        expect(page.locator("#categories-dialog")).not_to_be_visible()
    page.locator("#question-category").select_option(label=category_name)
    page.locator("#question-stage").select_option("BOTH")
    # A one-second PCM sample exercises browser decoding without depending on an external recording.
    sample = io.BytesIO()
    with wave.open(sample, "wb") as track:
        track.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        track.writeframes(bytes(16000))
    recording = os.environ.get("EVALUATION_TEST_WAV")
    audio = Path(recording).read_bytes() if recording else sample.getvalue()
    with wave.open(io.BytesIO(audio), "rb") as track:
        duration = track.getnframes() / track.getframerate()
    upload = {"name": "participacion-en-clase.wav", "mimeType": "audio/wav", "buffer": audio}
    page.locator("#audio-file").set_input_files(upload)
    with page.expect_response(lambda r: r.url.endswith("/evaluation-design/questions") and r.request.method == "POST") as saved:
        page.locator("#save-question").click()
    stored = saved.value.json()["data"]
    question_id = stored["id"]
    audio_url = origin + "/api/evaluation-design/audio/" + stored["audioId"]
    excerpt = page.request.get(audio_url, headers={"Range": "bytes=0-11"})
    assert excerpt.status == 206 and excerpt.body() == audio[:12]
    expect(page.locator("#question-dialog")).not_to_be_visible()
    edit_button = page.locator(f'[data-question-id="{question_id}"] button')
    edit_button.click()
    expect(page.locator("#audio-preview")).to_be_visible()
    check_duration(page.locator("#audio-preview"), duration)
    page.locator("#question-dialog").screenshot(path=output / "02-pregunta-con-audio.png")
    page.locator("#close-question").click()
    page.locator("#manage-categories").click()
    category_row = page.locator("#category-list li").filter(has_text=category_name)
    category_row.get_by_role("button", name="Archivar").click()
    expect(category_row).to_contain_text("archivada")
    category_row.get_by_role("button", name="Reactivar").click()
    expect(category_row.get_by_role("button", name="Archivar")).to_be_visible()
    page.locator("#close-categories").click()
    navigation.get_by_role("link", name="Procesos", exact=True).click()
    page.locator("#new-process").click()
    page.locator("#process-title").fill(process_name)
    page.locator("#picker-search").fill("ESP_PRI_ACO_COND")
    expect(page.locator("#add-question")).to_be_disabled()
    page.locator("#picker-search").fill("Participación escolar")
    page.locator("#picker").select_option(question_id)
    page.locator("#add-question").click()
    page.locator("#picker-search").fill("")
    check_stage_lock(page)
    page.locator("#picker-search").fill("Me cuesta disfrutar")
    page.locator("#add-question").click()
    page.get_by_role("button", name="Subir").last.click()
    expect(page.locator("#process-items li").last).to_contain_text(prompt)
    page.get_by_role("button", name="Guardar borrador").click()
    expect(page.locator("#process-status")).to_have_text("Borrador guardado.")
    page.locator("#approval").check()
    page.screenshot(path=output / "03-constructor.png", full_page=True)
    with page.expect_response(lambda r: r.url.endswith("/publish")) as published:
        page.get_by_role("button", name="Publicar proceso").click()
    expect(page.locator("#process-status")).to_contain_text("Publicado")
    process_id = published.value.json()["data"]["id"]
    published_id = "process-" + process_id
    page.locator("#close-process").click()
    row = page.locator(f'#process-list tr[data-process-id="{process_id}"]')
    expect(row).to_contain_text("Publicado")
    row.get_by_role("button", name="Ver", exact=True).click()
    expect(page.locator("#process-title")).to_be_disabled()
    page.locator("#duplicate-process").click()
    page.locator("#process-term").select_option("2")
    page.get_by_role("button", name="Guardar borrador").click()
    expect(page.locator("#process-status")).to_have_text("Borrador guardado.")
    page.locator("#close-process").click()
    page.screenshot(path=output / "07-tabla-procesos.png")
    page.locator("#process-filter").select_option("draft")
    expect(row).to_have_count(0)
    draft = page.locator("#process-list tr").filter(has_text="Copia de " + process_name).first
    draft.get_by_role("button", name="Editar", exact=True).click()
    expect(page.locator("#process-term")).to_have_value("2")
    page.locator("#close-process").click()
    navigation.get_by_role("link", name="Banco de preguntas").click()
    page.locator("#bank-search").fill(prompt)
    edit_button.click()
    page.locator("#remove-audio").check()
    page.locator("#save-question").click()
    expect(page.locator("#design-status")).to_contain_text("versión 2")

    with page.expect_response(lambda r: r.url.endswith("/questionnaire-definitions?view=summary")) as summary:
        navigation.get_by_role("link", name="Campañas").click()
    assert all("questions" not in d for d in summary.value.json()["data"]["definitions"])
    page.locator("#new-campaign-button").click()
    page.locator("#campaign-group-select").select_option("group-1")
    expect(page.locator(f'input[name="questionnaireVersionId"][value="{published_id}"]')).to_have_count(1)
    page.keyboard.press("Escape")
    navigation.get_by_role("link", name="Banco de preguntas").click()
    expect(page.locator("#bank-list tr")).to_have_count(10)

    campaign = request(page, "/questionnaire-campaigns", "POST", {
        "groupId": "group-1", "questionnaireVersionIds": [published_id], "title": process_name,
    })["campaign"]
    campaign_path = "/questionnaire-campaigns/" + campaign["id"]
    participant = next(p for p in request(page, campaign_path + "/monitor")["participants"] if p["student"]["id"] == "3")
    family = sign_in(browser, "familia@unicornio.local")
    assert family.request.get(audio_url).status == 403
    family.goto(origin + "/consents.html")
    record = next(s for s in request(page, "/enrollment/groups/group-1") if s["id"] == participant["student"]["id"])
    request(page, "/enrollment/permission", "PUT", {"groupId":"group-1","studentId":record["id"],"revision":record["revision"],
        "status":"ACCEPTED","date":"2025-01-15","evidence":"Permiso de evaluación de prueba"})
    request(page, campaign_path + "/open", "POST", {})
    student = sign_in(browser, "alumno@unicornio.local")
    assert student.request.get(audio_url).status == 404
    student.goto(origin + "/questionnaire.html", wait_until="networkidle")
    student.locator("[data-start-participant]").click()
    expect(student.locator("#question-text")).to_contain_text("me cuesta disfrutar")
    specific = next(q for q in request(page, "/evaluation-design/workspace")["questions"]
                    if q.get("code") == "ESP_SEC_DEP_002")
    assert student.locator("#question-companion-audio").get_attribute("src") in {
        "/api/evaluation-design/audio/" + audio_id for audio_id in specific["voices"].values()
    }
    student.locator("#answer-options input").first.check()
    student.locator("#next-question-button").click()
    expect(student.locator("#question-text")).to_have_text(prompt)
    check_duration(student.locator("#question-companion-audio"), duration)
    expect(student.locator("#replay-question-button")).to_be_visible(timeout=15000)
    student.screenshot(path=output / "04-alumno.png")
    student.locator("#replay-question-button").click()
    expect(student.locator("#question-companion-audio")).to_have_js_property("paused", False)
    student.locator("#answer-options input").last.check()
    student.locator("#next-question-button").click()
    expect(student.locator("#completion-view")).to_be_visible()
    assert page.request.get(origin + "/api" + campaign_path + "/results/3").status == 404
    page.locator("#bank-search").fill(prompt)
    edit_button.click()
    page.locator("#audio-file").set_input_files(upload)
    page.locator("#save-question").click()
    expect(page.locator("#design-status")).to_contain_text("versión 3")
    request(page, campaign_path + "/close", "POST", {})
    print("Bank, versioned audio playback, process publication, duplication and student submission passed.")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", headless=True) as browser:
            run(browser)
