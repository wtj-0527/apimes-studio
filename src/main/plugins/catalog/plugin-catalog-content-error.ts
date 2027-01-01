/** The catalog was downloaded, but what it holds can't be used. */
export class PluginCatalogContentError extends Error {
  override readonly name = 'PluginCatalogContentError'
}
