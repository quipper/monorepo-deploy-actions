import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as core from '@actions/core'
import * as io from '@actions/io'
import * as yaml from 'js-yaml'

type Inputs = {
  workspace: string
  manifests: string[]
  namespace: string
  service: string
  project: string
  branch: string
  applicationAnnotations: string[]
  destinationRepository: string
  currentHeadRef: string
  currentHeadSha: string
}

export const writeManifests = async (inputs: Inputs): Promise<void> => {
  await writeServiceManifest(inputs.manifests, `${inputs.workspace}/services/${inputs.service}/generated.yaml`)
  await writeMetadata(inputs)
  await writeApplicationManifest(inputs)
}

const writeServiceManifest = async (sourcePaths: string[], destinationPath: string) => {
  const sourceContents = await Promise.all(
    sourcePaths.map(async (manifestPath) => await fs.readFile(manifestPath, 'utf-8')),
  )
  const concatManifest = sourceContents.join('\n---\n')
  core.info(`Writing the service manifest to ${destinationPath}`)
  await io.mkdirP(path.dirname(destinationPath))
  await fs.writeFile(destinationPath, concatManifest)
}

// The top-level keys are the state of this action.
// The annotations are arbitrary values given by the workflow.
const writeMetadata = async (inputs: Inputs) => {
  const metadata = {
    'github.action': 'git-push-service',
    'github.head-ref': inputs.currentHeadRef,
    'github.head-sha': inputs.currentHeadSha,
    annotations: parseApplicationAnnotations(inputs.applicationAnnotations),
  }
  const destination = `${inputs.workspace}/metadata/${inputs.service}/metadata.json`
  core.info(`Writing the metadata to ${destination}`)
  await io.mkdirP(path.dirname(destination))
  await fs.writeFile(destination, `${JSON.stringify(metadata, null, 2)}\n`)

  // Remove the metadata written by the previous version.
  // It must not exist in the source directory of Application.
  await io.rmRF(`${inputs.workspace}/services/${inputs.service}/metadata.json`)
}

const writeApplicationManifest = async (inputs: Inputs) => {
  const application = {
    apiVersion: 'argoproj.io/v1alpha1',
    kind: 'Application',
    metadata: {
      name: `${inputs.namespace}--${inputs.service}`,
      namespace: 'argocd',
      finalizers: ['resources-finalizer.argocd.argoproj.io'],
      annotations: {
        ...parseApplicationAnnotations(inputs.applicationAnnotations),
        'github.head-ref': inputs.currentHeadRef,
        'github.head-sha': inputs.currentHeadSha,
        'github.action': 'git-push-service',
      },
    },
    spec: {
      project: inputs.project,
      source: {
        repoURL: `https://github.com/${inputs.destinationRepository}.git`,
        targetRevision: inputs.branch,
        path: `services/${inputs.service}`,
      },
      destination: {
        server: `https://kubernetes.default.svc`,
        namespace: inputs.namespace,
      },
      syncPolicy: {
        automated: {
          prune: true,
        },
      },
    },
  }

  await io.mkdirP(`${inputs.workspace}/applications`)
  const destination = `${inputs.workspace}/applications/${application.metadata.name}.yaml`
  core.info(`Writing the application manifest to ${destination}`)
  await fs.writeFile(destination, yaml.dump(application))
}

const parseApplicationAnnotations = (applicationAnnotations: string[]): Record<string, string> => {
  const r: Record<string, string> = {}
  for (const s of applicationAnnotations) {
    const k = s.substring(0, s.indexOf('='))
    const v = s.substring(s.indexOf('=') + 1)
    r[k] = v
  }
  return r
}
