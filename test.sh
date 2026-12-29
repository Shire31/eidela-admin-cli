#!/bin/sh
set -eu
root=$(CDPATH='' cd -- "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
cat > "$tmp/cloudflared" <<'EOF'
#!/bin/sh
printf '<%s>\n' "$@"
EOF
chmod +x "$tmp/cloudflared"
PATH="$tmp:$PATH"
export PATH EIDELA_ADMIN_ORIGIN=https://admin.example.com
run() { sh "$root/eidela-admin" "$@"; }
reject() { if run "$@" > /dev/null 2>&1; then echo "意外接受: $*" >&2; exit 1; fi; }
assert_line() { printf '%s\n' "$actual" | grep -Fqx -- "$1"; }

run --help | grep -q '用法'
actual=$(run login)
assert_line '<https://admin.example.com>'
assert_line '<--quiet>'
actual=$(run get '/api/example?next=%2F&x=1')
assert_line '<https://admin.example.com/api/example?next=%2F&x=1>'
assert_line '<--no-location>'
assert_line '<GET>'
if printf '%s\n' "$actual" | grep -Fq '<Origin:'; then
  echo 'GET 不应带 Origin' >&2
  exit 1
fi

printf '{}\n' > "$tmp/body file.json"
for method in POST PUT PATCH DELETE; do
  actual=$(run request "$method" /api/rules/changes "$tmp/body file.json")
  assert_line "<$method>"
  assert_line '<https://admin.example.com/api/rules/changes>'
  assert_line '<Origin: https://admin.example.com>'
  assert_line '<Content-Type: application/json>'
  assert_line "<@$tmp/body file.json>"
done
actual=$(printf '%s\n' '{"query":"客厅"}' | run request POST /api/cases/search -)
assert_line '<https://admin.example.com/api/cases/search>'
assert_line '<Origin: https://admin.example.com>'
assert_line '<Content-Type: application/json>'
assert_line '<--data-binary>'
assert_line '<@->'
reject request GET /api/cases/search/schema -
reject request POST /api/cases/search "$tmp/missing.json"
actual=$(run request DELETE /api/example)
assert_line '<Origin: https://admin.example.com>'
reject get '//other.example/foo'
reject get 'https://other.example/foo'
reject get '/api/x y'
reject request GET /api/example "$tmp/body file.json"
reject login --debug
reject request --next /api/example
reject release plan media
EIDELA_ADMIN_ORIGIN='https://trusted.example@other.example' reject get /api/example
EIDELA_ADMIN_ORIGIN='https://trusted.example/path' reject get /api/example
EIDELA_ADMIN_ORIGIN='http://trusted.example' reject get /api/example
printf '所有本地测试通过。\n'
