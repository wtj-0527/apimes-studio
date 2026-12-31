const STAYING = [
  'chat',
  'commit',
  'reviewNote',
  'markdownTab',
  'markdownTabIndex',
  // Its place also keeps the last picks, so it is hardly ever empty.
  'workspaceCreate'
]

/** Drafts that stay under a merged host until they are dealt with in Home's list (lost-drafts.ts). The
 *  others also come back in the place they were typed in, once that is opened and empty. */
export const staysUnderMergedHost = (key: string): boolean =>
  STAYING.some((namespace) => key.startsWith(`draft:${namespace}:`))
