import { Service } from '@deepseek-ai/cordis'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

// Mirror DSH's direct RPC dispatch. The Cordis receiver gets the calling
// gateway's context, even though the controller lives in another plugin.
class SessionSkillCatalog extends Service {
  constructor(ctx) { super(ctx, 'sessionSkillCatalog') }
  list(options) { return this.ctx.get('skills').list(options) }
}

const patch = parse(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'))
const entries = patch.flatMap(entry => entry.insert ?? [entry])

export function catalogContexts(ctx) {
  const labels = new Map()
  function isolate(id) {
    const label = entries.find(entry => entry.id === id)?.isolate?.skills
    if (!label) return ctx
    if (!labels.has(label)) labels.set(label, Symbol(label))
    return ctx.isolate('skills', labels.get(label))
  }
  new SessionSkillCatalog(isolate('session-controller'))
  const gateway = isolate('typert-gateway')
  return {
    bridge: isolate('dsh-wsl-bridge'),
    catalog: () => gateway.extend({ invocation: { namespace: 'skills', method: 'list' } }).get('sessionSkillCatalog'),
  }
}
