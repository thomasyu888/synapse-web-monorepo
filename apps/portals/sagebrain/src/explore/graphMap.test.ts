import { describe, expect, it } from 'vitest'
import {
  getLinkQueries,
  getParentQueries,
  loadGraphMap,
  type MapType,
  toMapTypes,
  TYPE_COUNTS_QUERY,
  withParents,
} from './graphMap'

const toType = (iri: string, count: number): MapType => ({
  iri,
  count,
  sources: ['nf'],
  parents: [],
})
const TOOL = toType('urn:Tool', 100)
const CELL_LINE = toType('urn:CellLine', 60)
const CANCER_CELL_LINE = toType('urn:CancerCellLine', 40)

/** How many of `type`'s sampled entities have each other type */
const toSample = (type: string, counts: Record<string, number>) =>
  Object.entries(counts).map(([other, count]) => ({
    type,
    other,
    count: String(count),
  }))

describe('toMapTypes', () => {
  it('adds up a type that several sources share, and leaves out build metadata', () => {
    const dataset = 'https://w3id.org/biolink/vocab/Dataset'
    expect(
      toMapTypes([
        { g: 'urn:sagebrain:nf:2026-09-28', type: dataset, count: '189' },
        { g: 'urn:sagebrain:als:2026-09-15', type: dataset, count: '25' },
        { g: 'urn:sagebrain:nf:2026-09-28', type: 'urn:File', count: '500' },
        {
          g: 'urn:sagebrain:nf:2026-09-28',
          type: 'http://rdfs.org/ns/void#Dataset',
          count: '1',
        },
      ]),
    ).toEqual([
      toType('urn:File', 500),
      { ...toType(dataset, 214), sources: ['als', 'nf'] },
    ])
  })
})

describe('withParents', () => {
  const parentsOf = (types: MapType[]) =>
    Object.fromEntries(types.map(({ iri, parents }) => [iri, parents]))

  it('puts each type under only its nearest parent', () => {
    const samples = [
      ...toSample(TOOL.iri, { [TOOL.iri]: 30, [CELL_LINE.iri]: 12 }),
      ...toSample(CELL_LINE.iri, { [CELL_LINE.iri]: 30, [TOOL.iri]: 30 }),
      ...toSample(CANCER_CELL_LINE.iri, {
        [CANCER_CELL_LINE.iri]: 30,
        [CELL_LINE.iri]: 30,
        [TOOL.iri]: 30,
      }),
    ]
    expect(
      parentsOf(withParents([TOOL, CELL_LINE, CANCER_CELL_LINE], samples)),
    ).toEqual({
      [TOOL.iri]: [],
      [CELL_LINE.iri]: [TOOL.iri],
      [CANCER_CELL_LINE.iri]: [CELL_LINE.iri],
    })
  })

  it('needs every sampled entity to have the parent type', () => {
    const samples = [
      ...toSample(CELL_LINE.iri, { [CELL_LINE.iri]: 20, [TOOL.iri]: 20 }),
      // The same type's samples from the next query
      ...toSample(CELL_LINE.iri, { [CELL_LINE.iri]: 10, [TOOL.iri]: 9 }),
    ]
    expect(
      parentsOf(withParents([TOOL, CELL_LINE], samples))[CELL_LINE.iri],
    ).toEqual([])
  })

  it('makes one of two types with the same entities the parent', () => {
    const twin = toType('urn:Twin', TOOL.count)
    const both = { [TOOL.iri]: 30, [twin.iri]: 30 }
    expect(
      parentsOf(
        withParents(
          [TOOL, twin],
          [...toSample(TOOL.iri, both), ...toSample(twin.iri, both)],
        ),
      ),
    ).toEqual({ [TOOL.iri]: [], [twin.iri]: [TOOL.iri] })
  })
})

describe('sample queries', () => {
  it('sample a large type at several points, and a single entity once', () => {
    const [large] = getParentQueries([toType('urn:File', 300)])
    expect(large).toContain('OFFSET 0 ')
    expect(large).toContain('OFFSET 100 ')
    expect(large).toContain('OFFSET 200 ')

    const [single] = getParentQueries([toType('urn:KGBuild', 1)])
    expect(single.match(/OFFSET/g)).toHaveLength(1)
  })

  it("stay under the API's 8,000 characters", () => {
    const types = Array.from({ length: 100 }, (_, index) =>
      toType(`http://nf-osi.github.com/terms#${'x'.repeat(60)}${index}`, 5e6),
    )
    const queries = [...getParentQueries(types), ...getLinkQueries(types)]
    expect(Math.max(...queries.map(query => query.length))).toBeLessThan(8000)
  })
})

describe('loadGraphMap', () => {
  const COUNTS = [
    { g: 'urn:sagebrain:nf:2026-09-28', type: 'urn:File', count: '9' },
  ]

  it('still draws the types when the samples fail', async () => {
    const runQuery = (query: string) =>
      query === TYPE_COUNTS_QUERY
        ? Promise.resolve(COUNTS)
        : Promise.reject(new Error('Time limit exceeded'))

    const map = await loadGraphMap(runQuery, () => {})

    expect([...map.types.keys()]).toEqual(['urn:File'])
    expect(map.links).toEqual([])
  })

  it('fails when the types cannot be counted', async () => {
    await expect(
      loadGraphMap(
        () => Promise.reject(new Error('Unavailable')),
        () => {},
      ),
    ).rejects.toThrow('Unavailable')
  })
})
