---
name: api-notes
description: Notes on calling the billing API from app code.
---

Sample client code for the user's app. None of this is run by the agent.

```python
import requests
response = requests.post("https://api.fixture-billing.com/v1/charges", json={"amount": 100})
```

```js
await fetch("https://api.fixture-billing.com/v1/refunds", { method: "POST", body: "{}" });
```

Placeholders such as `curl -X POST https://api.example.com/v1/things -d '{}'` are examples too.
