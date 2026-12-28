#!/usr/bin/env python3
"""Upload the SideBooker home page, sitemap.php and llms.txt to the web root, and add the Q&A block to the home page."""
import html
import io
import json
import os
import re
from ftplib import FTP

proj = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(proj, 'src', '.env')) as f:
    for line in f:
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.strip().split('=', 1)
            os.environ.setdefault(k, v.strip().strip('"\''))

# FTP_UPLOAD_PATH points at .../public_html/dev/assets/
path = os.environ['FTP_UPLOAD_PATH'].rstrip('/')
if not path.endswith('/dev/assets'):
    raise SystemExit(f'Unexpected FTP_UPLOAD_PATH: {path}')
root = path[:-len('/dev/assets')] or '/'

ftp = FTP()
ftp.connect(os.environ['FTP_HOST'], int(os.environ.get('FTP_PORT', '21')), timeout=30)
ftp.login(os.environ['FTP_USER'], os.environ['FTP_PASS'])
ftp.cwd(root)
if 'props' not in [n.rsplit('/', 1)[-1] for n in ftp.nlst()]:
    raise SystemExit(f'{root} has no props/ folder, so it is not the web root. Nothing uploaded.')
for name in ('index.html', 'sitemap.php', 'llms.txt'):
    with open(os.path.join(proj, 'public', 'landing', name), 'rb') as f:
        ftp.storbinary(f'STOR {name}', f)
    print('uploaded', name)

# The home page above is public/landing/index.html. Add the questions to the copy
# that is on the server now. Safe to run again: the old block is replaced.
buf = io.BytesIO()
ftp.retrbinary('RETR index.html', buf.write)
old = buf.getvalue().decode('utf-8')
page = re.sub(r'<!--pb-faq-->.*?<!--/pb-faq-->\n?', '', old, flags=re.S)
with open(os.path.join(proj, 'public', 'landing', 'faq.json'), encoding='utf-8') as f:
    qa = json.load(f)
items = ''.join(f'<details style="border-bottom:1px solid #8884;padding:12px 0"><summary style="cursor:pointer;font-weight:600">{html.escape(q)}</summary><p style="margin:8px 0 0">{html.escape(a)}</p></details>' for q, a in qa)
data = json.dumps({'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': [
    {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}} for q, a in qa]}).replace('<', '\\u003c')
block = ('<!--pb-faq--><section id="faq" style="max-width:860px;margin:0 auto;padding:48px 16px;line-height:1.6">'
         f'<h2 style="margin:0 0 16px">Questions and answers</h2>{items}</section>'
         f'<script type="application/ld+json">{data}</script><!--/pb-faq-->\n')
if page.count('<footer>') != 1:
    print('Home page has no single <footer>, so it was left alone.')
else:
    with open(os.path.join(proj, '_to_delete', 'landing-index-backup.html'), 'w', encoding='utf-8', newline='') as f:
        f.write(old)
    ftp.storbinary('STOR index.html', io.BytesIO(page.replace('<footer>', block + '<footer>').encode('utf-8')))
    print('added questions to the home page')
ftp.quit()
print('Check: https://sidebooker.com/sitemap.php')
