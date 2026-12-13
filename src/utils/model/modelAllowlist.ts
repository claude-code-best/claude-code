import { getSettings_DEPRECATED } from '../settings/settings.js'
import { parseUserSpecifiedModel } from './model.js'
import { matchesModelPolicy } from './modelPolicy.js'

export function isModelAllowed(model: string): boolean {
  return matchesModelPolicy(
    model,
    getSettings_DEPRECATED()?.availableModels,
    parseUserSpecifiedModel,
  )
}
