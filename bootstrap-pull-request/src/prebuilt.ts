import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as core from '@actions/core'
import * as glob from '@actions/glob'
import * as io from '@actions/io'
import * as yaml from 'js-yaml'
import { parseApplicationManifest } from './application.ts'
import { type PartialMetadata, parseMetadata, writeMetadata } from './metadata.ts'

type ApplicationContext = {
  overlay: string
  namespace: string
  project: string
  destinationRepository: string
}

export type Inputs = {
  applicationContext: ApplicationContext
  namespaceDirectory: string
  changedServices: string[]
  prebuiltBranch: {
    name: string
    directory: string
    // This flag does not affect the override prebuilt branch,
    // because a manifest of override prebuilt branch is typically too large.
    aggregateToNamespaceDirectory: boolean
  }
  override?: {
    services: string[]
    prebuiltBranch: {
      name: string
      directory: string
    }
  }
  substituteVariables: Map<string, string>
}

export const syncServicesFromPrebuilt = async (inputs: Inputs): Promise<Service[]> => {
  await cleanupManifests(inputs)

  await copyServiceManifestsFromPrebuiltBranch(inputs)
  await copyApplicationsFromPrebuiltBranch(inputs)
  await copyServiceManifestsFromOverridePrebuiltBranch(inputs)
  await copyApplicationsFromOverridePrebuiltBranch(inputs)

  return await listServices(inputs.namespaceDirectory)
}

const cleanupManifests = async (inputs: Inputs): Promise<void> => {
  const patterns = [
    `${inputs.namespaceDirectory}/**`,
    // Keep the changed services.
    // These should be deployed by other workflows.
    ...inputs.changedServices.map((service) => `!${inputs.namespaceDirectory}/applications/*--${service}.yaml`),
    ...inputs.changedServices.map((service) => `!${inputs.namespaceDirectory}/services/${service}/*.yaml`),
    ...inputs.changedServices.map((service) => `!${inputs.namespaceDirectory}/metadata/${service}/metadata.json`),
    // Keep the .git directory.
    `!${inputs.namespaceDirectory}/.git/**`,
  ]
  core.info(`Cleaning up the manifests with patterns:\n${patterns.join('\n')}`)
  const globber = await glob.create(patterns.join('\n'), { matchDirectories: false })
  for await (const manifestPath of globber.globGenerator()) {
    core.info(`Deleting ${manifestPath}`)
    await io.rmRF(manifestPath)
  }
}

// The aggregated services are put into this service.
// It is treated as a service, so that the same Application template can be applied.
const AGGREGATED_PREBUILT_SERVICES = 'aggregated-prebuilt-services'

const copyServiceManifestsFromPrebuiltBranch = async (inputs: Inputs) => {
  const overriddenServices = inputs.override?.services ?? []
  const patterns = [
    `${inputs.prebuiltBranch.directory}/services/*/*.yaml`,
    // Keep the changed services.
    ...inputs.changedServices.map((service) => `!${inputs.prebuiltBranch.directory}/services/${service}/*.yaml`),
    // Exclude the overridden services.
    ...overriddenServices.map((service) => `!${inputs.prebuiltBranch.directory}/services/${service}/*.yaml`),
  ]
  core.info(`Copying the service manifests with patterns:\n${patterns.join('\n')}`)
  const globber = await glob.create(patterns.join('\n'), { matchDirectories: false })
  let aggregatedCount = 0
  for await (const prebuiltServiceManifestPath of globber.globGenerator()) {
    const service = path.basename(path.dirname(prebuiltServiceManifestPath))
    if (inputs.prebuiltBranch.aggregateToNamespaceDirectory) {
      core.info(`Copying the service manifest of ${service} into ${AGGREGATED_PREBUILT_SERVICES}`)
      await copyServiceManifest(
        prebuiltServiceManifestPath,
        `${inputs.namespaceDirectory}/services/${AGGREGATED_PREBUILT_SERVICES}/${service}--${path.basename(prebuiltServiceManifestPath)}`,
        inputs.substituteVariables,
      )
      aggregatedCount++
    } else {
      core.info(`Copying the service manifest of ${service} into services`)
      await copyServiceManifest(
        prebuiltServiceManifestPath,
        `${inputs.namespaceDirectory}/services/${service}/${path.basename(prebuiltServiceManifestPath)}`,
        inputs.substituteVariables,
      )
    }
  }

  if (aggregatedCount > 0) {
    // The aggregated services are built from different commits.
    // Leave github.head-ref and github.head-sha empty.
    await writeApplication({
      service: AGGREGATED_PREBUILT_SERVICES,
      applicationContext: inputs.applicationContext,
      namespaceDirectory: inputs.namespaceDirectory,
      prebuiltBranch: inputs.prebuiltBranch.name,
      prebuiltMetadata: {
        'github.action': 'bootstrap-pull-request',
        'github.head-ref': '',
        'github.head-sha': '',
      },
    })
  }
}

