import assert from 'node:assert'
import { promises as fs } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, it } from 'node:test'
import { parseMetadata } from '../src/metadata.ts'

const writeTempFile = async (content: string) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bootstrap-pull-request-'))
  const filename = path.join(directory, 'metadata.json')
  await fs.writeFile(filename, content)
  return filename
}

describe('parseMetadata', () => {
  it('returns the top-level keys', async () => {
    const filename = await writeTempFile(
      JSON.stringify({
        'github.action': 'git-push-service',
        'github.head-ref': 'main',
        'github.head-sha': 'main-branch-sha',
        annotations: { example: 'foo' },
      }),
    )
    assert.deepStrictEqual(await parseMetadata(filename), {
      'github.action': 'git-push-service',
      'github.head-ref': 'main',
      'github.head-sha': 'main-branch-sha',
    })
  })

  it('ignores the invalid annotations', async () => {
    const filename = await writeTempFile(
      JSON.stringify({
        'github.action': 'git-push-service',
        annotations: { example: 1 },
      }),
    )
    assert.deepStrictEqual(await parseMetadata(filename), {
      'github.action': 'git-push-service',
    })
  })

  it('returns an error if github.action is missing', async () => {
    const filename = await writeTempFile(JSON.stringify({ 'github.head-ref': 'main', annotations: {} }))
    assert.ok((await parseMetadata(filename)) instanceof Error)
  })

  it('returns an error if a top-level key is not a string', async () => {
    const filename = await writeTempFile(
      JSON.stringify({ 'github.action': 'git-push-service', 'github.head-sha': 1, annotations: {} }),
    )
    assert.ok((await parseMetadata(filename)) instanceof Error)
  })

  it('returns an error if the file is not a valid JSON', async () => {
    const filename = await writeTempFile('{')
    assert.ok((await parseMetadata(filename)) instanceof Error)
  })
})
