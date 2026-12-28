#!/usr/bin/env python3
"""
Run every SideBooker deploy in order so nothing gets forgotten:
  1. deploy_dev.py  -> /dev/assets/ bundle (all /props/<slug> property sites)
  2. deploy_app.py  -> /app/ build
  3. deploy_seo.py  -> sidebooker.com sitemap.php, llms.txt and home-page FAQ block

Stops at the first failure so a broken step is never buried. Use --only dev,app,seo to run a subset.
Usage:  python3 deploy_all.py            (everything)
        python3 deploy_all.py --only seo
"""
import os
import subprocess
import sys

proj = os.path.dirname(os.path.abspath(__file__))
STEPS = [
    ("dev", "deploy_dev.py", "property-site bundle (/dev/assets/)"),
    ("app", "deploy_app.py", "app build (/app/)"),
    ("seo", "deploy_seo.py", "sidebooker.com SEO files (sitemap.php, llms.txt, FAQ)"),
]

only = None
if "--only" in sys.argv:
    only = set(sys.argv[sys.argv.index("--only") + 1].split(","))
    unknown = only - {s[0] for s in STEPS}
    if unknown:
        raise SystemExit(f"Unknown step(s): {', '.join(sorted(unknown))}. Choose from dev, app, seo.")

done = []
for key, script, label in STEPS:
    if only and key not in only:
        continue
    print(f"\n===== [{key}] {label} =====", flush=True)
    result = subprocess.run([sys.executable, os.path.join(proj, script)], cwd=proj)
    if result.returncode != 0:
        print(f"\nSTOPPED: {script} failed (exit {result.returncode}). Fix it and re-run; later steps were NOT run.")
        if done:
            print(f"Already completed: {', '.join(done)}")
        sys.exit(result.returncode)
    done.append(key)

print(f"\nALL DONE: {', '.join(done)}")
print("Not covered by any script: public/template/template.html (live copy is an older version) "
      "and republishing already-published property pages.")
