---
title: Kubernetes
description: Deploy StoryShelf on Kubernetes with the Helm chart, in SQLite or external database and object storage mode.
---

The Helm chart in `deploy/helm/storyshelf` runs the published image (`ghcr.io/guptasiddhant/storyshelf`) and builds nothing. It is the cloud-neutral counterpart of the [Terraform modules](/guides/deployment/#supported-targets) ([ADR 0050](https://github.com/GuptaSiddhant/StoryShelf/blob/main/docs/adr/0050-cloud-deployment.md)). It creates a Deployment, a Service, an optional Ingress and autoscaler, a PersistentVolumeClaim in SQLite mode, and a service account. It does not create a database, an object store or a Secret.

:::caution
The chart is published by the release workflow, from the first release after it merged. Until then, install from a checkout of the repository with `helm install shelf deploy/helm/storyshelf --set image.tag=<release>`.
:::

Chart `version` and `appVersion` are the release, so one number names the chart and the image it runs. The chart is published at `oci://ghcr.io/guptasiddhant/charts/storyshelf`.

## Install

Create the Secret first. The chart references its keys and never creates, generates or renders a secret value.

```sh
kubectl create namespace storyshelf
kubectl --namespace storyshelf create secret generic storyshelf \
  --from-literal=SHELF_SECRET="$(openssl rand -hex 32)" \
  --from-literal=SHELF_ADMIN_PASSWORD='choose-at-least-12-characters'
helm install shelf oci://ghcr.io/guptasiddhant/charts/storyshelf --version <release> \
  --namespace storyshelf --set existingSecret=storyshelf
kubectl --namespace storyshelf port-forward service/shelf-storyshelf 3000:80
```

Open `http://localhost:3000` and sign in as `admin@example.com`. `SHELF_SECRET` signs sessions and encrypts stored credentials: keep it, because every later start on the same data needs the same value. Install with `--version` set to a release; a chart checked out from the repository carries the placeholder `0.0.0-dev` and needs `--set image.tag=<release>`.

## Choose a storage mode

|          | `storage.mode: sqlite` (default) | `storage.mode: external`                                   |
| -------- | -------------------------------- | ---------------------------------------------------------- |
| Database | SQLite at `/data/shelf.db`       | `DATABASE_URL` (Postgres or MySQL) from the Secret         |
| Files    | The same volume                  | One object store: S3-compatible, GCS or Azure Blob         |
| Replicas | Exactly 1, strategy `Recreate`   | Any number, rolling update, optional autoscaler            |
| Needs    | A PersistentVolume               | A database, a bucket, `existingSecret` with `DATABASE_URL` |

SQLite lives on one volume, so a second replica cannot share it: the chart refuses `replicas` above 1 and `autoscaling.enabled` in that mode, and says so. The claim is kept when you uninstall the release, so data is never lost by accident. Use an existing claim with `storage.sqlite.persistence.existingClaim`.

External mode takes every copy as identical: each serves the app and consumes the database queue. Read [Running several instances](/guides/deployment/#running-several-instances) before you set a count, because rate limits and capture concurrency are per replica.

```yaml
# values.yaml
storage:
  mode: external
replicas: 2
existingSecret: storyshelf # keys: DATABASE_URL, SHELF_SECRET, SHELF_ADMIN_PASSWORD
external:
  database:
    poolMax: 10
    ca:
      existingSecret: database-ca # a Secret with a ca.pem key, mounted as a file and rendered as `database.caFile`
  objectStorage:
    s3:
      bucket: my-storyshelf
      region: eu-west-1
serviceAccount:
  annotations:
    eks.amazonaws.com/role-arn: arn:aws:iam::123456789012:role/storyshelf # credentials from the SDK chain
```

Set exactly one of `external.objectStorage.s3`, `gcs` or `azure`. Credentials come from each SDK's own chain (IRSA, Workload Identity, Entra Workload ID through the `serviceAccount.annotations`), or from a Secret you name in `extraEnvFrom`, for example one with `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` for an S3-compatible store. For a database, point `DATABASE_URL` at your operator's own Postgres, such as [CloudNativePG](https://cloudnative-pg.io/); the chart bundles none.

## Secrets

| Key in the Secret (names are `secretKeys.*`) | Read when                                                                              |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `SHELF_SECRET`                               | Always when `existingSecret` is set; at least 32 characters; the same on every replica |
| `SHELF_ADMIN_PASSWORD`                       | `auth.mode` is `password` (the default)                                                |
| `DATABASE_URL`                               | `storage.mode` is `external`                                                           |

The chart refuses to render without the Secret it needs, naming what is missing. Set `auth.mode: none` only for a deployment behind your own access control: every route is open. Settings that carry secrets and have no chart key (SMTP, web push, a remote browser's token, the git connection) go in a Secret named in `extraEnvFrom`; the image reads `*_FILE` only for `SHELF_GITHUB_APP_PRIVATE_KEY_FILE` and `SHELF_GITLAB_TOKEN_FILE`, so mount those files yourself through a Secret volume if you use them.

## Server settings

`config:` is the content of `storyshelf.server.jsonc` (ADR 0056) written as YAML, with the file's own keys. The chart renders it into a ConfigMap, mounts that at `/app/config/storyshelf.server.jsonc` (the path the image reads) and rolls the pods when it changes. A settings change is then a diff of your `values.yaml`.

```yaml
config:
  trustProxy: 1
  retention:
    purgeTtlDays: 30
    branchTtlDays: null # null keeps baselines
  uploads:
    maxBytes: 524288000
  capture:
    viewports:
      - { name: desktop, width: 1280, height: 800 }
      - { name: mobile, width: 375, height: 667 }
    assetCacheSeconds: 60
  storybookHosting:
    mode: sandboxed
```

- **What the chart fills in.** `publicBaseUrl` (from `ingress.host`), `shutdownGraceSeconds`, `auth` (from `auth.mode` and `auth.adminEmail`), and `database` and `storage` (from `storage` and `external`). A key you set in `config` wins.
- **Validation.** `values.schema.json` carries the same check as the file's [JSON Schema](/guides/config/#the-config-file), so a typo or a wrong type fails `helm install` and names the key. A secret-shaped key (`password`, `secret`, `token`, `privateKey`) is refused.
- **What stays out.** Secrets come from the Secret above, never from `config`. `extraEnv` and `extraEnvFrom` carry platform values (`AWS_*`) and the remaining secret variables.
- **Check it.** `helm template` shows the ConfigMap, and `kubectl exec deploy/shelf-storyshelf -- storyshelf-server config print` shows the effective settings with each value's source; `doctor` runs the same validation without starting anything. See the [configuration reference](/guides/config-reference/) for every key.

## Ingress and the proxy

```yaml
ingress:
  enabled: true
  className: nginx
  host: shelf.example.com
  tls:
    enabled: true
    secretName: shelf-tls
```

- **`trustProxy` defaults to `1`.** Behind one Ingress controller every request arrives from the controller; without it all clients share one rate-limit count and one busy CI run can lock out the reviewers with `429`. Set the number of proxy hops, or a list of CIDRs, if you chain more (see [Behind a reverse proxy and rate limits](/guides/deployment/#behind-a-reverse-proxy-and-rate-limits)).
- **`publicBaseUrl`** is derived from `ingress.host` when the Ingress is on. Set `config.publicBaseUrl` if a CDN or another name fronts it. Notifications carry no link without a confirmed origin.
- **Upload size.** Uploads are zipped Storybooks. Raise your controller's body limit (for ingress-nginx, `nginx.ingress.kubernetes.io/proxy-body-size: 500m` in `ingress.annotations`) to at least `config.uploads.maxBytes`.
- **Subdomain hosting.** The image offers `trusted` and `sandboxed` hosting today (`config.storybookHosting.mode`). `config.storybookHosting: { mode: subdomain, baseDomain }` is accepted, but the chart renders no wildcard host: add a wildcard Ingress and certificate for the base domain yourself ([Hosting uploaded Storybooks](/guides/security/#hosting-uploaded-storybooks), ADR 0051).

## Sizing and running it

`variant: full` runs the image with Chromium; `variant: hosting` runs `:<version>-hosting` (no browser, capture off). Requests and limits come from the [sizing](/guides/sizing/) starting points (`1` CPU and `2Gi` requested, `2` CPU and `4Gi` limit for `full`; `256Mi` requested for `hosting`). Replace them with `resources`: the server sizes its own capture concurrency from the limits it sees. Chromium's shared memory is a memory-backed `emptyDir` (`shm.sizeLimit`, `1Gi`) that counts toward the memory limit, and `tmp.sizeLimit` bounds the scratch space where uploads are extracted.

The container runs as the image's non-root `node` user with a read-only root filesystem; `/data`, `/tmp` and `/dev/shm` are the writable volumes. If a customization needs more, set `readOnlyRootFilesystem: false`.

- **Probes.** Readiness and liveness call `GET /api/v1/health`; a startup probe gives the first start five minutes for migrations.
- **Keep one running.** Captures and publishing run in the background, so never scale to zero. SQLite mode keeps exactly one pod; see [Keep one instance running](/guides/deployment/#keep-one-instance-running).
- **Shutdown.** `shutdownGraceSeconds` (30) becomes the config file's `shutdownGraceSeconds`, and the pod's termination grace is that plus 10 seconds, so the drain ends before Kubernetes kills the pod.

## Tested in CI

Every change under `deploy/helm/` runs `helm lint`, renders every values file against `values.schema.json`, checks that the chart refuses the cases above, and installs it in a kind cluster in both storage modes with the image built from the same commit, then runs `scripts/smoke.sh` against the Service. External mode there uses Postgres and a LocalStack S3 server in the cluster and two replicas.
