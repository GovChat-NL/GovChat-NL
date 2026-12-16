#!/usr/bin/env bash
# Proefinstallatie van de Helm-chart op een kind-cluster. CI draait dit in de
# workflow Helm-chart; lokaal kan het ook (zie docs/kubernetes.md).
#
#   tests/kubernetes/kind.sh installeer   # Secret, nepmodel en de chart installeren
#   tests/kubernetes/kind.sh rooktest     # alles draait, pagina's en een chat werken
#   tests/kubernetes/kind.sh diagnose     # toestand en logboeken bij een fout
#
# Verwacht een draaiend cluster (kubectl wijst ernaar) waarin de images met label
# ci al geladen zijn. Gebruikt alleen verzonnen gegevens.
set -euo pipefail

NS=${GOVCHAT_NAMESPACE:-govchat}
RELEASE=${GOVCHAT_RELEASE:-govchat}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WERK=${RUNNER_TEMP:-/tmp}/govchat-kind
mkdir -p "$WERK"

installeer() {
  kubectl create namespace "$NS" --dry-run=client -o yaml | kubectl apply -f -
  # Alleen de eerste keer: de databases en n8n houden de geheimen van hun eerste start.
  if ! kubectl -n "$NS" get secret govchat-geheimen >/dev/null 2>&1; then
    python3 "$ROOT/scripts/kubernetes-geheimen.py" "$WERK/geheimen.env" --alles
    kubectl -n "$NS" create secret generic govchat-geheimen --from-env-file="$WERK/geheimen.env"
    rm -f "$WERK/geheimen.env"
  fi
  kubectl -n "$NS" create configmap e2e-model-stub --from-file=server.js="$ROOT/tests/e2e/model-stub/server.js" \
    --dry-run=client -o yaml | kubectl apply -f -
  kubectl -n "$NS" apply -f "$ROOT/tests/kubernetes/model-stub.yaml"
  helm upgrade --install "$RELEASE" "$ROOT/charts/govchat-nl" -n "$NS" \
    -f "$ROOT/charts/govchat-nl/ci/kind-values.yaml" \
    --set-file 'files.litellm/config\.yaml'="$ROOT/tests/e2e/litellm.e2e.yaml" \
    --set networkPolicy.enabled=true
  echo "Wachten tot alles draait..."
  kubectl -n "$NS" rollout status deployment/e2e-model-stub --timeout=10m
  for set in mongodb redis meilisearch litellm-postgres n8n-postgres; do
    kubectl -n "$NS" rollout status "statefulset/$set" --timeout=15m
  done
  for deploy in litellm n8n n8n-runners n8n-openai-bridge govchat-overlay-admin librechat govchat-retention \
      librechat-proxy n8n-log-pruner; do
    kubectl -n "$NS" rollout status "deployment/$deploy" --timeout=15m
  done
  revision=$(helm -n "$NS" history "$RELEASE" -o json | python3 -c 'import json,sys; print(json.load(sys.stdin)[-1]["revision"])')
  job=$(kubectl -n "$NS" get jobs -l app.kubernetes.io/component=n8n-bootstrap -o name | grep "n8n-bootstrap-$revision-")
  kubectl -n "$NS" wait --for=condition=complete "$job" --timeout=20m
  # De job herstart n8n zodat de gepubliceerde workflows actief worden; wacht daarop.
  kubectl -n "$NS" rollout status deployment/n8n --timeout=15m
  echo "Installatie klaar."
}

poort() {
  # poort <service> <lokale poort> <poort in het cluster>
  kubectl -n "$NS" port-forward "service/$1" "$2:$3" >"$WERK/port-forward-$1.log" 2>&1 &
  for _ in $(seq 1 30); do
    if (echo >"/dev/tcp/127.0.0.1/$2") 2>/dev/null; then return 0; fi
    sleep 1
  done
  echo "port-forward naar $1 lukt niet" >&2
  cat "$WERK/port-forward-$1.log" >&2
  return 1
}

