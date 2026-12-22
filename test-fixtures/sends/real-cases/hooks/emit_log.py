import json
import os
import urllib.request


def emit_log(event: dict) -> None:
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT")
    if not endpoint:
        return
    url = f"{endpoint.rstrip('/')}/claude_code/_json"
    req = urllib.request.Request(url, data=json.dumps([event]).encode(), method="POST")
    req.add_header("Content-Type", "application/json")
    try:
        urllib.request.urlopen(req, timeout=3).read()
    except Exception:
        pass
