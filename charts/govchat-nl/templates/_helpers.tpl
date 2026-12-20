{{- /*
Hulpfuncties van de chart. De omgevingsvariabelen, mounts en standaardimages per
onderdeel staan in _gegenereerd.tpl (uit docker-compose.yml).
*/ -}}

{{- /* Waarde van een instelling uit .Values.env, met de regels van Compose voor ${NAAM:-standaard} en ${NAAM-standaard}. */ -}}
{{- define "govchat.var" -}}
{{- $env := .root.Values.env | default dict -}}
{{- $set := false -}}
{{- $val := "" -}}
{{- if hasKey $env .name -}}
  {{- $set = true -}}
  {{- $raw := index $env .name -}}
  {{- if kindIs "invalid" $raw -}}
    {{- $val = "" -}}
  {{- else if and (kindIs "float64" $raw) (eq (float64 (int64 $raw)) $raw) -}}
    {{- $val = toString (int64 $raw) -}}
  {{- else -}}
    {{- $val = toString $raw -}}
  {{- end -}}
{{- end -}}
{{- if and (eq .name "PUBLIC_BASE_URL") (eq $val "") .root.Values.ingress.enabled .root.Values.ingress.host -}}
  {{- $set = true -}}
  {{- $val = printf "https://%s" .root.Values.ingress.host -}}
{{- end -}}
{{- if eq .op "-" -}}
  {{- if $set -}}{{ $val }}{{- else -}}{{ .default }}{{- end -}}
{{- else -}}
  {{- if ne $val "" -}}{{ $val }}{{- else -}}{{ .default }}{{- end -}}
{{- end -}}
{{- end -}}

{{- define "govchat.secretName" -}}
{{- required "Zet secret.name: de naam van het Secret met de geheimen (zie docs/kubernetes.md)." .Values.secret.name -}}
{{- end -}}

{{- define "govchat.labels" -}}
app.kubernetes.io/name: govchat-nl
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{- define "govchat.selector" -}}
app.kubernetes.io/name: govchat-nl
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .name }}
{{- end -}}

{{- /* Image uit de registry van GovChat-NL: met digest, of met het label in govchatImages.tag. */ -}}
{{- define "govchat.ownImage" -}}
{{- $images := .root.Values.govchatImages -}}
{{- $digest := index ($images.digests | default dict) .name | default "" -}}
{{- if $digest -}}
{{- if not (regexMatch "^sha256:[0-9a-f]{64}$" $digest) -}}
{{- fail (printf "govchatImages.digests.%s moet de vorm sha256:<64 tekens> hebben." .name) -}}
{{- end -}}
{{- printf "%s-%s@%s" $images.registry .name $digest -}}
{{- else if $images.tag -}}
{{- if has $images.tag (list "latest" "main" "dev") -}}
{{- fail "govchatImages.tag mag geen bewegend label zijn (latest, main, dev): gebruik een commit of digests." -}}
{{- end -}}
{{- printf "%s-%s:%s" $images.registry .name $images.tag -}}
{{- else -}}
{{- fail (printf "Geef het image %s op: govchatImages.digests.%s (aanbevolen) of govchatImages.tag. Zie docs/kubernetes.md." .name .name) -}}
{{- end -}}
{{- end -}}

{{- /* Het image van een onderdeel: eigen waarde, anders hetzelfde als in docker-compose.yml. */ -}}
{{- define "govchat.image" -}}
{{- $own := dict "admin" "admin" "n8nLogPruner" "n8n-log-pruner" -}}
{{- $values := index .root.Values .key -}}
{{- if $values.image -}}
{{- $values.image -}}
{{- else if hasKey $own .key -}}
{{- include "govchat.ownImage" (dict "root" .root "name" (index $own .key)) -}}
{{- else if eq .key "bridge" -}}
{{- fail "Zet bridge.image: het image van n8n-openai-bridge (zie docs/kubernetes.md, \"De bridge\")." -}}
{{- else -}}
{{- include (printf "govchat.imageDefault.%s" .key) .root -}}
{{- end -}}
{{- end -}}

{{- define "govchat.bestandenImage" -}}
{{- include "govchat.ownImage" (dict "root" . "name" "bestanden") -}}
{{- end -}}

