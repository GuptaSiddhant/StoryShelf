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
The option path of every setting `config` accepts, and the variable the image reads for it. The paths
are the ShelfConfig option names, so the same map can render into a config file later.
*/}}
{{- define "storyshelf.settingNames" -}}
trustProxy: SHELF_TRUST_PROXY
publicBaseUrl: SHELF_PUBLIC_BASE_URL
purgeTtlDays: SHELF_PURGE_TTL_DAYS
branchTtlDays: SHELF_BRANCH_TTL_DAYS
insightsTtlDays: SHELF_INSIGHTS_TTL_DAYS
aiUsageTtlDays: SHELF_AI_USAGE_TTL_DAYS
expiredAuthTtlDays: SHELF_EXPIRED_AUTH_TTL_DAYS
maxUploadBytes: SHELF_MAX_UPLOAD_BYTES
maxUnzippedBytes: SHELF_MAX_UNZIPPED_BYTES
maxZipEntries: SHELF_MAX_ZIP_ENTRIES
supersedeOnCreate: SHELF_SUPERSEDE_ON_CREATE
serverTiming: SHELF_SERVER_TIMING
viewports: SHELF_DEFAULT_VIEWPORTS
captureAssets.cacheMaxAgeSeconds: SHELF_CAPTURE_ASSET_CACHE_SECONDS
storybookHosting.mode: SHELF_STORYBOOK_HOSTING
ai.model: SHELF_AI_MODEL
ai.dailyTokens: SHELF_AI_DAILY_TOKENS
ai.callsPerProjectPerHour: SHELF_AI_CALLS_PER_PROJECT_PER_HOUR
{{- end -}}

{{/* One value as the text the image parses: whole numbers without an exponent, viewports as name:WxH. */}}
{{- define "storyshelf.settingText" -}}
{{- if kindIs "slice" . -}}
{{- $parts := list -}}
{{- range . -}}{{- $parts = append $parts (printf "%s:%dx%d" .name (int .width) (int .height)) -}}{{- end -}}
{{- join "," $parts -}}
{{- else if kindIs "float64" . -}}
{{- int64 . -}}
{{- else -}}
{{- . -}}
{{- end -}}
{{- end -}}

{{/*
`config` as container env, in option-path order. The map is at most two levels deep (the schema says
so); a path with no variable fails, naming the path.
*/}}
{{- define "storyshelf.configEnv" -}}
{{- $names := include "storyshelf.settingNames" . | fromYaml -}}
{{- $config := .Values.config | deepCopy -}}
{{- if and (not $config.publicBaseUrl) .Values.ingress.enabled -}}
{{- $_ := set $config "publicBaseUrl" (printf "%s://%s" (ternary "https" "http" .Values.ingress.tls.enabled) .Values.ingress.host) -}}
{{- end -}}
{{- range $key, $value := $config -}}
{{- if kindIs "map" $value -}}
{{- range $child, $leaf := $value -}}
{{- $path := printf "%s.%s" $key $child -}}
{{- include "storyshelf.configEntry" (dict "path" $path "names" $names "value" $leaf) -}}
{{- end -}}
{{- else -}}
{{- include "storyshelf.configEntry" (dict "path" $key "names" $names "value" $value) -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "storyshelf.configEntry" -}}
{{- $name := get .names .path -}}
{{- if not $name -}}
{{- fail (printf "config.%s is not a setting the image reads" .path) -}}
{{- end -}}
{{- if not (kindIs "invalid" .value) -}}
{{- $text := include "storyshelf.settingText" .value -}}
{{- if ne $text "" }}
- name: {{ $name }}
  value: {{ $text | quote }}
{{- end -}}
{{- end -}}
{{- end -}}

{{/* The value of a Secret key, by reference only. */}}
{{- define "storyshelf.secretEnv" -}}
- name: {{ .name }}
  valueFrom:
    secretKeyRef:
      name: {{ .secret }}
      key: {{ .key }}
{{- end -}}
