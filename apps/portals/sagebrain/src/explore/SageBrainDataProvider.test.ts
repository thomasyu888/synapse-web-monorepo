import { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POLL_INTERVAL_MS, type SparqlTable } from '@/api/sageBrainApi'
import { getQueryJobHandlers, QUERY_URL } from '@/mocks/sageBrainHandlers'
import { server } from '@/mocks/server'
import { PROPERTY_LIMIT } from './exploreQueries'
import { PARALLEL_QUERIES, TYPE_COUNTS_QUERY } from './graphMap'
import { SageBrainDataProvider } from './SageBrainDataProvider'

const NF = 'http://nf-osi.github.com/terms#'
const PATIENT = `${NF}individual/JH-2-002`
const SPECIMEN = `${NF}specimen/JH-2-002-T1`
const FROM_INDIVIDUAL = `${NF}fromIndividual`
const TOOL = `${NF}Tool`
const CELL_LINE = `${NF}CellLine`
const DONOR = `${NF}Donor`
const NO_ROWS: SparqlTable = { columns: [], rows: [] }
const PATIENT_RELATIONS: SparqlTable = {
  columns: ['p', 'dir', 'count'],
  rows: [{ p: FROM_INDIVIDUAL, dir: 'in', count: '40' }],
}
const SPECIMENS: SparqlTable = {
  columns: ['n', 'type'],
  rows: [
    { n: SPECIMEN, type: 'https://w3id.org/biolink/vocab/MaterialSample' },
  ],
}
const RDFS_SUBCLASS_OF = 'http://www.w3.org/2000/01/rdf-schema#subClassOf'
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label'
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type'
const SEX = 'http://nf-osi.github.com/terms#sex'
const INDIVIDUAL_ID = 'http://nf-osi.github.com/terms#individualID'
const INDIVIDUAL = 'https://w3id.org/biolink/vocab/IndividualOrganism'

// Fake timers skip the poll delay; MSW still answers each request asynchronously
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

async function settle<T>(promise: Promise<T>): Promise<T> {
  let isSettled = false
  promise.then(
    () => (isSettled = true),
    () => (isSettled = true),
  )
  while (!isSettled) {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
  }
  return promise
}

/** A provider whose queries return `result`, and the queries it has sent */
function setUp(result: SparqlTable | ((query: string) => SparqlTable)) {
  const queries: string[] = []
  server.use(
    ...getQueryJobHandlers(query => {
      queries.push(query)
      return typeof result === 'function' ? result(query) : result
    }),
  )
  const onQuery = vi.fn()
  const onError = vi.fn()
  const provider = new SageBrainDataProvider({
    queryClient: new QueryClient(),
    accessToken: 'test-access-token',
    onQuery,
    onError,
  })
  return { provider, queries, onQuery, onError }
}

function getLabels(properties: {
  readonly [id: string]: readonly { value: string }[]
}): string[] {
  return properties[RDFS_LABEL].map(({ value }) => value)
}

