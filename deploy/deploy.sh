#!/usr/bin/env bash
# Installed on the VPS as /usr/local/bin/petcare-deploy (root-owned) by bootstrap-vps.sh.
# CI reaches it only through the petcare-ci SSH key:  ssh petcare-ci@<vps> "deploy <commit sha>"
# CI sends its short-lived GITHUB_TOKEN on stdin; it is used for this pull only and never stored.
# Pulls that commit's images, refuses a compose.yaml the owner has not approved, starts them, waits for /api/ready, and rolls back on failure.
set -euo pipefail

dir="${PETCARE_DEPLOY_DIR:-/opt/pprasai/projects/petcare}" # overridden only by the tests; sudo drops it
registry=ghcr.io/pprasai
tag="${1:-}"
if [[ ! "$tag" =~ ^[0-9a-f]{40}$ || $# -ne 1 ]]; then
  echo "usage: petcare-deploy <40-character commit sha>" >&2
  exit 2
fi

cd "$dir"
exec 9>"$dir/.deploy.lock"
flock -w 900 9
[[ -f .env ]] || { echo "$dir/.env is missing; create it first (deploy/README.md)" >&2; exit 1; }

prev=$(cat .deployed-tag 2>/dev/null || true)

# Registry login for this run only. The token is the CI job's own GITHUB_TOKEN (expires with the
# job). It is written only to a root-only folder on /run, which is in memory (tmpfs), never to disk,
# and the folder is deleted on exit. Docker's "stored unencrypted" warning refers to that file.
token=""
if [[ ! -t 0 ]]; then IFS= read -r token || true; fi
pull_config="${DOCKER_CONFIG:-$HOME/.docker}"
if [[ -n "$token" ]]; then
  pull_config=$(mktemp -d -p /run petcare-pull.XXXXXX)
  trap 'rm -rf "$pull_config"' EXIT
  if ! out=$(printf '%s' "$token" | DOCKER_CONFIG="$pull_config" docker login ghcr.io -u github-actions --password-stdin 2>&1); then
    echo "$out" >&2
    exit 1
  fi
fi
unset token

echo "Pulling $tag"
DOCKER_CONFIG="$pull_config" docker pull -q "$registry/petcare-api:$tag" >/dev/null
DOCKER_CONFIG="$pull_config" docker pull -q "$registry/petcare-web:$tag" >/dev/null

# compose.yaml decides what the containers may reach on this server, and docker compose runs as root. So the file that comes with
# the image is only compared, as data, with the copy the owner approved here. Any difference stops the deploy before anything changes.
approved=compose.approved.yaml
approve_help="To approve: read the change on main, then install that file as $dir/$approved (deploy/README.md, Approving a compose change)."

take_approved_compose() {
  if [[ ! -f "$approved" ]]; then
    echo "$dir/$approved is missing. Nothing was changed. $approve_help" >&2
    return 1
  fi
  docker run --rm --entrypoint cat --network none --cap-drop ALL "$registry/petcare-api:$tag" /app/deploy/compose.yaml >compose.yaml.new
  if ! cmp -s "$approved" compose.yaml.new; then
    echo "compose.yaml of $tag is not the approved one. Nothing was changed. $approve_help" >&2
    diff -u "$approved" compose.yaml.new | cat -v >&2 || true
    rm -f compose.yaml.new
    return 1
  fi
  if [[ -f compose.yaml ]]; then cp compose.yaml compose.prev.yaml; fi
  mv compose.yaml.new compose.yaml
}

take_approved_compose

PETCARE_TAG="$tag" docker compose up -d --remove-orphans

for _ in $(seq 1 45); do
  if curl -fsS -o /dev/null http://127.0.0.1:8002/api/ready; then
    echo "$tag" >.deployed-tag
    docker image prune -f --filter "until=168h" >/dev/null || true
    echo "Deployed $tag"
    exit 0
  fi
  sleep 2
done

echo "Health check failed for $tag. Last API logs:" >&2
PETCARE_TAG="$tag" docker compose logs --no-color --tail 80 api >&2 || true
if [[ -n "$prev" && -f compose.prev.yaml ]]; then
  cp compose.prev.yaml compose.yaml
  PETCARE_TAG="$prev" docker compose up -d --remove-orphans
  echo "Rolled back to $prev" >&2
fi
exit 1
