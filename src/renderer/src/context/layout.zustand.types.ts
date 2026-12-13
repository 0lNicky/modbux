import z from 'zod'

/** The seconds without a response the user may ask for, before the indicator says so. */
export const MAX_STALE_AFTER_SECONDS = 3600
export const DEFAULT_STALE_AFTER_SECONDS = 10

export const StaleAfterSecondsSchema = z.number().int().min(1).max(MAX_STALE_AFTER_SECONDS)

/**
 * What the layout keeps on disk. A field that does not parse takes its default
 * on its own, and none of these is worth a message.
 */
export const PersistedLayoutSchema = z
  .object({
    groupListCollapsed: z.boolean().catch(false),
    staleAfterSeconds: StaleAfterSecondsSchema.catch(DEFAULT_STALE_AFTER_SECONDS)
  })
  .catch({ groupListCollapsed: false, staleAfterSeconds: DEFAULT_STALE_AFTER_SECONDS })
export type PersistedLayout = z.infer<typeof PersistedLayoutSchema>

export type AppType = 'client' | 'server' | 'settings'

export interface LayoutZustand extends PersistedLayout {
  /** The running app's own version, read once at startup. Not the client's. */
  version: string
  setVersion: (version: string) => void
  hideHomeButton: boolean
  showClientRawValues: boolean
  /** Whether the register grid keeps filling while a scan runs. */
  showGridWhileScanning: boolean
  showLog: boolean
  appType: AppType | undefined
  toggleShowClientRawValues: () => void
  setHideHomeButton: (hide: boolean) => void
  toggleShowLog: () => void
  toggleShowGridWhileScanning: () => void
  setAppType: (appType: AppType | undefined) => void
  toggleGroupList: () => void
  /** Leaves the number it has when asked for one the schema refuses. */
  setStaleAfterSeconds: (seconds: number) => void
  /** The read group the grid should bring into view, until it has. */
  scrollToGroupId: string | undefined
  /** `undefined` takes the request back, which is how the grid says it is done. */
  requestScrollToGroup: (id: string | undefined) => void
}
