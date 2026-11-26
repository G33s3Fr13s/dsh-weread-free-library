/**
 * DSH plugin: registers the bundled 微信读书「免费图书馆」skill on the host layer.
 * Zero dependencies; no tools are registered — the skill instructs the agent
 * to run the bundled Node scripts directly.
 */
import { createProvider } from './lib/skills.js'

/** Cordis plugin id — must match insert.id in cordis.patch.yml. */
export const name = 'weread-free-library'

/** skills service must be present for registration to work. */
export const inject = ['skills']

export function apply(ctx) {
  ctx.skills.registerProvider((control) => createProvider(control))
}
