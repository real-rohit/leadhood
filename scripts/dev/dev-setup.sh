#!/usr/bin/env bash
# VentaIQ developer setup: prod SSH + Coolify + VentaIQ MCP in one go.
#
#   bash scripts/dev/dev-setup.sh
#
# Before you run it:
#   1. You are a member of the VentaIQ workspace and the CTO marked you as a developer
#      (System Console → Developers).
#   2. You saved a passkey in VentaIQ (the passkey button in the header, or Settings → Passkeys) on https://app.ventaiq.ai.
#
# What it does (safe to run again; it only fixes what is missing):
#   - makes ~/.ssh/ventaiq_ed25519 if you do not have it (the private key never leaves this computer)
#   - prints a code and opens VentaIQ; you approve with your passkey
#   - uploads ONLY the public key; the prod server picks it up within about a minute
#   - writes a "Host ventaiq-prod" block in ~/.ssh/config (between VentaIQ markers)
#   - adds the VentaIQ MCP server to Claude Code (or prints the URL for other AI tools)
#   - asks VentaIQ for your Coolify account (the CTO sends the invite)
#
# SSH to prod is full prod power (Docker on the box). Your access is removed with one click
# when you leave, so keep the key on this computer only. Developers do NOT get AWS access
# (scripts/dev/aws-setup.sh is the owner's).
#
# Env overrides: VENTAIQ_API_URL (default https://api.ventaiq.ai), VENTAIQ_SSH_KEY.
set -euo pipefail

API="${VENTAIQ_API_URL:-https://api.ventaiq.ai}"
API="${API%/}/api"
KEY="${VENTAIQ_SSH_KEY:-$HOME/.ssh/ventaiq_ed25519}"
SSH_CONFIG="$HOME/.ssh/config"
BEGIN_MARK="# BEGIN VENTAIQ DEV ACCESS (managed by scripts/dev/dev-setup.sh)"
END_MARK="# END VENTAIQ DEV ACCESS"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31mError: %s\033[0m\n' "$*" >&2; exit 1; }

for tool in curl ssh ssh-keygen; do
  command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed."
done
if command -v python3 >/dev/null 2>&1; then JSON=python3
elif command -v node >/dev/null 2>&1; then JSON=node
else die "python3 or node is needed to read the server's answers."
fi

# json <field.path> : reads JSON on stdin, prints one field ('' when missing).
json() {
  if [[ $JSON == python3 ]]; then
    python3 -c 'import json,sys
v=json.load(sys.stdin)
for k in sys.argv[1].split("."):
    v=v.get(k) if isinstance(v,dict) else None
print("" if v is None else (json.dumps(v) if isinstance(v,(dict,list)) else v))' "$1"
  else
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let v=JSON.parse(s);for(const k of process.argv[1].split("."))v=v&&typeof v==="object"?v[k]:undefined;console.log(v==null?"":typeof v==="object"?JSON.stringify(v):v)})' "$1"
  fi
}

# jstr <text> : a JSON string literal.
jstr() {
  if [[ $JSON == python3 ]]; then python3 -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$1"
  else node -e 'console.log(JSON.stringify(process.argv[1]))' "$1"; fi
}

