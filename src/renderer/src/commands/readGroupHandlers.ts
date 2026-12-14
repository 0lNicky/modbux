import { ClientReadGroupResult, ReadGroup, RegisterType } from '@shared'
import { useClientZustand } from '@renderer/context/client.zustand'
import type { RendererCommandHandlers } from './dispatchRendererCommand'

/**
 * The commands the MCP read group tools send, each one written by the store
 * action the UI uses, which records the undo step.
 */

const groupsOf = (type: RegisterType): ReadGroup[] => useClientZustand.getState().readGroups[type]

const answer = (done: boolean, group?: ReadGroup): ClientReadGroupResult =>
  done ? { outcome: 'done', group } : { outcome: 'refused' }

export const readGroupHandlers: Pick<
  RendererCommandHandlers,
  'client_add_read_group' | 'client_update_read_group' | 'client_remove_read_group'
> = {
  client_add_read_group: async ({ registerType, ...draft }): Promise<ClientReadGroupResult> => {
    const before = new Set(groupsOf(registerType).map(({ id }) => id))
    const done = await useClientZustand.getState().addReadGroup(registerType, draft)
    return answer(
      done,
      groupsOf(registerType).find(({ id }) => !before.has(id))
    )
  },

  client_update_read_group: async ({ registerType, id, changes }) => {
    const done = await useClientZustand.getState().updateReadGroup(registerType, id, changes)
    return answer(
      done,
      groupsOf(registerType).find((group) => group.id === id)
    )
  },

  client_remove_read_group: async ({ registerType, id }) =>
    answer(await useClientZustand.getState().removeReadGroup(registerType, id))
}
