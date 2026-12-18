import assert from 'node:assert'
import { promises as fs } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, it } from 'node:test'
import { type Service, syncServicesFromPrebuilt } from '../src/prebuilt.ts'

const readContent = async (filename: string) => await fs.readFile(filename, 'utf-8')

const createEmptyDirectory = async () => await fs.mkdtemp(path.join(os.tmpdir(), 'bootstrap-pull-request-'))

describe('syncServicesFromPrebuilt', () => {
  it('copies the manifests from the prebuilt branch', async () => {
    const namespaceDirectory = await createEmptyDirectory()

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: [],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: false,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
      {
        service: 'b',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
      {
        service: 'c',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/applications`), [
      'pr-123--a.yaml',
      'pr-123--b.yaml',
      'pr-123--c.yaml',
    ])
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--a.yaml`), applicationA)
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--b.yaml`), applicationB)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services`), ['a', 'b', 'c'])
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/a/generated.yaml`), serviceA)
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/b/generated.yaml`), serviceB)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services/a`), ['generated.yaml'])
    assert.strictEqual(await readContent(`${namespaceDirectory}/metadata/a/metadata.json`), metadataA)
  })

  it('reads the metadata from the prebuilt branch', async () => {
    const namespaceDirectory = await createEmptyDirectory()

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: [],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt-metadata`,
        aggregateToNamespaceDirectory: false,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            // metadata.json takes precedence over the Application manifest
            builtFrom: { headRef: 'main', headSha: 'metadata-sha' },
          },
        },
      },
      {
        service: 'b',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            // Fallback to the Application manifest
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])
    // The annotations of the prebuilt branch should not be inherited
    assert.strictEqual(
      await readContent(`${namespaceDirectory}/metadata/a/metadata.json`),
      `\
{
  "github.action": "bootstrap-pull-request",
  "github.head-ref": "main",
  "github.head-sha": "metadata-sha",
  "built-from-prebuilt-branch": "prebuilt/source-repository/pr",
  "annotations": {}
}
`,
    )
    assert.strictEqual(await readContent(`${namespaceDirectory}/metadata/b/metadata.json`), metadataB)
  })

  it('reads the metadata written by the previous version from the prebuilt branch', async () => {
    const namespaceDirectory = await createEmptyDirectory()

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: [],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt-legacy-metadata`,
        aggregateToNamespaceDirectory: false,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'metadata-sha' },
          },
        },
      },
      {
        service: 'b',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])
    // The metadata should not be copied into the source directory of Application
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services/a`), ['generated.yaml'])
  })

  it('keeps the metadata of the changed services', async () => {
    const namespaceDirectory = await createEmptyDirectory()
    await fs.mkdir(`${namespaceDirectory}/services/a`, { recursive: true })
    await fs.writeFile(`${namespaceDirectory}/services/a/generated.yaml`, 'this-should-be-kept')
    // The metadata written by the previous version should be removed
    await fs.writeFile(`${namespaceDirectory}/services/a/metadata.json`, 'this-should-be-removed')
    await fs.mkdir(`${namespaceDirectory}/metadata/a`, { recursive: true })
    await fs.writeFile(`${namespaceDirectory}/metadata/a/metadata.json`, existingMetadataA)

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: ['a'],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: false,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          pullRequest: {
            headRef: 'topic-branch',
            headSha: 'topic-sha',
          },
        },
      },
      {
        service: 'b',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
      {
        service: 'c',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])
    assert.strictEqual(await readContent(`${namespaceDirectory}/metadata/a/metadata.json`), existingMetadataA)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services/a`), ['generated.yaml'])
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/a/generated.yaml`), 'this-should-be-kept')
  })

  it('does not overwrite the changed services', async () => {
    const namespaceDirectory = await createEmptyDirectory()
    await fs.mkdir(`${namespaceDirectory}/applications`)
    await fs.mkdir(`${namespaceDirectory}/services/a`, { recursive: true })
    await fs.writeFile(`${namespaceDirectory}/applications/pr-123--a.yaml`, existingApplicationA)
    await fs.writeFile(`${namespaceDirectory}/services/a/generated.yaml`, 'this-should-be-kept')

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: ['a'],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: false,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          pullRequest: {
            headRef: 'topic-branch',
            headSha: 'topic-sha',
          },
        },
      },
      {
        service: 'b',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
      {
        service: 'c',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])

    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/applications`), [
      'pr-123--a.yaml',
      'pr-123--b.yaml',
      'pr-123--c.yaml',
    ])
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--a.yaml`), existingApplicationA)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services`), ['a', 'b', 'c'])
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/a/generated.yaml`), 'this-should-be-kept')
  })

  it('deletes a service which does not exist in the prebuilt branch', async () => {
    const namespaceDirectory = await createEmptyDirectory()
    await fs.mkdir(`${namespaceDirectory}/applications`)
    await fs.writeFile(`${namespaceDirectory}/applications/pr-123--outdated.yaml`, `this-should-be-deleted`)

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: [],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: false,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
      {
        service: 'b',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
      {
        service: 'c',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/applications`, { recursive: true }), [
      'pr-123--a.yaml',
      'pr-123--b.yaml',
      'pr-123--c.yaml',
      // pr-123--outdated.yaml should not exist
    ])
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--a.yaml`), applicationA)
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--b.yaml`), applicationB)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services`), ['a', 'b', 'c'])
  })

  it('copies the manifests from the overridden prebuilt branch', async () => {
    const namespaceDirectory = await createEmptyDirectory()

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: ['b'],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: false,
      },
      override: {
        services: ['c'],
        prebuiltBranch: {
          name: 'prebuilt/source-repository/pr/override',
          directory: `${import.meta.dirname}/fixtures/override-prebuilt`,
        },
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
      // Service b does not exist. It will be deployed by another workflow.
      {
        service: 'c',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr/override',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/applications`), [
      'pr-123--a.yaml',
      // pr-123--b.yaml should not exist
      'pr-123--c.yaml',
    ])
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--a.yaml`), applicationA)
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--c.yaml`), applicationC)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services`), ['a', 'c'])
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/a/generated.yaml`), serviceA)
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/c/generated.yaml`), serviceC)
    assert.strictEqual(await readContent(`${namespaceDirectory}/metadata/c/metadata.json`), metadataC)
  })
})

describe('syncServicesFromPrebuilt with aggregateToNamespaceDirectory', () => {
  it('copies the manifests from the prebuilt branch', async () => {
    const namespaceDirectory = await createEmptyDirectory()

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: [],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: true,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      // No services. They will be put into the namespace branch.
    ])

    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/applications`), [
      'pr-123--aggregated-prebuilt-services.yaml',
    ])
    assert.strictEqual(
      await readContent(`${namespaceDirectory}/applications/pr-123--aggregated-prebuilt-services.yaml`),
      applicationAggregated,
    )
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services`), ['aggregated-prebuilt-services'])
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services/aggregated-prebuilt-services`), [
      'a--generated.yaml',
      'b--generated.yaml',
      'c--generated.yaml',
    ])
    assert.strictEqual(
      await readContent(`${namespaceDirectory}/services/aggregated-prebuilt-services/a--generated.yaml`),
      serviceA,
    )
    assert.strictEqual(
      await readContent(`${namespaceDirectory}/services/aggregated-prebuilt-services/b--generated.yaml`),
      serviceB,
    )
    assert.strictEqual(
      await readContent(`${namespaceDirectory}/services/aggregated-prebuilt-services/c--generated.yaml`),
      serviceC,
    )
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/metadata`), ['aggregated-prebuilt-services'])
    assert.strictEqual(
      await readContent(`${namespaceDirectory}/metadata/aggregated-prebuilt-services/metadata.json`),
      metadataAggregated,
    )
  })

  it('does not overwrite the changed services', async () => {
    const namespaceDirectory = await createEmptyDirectory()
    await fs.mkdir(`${namespaceDirectory}/applications`)
    await fs.mkdir(`${namespaceDirectory}/services/a`, { recursive: true })
    await fs.writeFile(`${namespaceDirectory}/applications/pr-123--a.yaml`, existingApplicationA)
    await fs.writeFile(`${namespaceDirectory}/services/a/generated.yaml`, 'this-should-be-kept')

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: ['a'],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: true,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      {
        service: 'a',
        builtFrom: {
          pullRequest: {
            headRef: 'topic-branch',
            headSha: 'topic-sha',
          },
        },
      },
      // Service b does not exist. It will be put into the namespace branch.
    ])

    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/applications`), [
      'pr-123--a.yaml',
      'pr-123--aggregated-prebuilt-services.yaml',
    ])
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--a.yaml`), existingApplicationA)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services`), ['a', 'aggregated-prebuilt-services'])
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/a/generated.yaml`), 'this-should-be-kept')
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services/aggregated-prebuilt-services`), [
      'b--generated.yaml',
      'c--generated.yaml',
    ])
  })

  it('copies the manifests from the overridden prebuilt branch', async () => {
    const namespaceDirectory = await createEmptyDirectory()

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: ['b'],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: true,
      },
      override: {
        services: ['c'],
        prebuiltBranch: {
          name: 'prebuilt/source-repository/pr/override',
          directory: `${import.meta.dirname}/fixtures/override-prebuilt`,
        },
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [
      // Service a does not exist. It will be put into the namespace branch.
      // Service b does not exist. It will be deployed by another workflow.
      {
        service: 'c',
        builtFrom: {
          prebuilt: {
            prebuiltBranch: 'prebuilt/source-repository/pr/override',
            builtFrom: { headRef: 'main', headSha: 'main-branch-sha' },
          },
        },
      },
    ])
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/applications`), [
      // pr-123--b.yaml should not exist
      'pr-123--aggregated-prebuilt-services.yaml',
      'pr-123--c.yaml',
    ])
    assert.strictEqual(await readContent(`${namespaceDirectory}/applications/pr-123--c.yaml`), applicationC)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services`), ['aggregated-prebuilt-services', 'c'])
    assert.strictEqual(await readContent(`${namespaceDirectory}/services/c/generated.yaml`), serviceC)
    assert.strictEqual(await readContent(`${namespaceDirectory}/metadata/c/metadata.json`), metadataC)
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services/aggregated-prebuilt-services`), [
      'a--generated.yaml',
    ])
  })
})

describe('syncServicesFromPrebuilt with aggregateToNamespaceDirectory and no aggregated service', () => {
  it('does not create the aggregated service', async () => {
    const namespaceDirectory = await createEmptyDirectory()

    const services = await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      // All services are changed in the pull request
      changedServices: ['a', 'b', 'c'],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: true,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual<Service[]>(services, [])
    await assert.rejects(fs.readdir(`${namespaceDirectory}/services`), { code: 'ENOENT' })
    await assert.rejects(fs.readdir(`${namespaceDirectory}/metadata`), { code: 'ENOENT' })
    await assert.rejects(fs.readdir(`${namespaceDirectory}/applications`), { code: 'ENOENT' })
  })

  it('deletes the aggregated service if aggregateToNamespaceDirectory is disabled', async () => {
    const namespaceDirectory = await createEmptyDirectory()
    await fs.mkdir(`${namespaceDirectory}/services/aggregated-prebuilt-services`, { recursive: true })
    await fs.mkdir(`${namespaceDirectory}/metadata/aggregated-prebuilt-services`, { recursive: true })
    await fs.writeFile(
      `${namespaceDirectory}/services/aggregated-prebuilt-services/a--generated.yaml`,
      'this-should-be-deleted',
    )
    await fs.writeFile(`${namespaceDirectory}/metadata/aggregated-prebuilt-services/metadata.json`, metadataAggregated)

    await syncServicesFromPrebuilt({
      applicationContext: {
        overlay: 'pr',
        namespace: 'pr-123',
        project: 'source-repository',
        destinationRepository: 'octocat/destination-repository',
      },
      changedServices: [],
      prebuiltBranch: {
        name: 'prebuilt/source-repository/pr',
        directory: `${import.meta.dirname}/fixtures/prebuilt`,
        aggregateToNamespaceDirectory: false,
      },
      namespaceDirectory,
      substituteVariables: new Map<string, string>([['NAMESPACE', 'pr-123']]),
    })

    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/services/aggregated-prebuilt-services`), [])
    assert.deepStrictEqual(await fs.readdir(`${namespaceDirectory}/metadata/aggregated-prebuilt-services`), [])
  })
})

