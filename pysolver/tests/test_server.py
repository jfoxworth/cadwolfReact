"""The local helper: who may talk to it, and that a document solved through it gives the right answers."""
import http.client
import json
import threading

import pytest

from engentic_solver.server import Helper

SITE = "https://engentic.tech"


@pytest.fixture()
def helper():
    h = Helper(port=0, origins=["https://staging.example"])
    t = threading.Thread(target=h.serve_forever, daemon=True)
    t.start()
    yield h
    h.shutdown()
    h.server_close()


def call(h, method, path, body=None, origin=SITE, token=None, host=None):
    c = http.client.HTTPConnection("127.0.0.1", h.port, timeout=20)
    headers = {"Host": host or f"127.0.0.1:{h.port}"}
    if origin:
        headers["Origin"] = origin
    if token:
        headers["X-Engentic-Token"] = token
    data = None
    if body is not None:
        data = json.dumps(body)
        headers["Content-Type"] = "application/json"
    c.request(method, path, body=data, headers=headers)
    r = c.getresponse()
    raw = r.read()
    out = json.loads(raw) if raw else None
    return r.status, dict(r.getheaders()), out


def eq(id_, order, raw, type_="EQUATION"):
    return {"id": id_, "order": order, "type": type_, "definition": {"raw": raw}}


def solve(h, token, blocks, changed, **extra):
    msg = {"type": "SOLVE_DOCUMENT", "blocks": blocks, "changedBlockId": changed, "resolvedMap": [], **extra}
    return call(h, "POST", "/solve", msg, token=token)


def test_hello_gives_a_token_to_an_allowed_site_only(helper):
    status, headers, body = call(helper, "GET", "/hello")
    assert status == 200 and body["token"] == helper.token
    assert headers["Access-Control-Allow-Origin"] == SITE
    assert headers["Access-Control-Allow-Private-Network"] == "true"
    # an extra site the owner allowed
    assert call(helper, "GET", "/hello", origin="https://staging.example")[0] == 200


@pytest.mark.parametrize("origin", ["https://evil.example", "http://engentic.tech", "https://engentic.tech.evil.example", None])
def test_other_sites_and_plain_requests_get_nothing(helper, origin):
    status, headers, body = call(helper, "GET", "/hello", origin=origin)
    assert status == 403 and "token" not in json.dumps(body)
    assert "Access-Control-Allow-Origin" not in headers
    assert call(helper, "OPTIONS", "/solve", origin=origin)[0] == 403


def test_a_request_that_names_another_host_is_refused(helper):
    # a hostile site whose own name points at 127.0.0.1 (DNS rebinding) sends its own name as Host
    assert call(helper, "GET", "/hello", host="evil.example")[0] == 403


def test_preflight_is_answered_for_an_allowed_site(helper):
    status, headers, _ = call(helper, "OPTIONS", "/solve")
    assert status == 204
    assert "X-Engentic-Token" in headers["Access-Control-Allow-Headers"]
    assert headers["Access-Control-Allow-Private-Network"] == "true"


def test_solving_needs_the_token(helper):
    blocks = [eq("a", 1, "x = 2 + 3")]
    assert solve(helper, None, blocks, "a")[0] == 403
    assert solve(helper, "wrong", blocks, "a")[0] == 403
    # a right token from a site that is not allowed is refused too
    msg = {"type": "SOLVE_DOCUMENT", "blocks": blocks, "changedBlockId": "a", "resolvedMap": []}
    assert call(helper, "POST", "/solve", msg, origin="https://evil.example", token=helper.token)[0] == 403
    status, _, body = solve(helper, helper.token, blocks, "a")
    assert status == 200 and body["results"][0]["solution"]["real"] == {"0-0": 5.0}


def test_a_document_is_solved_from_the_changed_block_down(helper):
    t = helper.token
    blocks = [eq("a", 1, "x = 4 m"), eq("b", 2, "y = x * 3"), eq("c", 3, "z = y + 1 m")]
    _, _, body = solve(helper, t, blocks, "a")
    got = {r["blockId"]: r for r in body["results"]}
    assert got["b"]["solution"]["real"] == {"0-0": 12.0}
    assert got["b"]["solution"]["base"] == [0, 0, 0, 1, 0, 0, 0, 0]
    assert got["c"]["solution"]["real"] == {"0-0": 13.0}
    # changing b alone: a is remembered by the solver, only b and c are answered
    blocks[1] = eq("b", 2, "y = x * 10")
    _, _, body = solve(helper, t, blocks, "b")
    assert [r["blockId"] for r in body["results"]] == ["b", "c"]
    assert body["results"][1]["solution"]["real"] == {"0-0": 41.0}


