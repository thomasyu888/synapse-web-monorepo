import {
  type DataProviderLinkCount,
  type DataProviderLookupItem,
  type DataProviderLookupParams,
  type ElementIri,
  type ElementModel,
  type ElementTypeGraph,
  type ElementTypeIri,
  type ElementTypeModel,
  EmptyDataProvider,
  type LinkModel,
  type LinkTypeIri,
  type LinkTypeModel,
} from '@reactodia/workspace'
import type { QueryClient } from '@tanstack/react-query'
import { runSparqlQuery, type SparqlTable } from '@/api/sageBrainApi'
import { getSparqlQueryOptions } from '@/api/useSparqlQuery'
import { formatCount, SOURCE_NAMES } from '@/home/homeData'
import {
  batchParts,
  getEntitiesQuery,
  getLinksQuery,
  getLocalName,
  getMembersQuery,
  getNeighborsQuery,
  getRelationsQuery,
  isIri,
  MEMBER_LIMIT,
} from './exploreQueries'
import { type GraphMap, loadGraphMap, type MapType } from './graphMap'
import { pickLabel, type Property, RDFS_LABEL } from './pickLabel'

const RDFS_SUBCLASS_OF = 'http://www.w3.org/2000/01/rdf-schema#subClassOf'
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type'

// These keep each query under the API's 8,000 characters. A links query writes both lists twice.
const ENTITY_BATCH = { maxCount: 50, maxChars: 7000 }
const LINK_BATCH = { maxCount: 50, maxChars: 1700 }

const LINK_NAMES = new Map([
  [RDF_TYPE, 'is a'],
  [RDFS_SUBCLASS_OF, 'subtype of'],
])

type SageBrainDataProviderOptions = {
  queryClient: QueryClient
  accessToken: string
  /** Called when a query completes; a result that was already cached runs no query */
  onQuery: (durationMs: number) => void
  onError: (error: Error) => void
}

/** The IRI that stands for a source, which Reactodia shows and colours as a type's own type */
export function getSourceIri(source: string): string {
  return `urn:sagebrain:${source}`
}

/**
 * Feeds Reactodia from Sage Brain's `/query` jobs.
 *
 * Reactodia's own SPARQL provider needs CONSTRUCT results as Turtle, and sends a query for each
 * link type it counts. This runs the Explore page's queries instead, so each action costs one or
 * two jobs.
 *
 * Once `loadMap` has run, the graph's types are entities too: each links to its subtypes, to the
 * types it relates to, and to its own entities.
 */
export class SageBrainDataProvider extends EmptyDataProvider {
  private readonly options: SageBrainDataProviderOptions
  private map: GraphMap = { types: new Map(), links: [] }
  /** The types of each entity loaded so far, to link it to the types on the canvas */
  private readonly typesByEntity = new Map<string, readonly string[]>()

  constructor(options: SageBrainDataProviderOptions) {
    super()
    this.options = options
  }

