# bootstrap-pull-request [![bootstrap-pull-request](https://github.com/quipper/monorepo-deploy-actions/actions/workflows/bootstrap-pull-request.yaml/badge.svg)](https://github.com/quipper/monorepo-deploy-actions/actions/workflows/bootstrap-pull-request.yaml)

This is an action to bootstrap the pull request namespace.
When a pull request is created or updated, this action copies the service manifests from the prebuilt branch.

## Getting Started

To bootstrap the pull request namespace,

```yaml
name: pr-namespace / bootstrap

on:
  pull_request:

jobs:
  bootstrap-pull-request:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: int128/list-matched-workflows-action@v0
        id: list-matched-workflows
        with:
          workflows: |
            .github/workflows/*--deploy.yaml
      - uses: actions/github-script@v7
        id: changed-services
        env:
          matched_workflows_json: ${{ steps.list-matched-workflows.outputs.matched-workflows-json }}
        with:
          result-encoding: string
          script: |
            // It assumes that the workflow files are named like service--deploy.yaml
            return JSON.parse(process.env.matched_workflows_json)
              .map((workflow) => workflow.filename.replace(/--.+$/, ''))
              .join('\n')
      - uses: quipper/monorepo-deploy-actions/bootstrap-pull-request@v1
        with:
          overlay: pr
          namespace: pr-${{ github.event.number }}
          destination-repository: octocat/generated-manifests
          # If a service is changed in the pull request, it should be deployed by another workflow.
          changed-services: ${{ steps.changed-services.outputs.result }}
          # If a service is not changed in the pull request, copy it from the prebuilt branch.
          prebuilt-branch: prebuilt/source-repository/main/workload
          destination-repository-token: ${{ steps.destination-repository-github-app.outputs.token }}
          substitute-variables: |
            NAMESPACE=pr-${{ github.event.number }}
```

This action creates a namespace branch into the destination repository.

```
ns/${source-repository}/${overlay}/${namespace-prefix}${pull-request-number}
```

It creates the following directory structure.

```
.
├── applications
|   └── ${namespace}--${service}.yaml
├── metadata
|   └── ${service}
|       └── metadata.json
└── services
    └── ${service}
        └── generated.yaml
```

This action writes `metadata.json` for each service copied from the prebuilt branch.
It inherits `github.head-ref` and `github.head-sha` from `metadata.json` of the prebuilt branch.
For backward compatibility, it also reads `services/${service}/metadata.json` of the prebuilt branch.
If it does not exist, this action reads the Application manifest of the prebuilt branch instead.
It does not inherit `annotations`, because they are specific to the deployment of the prebuilt branch.

```json
{
  "github.action": "bootstrap-pull-request",
  "github.head-ref": "main",
  "github.head-sha": "0123456789abcdef0123456789abcdef01234567",
  "built-from-prebuilt-branch": "prebuilt/source-repository/main",
  "annotations": {}
}
```

This action writes a service into the namespace branch by the following rules:

- If a service is changed in the pull request, it should be deployed by git-push-service action of another workflow.
  This action will not overwrite the service.
- If a service is not changed in the pull request, this action will copy the service from the prebuilt branch.

Here is the diagram.

```mermaid
graph TB
  subgraph Pull request
    S1[If a service is changed]
    S2[If a service is not changed]
  end
  subgraph Prebuilt branch
    S2 -..-> PS2[Prebuilt service manifest]
  end
  subgraph Namespace branch
    S1 -- git-push-service --> NS1[Service manifest]
    PS2 -- bootstrap-pull-request --> NS2[Service manifest]
  end
```

## Override the prebuilt branch

You can override the prebuilt branch for the specific services.
For example,

```yaml
jobs:
  bootstrap-pull-request:
    steps:
      - uses: actions/checkout@v4
      # ...omit...
      - uses: quipper/monorepo-deploy-actions/bootstrap-pull-request@v1
        with:
          overlay: pr
          namespace: pr-${{ github.event.number }}
          destination-repository: octocat/generated-manifests
          # If a service is changed in the pull request, it should be deployed by another workflow.
          changed-services: ${{ steps.changed-services.outputs.result }}
          # If a service is not changed in the pull request, copy it from this prebuilt branch.
          prebuilt-branch: prebuilt/source-repository/main/proxy
          # For the specific services, copy them from this prebuilt branch.
          override-prebuilt-branch: prebuilt/source-repository/main/workload
          override-services: ${{ steps.dependent-services.outputs.result }}
          destination-repository-token: ${{ steps.destination-repository-github-app.outputs.token }}
          substitute-variables: |
            NAMESPACE=pr-${{ github.event.number }}
```

This action writes a service into the namespace branch by the following rules:

- If a service is changed in the pull request, it should be deployed by git-push-service action of another workflow.
  This action will not overwrite the service.
- If a service is in `override-services`, this action will copy the service from `override-prebuilt-branch`.
- If a service is not changed in the pull request, this action will copy the service from `prebuilt-branch`.

Here is the diagram.

```mermaid
graph TB
  subgraph Pull request
    S1[If a service is changed]
    S2[If a service is in override-services]
    S3[If a service is not changed]
  end
  subgraph override-prebuilt-branch
    S2 -..-> PS2[Prebuilt service manifest]
  end
  subgraph Prebuilt branch
    S3 -..-> PS3[Prebuilt service manifest]
  end
  subgraph Namespace branch
    S1 -- git-push-service --> NS1[Service manifest]
    PS2 -- bootstrap-pull-request --> NS2[Service manifest]
    PS3 -- bootstrap-pull-request --> NS3[Service manifest]
  end
```

## Aggregate prebuilt services to the namespace directory

For a large monorepo, Argo CD may have performance issues when there are many directories to watch.
To mitigate the issue, you can aggregate the prebuilt services into a single service.

When `aggregate-prebuilt-services-to-namespace-directory` is set to `true`,
this action copies the prebuilt manifests into the single service `aggregated-prebuilt-services`
instead of their service directories.
Here is the directory structure.

```
.
├── applications
|   ├── ${namespace}--${changed-service}.yaml
|   └── ${namespace}--aggregated-prebuilt-services.yaml
├── metadata
|   ├── ${changed-service}
|   |   └── metadata.json
|   └── aggregated-prebuilt-services
|       └── metadata.json
└── services
    ├── ${changed-service}
    |   └── generated.yaml
    └── aggregated-prebuilt-services
        └── ${prebuilt-service}--generated.yaml
```

Since `aggregated-prebuilt-services` has the same structure as a service,
an ApplicationSet can generate the Application for it by the same template.
Do not use `aggregated-prebuilt-services` as a service name.

This action writes `metadata.json` and the Application manifest of `aggregated-prebuilt-services`
only if there is at least one aggregated service.
It leaves `github.head-ref` and `github.head-sha` empty, because the aggregated services are built from different commits.
This action does not include `aggregated-prebuilt-services` in the `services` output.

```json
{
  "github.action": "bootstrap-pull-request",
  "github.head-ref": "",
  "github.head-sha": "",
  "built-from-prebuilt-branch": "prebuilt/source-repository/main",
  "annotations": {}
}
```

## Specification

See [action.yaml](action.yaml).