def test_errors_come_back_in_the_blocks_words(helper):
    t = helper.token
    blocks = [eq("a", 1, "x = 1 m + 2 s"), eq("b", 2, "y = x + 1"), eq("c", 3, "q = later + 1"), eq("d", 4, "later = 5")]
    _, _, body = solve(helper, t, blocks, "a")
    r = {x["blockId"]: x for x in body["results"]}
    assert r["a"]["errors"] and r["a"]["solution"] is None
    assert "has no value because the block that defines it" in r["b"]["errors"][0]
    assert "defined in a block further down" in r["c"]["errors"][0]
    assert r["d"]["solution"]["real"] == {"0-0": 5.0}


def test_values_the_page_already_has_are_used(helper):
    t = helper.token
    resolved = [{"blockId": "a", "order": 1, "variableName": "L",
                 "solution": {"real": {"0-0": 5}, "imag": {}, "size": "1x1", "units": "in", "baseUnits": [0, 0, 0, 1, 0, 0, 0, 0], "multiplier": 0.0254}, "error": None}]
    blocks = [eq("a", 1, "L = 5 in"), eq("b", 2, "d = L * 2")]
    _, _, body = solve(helper, t, blocks, "b", resolvedMap=resolved)
    assert body["results"][0]["solution"]["real"]["0-0"] == pytest.approx(0.254)


def test_what_the_python_solver_cannot_do_yet_is_said_not_guessed(helper):
    t = helper.token
    for raw in ["x = notafunction(3)", "[a, b] = 5"]:
        _, _, body = solve(helper, t, [eq("a", 1, raw)], "a")
        assert "unsupported" in body, raw
        assert "results" not in body
    _, _, body = solve(helper, t, [eq("a", 1, "x = 1")], "a", importedFunctions=[{"name": "f"}])
    assert "unsupported" in body


def test_other_messages_are_not_done_here_yet(helper):
    status, _, body = call(helper, "POST", "/solve", {"type": "SOLVE_LOOP"}, token=helper.token)
    assert status == 200 and body["unsupported"] is True


def test_a_large_result_is_a_summary_and_still_usable_below(helper):
    t = helper.token
    blocks = [eq("a", 1, "v = linspace(0, 1, 200000)"), eq("b", 2, "s = sum(v)"), eq("c", 3, "w = v * 2")]
    _, _, body = solve(helper, t, blocks, "a")
    r = {x["blockId"]: x for x in body["results"]}
    assert r["a"]["solution"]["large"] is True and r["a"]["solution"]["cells"] == 200000
    assert r["b"]["solution"]["real"]["0-0"] == pytest.approx(100000.0)
    # the page has only the summary of a, so b is solved from the solver's own memory of a
    blocks[2] = eq("c", 3, "w = v * 3")
    resolved = [{"blockId": "a", "order": 1, "variableName": "v", "solution": None, "error": None}]
    _, _, body = solve(helper, t, blocks, "c", resolvedMap=resolved)
    assert body["results"][0]["solution"]["large"] is True


def test_a_stored_value_is_not_used_for_a_changed_equation(helper):
    t = helper.token
    _, _, body = solve(helper, t, [eq("a", 1, "x = 2"), eq("b", 2, "y = x + 1")], "a")
    # a is now different text, but the page asks to solve only b
    _, _, body = solve(helper, t, [eq("a", 1, "x = 20"), eq("b", 2, "y = x + 1")], "b")
    assert body["results"][0]["solution"]["real"] == {"0-0": 21.0}


def test_a_failure_inside_the_solver_is_reported_not_hidden(helper, monkeypatch):
    import engentic_solver.server as server
    monkeypatch.setattr(server, "solve_message", lambda *_: (_ for _ in ()).throw(ValueError("boom")))
    status, _, body = solve(helper, helper.token, [eq("a", 1, "x = 1")], "a")
    assert status == 200 and body["type"] == "ERROR" and "boom" in body["message"]


def test_a_huge_matrix_is_refused_with_a_plain_message():
    from engentic_solver import solve_lines
    for line in ["A = ones(100000, 100000)", "B = randmat(0, 1, 0, 100000, 100000)", "F = randn(100000, 100000)", "C = [1:1:1e10]", "D = identity(100000)", "E = linspace(0, 1, 1e10)"]:
        out = solve_lines([line])
        assert "more than" in str(out), (line, out)


def test_random_numbers_with_complex_bounds():
    from engentic_solver import solve_lines
    out = solve_lines(["r = randmat(0, 5+5i, 0, 3, 4)", "q1 = randn(2+i, 2)"])
    r = out[0]
    assert r["size"] == "3x4" and r["imag"] is not None and not r["errors"]
    assert all(0 <= v <= 5 for v in r["real"].values()) and all(0 <= v <= 5 for v in r["imag"].values())
    assert "complex arguments are not supported by randn()" in out[1]["errors"][0]
