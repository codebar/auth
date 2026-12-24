#!/usr/bin/env bats
# shellcheck shell=bash
# shellcheck disable=SC2154 # Bats assigns BATS_TEST_DIRNAME, BATS_TEST_NUMBER, and BATS_TEST_TMPDIR.

setup() {
  repo_root="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
  # NGINX_ERB lets a baseline check render an older template without editing it.
  nginx_erb="${NGINX_ERB:-$repo_root/config/nginx.conf.erb}"
  echo_stub="$repo_root/test/ci/fixtures/echo-target.rb"
  nginx_container=""
  router_network=""
  helper_containers=()
  cloudflare_1=172.64.0.1
  cloudflare_2=172.64.0.2
  stub_pid=""
  user_agent="Mozilla/5.0 (X11; Linux x86_64)"
}

teardown() {
  if [ -n "$stub_pid" ]; then
    kill "$stub_pid" 2> /dev/null || true
    wait "$stub_pid" 2> /dev/null || true
  fi
  if [ -n "$nginx_container" ]; then
    docker rm -f "$nginx_container" > /dev/null 2>&1 || true
  fi
  if [ "${#helper_containers[@]}" -gt 0 ]; then
    docker rm -f "${helper_containers[@]}" > /dev/null 2>&1 || true
  fi
  if [ -n "$router_network" ]; then
    docker network rm "$router_network" > /dev/null 2>&1 || true
  fi
}

render_config() {
  local port=$1 config=$2
  PORT="$port" ruby -rerb -e 'File.write(ARGV[1], ERB.new(File.read(ARGV[0])).result)' "$nginx_erb" "$config"
}

start_nginx() {
  local port=$1
  local config="$BATS_TEST_TMPDIR/nginx.conf"
  render_config "$port" "$config" || return
  nginx_container="auth-nginx-smoke-$BATS_TEST_NUMBER-$$"
  readiness_path="/$nginx_container-ready"
  docker run -d --entrypoint nginx --name "$nginx_container" --network host \
    -v "$config:/etc/nginx/nginx.conf:ro" \
    nginx:alpine -c /etc/nginx/nginx.conf > /dev/null
}

# Two client containers stand in for the Heroku routers, which connect from
# addresses in 10.0.0.0/8.
start_nginx_behind_routers() {
  local subnet=10.213.129.0/24
  local prefix="auth-nginx-smoke-$BATS_TEST_NUMBER-$$"
  local config="$BATS_TEST_TMPDIR/nginx.conf"

  render_config 8080 "$config" || return
  router_network="$prefix-net"
  if ! docker network create --subnet "$subnet" "$router_network" > /dev/null; then
    echo "FAIL: could not create a Docker network at $subnet; remove any leftover auth-nginx-smoke-*-net network" >&2
    return 1
  fi

  router_1="$prefix-router-1"
  router_2="$prefix-router-2"
  router_1_address=10.213.129.11
  helper_containers=("$router_1" "$router_2")
  docker run -d --entrypoint sleep --name "$router_1" --network "$router_network" \
    --ip "$router_1_address" nginx:alpine 300 > /dev/null || return
  docker run -d --entrypoint sleep --name "$router_2" --network "$router_network" \
    --ip 10.213.129.12 nginx:alpine 300 > /dev/null || return

  nginx_container="$prefix"
  readiness_path="/$nginx_container-ready"
  router_base=http://10.213.129.10:8080
  docker run -d --entrypoint nginx --name "$nginx_container" --network "$router_network" \
    --ip 10.213.129.10 -v "$config:/etc/nginx/nginx.conf:ro" \
    nginx:alpine -c /etc/nginx/nginx.conf > /dev/null || return
  wait_for_nginx "$router_base"
}

