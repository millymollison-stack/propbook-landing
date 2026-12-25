#!/usr/bin/env python3
"""Upload sitemap.php and llms.txt to the propbook.pro web root. Touches nothing else."""
import os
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
for name in ('sitemap.php', 'llms.txt'):
    with open(os.path.join(proj, 'public', 'landing', name), 'rb') as f:
        ftp.storbinary(f'STOR {name}', f)
    print('uploaded', name)
ftp.quit()
print('Check: https://www.propbook.pro/sitemap.php')