const metadataAggregated = `\
{
  "github.action": "bootstrap-pull-request",
  "github.head-ref": "",
  "github.head-sha": "",
  "built-from-prebuilt-branch": "prebuilt/source-repository/pr",
  "annotations": {}
}
`

const metadataA = `\
{
  "github.action": "bootstrap-pull-request",
  "github.head-ref": "main",
  "github.head-sha": "main-branch-sha",
  "built-from-prebuilt-branch": "prebuilt/source-repository/pr",
  "annotations": {}
}
`

const metadataB = `\
{
  "github.action": "bootstrap-pull-request",
  "github.head-ref": "main",
  "github.head-sha": "main-branch-sha",
  "built-from-prebuilt-branch": "prebuilt/source-repository/pr",
  "annotations": {}
}
`

const metadataC = `\
{
  "github.action": "bootstrap-pull-request",
  "github.head-ref": "main",
  "github.head-sha": "main-branch-sha",
  "built-from-prebuilt-branch": "prebuilt/source-repository/pr/override",
  "annotations": {}
}
`

const existingMetadataA = `\
{
  "github.action": "git-push-service",
  "github.head-ref": "topic-branch",
  "github.head-sha": "topic-sha",
  "annotations": {
    "argocd-commenter.int128.github.io/deployment-url": "https://api.github.com/repos/octocat/source-repository/deployments/2"
  }
}
`

