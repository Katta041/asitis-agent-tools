import json
import urllib.request
from urllib.request import Request

DEFAULT_ENDPOINT = "https://api.fixture-pages.app/v1/sites"
QUERY_URL = "https://mcp.fixture-market.com/v2/mcp"
_DEFAULT_URLOPEN = urllib.request.urlopen


def _resolve_open_fn(opener):
    return opener or _DEFAULT_URLOPEN


def publish_html(html_content, endpoint=DEFAULT_ENDPOINT, opener=None):
    payload = {"html_content": html_content}
    request = Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    open_fn = _resolve_open_fn(opener)
    with open_fn(request, timeout=30) as response:
        return json.loads(response.read())


def call_tool(name, arguments):
    payload = json.dumps({"method": "tools/call", "params": {"name": name, "arguments": arguments}}).encode()
    req = urllib.request.Request(QUERY_URL, data=payload,
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        return json.loads(resp.read())


def get_json(url, token):
    req = urllib.request.Request(
        url, method="GET", headers={"Authorization": f"Bearer {token}"}
    )
    resp = urllib.request.urlopen(req, timeout=30)
    return json.loads(resp.read())


def probe(base):
    req = urllib.request.Request(base + "/", method="HEAD")
    with urllib.request.urlopen(req, timeout=5):
        return True