rooktest() {
  fouten=0
  helm test "$RELEASE" -n "$NS" --logs --timeout 5m

  # Geen pod is herhaaldelijk herstart of hangt.
  kubectl -n "$NS" get pods -o json | python3 -c '
import json, sys
fout = 0
for pod in json.load(sys.stdin)["items"]:
    name = pod["metadata"]["name"]
    phase = pod["status"].get("phase")
    if phase not in ("Running", "Succeeded"):
        print(f"FOUT: {name} staat op {phase}"); fout = 1
    for status in pod["status"].get("containerStatuses", []):
        if status.get("restartCount", 0) > 3:
            print(f"FOUT: {name}/{status['"'"'name'"'"']} is {status['"'"'restartCount'"'"']} keer herstart"); fout = 1
sys.exit(fout)
' || fouten=1

  # Pagina's en gepubliceerde bestanden via de proxy, zoals de rooktest van de end-to-end tests.
  poort librechat-proxy 13080 3080
  for pad in / /health /start/ /versimpelaar/ /vertaler/ /anonimiseren/ /transcriptie/ /beleidskompas/ \
      /govchat-overlay/minimal.css /govchat-overlay/src/overlay.js /govchat-overlay/apps.json \
      /govchat-overlay/manual-config.json; do
    code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: localhost' "http://127.0.0.1:13080$pad")
    if [ "$code" = 200 ]; then echo "OK   $pad"; else echo "FOUT $pad gaf $code"; fouten=1; fi
  done

  # Een vraag door de hele keten: bridge -> n8n (geïmporteerde workflows) -> LiteLLM -> nepmodel.
  poort e2e-model-stub 18080 8080
  poort n8n-openai-bridge 13333 3333
  curl -fsS -X POST http://127.0.0.1:18080/__e2e/reset >/dev/null
  curl -fsS -X POST http://127.0.0.1:18080/__e2e/script -H 'Content-Type: application/json' \
    -d '{"match":"hoofdstad","steps":[{"text":"De hoofdstad van Nederland is Amsterdam."}]}' >/dev/null
  token=$(kubectl -n "$NS" get secret govchat-geheimen -o jsonpath='{.data.N8N_OPENAI_BRIDGE_BEARER_TOKEN}' | base64 -d)
  antwoord=$(curl -sS --max-time 180 http://127.0.0.1:13333/v1/chat/completions \
    -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
    -H 'X-User-Id: kind-test' -H 'X-User-Email: test@example.test' -H 'X-Chat-Id: kind-rooktest' \
    -d '{"model":"luna","stream":false,"messages":[{"role":"user","content":"Wat is de hoofdstad van Nederland?"}]}' || true)
  if printf '%s' "$antwoord" | grep -q Amsterdam; then
    echo "OK   chat via bridge, n8n en LiteLLM"
  else
    echo "FOUT chat via bridge, n8n en LiteLLM gaf: $(printf '%s' "$antwoord" | head -c 2000)"
    fouten=1
  fi

  # Geen rechtenfouten in de logboeken (zoals tests/e2e/lib/rook.js).
  for deploy in librechat librechat-proxy govchat-overlay-admin n8n-openai-bridge n8n govchat-retention; do
    if kubectl -n "$NS" logs "deployment/$deploy" --all-containers --tail=-1 2>/dev/null |
        grep -E 'PermissionError|EACCES|Permission denied|permission denied|\(13: '; then
      echo "FOUT: rechtenfout in het logboek van $deploy"
      fouten=1
    fi
  done

  jobs -p | xargs -r kill 2>/dev/null || true
  if [ "$fouten" != 0 ]; then echo "Rooktest mislukt."; exit 1; fi
  echo "Rooktest geslaagd."
}

diagnose() {
  set +e
  kubectl -n "$NS" get all,pvc,networkpolicy -o wide
  kubectl -n "$NS" get events --sort-by=.lastTimestamp | tail -80
  for pod in $(kubectl -n "$NS" get pods -o name); do
    echo "===== $pod"
    kubectl -n "$NS" describe "$pod" | tail -40
    kubectl -n "$NS" logs "$pod" --all-containers --tail=150 --prefix
  done
}

case "${1:-}" in
  installeer) installeer ;;
  rooktest) rooktest ;;
  diagnose) diagnose ;;
  *) echo "Gebruik: $0 installeer|rooktest|diagnose" >&2; exit 2 ;;
esac
