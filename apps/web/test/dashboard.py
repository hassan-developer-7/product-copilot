"""Run against the loopback web build with Playwright and Chromium. Mock all API traffic."""

from shutil import which
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


def product(status):
    return dict(id=str(uuid4()), name=status, sku=status, status=status,
                price="1.00", version=1, category="Test", stock=1, description=None,
                createdAt="2026-01-01T00:00:00Z", updatedAt="2026-01-01T00:00:00Z")


def regression(page):
    delayed = []
    replies = iter([
        (200, dict(message="First line\n<b>Second</b>", approvals=[], correlationId=str(uuid4()))),
        (503, dict(message="private error")),
        (200, dict(message="", approvals=[], correlationId=str(uuid4()))),
        (200, dict(message=42)),
    ])

    def respond(route):
        url = urlsplit(route.request.url)
        if url.path == "/api/auth/me":
            return route.fulfill(json=dict(id=str(uuid4()), role="VIEWER", email="test@example.org"))
        if url.path == "/api/ai/chat":
            status, body = next(replies)
            return route.fulfill(status=status, json=body)
        assert url.path == "/api/products"
        query = parse_qs(url.query)
        status = query.get("status", [""])[0]
        if status:
            assert query["offset"] == ["0"]
        if status == "DRAFT":
            delayed.append(route)
            return
        items = [product(status)] if status else [product("ACTIVE"), product("DRAFT")]
        route.fulfill(json=dict(items=items, hasMore=not status))

    page.route("**/api/**", respond)
    page.goto("http://127.0.0.1:3000")
    rows = page.locator("tbody small")
    expect(rows).to_have_text(["ACTIVE", "DRAFT"])
    page.get_by_role("button", name="Next").click()
    expect(page.get_by_text("Page 2")).to_be_visible()
    select = page.get_by_label("Status", exact=True)
    with page.expect_request("**/api/products?status=DRAFT*"):
        select.select_option("DRAFT")
    expect(rows).to_have_count(0)
    select.select_option("ARCHIVED")
    expect(rows).to_have_text(["ARCHIVED"])
    expect(page.get_by_text("Page 1")).to_be_visible()
    with page.expect_event("requestfinished", predicate=lambda r: "status=DRAFT" in r.url):
        delayed.pop().fulfill(json=dict(items=[product("DRAFT")], hasMore=False))
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    expect(rows).to_have_text(["ARCHIVED"])
    select.select_option("ACTIVE")
    expect(rows).to_have_text(["ACTIVE"])

    for index, expected in enumerate([
        "First line\n<b>Second</b>",
        "Assistant unavailable. Check provider settings.",
        "Could not confirm the response. Refresh before retrying.",
        "Could not confirm the response. Refresh before retrying.",
    ]):
        page.fill("textarea", "test")
        page.locator("aside form button").click()
        answer = page.locator("aside .whitespace-pre-wrap").nth(index)
        expect(answer).to_have_text(expected)
        expect(answer).to_have_css("white-space", "pre-wrap")
        expect(answer.locator("b")).to_have_count(0)
    expect(page.locator("aside")).not_to_contain_text("private error")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=which("chromium"))
        regression(browser.new_page())
        browser.close()
