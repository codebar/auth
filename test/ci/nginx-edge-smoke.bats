#!/usr/bin/env bats
# shellcheck shell=bash
# shellcheck disable=SC2154 # Bats assigns BATS_TEST_DIRNAME, BATS_TEST_NUMBER, and BATS_TEST_TMPDIR.

setup() {
  repo_root="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
  # NGINX_ERB lets a baseline check render an older template without editing it.
  nginx_erb="${NGINX_ERB:-$repo_root/config/nginx.conf.erb}"
  echo_stub="$repo_root/test/ci/fixtures/echo-target.rb"
  nginx_container=""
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
}

start_nginx() {
  local port=$1
  local config="$BATS_TEST_TMPDIR/nginx.conf"
  PORT="$port" ruby -rerb -e 'File.write(ARGV[1], ERB.new(File.read(ARGV[0])).result)' "$nginx_erb" "$config" || return
  nginx_container="auth-nginx-smoke-$BATS_TEST_NUMBER-$$"
  readiness_path="/$nginx_container-ready"
  docker run -d --entrypoint nginx --name "$nginx_container" --network host \
    -v "$config:/etc/nginx/nginx.conf:ro" \
    nginx:alpine -c /etc/nginx/nginx.conf > /dev/null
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
