"""Use the disposable demo on port 3197 with SESSION_IDLE_MINUTES=0.2."""
from playwright.sync_api import expect, sync_playwright
from territory import origin


def run(browser):
    with browser.new_context() as context:
        first = context.new_page()
        first.goto(origin + "/login.html")
        first.get_by_label("Email", exact=True).fill("familia@unicornio.local")
        first.get_by_label("Contraseña", exact=False).first.fill("Demo1234!")
        first.get_by_role("button", name="Entrar").click()
        first.wait_for_url("**/dashboard.html")
        first.goto(origin + "/consents.html")
        expect(first.locator(".consent-card h3").first).to_be_visible()
        session = context.request.get(origin + "/api/auth/session")
        assert 0 < int(session.headers["x-session-remaining-ms"]) <= 12000

        second = context.new_page()
        second.goto(origin + "/consents.html")
        expect(second.locator(".consent-card h3").first).to_be_visible()
        first.wait_for_timeout(3500)
        with second.expect_response(lambda r: r.url.endswith("/auth/activity") and r.request.method == "POST") as activity:
            second.keyboard.press("Tab")
        assert activity.value.status == 204
        assert int(activity.value.headers["x-session-remaining-ms"]) > 11000

        # The first tab rechecks the deadline and observes the renewal from the second.
        refreshed = first.wait_for_event("response", predicate=lambda r: r.url.endswith("/auth/session") and r.ok, timeout=14000)
        assert int(refreshed.headers["x-session-remaining-ms"]) > 0
        first.wait_for_url("**/login.html", timeout=15000)
        second.wait_for_url("**/login.html", timeout=5000)
        assert context.request.get(origin + "/api/auth/session").status == 401


if __name__ == "__main__":
    with sync_playwright() as playwright:
        with playwright.chromium.launch(channel="chrome", headless=True) as chrome:
            run(chrome)
    print("Renovación compartida entre pestañas y cierre por inactividad verificados.")