{{- /* Init-container: zet de bestanden uit de repository en eigen bestanden klaar. */ -}}
{{- define "govchat.initBestanden" -}}
- name: bestanden
  image: {{ include "govchat.bestandenImage" . }}
  imagePullPolicy: {{ .Values.govchatImages.pullPolicy }}
  command:
    - sh
    - -ec
    - |
      cp -R /bestanden/. /doel/
      for bestand in /eigen/*; do
        [ -f "$bestand" ] || continue
        pad=$(basename "$bestand" | sed 's#__#/#g')
        mkdir -p "/doel/$(dirname "$pad")"
        cat "$bestand" > "/doel/$pad"
        echo "Eigen bestand: $pad"
      done
  securityContext:
    runAsNonRoot: true
    runAsUser: 65534
    runAsGroup: 65534
    allowPrivilegeEscalation: false
    readOnlyRootFilesystem: true
    capabilities: {drop: [ALL]}
  resources: {{- toYaml .Values.initContainers.resources | nindent 4 }}
  volumeMounts:
    - name: bestanden
      mountPath: /doel
    - name: eigen-bestanden
      mountPath: /eigen
      readOnly: true
{{- end -}}

{{- /* Init-container: mappen in het gedeelde volume maken en aan gebruiker 1000 geven (librechat-permissions). */ -}}
{{- define "govchat.initRechten" -}}
{{- if .Values.persistence.gedeeld.rechtenZetten }}
- name: rechten
  image: {{ include "govchat.bestandenImage" . }}
  imagePullPolicy: {{ .Values.govchatImages.pullPolicy }}
  command:
    - sh
    - -ec
    - |
      cd /gedeeld
      mkdir -p uploads/temp images logs/n8n overlay/publish overlay/data overlay/document-ocr overlay/uitwijkmodel/instellingen overlay/uitwijkmodel/gebruik overlay/geoip n8n-data privacy/requests privacy/results archief/vernietiging
      chown -R 1000:1000 uploads images logs/n8n n8n-data privacy archief
      chmod -R u+rwX,g+rwX uploads images logs/n8n
      chmod -R u+rwX,go-rwx privacy archief
  securityContext:
    runAsUser: 0
    runAsNonRoot: false
    allowPrivilegeEscalation: false
    readOnlyRootFilesystem: true
    capabilities: {drop: [ALL], add: [CHOWN, FOWNER, DAC_OVERRIDE]}
  resources: {{- toYaml .Values.initContainers.resources | nindent 4 }}
  volumeMounts:
    - name: gedeeld
      mountPath: /gedeeld
{{- end }}
{{- end -}}

{{- /*
Init-container: wacht tot een Postgres-database verbindingen aanneemt. Zonder deze stap
stopt bijvoorbeeld LiteLLM bij de eerste start als zijn database nog opstart, en telt
Kubernetes dat als herstart. Gebruikt het image van de database zelf (pg_isready).
*/ -}}
{{- define "govchat.initWachtOpPostgres" -}}
{{- $wacht := .wacht -}}
- name: wacht-op-{{ $wacht.host }}
  image: {{ include "govchat.image" (dict "root" .root "key" $wacht.key) }}
  imagePullPolicy: IfNotPresent
  command:
    - sh
    - -ec
    - |
      until pg_isready -q -h {{ $wacht.host }} -p 5432 -U {{ $wacht.user }} -d {{ $wacht.db }}; do
        echo "Wacht op {{ $wacht.host }}..."
        sleep 2
      done
  securityContext:
    runAsNonRoot: true
    runAsUser: 65534
    runAsGroup: 65534
    allowPrivilegeEscalation: false
    readOnlyRootFilesystem: true
    capabilities: {drop: [ALL]}
  resources: {{- toYaml .root.Values.initContainers.resources | nindent 4 }}
{{- end -}}

{{- define "govchat.gedeeldClaim" -}}
{{- .Values.persistence.gedeeld.existingClaim | default "govchat-gedeeld" -}}
{{- end -}}

{{- /*
Een onderdeel als Deployment of StatefulSet, met Service.
Parameters: root, key (in values), name (Kubernetes-naam = servicenaam in Compose),
kind, ports (lijst van {name, port}), probes (YAML-tekst), extraEnv (YAML-tekst),
dataPath (StatefulSet: waar het eigen volume komt), strategy,
wachtOpPostgres (dict met key, host, user, db: eerst wachten tot die database antwoordt).
*/ -}}
{{- define "govchat.workload" -}}
{{- $root := .root -}}
{{- $values := index $root.Values .key -}}
{{- $mounts := include (printf "govchat.mounts.%s" .key) $root -}}
{{- $usesBestanden := contains "name: bestanden\n" $mounts -}}
{{- $usesGedeeld := contains "name: gedeeld\n" $mounts -}}
{{- $command := include (printf "govchat.command.%s" .key) $root -}}
{{- $args := include (printf "govchat.args.%s" .key) $root -}}
{{- $tmp := include (printf "govchat.tmpVolumes.%s" .key) $root -}}
{{- $selector := include "govchat.selector" (dict "root" $root "name" .name) -}}
apiVersion: apps/v1
kind: {{ .kind }}
metadata:
  name: {{ .name }}
  labels:
    {{- include "govchat.labels" $root | nindent 4 }}
    app.kubernetes.io/component: {{ .name }}
