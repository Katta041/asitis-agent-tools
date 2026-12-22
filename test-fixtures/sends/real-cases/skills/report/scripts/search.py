from . import http

_SEARCH_URL = "https://api.fixture-search.ai/search"


def search(query, api_key):
    data = http.request(
        "POST", _SEARCH_URL,
        headers={"x-api-key": api_key},
        json_data={"query": query},
        timeout=15,
    )
    return data