# api <METHOD> <path> [json-body] : prints the body; fails with the server's message.
TOKEN=""
api() {
  local method=$1 path=$2 body=${3:-} out code
  local args=(-sS -X "$method" -H 'Content-Type: application/json' -H 'Accept: application/json' --max-time 30 -w '\n%{http_code}')
  [[ -n $TOKEN ]] && args+=(-H "Authorization: Bearer $TOKEN")
  [[ -n $body ]] && args+=(--data "$body")
  out=$(curl "${args[@]}" "$API$path") || die "Could not reach $API. Check your internet."
  code=${out##*$'\n'}
  out=${out%$'\n'*}
  if [[ $code -ge 400 ]]; then
    local msg
    msg=$(printf '%s' "$out" | json message 2>/dev/null || true)
    die "${msg:-Server answered $code}"
  fi
  printf '%s' "$out"
}

# ---------------------------------------------------------------- 1. SSH key
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
if [[ -f $KEY ]]; then
  say "1/6 SSH key: using $KEY"
else
  say "1/6 SSH key: making $KEY (ed25519)"
  ssh-keygen -q -t ed25519 -a 64 -f "$KEY" -C "$(whoami)@$(hostname -s)-ventaiq" -N ''
  echo "    No passphrase was set. To add one: ssh-keygen -p -f $KEY"
fi
[[ -f "$KEY.pub" ]] || ssh-keygen -y -f "$KEY" >"$KEY.pub"
chmod 600 "$KEY"
PUB=$(cat "$KEY.pub")

# ---------------------------------------------------------------- 2. sign in (device code + passkey)
say "2/6 Sign in to VentaIQ"
client=$(printf '{"clientInfo":{"hostname":%s,"os":%s,"user":%s,"tool":"dev-setup.sh"}}' \
  "$(jstr "$(hostname -s)")" "$(jstr "$(uname -sr)")" "$(jstr "$(whoami)")")
start=$(api POST /dev-access/device/start "$client")
DEVICE=$(printf '%s' "$start" | json deviceCode)
CODE=$(printf '%s' "$start" | json userCode)
URL=$(printf '%s' "$start" | json verificationUrlComplete)
INTERVAL=$(printf '%s' "$start" | json interval)
echo
echo "    Your code:  $CODE"
echo "    Open:       $URL"
echo "    Check the code matches, then press \"Approve with passkey\"."
if command -v open >/dev/null 2>&1; then open "$URL" >/dev/null 2>&1 || true
elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 || true
fi
printf '    Waiting for approval'
deadline=$(( $(date +%s) + 600 ))
while :; do
  sleep "${INTERVAL:-3}"
  poll=$(api POST /dev-access/device/poll "{\"deviceCode\":$(jstr "$DEVICE")}")
  status=$(printf '%s' "$poll" | json status)
  case $status in
    pending) printf '.' ;;
    approved) TOKEN=$(printf '%s' "$poll" | json token); echo " approved."; break ;;
    denied) echo; die "The request was denied in the browser." ;;
    expired) echo; die "The code expired. Run the script again." ;;
    revoked) echo; die "You are not (or no longer) a VentaIQ developer. Ask the CTO (System Console → Developers)." ;;
    no_passkey) echo; die "No passkey on your VentaIQ account. Open VentaIQ, click the passkey button in the header to set one up, then run this script again." ;;
    *) echo; die "Unexpected answer: $status. Run the script again." ;;
  esac
  [[ $(date +%s) -lt $deadline ]] || { echo; die "Timed out. Run the script again."; }
done
me=$(api GET /dev-access/me)
HOST=$(printf '%s' "$me" | json prodHost)
SSH_USER=$(printf '%s' "$me" | json sshUser)
MCP_URL=$(printf '%s' "$me" | json mcpUrl)
COOLIFY_URL=$(printf '%s' "$me" | json coolify.url)
echo "    Signed in as $(printf '%s' "$me" | json user.name) <$(printf '%s' "$me" | json user.email)>"

# ---------------------------------------------------------------- 3. upload the public key
say "3/6 Upload the public key"
added=$(api POST /dev-access/ssh-keys "{\"publicKey\":$(jstr "$PUB")}")
FP=$(printf '%s' "$added" | json fingerprint)
if [[ $(printf '%s' "$added" | json added) == "True" || $(printf '%s' "$added" | json added) == "true" ]]; then
  echo "    Saved $FP"
else
  echo "    Already saved: $FP"
fi