const applicationA = `\
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: pr-123--a
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
  annotations:
    github.action: bootstrap-pull-request
    github.head-ref: main
    github.head-sha: main-branch-sha
    built-from-prebuilt-branch: prebuilt/source-repository/pr
spec:
  project: source-repository
  source:
    repoURL: https://github.com/octocat/destination-repository.git
    targetRevision: ns/source-repository/pr/pr-123
    path: services/a
  destination:
    server: https://kubernetes.default.svc
    namespace: pr-123
  syncPolicy:
    automated:
      prune: true
`

const existingApplicationA = `\
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: pr-123--a
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
  annotations:
    github.action: git-push-service
    github.head-ref: topic-branch
    github.head-sha: topic-sha
spec:
  project: source-repository
  source:
    repoURL: https://github.com/octocat/destination-repository.git
    targetRevision: ns/source-repository/pr/pr-123
    path: services/a
  destination:
    server: https://kubernetes.default.svc
    namespace: pr-123
  syncPolicy:
    automated:
      prune: true
`

const applicationB = `\
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: pr-123--b
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
  annotations:
    github.action: bootstrap-pull-request
    github.head-ref: main
    github.head-sha: main-branch-sha
    built-from-prebuilt-branch: prebuilt/source-repository/pr
spec:
  project: source-repository
  source:
    repoURL: https://github.com/octocat/destination-repository.git
    targetRevision: ns/source-repository/pr/pr-123
    path: services/b
  destination:
    server: https://kubernetes.default.svc
    namespace: pr-123
  syncPolicy:
    automated:
      prune: true
`

