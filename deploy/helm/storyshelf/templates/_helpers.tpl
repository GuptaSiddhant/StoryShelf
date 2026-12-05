{{- define "storyshelf.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "storyshelf.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "storyshelf.selectorLabels" -}}
app.kubernetes.io/name: {{ include "storyshelf.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "storyshelf.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "storyshelf.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "storyshelf.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "storyshelf.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{/* `<repository>:<tag>`; the tag defaults to appVersion, and the hosting variant adds its suffix. */}}
{{- define "storyshelf.image" -}}
{{- $tag := default .Chart.AppVersion .Values.image.tag -}}
{{- printf "%s:%s%s" .Values.image.repository $tag (ternary "-hosting" "" (eq .Values.variant "hosting")) -}}
{{- end -}}

{{- define "storyshelf.isSqlite" -}}
{{- if eq .Values.storage.mode "sqlite" -}}true{{- end -}}
{{- end -}}

{{/* Refuse what the server would refuse or what loses data, before anything is applied. */}}
{{- define "storyshelf.validate" -}}
{{- if not (has .Values.variant (list "full" "hosting")) -}}
{{- fail "variant must be full or hosting" -}}
{{- end -}}
{{- if not (has .Values.storage.mode (list "sqlite" "external")) -}}
{{- fail "storage.mode must be sqlite or external" -}}
{{- end -}}
{{- if eq .Values.storage.mode "sqlite" -}}
{{- if gt (int .Values.replicas) 1 -}}
{{- fail "storage.mode sqlite keeps the database on one volume, so replicas must be 1; use storage.mode external (Postgres or MySQL and an object store) to run more than one" -}}
{{- end -}}
{{- if .Values.autoscaling.enabled -}}
{{- fail "storage.mode sqlite cannot autoscale: SQLite runs on one volume with one replica; use storage.mode external" -}}
{{- end -}}
{{- else -}}
{{- if not .Values.existingSecret -}}
{{- fail "storage.mode external needs existingSecret: a Secret with the DATABASE_URL key (and SHELF_SECRET, which every replica shares)" -}}
{{- end -}}
{{- $stores := list -}}
{{- if .Values.external.objectStorage.s3.bucket -}}{{- $stores = append $stores "s3" -}}{{- end -}}
{{- if .Values.external.objectStorage.gcs.bucket -}}{{- $stores = append $stores "gcs" -}}{{- end -}}
{{- if .Values.external.objectStorage.azure.container -}}{{- $stores = append $stores "azure" -}}{{- end -}}
{{- if ne (len $stores) 1 -}}
{{- fail "storage.mode external needs exactly one object store: set one of external.objectStorage.s3.bucket, gcs.bucket or azure.container" -}}
{{- end -}}
{{- end -}}
{{- if and (eq .Values.auth.mode "password") (not .Values.existingSecret) -}}
{{- fail "auth.mode password needs existingSecret: a Secret with SHELF_SECRET (at least 32 characters) and SHELF_ADMIN_PASSWORD; or set auth.mode to none" -}}
{{- end -}}
{{- if not (has .Values.auth.mode (list "password" "none")) -}}
{{- fail "auth.mode must be password or none" -}}
{{- end -}}
{{- if and .Values.ingress.enabled (not .Values.ingress.host) -}}
{{- fail "ingress.enabled needs ingress.host" -}}
{{- end -}}
{{- end -}}

{{/*
The server config file (ADR 0056) as JSON: what the chart derives from its own structural values, with
`config` laid over it (an explicit `config` key wins). Secrets are never in it; they are env references
to `existingSecret`. The hosting image has no browser, so capture is switched off in its file.
*/}}
{{- define "storyshelf.serverConfig" -}}
{{- $os := .Values.external.objectStorage -}}
{{- $derived := dict "shutdownGraceSeconds" (int .Values.shutdownGraceSeconds) -}}
{{- if .Values.ingress.enabled -}}
{{- $_ := set $derived "publicBaseUrl" (printf "%s://%s" (ternary "https" "http" .Values.ingress.tls.enabled) .Values.ingress.host) -}}
{{- end -}}
{{- if eq .Values.auth.mode "none" -}}
{{- $_ := set $derived "auth" (dict "mode" "none") -}}
{{- else if .Values.auth.adminEmail -}}
{{- $_ := set $derived "auth" (dict "admin" (dict "email" .Values.auth.adminEmail)) -}}
{{- end -}}
{{- if eq .Values.variant "hosting" -}}
{{- $_ := set $derived "capture" (dict "enabled" false) -}}
{{- end -}}
{{- if eq .Values.storage.mode "external" -}}
{{- $database := dict -}}
{{- with .Values.external.database.poolMax -}}{{- $_ := set $database "poolMax" (int .) -}}{{- end -}}
{{- if .Values.external.database.ca.existingSecret -}}
{{- $_ := set $database "caFile" (printf "/etc/storyshelf/database-ca/%s" .Values.external.database.ca.key) -}}
{{- end -}}
{{- if $database -}}{{- $_ := set $derived "database" $database -}}{{- end -}}
{{- if $os.s3.bucket -}}
{{- $_ := set $derived "storage" (dict "kind" "s3" "bucket" $os.s3.bucket) -}}
{{- else if $os.gcs.bucket -}}
{{- $_ := set $derived "storage" (dict "kind" "gcs" "bucket" $os.gcs.bucket) -}}
{{- else if $os.azure.container -}}
{{- $storage := dict "kind" "azure" "container" $os.azure.container -}}
{{- with $os.azure.account -}}{{- $_ := set $storage "account" . -}}{{- end -}}
{{- $_ := set $derived "storage" $storage -}}
{{- end -}}
{{- end -}}
{{- mustMergeOverwrite $derived (deepCopy .Values.config) | toPrettyJson -}}
{{- end -}}

{{/* The value of a Secret key, by reference only. */}}
{{- define "storyshelf.secretEnv" -}}
- name: {{ .name }}
  valueFrom:
    secretKeyRef:
      name: {{ .secret }}
      key: {{ .key }}
{{- end -}}