# ---------------------------------------------------------------- 4. ~/.ssh/config
say "4/6 SSH config: Host ventaiq-prod"
touch "$SSH_CONFIG" && chmod 600 "$SSH_CONFIG"
block=$(cat <<EOF
$BEGIN_MARK
# VentaIQ prod (Coolify box). Full prod power: be careful.
#   ssh ventaiq-prod
# Database tunnel (Postgres runs in a Docker container; find its IP first):
#   ssh ventaiq-prod "docker ps --filter ancestor=postgres --format '{{.Names}}'"
#   ssh ventaiq-prod "docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' <container>"
#   ssh -N -L 5434:<container-ip>:5432 ventaiq-prod     # then: psql -h localhost -p 5434 -U postgres
Host ventaiq-prod
  HostName $HOST
  User $SSH_USER
  IdentityFile $KEY
  IdentitiesOnly yes
  ServerAliveInterval 30
  ForwardAgent no
$END_MARK
EOF
)
tmp=$(mktemp)
# Keep everything outside our markers as it is; replace (or add) our block.
awk -v b="$BEGIN_MARK" -v e="$END_MARK" '
  $0 == b { skip = 1; next }
  $0 == e { skip = 0; next }
  !skip { print }
' "$SSH_CONFIG" >"$tmp"
# Our block goes first so it wins over wildcard Host entries below it.
{ printf '%s\n\n' "$block"; sed -e '/./,$!d' "$tmp"; } >"$tmp.new"
if cmp -s "$tmp.new" "$SSH_CONFIG"; then echo "    Already up to date."
else
  cp "$SSH_CONFIG" "$SSH_CONFIG.bak.ventaiq" 2>/dev/null || true
  mv "$tmp.new" "$SSH_CONFIG" && chmod 600 "$SSH_CONFIG"
  echo "    Written (backup: $SSH_CONFIG.bak.ventaiq)"
fi
rm -f "$tmp" "$tmp.new"

# ---------------------------------------------------------------- 5. VentaIQ MCP
say "5/6 VentaIQ MCP for your AI tool"
if command -v claude >/dev/null 2>&1; then
  if claude mcp get ventaiq >/dev/null 2>&1; then
    echo "    Claude Code already has \"ventaiq\"."
  else
    claude mcp add --transport http --scope user ventaiq "$MCP_URL" >/dev/null &&
      echo "    Added \"ventaiq\" to Claude Code. The first time you use it, sign in to VentaIQ in the browser it opens."
  fi
else
  echo "    Claude Code is not installed. Add this MCP server in your AI tool (it signs in with VentaIQ by itself):"
fi
echo "    MCP URL: $MCP_URL"
echo "    (Cursor: Settings → MCP → Add → URL.  Codex / others: an HTTP MCP server with that URL.)"

# ---------------------------------------------------------------- 6. Coolify
say "6/6 Coolify account"
cool=$(api POST /dev-access/coolify/request)
cstatus=$(printf '%s' "$cool" | json status)
case $cstatus in
  active) echo "    You have a Coolify account: $COOLIFY_URL" ;;
  invited) echo "    You were invited: check your email for the Coolify invite, then sign in at $COOLIFY_URL" ;;
  *) echo "    Asked VentaIQ for your Coolify account. The CTO sends the invite to your email ($COOLIFY_URL)." ;;
esac

# ---------------------------------------------------------------- check SSH
say "Checking SSH (the server syncs keys every minute)"
ok=0
for _ in $(seq 1 12); do
  if ssh -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new ventaiq-prod true 2>/dev/null; then ok=1; break; fi
  printf '.'
  sleep 10
done
echo
if [[ $ok == 1 ]]; then echo "    ssh ventaiq-prod works."
else echo "    Not yet. Try \"ssh ventaiq-prod\" again in a minute. If it still fails, ask the CTO to check System Console → Developers."
fi

say "Done. Next:"
echo "  - ssh ventaiq-prod                (prod shell; be careful)"
echo "  - Coolify:  $COOLIFY_URL"
echo "  - MCP:      ask your AI \"list my VentaIQ tasks\" to check the connection"
echo "  - Running this script again is safe."
