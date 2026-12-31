import { describe, expect, it } from 'vitest'
import {
  getLinkQueries,
  getParentQueries,
  loadGraphMap,
  type MapType,
  PARALLEL_QUERIES,
  type RunQuery,
  toMapTypes,
  TYPE_COUNTS_QUERY,
  withParents,
} from './graphMap'

const toType = (iri: string, count: number): MapType => ({
  iri,
  count,
  largestCount: count,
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
      {
        ...toType(dataset, 214),
        largestCount: 189,
        sources: ['als', 'nf'],
      },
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

  it('compares types by one source, because a shared entity is counted once for each', () => {
    // 60 cell lines, each in both sources, are still fewer than 100 tools
    const shared = { ...CELL_LINE, count: 120, largestCount: 60 }
    const samples = toSample(shared.iri, { [shared.iri]: 30, [TOOL.iri]: 30 })
    expect(parentsOf(withParents([shared, TOOL], samples))).toEqual({
      [shared.iri]: [TOOL.iri],
      [TOOL.iri]: [],
    })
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

  it('never start deep inside a type, where Neptune would read all it skips', () => {
    const types = [toType('urn:Gene', 5e6)]
    const queries = [...getParentQueries(types), ...getLinkQueries(types)]
    const offsets = queries
      .flatMap(query => [...query.matchAll(/OFFSET (\d+)/g)])
      .map(([, offset]) => Number(offset))
    expect(offsets.length).toBeGreaterThan(2)
    expect(Math.max(...offsets)).toBeLessThan(5000)
  })

  it('follow links both ways from each type, a limited number at a time', () => {
    const [query, ...others] = getLinkQueries([toType('urn:File', 1)])
    expect(others).toEqual([])
    const [outgoing, incoming] = query.split('UNION')

    expect(outgoing).toContain('?n ?p ?o')
    expect(outgoing).toContain('?o a ?target BIND(<urn:File> AS ?source)')
    expect(incoming).toContain('?s ?p ?n')
    expect(incoming).toContain('?s a ?source BIND(<urn:File> AS ?target)')
    for (const part of [outgoing, incoming]) {
      expect(part).toContain('?p != rdf:type')
      expect(part).toContain('LIMIT 300')
    }
    // Without the hint Neptune can join before it takes the sample
    expect(query).toContain('joinOrder')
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
  const G = 'urn:sagebrain:nf:2026-09-28'
  const isParentQuery = (query: string) => query.includes('?other')
  const isLinkQuery = (query: string) => query.includes('?target')
  /** Enough types for several sample queries of each kind */
  const MANY_TYPES = Array.from({ length: 100 }, (_, index) => ({
    g: G,
    type: `urn:Type${index}`,
    count: '900',
  }))

  /** Loads the map with `answer` for each sample query, and records the queries it runs */
  function load(
    counts: Record<string, string>[],
    answer: RunQuery,
    signal = new AbortController().signal,
  ) {
    const queries: string[] = []
    const map = loadGraphMap(
      query => {
        queries.push(query)
        return query === TYPE_COUNTS_QUERY
          ? Promise.resolve(counts)
          : answer(query)
      },
      () => {},
      signal,
    )
    return { map, queries }
  }

  it('keeps the relationships between main types, once each', async () => {
    const { map } = load(
      [
        { g: G, type: TOOL.iri, count: '100' },
        { g: G, type: 'urn:Donor', count: '70' },
        { g: G, type: CELL_LINE.iri, count: '60' },
      ],
      query =>
        Promise.resolve(
          isParentQuery(query)
            ? toSample(CELL_LINE.iri, { [CELL_LINE.iri]: 9, [TOOL.iri]: 9 })
            : [
                { source: TOOL.iri, p: 'urn:donor', target: 'urn:Donor' },
                { source: TOOL.iri, p: 'urn:donor', target: 'urn:Donor' },
                // Its parent, Tool, already has this link
                { source: CELL_LINE.iri, p: 'urn:donor', target: 'urn:Donor' },
              ],
        ),
    )

    expect((await map).links).toEqual([
      { source: TOOL.iri, predicate: 'urn:donor', target: 'urn:Donor' },
    ])
  })

  it('runs only a few samples at a time', async () => {
    let running = 0
    let mostRunning = 0
    const { map, queries } = load(MANY_TYPES, async () => {
      mostRunning = Math.max(mostRunning, ++running)
      await new Promise(resolve => setTimeout(resolve, 1))
      running--
      return []
    })
    await map

    expect(queries.length).toBeGreaterThan(2 * PARALLEL_QUERIES)
    expect(mostRunning).toBe(PARALLEL_QUERIES)
  })

  it('still draws the types when a sample fails, and runs no more of them', async () => {
    const { map, queries } = load(MANY_TYPES, () =>
      Promise.reject(new Error('Time limit exceeded')),
    )

    const { types, links } = await map
    expect(types.size).toBe(MANY_TYPES.length)
    expect(links).toEqual([])
    // The ones that were already running when the first failed
    expect(queries.filter(isParentQuery)).toHaveLength(PARALLEL_QUERIES)
    expect(queries.filter(isLinkQuery)).toHaveLength(0)
  })

  it('stops when the explorer closes', async () => {
    const controller = new AbortController()
    const { map, queries } = load(
      MANY_TYPES,
      () => {
        controller.abort()
        return Promise.resolve([])
      },
      controller.signal,
    )

    await expect(map).rejects.toThrow('aborted')
    // The counts, then the sample that was running
    expect(queries).toHaveLength(2)
  })

  it('fails when the types cannot be counted', async () => {
    await expect(
      loadGraphMap(
        () => Promise.reject(new Error('Unavailable')),
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow('Unavailable')
  })
})