const copyServiceManifestsFromOverridePrebuiltBranch = async (inputs: Inputs) => {
  const override = inputs.override
  if (override === undefined) {
    return
  }
  const patterns = [
    ...override.services.map((service) => `${override.prebuiltBranch.directory}/services/${service}/*.yaml`),
    // Keep the changed services.
    ...inputs.changedServices.map((service) => `!${override.prebuiltBranch.directory}/services/${service}/*.yaml`),
  ]
  core.info(`Copying the service manifests with patterns:\n${patterns.join('\n')}`)
  const globber = await glob.create(patterns.join('\n'), { matchDirectories: false })
  for await (const prebuiltServiceManifestPath of globber.globGenerator()) {
    const service = path.basename(path.dirname(prebuiltServiceManifestPath))
    core.info(`Copying the service manifest of ${service}`)
    await copyServiceManifest(
      prebuiltServiceManifestPath,
      `${inputs.namespaceDirectory}/services/${service}/${path.basename(prebuiltServiceManifestPath)}`,
      inputs.substituteVariables,
    )
  }
}

const copyServiceManifest = async (from: string, to: string, substituteVariables: Map<string, string>) => {
  core.info(`Reading ${from}`)
  let content = await fs.readFile(from, 'utf-8')
  for (const [k, v] of substituteVariables) {
    const placeholder = `\${${k}}`
    content = content.replaceAll(placeholder, v)
  }
  core.info(`Writing ${to}`)
  await io.mkdirP(path.dirname(to))
  await fs.writeFile(to, content)
}

const copyApplicationsFromPrebuiltBranch = async (inputs: Inputs) => {
  if (inputs.prebuiltBranch.aggregateToNamespaceDirectory) {
    return
  }
  const excludedServices = new Set([
    // Keep the changed services.
    ...inputs.changedServices,
    // Exclude the overridden services.
    ...(inputs.override?.services ?? []),
  ])
  const prebuiltServices = await readPrebuiltServices(inputs.prebuiltBranch.directory)
  for (const [service, prebuiltMetadata] of prebuiltServices) {
    if (excludedServices.has(service)) {
      continue
    }
    await writeApplication({
      service,
      applicationContext: inputs.applicationContext,
      namespaceDirectory: inputs.namespaceDirectory,
      prebuiltBranch: inputs.prebuiltBranch.name,
      prebuiltMetadata,
    })
  }
}

const copyApplicationsFromOverridePrebuiltBranch = async (inputs: Inputs) => {
  const override = inputs.override
  if (override === undefined) {
    return
  }
  const overriddenServices = new Set(override.services)
  // Do not overwrite the changed services.
  const changedServices = new Set(inputs.changedServices)
  const prebuiltServices = await readPrebuiltServices(override.prebuiltBranch.directory)
  for (const [service, prebuiltMetadata] of prebuiltServices) {
    if (!overriddenServices.has(service) || changedServices.has(service)) {
      continue
    }
    await writeApplication({
      service,
      applicationContext: inputs.applicationContext,
      namespaceDirectory: inputs.namespaceDirectory,
      prebuiltBranch: override.prebuiltBranch.name,
      prebuiltMetadata,
    })
  }
}

// Read the metadata of services in the prebuilt branch.
// If metadata.json does not exist, read the Application manifest instead.
const readPrebuiltServices = async (prebuiltDirectory: string): Promise<Map<string, PartialMetadata>> => {
  const services = new Map<string, PartialMetadata>()

  const applicationManifestGlob = await glob.create(`${prebuiltDirectory}/applications/*--*.yaml`, {
    matchDirectories: false,
  })
  for await (const applicationManifestPath of applicationManifestGlob.globGenerator()) {
    const serviceMatcher = path.basename(applicationManifestPath).match(/--(.+?)\.yaml$/)
    if (!serviceMatcher) {
      continue
    }
    const service = serviceMatcher[1]
    const application = await parseApplicationManifest(applicationManifestPath)
    if (application instanceof Error) {
      core.info(`Ignored an invalid application manifest: ${applicationManifestPath}: ${String(application)}`)
      continue
    }
    services.set(service, {
      'github.action': application.metadata.annotations['github.action'],
      'github.head-ref': application.metadata.annotations['github.head-ref'],
      'github.head-sha': application.metadata.annotations['github.head-sha'],
    })
  }

  for await (const metadataPath of globMetadata(prebuiltDirectory)) {
    const service = path.basename(path.dirname(metadataPath))
    const metadata = await parseMetadata(metadataPath)
    if (metadata instanceof Error) {
      core.info(`Ignored an invalid metadata: ${metadataPath}: ${String(metadata)}`)
      continue
    }
    services.set(service, metadata)
  }
  return services
}

// Find the metadata of services in the directory.
// For backward compatibility, it also finds services/<service>/metadata.json written by the previous version.
// metadata/<service>/metadata.json takes precedence over it.
async function* globMetadata(directory: string): AsyncGenerator<string> {
  for (const pattern of [`${directory}/services/*/metadata.json`, `${directory}/metadata/*/metadata.json`]) {
    const globber = await glob.create(pattern, { matchDirectories: false })
    yield* globber.globGenerator()
  }
}

