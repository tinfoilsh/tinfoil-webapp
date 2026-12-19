import { API_BASE_URL, APP_VERSION } from '@/config'
import {
  HarnessClient as SharedHarnessClient,
  type Connect,
  type GetToken,
} from '@tinfoil/chat-client/client'

export * from '@tinfoil/chat-client/client'

export class HarnessClient extends SharedHarnessClient {
  constructor(
    url: string,
    getToken: GetToken,
    connect?: Connect,
    workspace: string | null = null,
  ) {
    super(url, getToken, connect, API_BASE_URL, workspace)
    this.app = `web/${APP_VERSION}`
  }
}
