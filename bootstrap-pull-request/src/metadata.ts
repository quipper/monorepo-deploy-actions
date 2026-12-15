import * as fs from 'node:fs/promises'
import { z } from 'zod'

// Metadata of a service in services/<service>/metadata.json.
const Metadata = z.object({
  // The top-level keys are the state of the actions.
  'github.action': z.string(),
  'github.head-ref': z.string().optional(),
  'github.head-sha': z.string().optional(),
  'built-from-prebuilt-branch': z.string().optional(),
  // Arbitrary annotations given by the workflow.
  annotations: z.record(z.string(), z.string()),
})

export type Metadata = z.infer<typeof Metadata>

// This action reads only the top-level keys.
// It should not fail even if the annotations are invalid.
const PartialMetadata = Metadata.omit({ annotations: true })

export type PartialMetadata = z.infer<typeof PartialMetadata>

export const parseMetadata = async (filename: string): Promise<PartialMetadata | Error> => {
  let metadata: unknown
  try {
    metadata = JSON.parse(await fs.readFile(filename, 'utf-8'))
  } catch (error) {
    if (error instanceof SyntaxError) {
      return error
    }
    throw error
  }
  const result = PartialMetadata.safeParse(metadata)
  if (!result.success) {
    return result.error
  }
  return result.data
}

export const writeMetadata = async (filename: string, metadata: Metadata) => {
  await fs.writeFile(filename, `${JSON.stringify(metadata, null, 2)}\n`)
}