describe('SageBrainDataProvider', () => {
  it("loads entities' types and properties, and names one that has no label", async () => {
    const { provider } = setUp({
      columns: ['n', 'p', 'o'],
      rows: [
        { n: PATIENT, p: RDF_TYPE, o: INDIVIDUAL },
        { n: PATIENT, p: INDIVIDUAL_ID, o: 'JH-2-002' },
        { n: PATIENT, p: SEX, o: 'Female' },
        { n: SPECIMEN, p: RDFS_LABEL, o: 'Tumor 1' },
      ],
    })

    const elements = await settle(
      provider.elements({ elementIds: [PATIENT, SPECIMEN] }),
    )

    const patient = elements.get(PATIENT)!
    expect(patient.types).toEqual([INDIVIDUAL])
    expect(patient.properties[SEX].map(({ value }) => value)).toEqual([
      'Female',
    ])
    expect(getLabels(patient.properties)).toEqual(['JH-2-002'])
    expect(getLabels(elements.get(SPECIMEN)!.properties)).toEqual(['Tumor 1'])
  })

  it('counts links in each direction with one query', async () => {
    const { provider, queries } = setUp(PATIENT_RELATIONS)

    expect(
      await settle(provider.connectedLinkStats({ elementId: PATIENT })),
    ).toEqual([{ id: FROM_INDIVIDUAL, inCount: 40, outCount: 0 }])
    expect(queries).toHaveLength(1)
  })

  it('looks up the entities at the other end of a relationship', async () => {
    const { provider, queries } = setUp(SPECIMENS)

    const items = await settle(
      provider.lookup({
        refElementId: PATIENT,
        refElementLinkId: FROM_INDIVIDUAL,
        linkDirection: 'in',
        limit: 100,
      }),
    )

    expect(items.map(({ element }) => element.id)).toEqual([SPECIMEN])
    expect([...items[0].inLinks]).toEqual([FROM_INDIVIDUAL])
    expect(items[0].outLinks.size).toBe(0)
    expect(queries[0]).toContain('LIMIT 100')
  })

  it('looks up the entities at the other end of any relationship', async () => {
    const { provider } = setUp({
      columns: ['n', 'p', 'dir'],
      rows: [{ n: SPECIMEN, p: FROM_INDIVIDUAL, dir: 'in' }],
    })

    const items = await settle(provider.lookup({ refElementId: PATIENT }))

    expect(items.map(({ element }) => element.id)).toEqual([SPECIMEN])
    expect([...items[0].inLinks]).toEqual([FROM_INDIVIDUAL])
  })

  it("searches a relationship's entities past the first page", async () => {
    const { provider, queries } = setUp({
      columns: ['n', 'label'],
      rows: [
        { n: SPECIMEN, label: 'Tumor 1' },
        { n: PATIENT, label: 'Blood' },
      ],
    })

    const items = await settle(
      provider.lookup({
        refElementId: PATIENT,
        refElementLinkId: FROM_INDIVIDUAL,
        linkDirection: 'in',
        text: ' TUMOR ',
        limit: 25,
      }),
    )

    expect(items.map(({ element }) => element.id)).toEqual([SPECIMEN])
    expect(queries[0]).toContain('LIMIT 1000')
  })

  it('asks again in halves when one entity uses up the row limit', async () => {
    const { provider, queries } = setUp(query => ({
      columns: ['n', 'p', 'o'],
      // The patient has more values than two entities' share, which crowds out the specimen
      rows: query.includes(PATIENT)
        ? Array.from({ length: 2 * PROPERTY_LIMIT }, (_, index) => ({
            n: PATIENT,
            p: SEX,
            o: String(index),
          }))
        : [{ n: SPECIMEN, p: RDFS_LABEL, o: 'Tumor 1' }],
    }))

    const elements = await settle(
      provider.elements({ elementIds: [PATIENT, SPECIMEN] }),
    )

    expect([...elements.keys()]).toEqual([PATIENT, SPECIMEN])
    expect(queries).toHaveLength(3)
  })

  it('runs only a few queries at a time', async () => {
    const { provider } = setUp(NO_ROWS)
    let submitted = 0
    // Returns nothing, so the request goes on to the usual handler
    server.use(http.post(QUERY_URL, () => void submitted++))
    const elementIds = Array.from({ length: 300 }, (_, i) => `urn:entity:${i}`)

    const elements = provider.elements({ elementIds })
    await vi.waitFor(() => expect(submitted).toBe(PARALLEL_QUERIES))
    // Too soon for a poll, so none has finished
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS / 5)
    expect(submitted).toBe(PARALLEL_QUERIES)

    await settle(elements)
    expect(submitted).toBe(6)
  })

  it('searches by IRI only, so no search scans the graph', async () => {
    const { provider, queries } = setUp({
      columns: ['n', 'p', 'o'],
      rows: [{ n: PATIENT, p: SEX, o: 'Female' }],
    })

    expect(await settle(provider.lookup({ text: 'glioma' }))).toEqual([])
    expect(queries).toHaveLength(0)

    const items = await settle(provider.lookup({ text: ` ${PATIENT} ` }))
    expect(items.map(({ element }) => element.id)).toEqual([PATIENT])
  })

  it('finds links between entities, once each', async () => {
    const row = { source: SPECIMEN, p: FROM_INDIVIDUAL, target: PATIENT }
    const { provider } = setUp({
      columns: ['source', 'p', 'target'],
      rows: [row, row],
    })

    expect(
      await settle(
        provider.links({ primary: [SPECIMEN], secondary: [SPECIMEN, PATIENT] }),
      ),
    ).toEqual([
      {
        linkTypeId: FROM_INDIVIDUAL,
        sourceId: SPECIMEN,
        targetId: PATIENT,
        properties: {},
      },
    ])
  })

  it('runs no links query for a lone entity', async () => {
    const { provider, queries } = setUp(NO_ROWS)

    expect(
      await settle(
        provider.links({ primary: [PATIENT], secondary: [PATIENT] }),
      ),
    ).toEqual([])
    expect(queries).toHaveLength(0)
  })

  it("keeps every query under the API's 8,000 characters", async () => {
    const { provider, queries } = setUp(NO_ROWS)
    const iris = Array.from(
      { length: 120 },
      (_, index) => `http://nf-osi.github.com/terms#${'x'.repeat(70)}${index}`,
    )

    await settle(provider.elements({ elementIds: iris }))
    await settle(
      provider.links({ primary: iris.slice(0, 30), secondary: iris }),
    )

    expect(queries.length).toBeGreaterThan(2)
    expect(Math.max(...queries.map(query => query.length))).toBeLessThan(8000)
  })

  it('reports each query it runs, but not cached results', async () => {
    const { provider, queries, onQuery } = setUp(PATIENT_RELATIONS)

    await settle(provider.connectedLinkStats({ elementId: PATIENT }))
    await settle(provider.connectedLinkStats({ elementId: PATIENT }))

    expect(queries).toHaveLength(1)
    expect(onQuery).toHaveBeenCalledOnce()
  })

  it('reports a failed query', async () => {
    const { provider, onError } = setUp(NO_ROWS)
    server.use(
      http.post(QUERY_URL, () => HttpResponse.json({}, { status: 500 })),
    )

    await expect(
      settle(provider.connectedLinkStats({ elementId: PATIENT })),
    ).rejects.toThrow('unavailable')
    expect(onError).toHaveBeenCalledOnce()
  })
})