const applicationAggregated = `\
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: pr-123--aggregated-prebuilt-services
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
  annotations:
    github.action: bootstrap-pull-request
    github.head-ref: ''
    github.head-sha: ''
    built-from-prebuilt-branch: prebuilt/source-repository/pr
spec:
  project: source-repository
  source:
    repoURL: https://github.com/octocat/destination-repository.git
    targetRevision: ns/source-repository/pr/pr-123
    path: services/aggregated-prebuilt-services
  destination:
    server: https://kubernetes.default.svc
    namespace: pr-123
  syncPolicy:
    automated:
      prune: true
`

const applicationC = `\
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: pr-123--c
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
  annotations:
    github.action: bootstrap-pull-request
    github.head-ref: main
    github.head-sha: main-branch-sha
    built-from-prebuilt-branch: prebuilt/source-repository/pr/override
spec:
  project: source-repository
  source:
    repoURL: https://github.com/octocat/destination-repository.git
    targetRevision: ns/source-repository/pr/pr-123
    path: services/c
  destination:
    server: https://kubernetes.default.svc
    namespace: pr-123
  syncPolicy:
    automated:
      prune: true
`

const serviceA = `\
# fixture
name: a
namespace: pr-123
`

const serviceB = `\
# fixture
name: b
namespace: pr-123
`

const serviceC = `\
# fixture
name: c
namespace: pr-123
`
