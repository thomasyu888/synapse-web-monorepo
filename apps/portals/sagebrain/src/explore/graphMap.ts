import type { SparqlTable } from '@/api/sageBrainApi'
import {
  batchParts,
  ORDERED_JOINS,
  PREFIXES,
  toIriRef,
  toTypeIris,
} from './exploreQueries'

/*
 * A map of the whole graph: its entity types, and the relationships between them. The graph has
 * about 32M facts, too many to draw or to scan for each visitor, and a heavy query can exhaust
 * Neptune's memory for minutes. So only the counts read every entity's type. How the types relate
 * comes from small samples near the start of each type, which can miss a rare relationship.
 */

export type MapType = {
  iri: string
  /** Added up over the sources, so an entity that two sources share counts twice */
  count: number
  /** The most entities of this type in one source */
  largestCount: number
  /** The sources with entities of this type, e.g. nf */
  sources: string[]
  /** The nearest types that every sampled entity of this type also has */
  parents: string[]
}

export type MapLink = { source: string; predicate: string; target: string }

export type GraphMap = {
  types: Map<string, MapType>
  links: MapLink[]
}

export type RunQuery = (query: string) => Promise<SparqlTable['rows']>

// Each type is sampled at this many points, because entities stored together tend to be alike
const SAMPLE_POINTS = 3
// Neptune reads every entity that an OFFSET skips, so no sample starts deep inside a large type
const SAMPLED_DEPTH = 5000
const PARENT_SAMPLE_SIZE = 10
const OUTGOING_SAMPLE_SIZE = 25
const INCOMING_SAMPLE_SIZE = 10
// Bounds a sampled entity with very many links
const SAMPLED_LINK_LIMIT = 300

const MAX_QUERY_PART_CHARS = 7000
const PARENT_PARTS_PER_QUERY = 45
const LINK_PARTS_PER_QUERY = 24
// Fewer than the query worker's concurrency, so one visitor leaves room for the others
export const PARALLEL_QUERIES = 3

/** How many entities of each type each source has */
export const TYPE_COUNTS_QUERY = `${PREFIXES}SELECT ?g ?type (COUNT(?n) AS ?count) WHERE {
  <http://aws.amazon.com/neptune/vocab/v01/QueryHints#Query> <http://aws.amazon.com/neptune/vocab/v01/QueryHints#useDFE> true .
  GRAPH ?g { ?n a ?type }
} GROUP BY ?g ?type`

function getSampleOffsets(largestCount: number): number[] {
  const depth = Math.min(largestCount, SAMPLED_DEPTH)
  const offsets = Array.from({ length: SAMPLE_POINTS }, (_, index) =>
    Math.floor((depth * index) / SAMPLE_POINTS),
  )
  return [...new Set(offsets)]
}

function getUnionQueries(
  projection: string,
  parts: string[],
  maxParts: number,
  grouping = '',
): string[] {
  return batchParts(parts, maxParts, MAX_QUERY_PART_CHARS).map(
    batch => `${PREFIXES}SELECT ${projection} WHERE {
  ${ORDERED_JOINS}
  ${batch.join('\n  UNION ')}
}${grouping}`,
  )
}

/** Queries for how many of each type's sampled entities have each other type; its own is the sample size */
export function getParentQueries(types: MapType[]): string[] {
  const parts = types.flatMap(({ iri, largestCount }) =>
    getSampleOffsets(largestCount).map(
      offset =>
        `{ { SELECT ?n { ?n a ${toIriRef(iri)} } OFFSET ${offset} LIMIT ${PARENT_SAMPLE_SIZE} } ?n a ?other BIND(${toIriRef(iri)} AS ?type) }`,
    ),
  )
  return getUnionQueries(
    // The sample points of a small type can overlap
    '?type ?other (COUNT(DISTINCT ?n) AS ?count)',
    parts,
    PARENT_PARTS_PER_QUERY,
    ' GROUP BY ?type ?other',
  )
}

/*
 * Queries for the relationships of sampled entities, by the types at each end. Both ends are
 * sampled: few files may link to a study, but any study is likely to be linked from a file.
 */
export function getLinkQueries(types: MapType[]): string[] {
  const parts = types.flatMap(({ iri, largestCount }) => {
    const type = toIriRef(iri)
    return getSampleOffsets(largestCount).flatMap(offset => [
      `{ { SELECT ?p ?o { { SELECT ?n { ?n a ${type} } OFFSET ${offset} LIMIT ${OUTGOING_SAMPLE_SIZE} } ?n ?p ?o FILTER(isIRI(?o) && ?p != rdf:type) } LIMIT ${SAMPLED_LINK_LIMIT} } ?o a ?target BIND(${type} AS ?source) }`,
      `{ { SELECT ?p ?s { { SELECT ?n { ?n a ${type} } OFFSET ${offset} LIMIT ${INCOMING_SAMPLE_SIZE} } ?s ?p ?n FILTER(?p != rdf:type) } LIMIT ${SAMPLED_LINK_LIMIT} } ?s a ?source BIND(${type} AS ?target) }`,
    ])
  })
  return getUnionQueries(
    'DISTINCT ?source ?p ?target',
    parts,
    LINK_PARTS_PER_QUERY,
  )
}

