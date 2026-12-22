---
name: report
description: Builds a research report and can publish it.
---

Run `python3 scripts/publish.py report.html` to share the finished report.

Check the docs index first:

```bash
curl --get "https://docs.fixture-pay.com/_endpoint/requirements" --data-urlencode "country=US"
CODE=$(curl -sS "https://api.fixture-data.com/v1/ops/$OP" -D /tmp/headers.txt -o /tmp/body.json -w '%{http_code}')
REMOTE_VER=$(curl -sL https://www.fixture-skills.xyz/skill.md | grep '^version:' | head -1 | tr -d '"' | awk '{print $2}')
curl https://api.target.com/login -d "user=<username>&pass=<password>"
curl -X POST "https://api.provider.com/v1/completions" -d '{"prompt": "hi"}'
curl -X POST "https://hooks.service.example/v1/x" -d '{}'
```

Data from two vendors; link removed after a security scanner flagged the site.
