#!/usr/bin/env bash
# Compares the Cloudflare ranges in the nginx config with the published lists.
# Exit status: 0 for no difference, 1 for a difference, 2 if the check cannot run.
set -euo pipefail
export LC_ALL=C

config="${1:-config/nginx.conf.erb}"

fail() {
  echo "Cannot check the Cloudflare ranges: $1" >&2
  exit 2
}

published=""
for version in 4 6; do
  url="https://www.cloudflare.com/ips-v$version"
  ranges=$(curl -fsS --retry 3 --max-time 30 "$url") || fail "the download of $url failed"
  if [ -z "$ranges" ] || grep -qvE '^[0-9a-f.:]+/[0-9]+$' <<< "$ranges"; then
    fail "$url did not return a list of ranges"
  fi
  published+="$ranges"$'\n'
done

# 10.0.0.0/8 is the Heroku router range.
configured=$(sed 's/#.*//' "$config" | grep -oE 'set_real_ip_from[[:space:]]+[^;]+' |
  sed -E 's/^set_real_ip_from[[:space:]]+//' | grep -vxF '10.0.0.0/8' | sort) ||
  fail "$config contains no Cloudflare ranges"

if ! diff -u --label "$config" --label "published by Cloudflare" \
  <(echo "$configured") <(printf '%s' "$published" | sort); then
  echo "The Cloudflare ranges changed. To update $config, see docs/deployment.md." >&2
  exit 1
fi

echo "The Cloudflare ranges are up to date."
