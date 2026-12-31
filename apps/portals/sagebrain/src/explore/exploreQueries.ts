/*
 * The queries behind the graph explorer. Each takes IRIs that came from a visitor or from an earlier
 * result, so every IRI goes through toIriRef before it is written into a query.
 */

/** How many of a relationship's entities one click loads */
export const MEMBER_LIMIT = 25
// An entity rarely has more literal values than this; past it, the panel would be unreadable anyway
export const PROPERTY_LIMIT = 100

export type RelationDirection = 'out' | 'in'

export const PREFIXES = `PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
`
// Runs the joins in the order written, so Neptune starts from the IRIs given and not from a scan
export const ORDERED_JOINS =
  '<http://aws.amazon.com/neptune/vocab/v01/QueryHints#Query> <http://aws.amazon.com/neptune/vocab/v01/QueryHints#joinOrder> "Ordered" .'

// SPARQL's IRIREF excludes these characters and anything up to a space; a scheme makes it absolute
const IRI_PATTERN = /^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^`]*$/i

/** Whether `value` can be written into a query as an IRI */
export function isIri(value: string): boolean {
  return IRI_PATTERN.test(value)
}

/**
 * `iri` in angle brackets, ready to write into a query.
 *
 * @throws Error when `iri` is not an absolute IRI, so a value like `x> } DROP ...` can't change the query
 */
export function toIriRef(iri: string): string {
  if (!isIri(iri)) {
    throw new Error(`Not an IRI: ${iri}`)
  }
  return `<${iri}>`
}

// Types for the tables and build metadata a snapshot was made from, not for its data
const BUILD_TYPE_PREFIXES = [
  'http://rdfs.org/ns/void#',
  'https://rest-docs.synapse.org/',
]

/** The IRIs in `types` that are types of the graph's data */
export function toTypeIris(types: string[]): string[] {
  return types.filter(
    type =>
      isIri(type) &&
      !BUILD_TYPE_PREFIXES.some(prefix => type.startsWith(prefix)),
  )
}

/** The last segment of an IRI, e.g. JH-2-002 for http://nf-osi.github.com/terms#individual/JH-2-002 */
export function getLocalName(iri: string): string {
  const segments = iri.split(/[#/:]/).filter(Boolean)
  return segments.at(-1) ?? iri
}

/*
 * How many entities the entity links to, and is linked from, by each predicate. Incoming rdf:type
 * is left out: on a class it would count every instance in the graph.
 */
export function getRelationsQuery(iri: string): string {
  const entity = toIriRef(iri)
  return `${PREFIXES}SELECT ?p ?dir (COUNT(?n) AS ?count) WHERE {
  { ${entity} ?p ?n . FILTER(isIRI(?n) && ?p != rdf:type) BIND("out" AS ?dir) }
  UNION
  { ?n ?p ${entity} . FILTER(isIRI(?n) && ?p != rdf:type) BIND("in" AS ?dir) }
} GROUP BY ?p ?dir ORDER BY DESC(?count)`
}

/*
 * The first `limit` entities on one side of a relationship, with a label and a type for each.
 * The subquery takes the limit before the labels are joined, so a hub with millions of links
 * still returns quickly.
 */
export function getMembersQuery(
  iri: string,
  predicate: string,
  direction: RelationDirection,
  limit = MEMBER_LIMIT,
): string {
  const entity = toIriRef(iri)
  const link =
    direction === 'out'
      ? `${entity} ${toIriRef(predicate)} ?n . FILTER(isIRI(?n))`
      : `?n ${toIriRef(predicate)} ${entity} . FILTER(isIRI(?n))`
  return `${PREFIXES}SELECT ?n (SAMPLE(?l) AS ?label) (SAMPLE(?t) AS ?type) WHERE {
  { SELECT ?n WHERE { ${link} } LIMIT ${limit} }
  OPTIONAL { ?n rdfs:label ?l }
  OPTIONAL { ?n rdf:type ?t }
} GROUP BY ?n`
}

/*
 * The first `limit` links between the entity and any other, with a label and a type for each entity
 * linked. Leaves out rdf:type, as getRelationsQuery does.
 */
export function getNeighborsQuery(
  iri: string,
  limit: number,
  direction?: RelationDirection,
): string {
  const entity = toIriRef(iri)
  const links = {
    out: `{ ${entity} ?p ?n . FILTER(isIRI(?n) && ?p != rdf:type) BIND("out" AS ?dir) }`,
    in: `{ ?n ?p ${entity} . FILTER(isIRI(?n) && ?p != rdf:type) BIND("in" AS ?dir) }`,
  }
  const pattern = direction
    ? links[direction]
    : `${links.out} UNION ${links.in}`
  return `${PREFIXES}SELECT ?n ?p ?dir (SAMPLE(?l) AS ?label) (SAMPLE(?t) AS ?type) WHERE {
  { SELECT ?n ?p ?dir WHERE { ${pattern} } LIMIT ${limit} }
  OPTIONAL { ?n rdfs:label ?l }
  OPTIONAL { ?n rdf:type ?t }
} GROUP BY ?n ?p ?dir`
}

function toValues(iris: string[]): string {
  return iris.map(toIriRef).join(' ')
}

/** The literal values and types of each entity in `iris`, one row per entity, predicate and value */
export function getEntitiesQuery(iris: string[]): string {
  return `${PREFIXES}SELECT DISTINCT ?n ?p ?o WHERE {
  ${ORDERED_JOINS}
  VALUES ?n { ${toValues(iris)} }
  ?n ?p ?o .
  FILTER(isLiteral(?o) || ?p = rdf:type)
} LIMIT ${PROPERTY_LIMIT * iris.length}`
}

/** Every link, in either direction, between an entity in `iris` and one in `otherIris` */
export function getLinksQuery(iris: string[], otherIris: string[]): string {
  return `${PREFIXES}SELECT DISTINCT ?source ?p ?target WHERE {
  ${ORDERED_JOINS}
  { VALUES ?source { ${toValues(iris)} } VALUES ?target { ${toValues(otherIris)} } ?source ?p ?target }
  UNION
  { VALUES ?target { ${toValues(iris)} } VALUES ?source { ${toValues(otherIris)} } ?source ?p ?target }
}`
}

/** Splits `parts` of a query into batches of at most `maxCount` that total at most `maxChars` */
export function batchParts(
  parts: string[],
  maxCount: number,
  maxChars: number,
): string[][] {
  const batches: string[][] = []
  let batchChars = 0
  for (const part of parts) {
    // Room for what joins one part to the next: an IRI's brackets and space, or a UNION
    const chars = part.length + 8
    const batch = batches.at(-1)
    if (batch && batch.length < maxCount && batchChars + chars <= maxChars) {
      batch.push(part)
      batchChars += chars
    } else {
      batches.push([part])
      batchChars = chars
    }
  }
  return batches
}
