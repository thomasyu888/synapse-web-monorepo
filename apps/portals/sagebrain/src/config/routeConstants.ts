export const ASK_PATH = '/Ask'
/** Pre-fills the Ask page's question */
export const QUESTION_SEARCH_PARAM = 'q'
export const USE_CASES_PATH = '/QueryExamples'

export function getAskPath(question: string): string {
  return `${ASK_PATH}?${new URLSearchParams({ [QUESTION_SEARCH_PARAM]: question })}`
}

export function getUseCasePath(slug: string): string {
  return `${USE_CASES_PATH}/${slug}`
}

export const EXPLORE_PATH = '/Explore'
/** The IRI of the entity the Explore page starts from */
export const ENTITY_SEARCH_PARAM = 'entity'

export function getExplorePath(iri?: string): string {
  return iri
    ? `${EXPLORE_PATH}?${new URLSearchParams({ [ENTITY_SEARCH_PARAM]: iri })}`
    : EXPLORE_PATH
}