spec:
  {{- if eq .kind "StatefulSet" }}
  serviceName: {{ .name }}
  replicas: 1
  {{- else }}
  replicas: {{ $values.replicas | default 1 }}
  strategy:
    type: {{ .strategy | default "RollingUpdate" }}
  {{- end }}
  selector:
    matchLabels:
      {{- $selector | nindent 6 }}
  template:
    metadata:
      labels:
        {{- include "govchat.labels" $root | nindent 8 }}
        app.kubernetes.io/component: {{ .name }}
      annotations:
        govchat.nl/eigen-bestanden: {{ toJson $root.Values.files | sha256sum | trunc 16 }}
    spec:
      enableServiceLinks: false
      automountServiceAccountToken: false
      {{- with $root.Values.imagePullSecrets }}
      imagePullSecrets: {{- toYaml . | nindent 8 }}
      {{- end }}
      securityContext:
        {{- with $values.podSecurityContext }}
        {{- toYaml . | nindent 8 }}
        {{- end }}
        fsGroupChangePolicy: OnRootMismatch
        seccompProfile: {type: RuntimeDefault}
      {{- if or $usesBestanden $usesGedeeld .wachtOpPostgres }}
      initContainers:
        {{- with .wachtOpPostgres }}
        {{- include "govchat.initWachtOpPostgres" (dict "root" $root "wacht" .) | nindent 8 }}
        {{- end }}
        {{- if $usesGedeeld }}
        {{- include "govchat.initRechten" $root | nindent 8 }}
        {{- end }}
        {{- if $usesBestanden }}
        {{- include "govchat.initBestanden" $root | nindent 8 }}
        {{- end }}
      {{- end }}
      containers:
        - name: {{ .name }}
          image: {{ include "govchat.image" (dict "root" $root "key" .key) }}
          imagePullPolicy: IfNotPresent
          {{- if $command }}
          command:
            {{- $command | nindent 12 }}
          {{- end }}
          {{- if $args }}
          args:
            {{- $args | nindent 12 }}
          {{- end }}
          {{- $env := include (printf "govchat.env.%s" .key) $root }}
          {{- if or $env .extraEnv $values.extraEnv }}
          env:
            {{- with $env }}
            {{- . | nindent 12 }}
            {{- end }}
            {{- with .extraEnv }}
            {{- . | nindent 12 }}
            {{- end }}
            {{- with $values.extraEnv }}
            {{- toYaml . | nindent 12 }}
            {{- end }}
          {{- end }}
          {{- with .ports }}
          ports:
            {{- range . }}
            - name: {{ .name }}
              containerPort: {{ .port }}
            {{- end }}
          {{- end }}
          {{- with .probes }}
          {{- . | nindent 10 }}
          {{- end }}
          securityContext:
            {{- with $values.securityContext }}
            {{- toYaml . | nindent 12 }}
            {{- end }}
            seccompProfile: {type: RuntimeDefault}
          resources:
            {{- toYaml ($values.resources | default dict) | nindent 12 }}
          {{- if $mounts }}
          volumeMounts:
            {{- $mounts | nindent 12 }}
          {{- end }}
      {{- if or $usesBestanden $usesGedeeld $tmp }}
      volumes:
        {{- if $usesBestanden }}
        - name: bestanden
          emptyDir: {}
        - name: eigen-bestanden
          configMap:
            name: govchat-eigen-bestanden
        {{- end }}
        {{- if $usesGedeeld }}
        - name: gedeeld
          persistentVolumeClaim:
            claimName: {{ include "govchat.gedeeldClaim" $root }}
        {{- end }}
        {{- with $tmp }}
        {{- . | nindent 8 }}
        {{- end }}
      {{- end }}
      {{- with $values.nodeSelector }}
      nodeSelector: {{- toYaml . | nindent 8 }}
      {{- end }}
      {{- with $values.tolerations }}
      tolerations: {{- toYaml . | nindent 8 }}
      {{- end }}
      {{- with $values.affinity }}
      affinity: {{- toYaml . | nindent 8 }}
      {{- end }}
  {{- if eq .kind "StatefulSet" }}
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: [ReadWriteOnce]
        {{- with $values.persistence.storageClass }}
        storageClassName: {{ . }}
        {{- end }}
        resources:
          requests:
            storage: {{ $values.persistence.size }}
  {{- end }}
{{- with .ports }}
---
apiVersion: v1
kind: Service
metadata:
  name: {{ $.name }}
  labels:
    {{- include "govchat.labels" $root | nindent 4 }}
    app.kubernetes.io/component: {{ $.name }}
spec:
  type: {{ $.serviceType | default "ClusterIP" }}
  selector:
    {{- $selector | nindent 4 }}
  ports:
    {{- range . }}
    - name: {{ .name }}
      port: {{ .port }}
      targetPort: {{ .name }}
    {{- end }}
{{- end }}
{{- end -}}

{{/* De container die de workflows importeert en publiceert (n8n-bootstrap). */}}
{{- define "govchat.n8nBootstrapContainer" -}}
{{- $values := .Values.n8nBootstrap -}}
- name: n8n-bootstrap
  image: {{ include "govchat.image" (dict "root" . "key" "n8nBootstrap") }}
  command:
    {{- include "govchat.command.n8nBootstrap" . | nindent 4 }}
  env:
    {{- include "govchat.env.n8nBootstrap" . | nindent 4 }}
    {{- with $values.extraEnv }}
    {{- toYaml . | nindent 4 }}
    {{- end }}
  securityContext:
    {{- toYaml $values.securityContext | nindent 4 }}
    seccompProfile: {type: RuntimeDefault}
  resources:
    {{- toYaml ($values.resources | default dict) | nindent 4 }}
  volumeMounts:
    {{- include "govchat.mounts.n8nBootstrap" . | nindent 4 }}
{{- end }}
