import { describe, expect, it } from 'vitest'
import { USE_CASES } from './useCases'

// The Sage Brain API's OpenAPI spec limits a /query body's query to this many characters
const MAX_QUERY_LENGTH = 8000

const ALL_EXAMPLES = USE_CASES.flatMap(useCase => useCase.examples)

describe('USE_CASES', () => {
  it.each(USE_CASES)(
    '"$title" has a summary, an Ask prompt and examples',
    useCase => {
      expect(useCase.summary).not.toBe('')
      expect(useCase.askPrompt).not.toBe('')
      expect(useCase.examples.length).toBeGreaterThan(0)
    },
  )

  it('gives each use case a unique slug that works as a path segment', () => {
    const slugs = USE_CASES.map(useCase => useCase.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    slugs.forEach(slug => expect(slug).toMatch(/^[A-Za-z]+$/))
  })

  it('gives each example a unique id', () => {
    const ids = ALL_EXAMPLES.map(example => example.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  describe.each(ALL_EXAMPLES)('the $id query', ({ query }) => {
    it("fits within the API's length limit", () => {
      expect(query.trim().length).toBeLessThanOrEqual(MAX_QUERY_LENGTH)
    })

    it('reads the live graphs instead of naming a dated snapshot', () => {
      expect(query).not.toMatch(/urn:sagebrain:\w+:\d/)
    })

    it('uses no SERVICE clause, which the API rejects', () => {
      expect(query).not.toMatch(/\bSERVICE\b/i)
    })

    // A text filter on IRIs makes Neptune read every IRI before it can keep the one it needs
    it('names the patient instead of matching IRIs by their text', () => {
      expect(query).not.toMatch(/STRENDS\(STR\(/)
    })
  })
})
