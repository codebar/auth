#!/bin/bash
# Run the e2e tests through nginx, with the port layout of bin/start.sh:
# nginx on the public port, the app on the next one.
# Arguments go to Playwright. Needs Docker with host networking (Linux).
set -euo pipefail

cd "$(dirname "$0")/.."

PUBLIC_PORT=3001
APP_PORT=$((PUBLIC_PORT + 1))
NGINX_CONTAINER="auth-e2e-nginx-$$"

# If a different app has the port, the tests can pass against that app.
for port in "$PUBLIC_PORT" "$APP_PORT"; do
  if (: <"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Port $port is in use"
    exit 1
  fi
done

work_dir=$(mktemp -d)
app_pid=""

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    echo "--- nginx log"
    docker logs "$NGINX_CONTAINER" 2>&1 || true
    echo "--- application log"
    cat "$work_dir/app.log" 2>&1 || true
  fi
  if [ -n "$app_pid" ]; then
    kill "$app_pid" 2>/dev/null || true
  fi
  docker rm -f "$NGINX_CONTAINER" >/dev/null 2>&1 || true
  rm -rf "$work_dir"
  exit "$status"
}
trap cleanup EXIT

wait_for_app() {
  local headers
  for _ in {1..30}; do
    if ! kill -0 "$app_pid" 2>/dev/null; then
      echo "The app stopped before it was ready"
      return 1
    fi
    # nginx drops the default curl user agent.
    if headers=$(curl -s --max-time 2 -A 'Mozilla/5.0' -o /dev/null -D - "http://127.0.0.1:$PUBLIC_PORT/health?type=startup") &&
      grep -q '^HTTP/1.1 200 ' <<<"$headers" &&
      grep -qi '^server: nginx' <<<"$headers"; then
      return 0
    fi
    sleep 1
  done
  echo "The app did not answer through nginx after 30 attempts"
  return 1
}

# The app sees each request from nginx as local, so nginx must listen on the
# loopback address only. If not, other machines can read the dev magic links.
PORT=$PUBLIC_PORT ruby -rerb -e 'puts ERB.new(File.read("config/nginx.conf.erb")).result' |
  sed "s/listen $PUBLIC_PORT;/listen 127.0.0.1:$PUBLIC_PORT;/" >"$work_dir/nginx.conf"
if ! grep -q "listen 127.0.0.1:$PUBLIC_PORT;" "$work_dir/nginx.conf"; then
  echo "Could not bind nginx to the loopback address, check the listen line in config/nginx.conf.erb"
  exit 1
fi

PORT=$APP_PORT node src/index.js >"$work_dir/app.log" 2>&1 &
app_pid=$!
docker run -d --name "$NGINX_CONTAINER" --entrypoint nginx --network host \
  -v "$work_dir/nginx.conf:/etc/nginx/nginx.conf:ro" \
  nginx:alpine -c /etc/nginx/nginx.conf >/dev/null

wait_for_app
E2E_THROUGH_NGINX=1 npx playwright test --reporter=list "$@"