  private async run(query: string): Promise<SparqlTable['rows']> {
    const { queryClient, accessToken, onQuery, onError } = this.options
    try {
      const { rows } = await queryClient.query({
        ...getSparqlQueryOptions(query, accessToken),
        queryFn: async () => {
          const start = performance.now()
          const table = await runSparqlQuery(query, accessToken)
          onQuery(performance.now() - start)
          return table
        },
      })
      return rows
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  }

  /** Loads the map of the whole graph, and returns the types that aren't part of a larger type */
  async loadMap(onStep: (step: string) => void): Promise<ElementModel[]> {
    this.map = await loadGraphMap(query => this.run(query), onStep)
    return [...this.map.types.values()]
      .filter(({ parents }) => parents.length === 0)
      .map(type => this.toTypeElement(type))
  }

  private toTypeElement({ iri, count, sources }: MapType): ElementModel {
    const label = `${getLocalName(iri)} (${formatCount(count)})`
    return this.toElement(iri, sources.map(getSourceIri), [
      { predicate: RDFS_LABEL, value: label },
    ])
  }

  private getSubtypes(iri: string): MapType[] {
    return [...this.map.types.values()].filter(({ parents }) =>
      parents.includes(iri),
    )
  }

  private toElement(
    iri: string,
    types: string[],
    properties: Property[],
  ): ElementModel {
    const values: Record<string, ReturnType<typeof this.factory.literal>[]> = {}
    for (const { predicate, value } of properties) {
      values[predicate] ??= []
      values[predicate].push(this.factory.literal(value))
    }
    // Reactodia names an entity by its rdfs:label, which many entities don't have
    values[RDFS_LABEL] ??= [this.factory.literal(pickLabel(iri, properties))]
    return { id: iri, types, properties: values }
  }

  override async elements({
    elementIds,
  }: {
    elementIds: readonly ElementIri[]
  }): Promise<Map<ElementIri, ElementModel>> {
    const { types } = this.map
    const { maxCount, maxChars } = ENTITY_BATCH
    const entityIris = elementIds.filter(iri => isIri(iri) && !types.has(iri))
    const results = await Promise.all(
      batchParts(entityIris, maxCount, maxChars).map(batch =>
        this.run(getEntitiesQuery(batch)),
      ),
    )
    const elements = new Map<ElementIri, ElementModel>()
    for (const iri of elementIds) {
      const type = types.get(iri)
      if (type) {
        elements.set(iri, this.toTypeElement(type))
      }
    }
    for (const [iri, rows] of Map.groupBy(results.flat(), row => row.n)) {
      const entityTypes = rows.filter(({ p }) => p === RDF_TYPE).map(r => r.o)
      this.typesByEntity.set(iri, entityTypes)
      elements.set(
        iri,
        this.toElement(
          iri,
          entityTypes,
          rows
            .filter(({ p }) => p !== RDF_TYPE)
            .map(({ p, o }) => ({ predicate: p, value: o })),
        ),
      )
    }
    return elements
  }

  override async links({
    primary,
    secondary,
    linkTypeIds,
  }: {
    primary: readonly ElementIri[]
    secondary: readonly ElementIri[]
    linkTypeIds?: readonly LinkTypeIri[]
  }): Promise<LinkModel[]> {
    const isEntity = (iri: string) => isIri(iri) && !this.map.types.has(iri)
    const entities = primary.filter(isEntity)
    const otherEntities = secondary.filter(isEntity)
    const [entityLinks, typeLinks] = await Promise.all([
      this.getEntityLinks(entities, otherEntities),
      this.getTypeLinks(
        [...new Set([...entities, ...otherEntities])],
        new Set([...primary, ...secondary]),
      ),
    ])
    // A link between two entities that are in both lists comes back from more than one batch
    const links = new Map<string, LinkModel>()
    for (const { source, p, target } of [
      ...entityLinks,
      ...typeLinks,
      ...this.getMapLinks(new Set([...primary, ...secondary])),
    ]) {
      if (!linkTypeIds || linkTypeIds.includes(p)) {
        links.set(`${source} ${p} ${target}`, {
          linkTypeId: p,
          sourceId: source,
          targetId: target,
          properties: {},
        })
      }
    }
    return [...links.values()]
  }

  private async getEntityLinks(
    iris: string[],
    otherIris: string[],
  ): Promise<SparqlTable['rows']> {
    if (new Set([...iris, ...otherIris]).size < 2) {
      return []
    }
    const { maxCount, maxChars } = LINK_BATCH
    const otherBatches = batchParts(otherIris, maxCount, maxChars)
    const results = await Promise.all(
      batchParts(iris, maxCount, maxChars).flatMap(batch =>
        otherBatches.map(otherBatch =>
          this.run(getLinksQuery(batch, otherBatch)),
        ),
      ),
    )
    return results.flat()
  }

  /** The links from entities to the map's types in `shown` */
  private async getTypeLinks(
    entities: string[],
    shown: Set<string>,
  ): Promise<SparqlTable['rows']> {
    if (![...shown].some(iri => this.map.types.has(iri))) {
      return []
    }
    const unknown = entities.filter(iri => !this.typesByEntity.has(iri))
    if (unknown.length > 0) {
      await this.elements({ elementIds: unknown })
    }
    return entities.flatMap(source =>
      (this.typesByEntity.get(source) ?? [])
        .filter(type => shown.has(type) && this.map.types.has(type))
        .map(target => ({ source, p: RDF_TYPE, target })),
    )
  }

  /** The links between the map's types in `shown` */
  private getMapLinks(shown: Set<string>): SparqlTable['rows'] {
    const subtypeLinks = [...this.map.types.values()].flatMap(
      ({ iri, parents }) =>
        parents.map(target => ({ source: iri, p: RDFS_SUBCLASS_OF, target })),
    )
    return [
      ...subtypeLinks,
      ...this.map.links.map(({ source, predicate, target }) => ({
        source,
        p: predicate,
        target,
      })),
    ].filter(({ source, target }) => shown.has(source) && shown.has(target))
  }

  override async connectedLinkStats({
    elementId,
  }: {
    elementId: ElementIri
  }): Promise<DataProviderLinkCount[]> {
    if (!isIri(elementId)) {
      return []
    }
    const type = this.map.types.get(elementId)
    if (type) {
      const subtypes = this.getSubtypes(elementId).length
      return [
        { id: RDF_TYPE, inCount: type.count, outCount: 0 },
        ...(subtypes > 0
          ? [{ id: RDFS_SUBCLASS_OF, inCount: subtypes, outCount: 0 }]
          : []),
      ]
    }
    const counts = new Map<string, { inCount: number; outCount: number }>()
    for (const { p, dir, count } of await this.run(
      getRelationsQuery(elementId),
    )) {
      const linkCount = counts.get(p) ?? { inCount: 0, outCount: 0 }
      linkCount[dir === 'in' ? 'inCount' : 'outCount'] = Number(count)
      counts.set(p, linkCount)
    }
    return [...counts].map(([id, linkCount]) => ({ id, ...linkCount }))
  }

  override knownElementTypes(): Promise<ElementTypeGraph> {
    const types = [...this.map.types.values()]
    return Promise.resolve({
      elementTypes: types.map(({ iri, count }) => ({
        id: iri,
        label: [this.factory.literal(getLocalName(iri))],
        count,
      })),
      subtypeOf: types.flatMap(({ iri, parents }) =>
        parents.map(parent => [iri, parent] as const),
      ),
    })
  }

  override elementTypes({
    classIds,
  }: {
    classIds: readonly ElementTypeIri[]
  }): Promise<Map<ElementTypeIri, ElementTypeModel>> {
    const names = new Map(
      Object.entries(SOURCE_NAMES).map(([source, name]) => [
        getSourceIri(source),
        name,
      ]),
    )
    return Promise.resolve(
      new Map(
        classIds.map(id => [
          id,
          {
            id,
            label: [this.factory.literal(names.get(id) ?? getLocalName(id))],
            count: this.map.types.get(id)?.count,
          },
        ]),
      ),
    )
  }

  override linkTypes({
    linkTypeIds,
  }: {
    linkTypeIds: readonly LinkTypeIri[]
  }): Promise<Map<LinkTypeIri, LinkTypeModel>> {
    return Promise.resolve(
      new Map(
        linkTypeIds.map(id => [
          id,
          {
            id,
            label: [
              this.factory.literal(LINK_NAMES.get(id) ?? getLocalName(id)),
            ],
          },
        ]),
      ),
    )
  }

  override async lookup({
    elementTypeId,
    refElementId,
    refElementLinkId,
    linkDirection,
    text,
    limit,
  }: DataProviderLookupParams): Promise<DataProviderLookupItem[]> {
    if (!refElementId && elementTypeId) {
      // The type panel lists a type's entities
      return this.lookup({
        refElementId: elementTypeId as string,
        refElementLinkId: RDF_TYPE,
        linkDirection: 'in',
        text,
        limit,
      })
    }
    if (!refElementId) {
      // Without a full-text index, searching labels would scan the whole graph
      const iri = text?.trim() ?? ''
      const found = isIri(iri)
        ? await this.elements({ elementIds: [iri] })
        : new Map<ElementIri, ElementModel>()
      return [...found.values()].map(element => ({
        element,
        inLinks: new Set(),
        outLinks: new Set(),
      }))
    }
    if (!isIri(refElementId)) {
      return []
    }
    if (
      this.map.types.has(refElementId) &&
      refElementLinkId === RDFS_SUBCLASS_OF
    ) {
      return this.getSubtypes(refElementId).map(type => ({
        element: this.toTypeElement(type),
        inLinks: new Set([RDFS_SUBCLASS_OF]),
        outLinks: new Set(),
      }))
    }

    const rows = await this.getLinkedRows(
      refElementId,
      refElementLinkId,
      linkDirection,
      limit ?? MEMBER_LIMIT,
    )
    const items = new Map<
      string,
      { element: ElementModel; inLinks: Set<string>; outLinks: Set<string> }
    >()
    // An incoming link can start at a blank node, which has no IRI to open
    for (const { n, p, dir, label, type } of rows.filter(row => isIri(row.n))) {
      const item = items.get(n) ?? {
        element: this.toElement(
          n,
          type ? [type] : [],
          label ? [{ predicate: RDFS_LABEL, value: label }] : [],
        ),
        inLinks: new Set(),
        outLinks: new Set(),
      }
      item[dir === 'in' ? 'inLinks' : 'outLinks'].add(p)
      items.set(n, item)
    }
    const filter = text?.trim().toLowerCase()
    return [...items.values()].filter(
      ({ element }) =>
        !filter ||
        element.properties[RDFS_LABEL].some(({ value }) =>
          value.toLowerCase().includes(filter),
        ),
    )
  }

  /** The rows of a linked-entities query, each with its link's predicate and direction */
  private async getLinkedRows(
    iri: string,
    predicate: string | undefined,
    direction: 'in' | 'out' | undefined,
    limit: number,
  ): Promise<SparqlTable['rows']> {
    if (!predicate) {
      return this.run(getNeighborsQuery(iri, limit, direction))
    }
    const directions = direction ? [direction] : (['in', 'out'] as const)
    const results = await Promise.all(
      directions.map(async dir =>
        (await this.run(getMembersQuery(iri, predicate, dir, limit))).map(
          row => ({ ...row, p: predicate, dir }),
        ),
      ),
    )
    return results.flat()
  }
}
