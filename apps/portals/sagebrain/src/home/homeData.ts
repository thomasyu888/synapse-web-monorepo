import type { SparqlTable } from '@/api/sageBrainApi'

/** One bar series in a grouped bar chart, with a value for each category */
export type BarSeries = {
  name: string
  color: string
  values: number[]
  /** Shown in the tooltip after each value */
  details?: string[]
}

export type GroupedCounts = {
  categories: string[]
  series: BarSeries[]
}

export type SourceSummary = {
  name: string
  /** The number of triples the source reports, if it reports one */
  triples?: number
  release?: string
}

// Each source's live graph is named urn:sagebrain:{source}:{snapshot tag}
const SOURCE_NAMES: Record<string, string> = {
  nf: 'NF Data Portal',
  als: 'ALS Knowledge Portal',
  cckp: 'Cancer Complexity Knowledge Portal',
  opentargets: 'Open Targets',
  reactome: 'Reactome',
}

/** The sources this portal knows, in the order their tiles are shown */
export const KNOWN_SOURCE_NAMES = Object.values(SOURCE_NAMES)

/** Each portal's colour, used for its series in every chart */
export const PORTAL_COLORS = {
  nf: '#0e5794',
  als: '#d86a1e',
  cckp: '#36a27b',
} as const

type Portal = keyof typeof PORTAL_COLORS

const PORTAL_NAMES: Record<Portal, string> = {
  nf: 'NF',
  als: 'ALS',
  cckp: 'CCKP',
}

const BIOLINK_PREFIX = 'https://w3id.org/biolink/vocab/'

// In the order the inventory chart lists them
const ENTITY_KIND_NAMES: Record<string, string> = {
  Dataset: 'Datasets',
  Study: 'Studies',
  Publication: 'Publications',
  IndividualOrganism: 'Individuals',
  MaterialSample: 'Samples',
}

/** The kinds of entity the inventory chart counts, in order */
export const ENTITY_KINDS = Object.values(ENTITY_KIND_NAMES)

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}/

function getGraphParts(graph: string) {
  const [, , source = graph, tag] = graph.split(':')
  return { source, tag }
}

function toNumber(value: string | undefined): number {
  return value ? Number(value) : 0
}

/**
 * One summary per source graph, in a fixed source order.
 *
 * A graph can report its size and release in more than one row; the first value found is used.
 * A portal snapshot declares no version, so its release is its snapshot date.
 */
export function toSourceSummaries({ rows }: SparqlTable): SourceSummary[] {
  const rowsByGraph = Map.groupBy(rows, row => row.g)
  const summaries = [...rowsByGraph].map(([graph, graphRows]) => {
    const { source, tag } = getGraphParts(graph)
    const firstValue = (column: string) =>
      graphRows.find(row => row[column])?.[column]
    const triples = firstValue('triples')
    const release =
      firstValue('version') ??
      (tag && DATE_PATTERN.test(tag) ? tag : undefined) ??
      firstValue('built')?.match(DATE_PATTERN)?.[0]
    return {
      source,
      summary: {
        name: SOURCE_NAMES[source] ?? source,
        triples: triples ? Number(triples) : undefined,
        release,
      },
    }
  })
  const knownSources = Object.keys(SOURCE_NAMES)
  // Sources this portal doesn't know yet go last
  const order = (source: string) =>
    knownSources.includes(source)
      ? knownSources.indexOf(source)
      : knownSources.length
  return summaries
    .toSorted((a, b) => order(a.source) - order(b.source))
    .map(({ summary }) => summary)
}

/** Each portal's count of each kind of entity; a portal without an entity of a kind counts 0 */
export function toEntityCounts({ rows }: SparqlTable): GroupedCounts {
  const kinds = Object.keys(ENTITY_KIND_NAMES)
  const countOf = (portal: Portal, kind: string) =>
    toNumber(
      rows.find(
        row =>
          getGraphParts(row.g).source === portal &&
          row.class === `${BIOLINK_PREFIX}${kind}`,
      )?.n,
    )
  return {
    categories: kinds.map(kind => ENTITY_KIND_NAMES[kind]),
    series: (Object.keys(PORTAL_COLORS) as Portal[]).map(portal => ({
      name: PORTAL_NAMES[portal],
      color: PORTAL_COLORS[portal],
      values: kinds.map(kind => countOf(portal, kind)),
    })),
  }
}

/** The people in the NF and ALS portals with data for each assay both record, largest cohort first */
export function toCohortCounts({ rows }: SparqlTable): GroupedCounts {
  const people = (row: Record<string, string>) =>
    toNumber(row.nfIndividuals) + toNumber(row.alsIndividuals)
  const sortedRows = rows.toSorted((a, b) => people(b) - people(a))
  const series = (portal: 'nf' | 'als'): BarSeries => ({
    name: PORTAL_NAMES[portal],
    color: PORTAL_COLORS[portal],
    values: sortedRows.map(row => toNumber(row[`${portal}Individuals`])),
    details: sortedRows.map(
      row => `from ${formatCount(toNumber(row[`${portal}Files`]))} files`,
    ),
  })
  return {
    categories: sortedRows.map(row => row.assay),
    series: [series('nf'), series('als')],
  }
}

const COUNT_FORMAT = new Intl.NumberFormat('en-US')
const COMPACT_FORMAT = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

/** A count in full, e.g. 8,501 */
export function formatCount(count: number): string {
  return COUNT_FORMAT.format(count)
}

/** A large count shortened, e.g. 27.4M */
export function formatCompactCount(count: number): string {
  return COMPACT_FORMAT.format(count)
}
