import { API_BASE_URL, APP_VERSION, LOCAL_STACK } from '@/config'
import {
  HarnessClient as SharedHarnessClient,
  type Connect,
  type GetToken,
  type Verification,
} from '@tinfoil/chat-client/client'

export * from '@tinfoil/chat-client/client'

// The local stack's harness runs in no enclave, so there is nothing to attest.
const localConnect: Connect = async () => ({
  fetch: (input, init) => fetch(input, init),
  ensureVerified: async () =>
    ({
      toJSON: () => ({ steps: [], metadata: {} }),
    }) as unknown as Verification,
})

export class HarnessClient extends SharedHarnessClient {
  constructor(
    url: string,
    getToken: GetToken,
    connect?: Connect,
    workspace: string | null = null,
  ) {
    super(
      url,
      getToken,
      connect ?? (LOCAL_STACK ? localConnect : undefined),
      API_BASE_URL,
      workspace,
    )
    this.app = `web/${APP_VERSION}`
  }
}
