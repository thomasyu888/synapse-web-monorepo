import { describe, expect, it } from 'vitest'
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
  toIriRef,
  toTypeIris,
} from './exploreQueries'

const PATIENT = 'http://nf-osi.github.com/terms#individual/JH-2-002'
const FROM_INDIVIDUAL = 'http://nf-osi.github.com/terms#fromIndividual'

describe('isIri', () => {
  it.each([
    PATIENT,
    'https://www.synapse.org/Synapse:syn123',
    'urn:sagebrain:nf:latest',
  ])('accepts %s', iri => expect(isIri(iri)).toBe(true))

  it.each([
    ['a relative reference', 'individual/JH-2-002'],
    ['a space', 'http://example.org/a b'],
    ['a closing bracket', 'http://example.org/a> } ?s ?p ?o {'],
    ['a quote', 'http://example.org/"a"'],
    ['nothing', ''],
  ])('rejects %s', (_, value) => expect(isIri(value)).toBe(false))
})

describe('toIriRef', () => {
  it('wraps an IRI in angle brackets', () => {
    expect(toIriRef(PATIENT)).toBe(`<${PATIENT}>`)
  })

  it('refuses a value that would end the IRI early', () => {
    expect(() => toIriRef('http://example.org/a> . ?s ?p ?o')).toThrow()
  })
})

describe('getLocalName', () => {
  it.each([
    [PATIENT, 'JH-2-002'],
    ['https://www.synapse.org/Synapse:syn123', 'syn123'],
    ['https://w3id.org/biolink/vocab/Gene', 'Gene'],
    ['http://example.org/things/', 'things'],
  ])('names %s %s', (iri, name) => expect(getLocalName(iri)).toBe(name))
})

describe('explore queries', () => {
  it('ask about the entity they are given', () => {
    expect(getRelationsQuery(PATIENT)).toContain(`<${PATIENT}> ?p ?n`)
    expect(getRelationsQuery(PATIENT)).toContain(`?n ?p <${PATIENT}>`)
  })

  it('follow a relationship in the direction asked, up to the member limit', () => {
    const outgoing = getMembersQuery(PATIENT, FROM_INDIVIDUAL, 'out')
    const incoming = getMembersQuery(PATIENT, FROM_INDIVIDUAL, 'in')

    expect(outgoing).toContain(`<${PATIENT}> <${FROM_INDIVIDUAL}> ?n`)
    expect(incoming).toContain(`?n <${FROM_INDIVIDUAL}> <${PATIENT}>`)
    expect(incoming).toContain(`LIMIT ${MEMBER_LIMIT}`)
  })

  it('follow any relationship, in one direction or both', () => {
    const both = getNeighborsQuery(PATIENT, 10)
    const incoming = getNeighborsQuery(PATIENT, 10, 'in')

    expect(both).toContain(`<${PATIENT}> ?p ?n`)
    expect(both).toContain(`?n ?p <${PATIENT}>`)
    expect(both).toContain('LIMIT 10')
    expect(incoming).not.toContain(`<${PATIENT}> ?p ?n`)
  })

  it('leave out blank nodes, which have no IRI to open', () => {
    for (const query of [
      getMembersQuery(PATIENT, FROM_INDIVIDUAL, 'in'),
      getMembersQuery(PATIENT, FROM_INDIVIDUAL, 'out'),
      getNeighborsQuery(PATIENT, 10, 'in'),
      getNeighborsQuery(PATIENT, 10, 'out'),
    ]) {
      expect(query).toContain('isIRI(?n)')
    }
    // Once for each direction, so the counts match what opening a relationship lists
    expect(getRelationsQuery(PATIENT).match(/isIRI\(\?n\)/g)).toHaveLength(2)
  })

  it('refuse an entity that is not an IRI', () => {
    expect(() => getNeighborsQuery('JH-2-002', 10)).toThrow()
    expect(() => getEntitiesQuery([PATIENT, 'x> } ?s ?p ?o {'])).toThrow()
    expect(() => getLinksQuery([PATIENT], ['JH-2-002'])).toThrow()
    expect(() => getRelationsQuery('JH-2-002')).toThrow()
    expect(() => getMembersQuery(PATIENT, 'p> ?x', 'out')).toThrow()
  })
})

describe('batchParts', () => {
  it('starts a new batch at the count limit', () => {
    expect(batchParts(['urn:a', 'urn:b', 'urn:c'], 2, 1000)).toEqual([
      ['urn:a', 'urn:b'],
      ['urn:c'],
    ])
  })

  it('starts a new batch at the length limit', () => {
    // Each part counts for 13 characters: its own 5, and 8 to join it to the next
    expect(batchParts(['urn:a', 'urn:b', 'urn:c'], 50, 26)).toEqual([
      ['urn:a', 'urn:b'],
      ['urn:c'],
    ])
  })

  it('has no batches for no parts', () => {
    expect(batchParts([], 50, 1000)).toEqual([])
  })
})

describe('toTypeIris', () => {
  it("leaves out the types of a snapshot's build metadata, and blank nodes", () => {
    const gene = 'https://w3id.org/biolink/vocab/Gene'
    expect(
      toTypeIris([
        gene,
        'http://rdfs.org/ns/void#Dataset',
        'https://rest-docs.synapse.org/rest/org/sagebionetworks/repo/model/table/TableEntity.html',
        'b0',
      ]),
    ).toEqual([gene])
  })
})