type WriteApplicationInputs = {
  service: string
  applicationContext: ApplicationContext
  namespaceDirectory: string
  prebuiltBranch: string
  prebuiltMetadata: PartialMetadata
}

const writeApplication = async (inputs: WriteApplicationInputs) => {
  // Do not inherit the annotations of the prebuilt branch,
  // because the deployment-url points to the GitHub Deployment of the prebuilt branch.
  const metadataPath = `${inputs.namespaceDirectory}/metadata/${inputs.service}/metadata.json`
  core.info(`Writing the metadata: ${metadataPath}`)
  await io.mkdirP(path.dirname(metadataPath))
  await writeMetadata(metadataPath, {
    'github.action': 'bootstrap-pull-request',
    'github.head-ref': inputs.prebuiltMetadata['github.head-ref'],
    'github.head-sha': inputs.prebuiltMetadata['github.head-sha'],
    'built-from-prebuilt-branch': inputs.prebuiltBranch,
    annotations: {},
  })

  const application = {
    apiVersion: 'argoproj.io/v1alpha1',
    kind: 'Application',
    metadata: {
      name: `${inputs.applicationContext.namespace}--${inputs.service}`,
      namespace: 'argocd',
      finalizers: ['resources-finalizer.argocd.argoproj.io'],
      annotations: {
        'github.action': 'bootstrap-pull-request',
        'github.head-ref': inputs.prebuiltMetadata['github.head-ref'],
        'github.head-sha': inputs.prebuiltMetadata['github.head-sha'],
        'built-from-prebuilt-branch': inputs.prebuiltBranch,
      },
    },
    spec: {
      project: inputs.applicationContext.project,
      source: {
        repoURL: `https://github.com/${inputs.applicationContext.destinationRepository}.git`,
        targetRevision: `ns/${inputs.applicationContext.project}/${inputs.applicationContext.overlay}/${inputs.applicationContext.namespace}`,
        path: `services/${inputs.service}`,
      },
      destination: {
        server: `https://kubernetes.default.svc`,
        namespace: inputs.applicationContext.namespace,
      },
      syncPolicy: {
        automated: {
          prune: true,
        },
      },
    },
  }
  const applicationManifestPath = `${inputs.namespaceDirectory}/applications/${inputs.applicationContext.namespace}--${inputs.service}.yaml`
  core.info(`Writing the application manifest: ${applicationManifestPath}`)
  await io.mkdirP(`${inputs.namespaceDirectory}/applications`)
  await fs.writeFile(applicationManifestPath, yaml.dump(application))
}

export type Service = {
  service: string
  builtFrom: {
    // Available if the service was built from the current pull request.
    pullRequest?: {
      headRef: string | undefined
      headSha: string | undefined
    }
    // Available if the service was built from the prebuilt branch.
    prebuilt?: {
      prebuiltBranch: string | undefined
      builtFrom: {
        headRef: string | undefined
        headSha: string | undefined
      }
    }
  }
}

// List the services in the namespace branch.
// If metadata.json does not exist, read the Application manifest instead.
const listServices = async (namespaceDirectory: string): Promise<Service[]> => {
  const metadataByService = new Map<string, PartialMetadata>()

  const applicationManifestGlob = await glob.create(`${namespaceDirectory}/applications/*.yaml`, {
    matchDirectories: false,
  })
  for await (const applicationManifestPath of applicationManifestGlob.globGenerator()) {
    const application = await parseApplicationManifest(applicationManifestPath)
    if (application instanceof Error) {
      continue
    }
    const service = path.basename(application.spec.source.path)
    metadataByService.set(service, application.metadata.annotations)
  }

  for await (const metadataPath of globMetadata(namespaceDirectory)) {
    const metadata = await parseMetadata(metadataPath)
    if (metadata instanceof Error) {
      continue
    }
    const service = path.basename(path.dirname(metadataPath))
    metadataByService.set(service, metadata)
  }

  // The aggregated services are not a real service.
  metadataByService.delete(AGGREGATED_PREBUILT_SERVICES)

  const services: Service[] = []
  const sortedServices = [...metadataByService.keys()].sort()
  for (const service of sortedServices) {
    const metadata = metadataByService.get(service)
    switch (metadata?.['github.action']) {
      case 'git-push-service':
        services.push({
          service,
          builtFrom: {
            pullRequest: {
              headRef: metadata['github.head-ref'],
              headSha: metadata['github.head-sha'],
            },
          },
        })
        break
      case 'bootstrap-pull-request':
        services.push({
          service,
          builtFrom: {
            prebuilt: {
              prebuiltBranch: metadata['built-from-prebuilt-branch'],
              builtFrom: {
                headRef: metadata['github.head-ref'],
                headSha: metadata['github.head-sha'],
              },
            },
          },
        })
        break
    }
  }
  return services
}