# An upstream in the network namespace of nginx that returns X-Client-IP.
start_client_ip_upstream() {
  local config="$BATS_TEST_TMPDIR/upstream.conf"
  local upstream="$nginx_container-upstream"
  local attempt status
  echo 'events {} http { server { listen 127.0.0.1:8081; return 200 "$http_x_client_ip"; } }' > "$config"
  helper_containers+=("$upstream")
  docker run -d --entrypoint nginx --name "$upstream" --network "container:$nginx_container" \
    -v "$config:/etc/nginx/nginx.conf:ro" nginx:alpine -g 'daemon off;' > /dev/null || return
  for ((attempt = 1; attempt <= 30; attempt++)); do
    status=$(curl -A "$user_agent" -s --max-time 2 -o /dev/null -w '%{http_code}' "$router_base/" || true)
    if [ "$status" = 200 ]; then
      return 0
    fi
    sleep 0.5
  done
  echo "FAIL: the X-Client-IP upstream did not answer after 30 attempts" >&2
  docker logs "$upstream" >&2 || true
  return 1
}

assert_client_ip() {
  local expected=$1 forwarded_for=$2
  local actual
  actual=$(docker exec "$router_1" curl -A "$user_agent" -s --max-time 5 \
    -H "X-Client-IP: 198.51.100.1" -H "X-Forwarded-For: $forwarded_for" "$router_base/login")
  assert_equal "$expected" "$actual" "X-Client-IP for '$forwarded_for'"
}

# A fresh allowance accepts exactly 21 immediate requests: one plus the burst.
# There is no upstream, so 502 means accepted and 503 means over the limit.
send_batch() {
  local router=$1 forwarded_for=$2
  local statuses
  statuses=$(docker exec "$router" curl -A "$user_agent" -s --max-time 5 -o /dev/null \
    -w '%{http_code}\n' -H "X-Forwarded-For: $forwarded_for" "$router_base/login?n=[1-21]")
  accepted=$(grep -c '^502$' <<< "$statuses" || true)
  rejected=$(grep -c '^503$' <<< "$statuses" || true)
  assert_equal 21 "$((accepted + rejected))" "502 and 503 responses for '$forwarded_for'"
}

assert_fresh_allowance() {
  send_batch "$@"
  assert_equal 21 "$accepted" "accepted requests for '$2'"
}

assert_used_allowance() {
  send_batch "$@"
  if [ "$rejected" -eq 0 ]; then
    echo "FAIL: no request for '$2' was over the limit" >&2
    return 1
  fi
}

wait_for_nginx() {
  local base=$1
  local attempt
  for ((attempt = 1; attempt <= 30; attempt++)); do
    if curl -A "$user_agent" -s --max-time 2 -o /dev/null "$base$readiness_path"; then
      return 0
    fi
    sleep 0.5
  done
  echo "FAIL: nginx did not answer on $base after 30 attempts" >&2
  docker logs "$nginx_container" >&2 || true
  return 1
}

start_echo_stub() {
  local port=$1
  local base="http://127.0.0.1:$port"
  local attempt body
  ruby "$echo_stub" "$port" > "$BATS_TEST_TMPDIR/stub.log" 2>&1 3>&- &
  stub_pid=$!
  for ((attempt = 1; attempt <= 30; attempt++)); do
    body=$(curl -s --max-time 2 "$base/stub-ready" || true)
    if [ "$body" = "/stub-ready" ]; then
      return 0
    fi
    sleep 0.5
  done
  echo "FAIL: echo stub did not answer on $base after 30 attempts" >&2
  cat "$BATS_TEST_TMPDIR/stub.log" >&2 || true
  return 1
}

collect_logs() {
  if ! docker stop --time 15 "$nginx_container" > /dev/null; then
    echo "FAIL: could not stop nginx" >&2
    return 1
  fi
  docker logs "$nginx_container" > "$BATS_TEST_TMPDIR/access.log" 2> "$BATS_TEST_TMPDIR/error.log"
  # A listener on the host port can answer the probe before nginx binds.
  if ! grep -Fq "\"GET $readiness_path HTTP/1.1\"" "$BATS_TEST_TMPDIR/access.log"; then
    echo "FAIL: the nginx container did not log its readiness request" >&2
    return 1
  fi
}

