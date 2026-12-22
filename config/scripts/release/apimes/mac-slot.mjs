import { SERVER_TARGETS } from '../../../../src/shared/node-runtime/node-runtime-pin.ts'

export function releaseTargets(state) {
  if (state === 'verified') {
    return SERVER_TARGETS
  }
  if (state === 'missing') {
    return SERVER_TARGETS.filter((target) => target !== 'darwin-arm64')
  }
  throw new Error('Unknown Apple Silicon qualification state')
}

if (process.argv[2] === '--targets') {
  console.log(releaseTargets(process.argv[3]).join(','))
}