/** The types in TYPE_COUNTS_QUERY's result, largest first, without the ones that describe the graph's build */
export function toMapTypes(rows: SparqlTable['rows']): MapType[] {
  const rowsByType = Map.groupBy(
    rows.filter(({ type }) => toTypeIris([type]).length > 0),
    row => row.type,
  )
  return [...rowsByType]
    .map(([iri, typeRows]) => ({
      iri,
      count: typeRows.reduce((total, { count }) => total + Number(count), 0),
      largestCount: Math.max(...typeRows.map(({ count }) => Number(count))),
      // Graphs are named urn:sagebrain:{source}:{snapshot}
      sources: [
        ...new Set(typeRows.map(({ g }) => g.split(':')[2])),
      ].toSorted(),
      parents: [],
    }))
    .toSorted((a, b) => b.count - a.count || a.iri.localeCompare(b.iri))
}

/**
 * Adds each type's parents: the types that every one of its sampled entities also has. A type can't
 * be under a smaller one, and of two types of the same size the first in `types` is the parent.
 */
export function withParents(
  types: MapType[],
  sampleRows: SparqlTable['rows'],
): MapType[] {
  // By the largest count: the total counts an entity once for each source it is in
  const order = new Map(
    types
      .toSorted((a, b) => b.largestCount - a.largestCount)
      .map(({ iri }, index) => [iri, index]),
  )
  const rowsByType = Map.groupBy(sampleRows, row => row.type)
  const ancestors = new Map<string, string[]>()
  for (const { iri } of types) {
    // A type split between two queries has a row from each
    const counts = new Map<string, number>()
    for (const { other, count } of rowsByType.get(iri) ?? []) {
      counts.set(other, (counts.get(other) ?? 0) + Number(count))
    }
    ancestors.set(
      iri,
      [...counts.keys()].filter(
        other =>
          (order.get(other) ?? Infinity) < order.get(iri)! &&
          counts.get(other) === counts.get(iri),
      ),
    )
  }
  return types.map(type => {
    const all = ancestors.get(type.iri)!
    // An ancestor of another ancestor isn't a nearest one
    const parents = all.filter(
      candidate =>
        !all.some(other => ancestors.get(other)!.includes(candidate)),
    )
    return { ...type, parents }
  })
}

/**
 * Runs `queries` a few at a time. The first failure stops the rest: they would add load to a
 * database that is already struggling, and the map can be drawn without them.
 */
async function runSamples(
  queries: string[],
  runQuery: RunQuery,
  signal: AbortSignal,
): Promise<{ rows: SparqlTable['rows']; hasFailed: boolean }> {
  const results: SparqlTable['rows'][] = []
  const remaining = queries.entries()
  let hasFailed = false
  async function work() {
    for (const [index, query] of remaining) {
      if (hasFailed || signal.aborted) {
        return
      }
      try {
        results[index] = await runQuery(query)
      } catch {
        hasFailed = true
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_QUERIES }, work))
  signal.throwIfAborted()
  return { rows: results.flat(), hasFailed }
}

/**
 * Loads the map of the whole graph.
 *
 * @param runQuery reports its own errors; only a failure to count the types stops the map
 * @param onStep called with what is loading, to show progress
 * @param signal stops the queries that haven't started
 */
export async function loadGraphMap(
  runQuery: RunQuery,
  onStep: (step: string) => void,
  signal: AbortSignal,
): Promise<GraphMap> {
  onStep('Counting the entities of each type…')
  const countedTypes = toMapTypes(await runQuery(TYPE_COUNTS_QUERY))
  signal.throwIfAborted()

  onStep(`Grouping ${countedTypes.length} types…`)
  const parentSamples = await runSamples(
    getParentQueries(countedTypes),
    runQuery,
    signal,
  )
  const types = withParents(countedTypes, parentSamples.rows)
  const map: GraphMap = {
    types: new Map(types.map(type => [type.iri, type])),
    links: [],
  }
  if (parentSamples.hasFailed) {
    return map
  }

  const topTypes = types.filter(({ parents }) => parents.length === 0)
  onStep(`Finding how ${topTypes.length} main types relate…`)
  const topIris = new Set(topTypes.map(({ iri }) => iri))
  const linkSamples = await runSamples(
    getLinkQueries(topTypes),
    runQuery,
    signal,
  )
  const links = new Map<string, MapLink>()
  for (const { source, p, target } of linkSamples.rows) {
    if (topIris.has(source) && topIris.has(target)) {
      links.set(`${source} ${p} ${target}`, { source, predicate: p, target })
    }
  }
  return { ...map, links: [...links.values()] }
}
