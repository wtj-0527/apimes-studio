// APIMes fork layer (docs/apimes/FORK.md): keeps the APIMes entry in each agent's own config file in step
// with the signed-in key's models (apimes-pi-models.ts, apimes-agent-config-files.ts), and removes
// every entry at sign-out. An agent whose home directory does not exist yet (not installed) is
// skipped; the next refresh adds it once it does. Pi keeps its entry written regardless, as before.
import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ApimesModel } from './apimes-model-catalog'
import { piModelsPath, removePiApimesProvider, writePiApimesProvider } from './apimes-pi-models'
import {
  codebuddyModelsPath,
  grokConfigPath,
  ompModelsPath,
  removeCodebuddyApimesModels,
  removeGrokApimesModels,
  removeOmpApimesProvider,
  writeCodebuddyApimesModels,
  writeGrokApimesModels,
  writeOmpApimesProvider
} from './apimes-agent-config-files'
import {
  commandCodeProvidersPath,
  kimiConfigPath,
  qwenSettingsPath,
  removeCommandCodeApimesProvider,
  removeKimiApimesModels,
  removeQwenApimesModels,
  writeCommandCodeApimesProvider,
  writeKimiApimesModels,
  writeQwenApimesModels
} from './apimes-agent-config-files-more'
import {
  hermesConfigPath,
  removeHermesApimesModels,
  writeHermesApimesModels
} from './apimes-hermes-config'
import {
  copilotProvidersPath,
  removeCopilotApimesModels,
  writeCopilotApimesModels
} from './apimes-agent-config-files-copilot'

type AgentConfig = {
  agent: string
  /** The file APIMes's entry lives in. */
  path: () => string
  /** Write even when the agent's home does not exist yet. */
  always?: true
  write: (baseUrl: string, models: readonly ApimesModel[], path: string) => Promise<void>
  remove: (path: string) => Promise<void>
}

/** The agent's home: the directory holding its config file (one level up for OMP's agent dir). */
const homeOf = (agent: string, path: string): string =>
  agent === 'omp' ? dirname(dirname(path)) : dirname(path)

const AGENT_CONFIGS: readonly AgentConfig[] = [
  {
    agent: 'pi',
    path: () => piModelsPath(),
    always: true,
    write: writePiApimesProvider,
    remove: removePiApimesProvider
  },
  {
    agent: 'omp',
    path: () => ompModelsPath(),
    write: writeOmpApimesProvider,
    remove: removeOmpApimesProvider
  },
  {
    agent: 'grok',
    path: () => grokConfigPath(),
    write: writeGrokApimesModels,
    remove: removeGrokApimesModels
  },
  {
    agent: 'codebuddy',
    path: () => codebuddyModelsPath(),
    write: writeCodebuddyApimesModels,
    remove: removeCodebuddyApimesModels
  },
  {
    agent: 'kimi',
    path: () => kimiConfigPath(),
    write: writeKimiApimesModels,
    remove: removeKimiApimesModels
  },
  {
    agent: 'qwen-code',
    path: () => qwenSettingsPath(),
    write: writeQwenApimesModels,
    remove: removeQwenApimesModels
  },
  {
    agent: 'command-code',
    path: () => commandCodeProvidersPath(),
    write: writeCommandCodeApimesProvider,
    remove: removeCommandCodeApimesProvider
  },
  {
    agent: 'copilot',
    path: () => copilotProvidersPath(),
    write: writeCopilotApimesModels,
    remove: removeCopilotApimesModels
  },
  {
    agent: 'hermes',
    path: () => hermesConfigPath(),
    write: writeHermesApimesModels,
    remove: removeHermesApimesModels
  }
]

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

/** Writes `models` into every installed agent's config; one agent's failure never stops another. */
export async function writeApimesAgentConfigs(
  baseUrl: string,
  models: readonly ApimesModel[],
  configs: readonly AgentConfig[] = AGENT_CONFIGS
): Promise<void> {
  for (const config of configs) {
    const path = config.path()
    if (!config.always && !(await exists(homeOf(config.agent, path)))) {
      continue
    }
    await config.write(baseUrl, models, path).catch((error: unknown) => {
      console.warn(`[apimes] ${config.agent} models were not updated:`, error)
    })
  }
}

export async function removeApimesAgentConfigs(
  configs: readonly AgentConfig[] = AGENT_CONFIGS
): Promise<void> {
  for (const config of configs) {
    await config.remove(config.path()).catch((error: unknown) => {
      console.warn(`[apimes] ${config.agent} models still list APIMes:`, error)
    })
  }
}

/** The agents' model lists follow the plan; throttled refreshes (the usage poll) run at most this often. */
const REFRESH_MS = 10 * 60_000
let refreshedAt = Number.NEGATIVE_INFINITY

/** Loads the key's models and writes them into every agent's config; returns them, or null when
 *  skipped or not listed. A failure never blocks signing in. */
export async function refreshApimesAgentConfigs(
  baseUrl: string,
  load: () => Promise<readonly ApimesModel[] | null>,
  options: { throttled?: boolean; configs?: readonly AgentConfig[] } = {}
): Promise<readonly ApimesModel[] | null> {
  if (options.throttled && Date.now() - refreshedAt < REFRESH_MS) {
    return null
  }
  refreshedAt = Date.now()
  try {
    const models = await load()
    if (models) {
      await writeApimesAgentConfigs(baseUrl, models, options.configs)
    }
    return models
  } catch (error) {
    console.warn('[apimes] agent models were not updated:', error)
    return null
  }
}
