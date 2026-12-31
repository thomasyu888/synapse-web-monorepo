import { getLocalName } from './exploreQueries'

export type Property = { predicate: string; value: string }

export const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label'
// Portals name their entities with their own predicates, e.g. nf:geneSymbol or nf:individualID
const NAME_PREDICATE_PATTERNS = [/(name|label|symbol|title)$/i, /id$/i]

/** The entity's best name: its rdfs:label, else a name-like property, else the end of its IRI */
export function pickLabel(iri: string, properties: Property[]): string {
  const label = properties.find(({ predicate }) => predicate === RDFS_LABEL)
  if (label) {
    return label.value
  }
  for (const pattern of NAME_PREDICATE_PATTERNS) {
    const named = properties.find(({ predicate }) =>
      pattern.test(getLocalName(predicate)),
    )
    if (named) {
      return named.value
    }
  }
  return getLocalName(iri)
}