assert_equal() {
  local expected=$1 actual=$2 message=$3
  if [ "$actual" != "$expected" ]; then
    echo "FAIL: $message (expected '$expected', got '$actual')" >&2
    return 1
  fi
}

assert_status() {
  local url=$1 expected=$2
  local actual
  actual=$(curl -A "$user_agent" -s --max-time 5 -o /dev/null -w '%{http_code}' "$url")
  assert_equal "$expected" "$actual" "$url"
}

assert_proxied() {
  local base=$1 target=$2
  local response status body
  response=$(curl -A "$user_agent" -s --max-time 5 -w '\n%{http_code}' "$base$target")
  status=${response##*$'\n'}
  body=${response%$'\n'*}
  assert_equal 200 "$status" "$target pass-through status"
  assert_equal "$target" "$body" "$target as received by the upstream"
}

assert_marker_absent() {
  local marker=$1 access_log=$2 error_log=$3
  if grep -q "$marker" "$access_log" "$error_log"; then
    echo "FAIL: nginx logs expose $marker" >&2
    grep -n "$marker" "$access_log" "$error_log" || true
    return 1
  fi
}

@test "edge routing status matrix blocks scanner paths and passes valid routes" {
  set -euo pipefail
  local port=18080
  local base="http://127.0.0.1:$port"
  local path

  start_echo_stub "$((port + 1))"
  start_nginx "$port"
  wait_for_nginx "$base"

  for path in /.env /.env.local /.env.production /.git/config /key.pem /wp-login /backup /Dockerfile /__vite_rsc_findSourceMapURL /nested/whatever.conf; do
    assert_status "$base$path" 404
  done

  for path in /static/auth-client.js /static/codebar.css /login /health /api/auth/get-session /; do
    assert_proxied "$base" "$path"
  done

  collect_logs
}

@test "unavailable upstream logs path-only 502 without query or referrer" {
  set -euo pipefail
  local port=18082
  local base="http://127.0.0.1:$port"
  local verify_target='/api/auth/magic-link/verify?token=synthetic-nginx-query&callbackURL=%2Fprofile'
  local referrer="$base/api/auth/magic-link/verify?token=synthetic-nginx-referrer"
  local login_records marker status

  start_nginx "$port"
  wait_for_nginx "$base"

  assert_status "$base$verify_target" 502
  status=$(curl -A "$user_agent" -s --max-time 5 -o /dev/null -w '%{http_code}' \
    -H "Referer: $referrer" "$base/login?probe=synthetic-nginx-other")
  assert_equal 502 "$status" "referrer request without upstream"

  collect_logs

  if ! grep -Eq '"GET /api/auth/magic-link/verify HTTP/1\.1" 502 ' "$BATS_TEST_TMPDIR/access.log"; then
    echo "FAIL: missing path-only 502 access record for the verification request" >&2
    grep 'magic-link/verify' "$BATS_TEST_TMPDIR/access.log" >&2 || true
    return 1
  fi

  # This is the only /login request in this case, so exactly one path-only
  # record proves the referrer request reached the access log.
  login_records=$(grep -Ec '"GET /login HTTP/1\.1" 502 ' "$BATS_TEST_TMPDIR/access.log" || true)
  assert_equal 1 "$login_records" "path-only /login 502 records"

  for marker in synthetic-nginx-query synthetic-nginx-other synthetic-nginx-referrer; do
    assert_marker_absent "$marker" "$BATS_TEST_TMPDIR/access.log" "$BATS_TEST_TMPDIR/error.log"
  done
}

@test "echo upstream receives the original verification query" {
  set -euo pipefail
  local port=18084
  local base="http://127.0.0.1:$port"
  local verify_target='/api/auth/magic-link/verify?token=synthetic-nginx-query&callbackURL=%2Fprofile'

  start_echo_stub "$((port + 1))"
  start_nginx "$port"
  wait_for_nginx "$base"

  assert_proxied "$base" "$verify_target"

  collect_logs

  if ! grep -Eq '"GET /api/auth/magic-link/verify HTTP/1\.1" 200 ' "$BATS_TEST_TMPDIR/access.log"; then
    echo "FAIL: missing path-only 200 access record for the pass-through request" >&2
    grep 'magic-link/verify' "$BATS_TEST_TMPDIR/access.log" >&2 || true
    return 1
  fi
  assert_marker_absent synthetic-nginx-query "$BATS_TEST_TMPDIR/access.log" "$BATS_TEST_TMPDIR/error.log"
}

@test "two visitors behind one router address have separate allowances" {
  set -euo pipefail
  start_nginx_behind_routers

  assert_fresh_allowance "$router_1" "203.0.113.1"
  assert_fresh_allowance "$router_1" "203.0.113.2"
}

@test "one visitor behind two router addresses has one allowance" {
  set -euo pipefail
  start_nginx_behind_routers

  assert_fresh_allowance "$router_1" "203.0.113.1"
  assert_used_allowance "$router_2" "203.0.113.1"
}

@test "two visitors behind one Cloudflare address have separate allowances" {
  set -euo pipefail
  start_nginx_behind_routers

  assert_fresh_allowance "$router_1" "203.0.113.1, $cloudflare_1"
  assert_fresh_allowance "$router_1" "203.0.113.2, $cloudflare_1"
}

@test "one visitor behind two Cloudflare addresses has one allowance" {
  set -euo pipefail
  start_nginx_behind_routers

  assert_fresh_allowance "$router_1" "203.0.113.1, $cloudflare_1"
  assert_used_allowance "$router_2" "203.0.113.1, $cloudflare_2"
}

@test "a forged X-Forwarded-For value does not give a new allowance" {
  set -euo pipefail
  start_nginx_behind_routers

  assert_fresh_allowance "$router_1" "198.51.100.1, 203.0.113.1"
  assert_used_allowance "$router_1" "198.51.100.2, 203.0.113.1"
}

@test "a forged X-Forwarded-For value through Cloudflare does not give a new allowance" {
  set -euo pipefail
  start_nginx_behind_routers

  assert_fresh_allowance "$router_1" "198.51.100.1, 203.0.113.1, $cloudflare_1"
  assert_used_allowance "$router_1" "198.51.100.2, 203.0.113.1, $cloudflare_1"
}

@test "access records contain the router address and no forwarded address" {
  set -euo pipefail
  local address router_records rejected_records
  start_nginx_behind_routers

  assert_fresh_allowance "$router_1" "198.51.100.1, 203.0.113.1, $cloudflare_1"
  assert_used_allowance "$router_1" "198.51.100.1, 203.0.113.1, $cloudflare_1"

  collect_logs

  router_records=$(grep -c "^$router_1_address - .*\"GET /login HTTP/1.1\" 50[23] " "$BATS_TEST_TMPDIR/access.log" || true)
  assert_equal 42 "$router_records" "records that start with the router address"
  rejected_records=$(grep -c "^$router_1_address - .*\"GET /login HTTP/1.1\" 503 " "$BATS_TEST_TMPDIR/access.log" || true)
  assert_equal "$rejected" "$rejected_records" "records for rejected requests"
  for address in 198.51.100.1 203.0.113.1 "$cloudflare_1"; do
    assert_marker_absent "$address" "$BATS_TEST_TMPDIR/access.log" "$BATS_TEST_TMPDIR/error.log"
  done
}

@test "the upstream receives the visitor address in X-Client-IP" {
  set -euo pipefail
  start_nginx_behind_routers
  start_client_ip_upstream

  assert_client_ip 203.0.113.1 "198.51.100.1, 203.0.113.1"
  assert_client_ip 203.0.113.1 "198.51.100.1, 203.0.113.1, $cloudflare_1"
  assert_client_ip 2001:db8::1 "198.51.100.1, 2001:db8::1, $cloudflare_1"
}
