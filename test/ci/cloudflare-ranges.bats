#!/usr/bin/env bats

setup() {
  repo_root="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
  config="$BATS_TEST_TMPDIR/nginx.conf.erb"
  export PUBLISHED="$BATS_TEST_TMPDIR/published"
  mkdir "$BATS_TEST_TMPDIR/bin" "$PUBLISHED"

  # A curl stub that reads ips-v4 and ips-v6 from $PUBLISHED.
  cat > "$BATS_TEST_TMPDIR/bin/curl" << 'EOF'
#!/usr/bin/env bash
cat "$PUBLISHED/${!###*/}"
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/curl"
  PATH="$BATS_TEST_TMPDIR/bin:$PATH"

  # Cloudflare publishes the lists without a newline at the end.
  printf '198.51.100.0/24\n192.0.2.0/24' > "$PUBLISHED/ips-v4"
  printf '2001:db8::/32' > "$PUBLISHED/ips-v6"
  cat > "$config" << 'EOF'
  set_real_ip_from 10.0.0.0/8;
  set_real_ip_from 192.0.2.0/24;
  set_real_ip_from 198.51.100.0/24;
  set_real_ip_from 2001:db8::/32;
EOF
}

check_ranges() {
  run "$repo_root/scripts/check-cloudflare-ranges.sh" "$config"
}

@test "the check passes when the config has the published ranges" {
  check_ranges
  [ "$status" -eq 0 ]
}

@test "the check reports a published range that is not in the config" {
  printf '\n203.0.113.0/24' >> "$PUBLISHED/ips-v4"
  check_ranges
  [ "$status" -eq 1 ]
  [[ "$output" == *"+203.0.113.0/24"* ]]
}

@test "the check reports a range that Cloudflare no longer publishes" {
  printf '192.0.2.0/24' > "$PUBLISHED/ips-v4"
  check_ranges
  [ "$status" -eq 1 ]
  [[ "$output" == *"-198.51.100.0/24"* ]]
}

@test "the check finds an extra range on a line with a tab" {
  printf '\tset_real_ip_from\t203.0.113.0/24;\n' >> "$config"
  check_ranges
  [ "$status" -eq 1 ]
  [[ "$output" == *"-203.0.113.0/24"* ]]
}

@test "the check finds an extra range after another directive on the same line" {
  echo '  set_real_ip_from 10.0.0.0/8; set_real_ip_from 203.0.113.0/24;' >> "$config"
  check_ranges
  [ "$status" -eq 1 ]
  [[ "$output" == *"-203.0.113.0/24"* ]]
}

@test "the check ignores a range in a comment" {
  echo '  # set_real_ip_from 203.0.113.0/24;' >> "$config"
  check_ranges
  [ "$status" -eq 0 ]
}

@test "a failed download is not reported as a changed list" {
  rm "$PUBLISHED/ips-v6"
  check_ranges
  [ "$status" -eq 2 ]
  [[ "$output" == *"ips-v6 failed"* ]]
}

@test "a response that is not a list is not reported as a changed list" {
  echo '<html>Just a moment...</html>' > "$PUBLISHED/ips-v4"
  check_ranges
  [ "$status" -eq 2 ]
  [[ "$output" == *"did not return a list of ranges"* ]]
}

@test "a config without Cloudflare ranges stops the check" {
  echo '  set_real_ip_from 10.0.0.0/8;' > "$config"
  check_ranges
  [ "$status" -eq 2 ]
  [[ "$output" == *"contains no Cloudflare ranges"* ]]
}