/** Tools and donors, where every cell line is also a tool */
function answerMapQuery(query: string): SparqlTable {
  if (query === TYPE_COUNTS_QUERY) {
    const g = 'urn:sagebrain:nf:2026-09-28'
    return {
      columns: ['g', 'type', 'count'],
      rows: [
        { g, type: TOOL, count: '1215' },
        { g, type: DONOR, count: '734' },
        { g, type: CELL_LINE, count: '636' },
      ],
    }
  }
  if (query.includes('?other')) {
    return {
      columns: ['type', 'other', 'count'],
      rows: [
        { type: CELL_LINE, other: CELL_LINE, count: '30' },
        { type: CELL_LINE, other: TOOL, count: '30' },
      ],
    }
  }
  if (query.includes('?target')) {
    return {
      columns: ['source', 'p', 'target'],
      rows: [{ source: TOOL, p: `${NF}donorId`, target: DONOR }],
    }
  }
  return {
    columns: ['n', 'p', 'o'],
    rows: [
      { n: 'urn:line', p: RDF_TYPE, o: TOOL },
      { n: 'urn:line', p: RDF_TYPE, o: CELL_LINE },
    ],
  }
}

describe('SageBrainDataProvider with the map of the whole graph', () => {
  async function setUpMap() {
    const { provider, queries } = setUp(answerMapQuery)
    const types = await settle(
      provider.loadMap(() => {}, new AbortController().signal),
    )
    queries.length = 0
    return { provider, queries, types }
  }

  it('starts from the types that are not part of a larger one', async () => {
    const { types } = await setUpMap()

    expect(types.map(({ properties }) => getLabels(properties))).toEqual([
      ['Tool (1,215)'],
      ['Donor (734)'],
    ])
    expect(types[0].types).toEqual(['urn:sagebrain:nf'])
  })

  it('links types from the map, without a query', async () => {
    const { provider, queries } = await setUpMap()
    const shown = [TOOL, DONOR, CELL_LINE]

    const links = await provider.links({ primary: shown, secondary: shown })

    expect(
      links.map(link => [link.sourceId, link.linkTypeId, link.targetId]),
    ).toEqual([
      [CELL_LINE, RDFS_SUBCLASS_OF, TOOL],
      [TOOL, `${NF}donorId`, DONOR],
    ])
    expect(queries).toHaveLength(0)
  })

  it("opens a type's subtypes and entities", async () => {
    const { provider, queries } = await setUpMap()

    expect(await provider.connectedLinkStats({ elementId: TOOL })).toEqual([
      { id: RDF_TYPE, inCount: 1215, outCount: 0 },
      { id: RDFS_SUBCLASS_OF, inCount: 1, outCount: 0 },
    ])
    const subtypes = await provider.lookup({
      refElementId: TOOL,
      refElementLinkId: RDFS_SUBCLASS_OF,
    })
    expect(subtypes.map(({ element }) => element.id)).toEqual([CELL_LINE])
    expect(queries).toHaveLength(0)

    await settle(provider.lookup({ elementTypeId: TOOL, limit: 50 }))
    expect(queries).toHaveLength(1)
    expect(queries[0]).toContain(`?n <${RDF_TYPE}> <${TOOL}>`)
  })

  it("lists a type's subtypes and entities together, without reading every entity's links", async () => {
    const { provider, queries } = await setUpMap()

    const items = await settle(provider.lookup({ refElementId: TOOL }))

    expect(
      items.map(({ element, inLinks }) => [element.id, ...inLinks]),
    ).toEqual([
      [CELL_LINE, RDFS_SUBCLASS_OF],
      ['urn:line', RDF_TYPE],
    ])
    expect(queries).toHaveLength(1)
    expect(queries[0]).toContain(`?n <${RDF_TYPE}> <${TOOL}>`)
  })

  it('links an entity to its types on the canvas', async () => {
    const { provider } = await setUpMap()

    const links = await settle(
      provider.links({ primary: ['urn:line'], secondary: ['urn:line', TOOL] }),
    )

    expect(links.map(link => [link.linkTypeId, link.targetId])).toEqual([
      [RDF_TYPE, TOOL],
    ])
  })
})
