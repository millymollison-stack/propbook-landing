#!/bin/bash
# Pushes the new Worker to Cloudflare (manage-custom-domain is already deployed).
printf '\nPaste your new Supabase secret key, then press Enter. It stays hidden: '
read -rs KEY; echo
KEY=$(printf '%s' "$KEY" | grep -o 'sb_secret_[A-Za-z0-9_-]*' | head -1)
[ -n "$KEY" ] || { echo "That did not look like a secret key (sb_secret_...). Copy it again and re-run."; exit 1; }
if curl -s -X POST https://jtzagpbdrqfifdisxipr.supabase.co/functions/v1/manage-custom-domain \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{"action":"deploy_worker"}' | grep -q '"success": *true'
then echo "SUCCESS. Tell Claude it worked, then delete the temp key."
else echo "FAILED. Tell Claude it said FAILED."
fi
