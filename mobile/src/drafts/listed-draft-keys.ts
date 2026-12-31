const LISTED = ['chat', 'commit', 'reviewNote', 'markdownTab', 'markdownTabIndex']

/** Drafts Home finds under a merged host by itself (lost-drafts.ts). The others are stored by names only
 *  their own screens know. */
export const isListedDraftKey = (key: string): boolean =>
  LISTED.some((namespace) => key.startsWith(`draft:${namespace}:`))
