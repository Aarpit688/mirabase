export type WebSearchResult = {
  readonly title: string
  readonly url: string
  readonly content: string
}

export interface WebSearchProvider {
  readonly search: (query: string) => Promise<readonly WebSearchResult[]>
}
