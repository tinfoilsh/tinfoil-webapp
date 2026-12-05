import {
  documentOf,
  rejectedReport,
  type VerificationDocument,
} from '@tinfoil/chat-client/verification-document'
import type { VerificationReport } from 'tinfoil'
import type { Verification } from './client'
import { harnessAPI } from './runtime'

// Verifies the chat service's enclave, which every request does before it
// is sent; the first verification is shared.
export function verifyChatService(): Promise<Verification> {
  return harnessAPI().client.verify()
}

// Tells the listener whether each later attempt to verify the chat service's
// enclave passed, as when a request verifies it again after the verification
// expired, and a failure discards the one before it. Returns a function that
// stops telling it.
export function watchChatService(listener: (verified: boolean) => void) {
  return harnessAPI().client.watchVerification(({ report }) =>
    listener(report !== undefined),
  )
}

// The document the chat service's verification produced, for the
// verification center to show: what a verification that passed proved, or
// where one that the verifier rejected failed. Any other failure, such as a
// connection that dropped, rejects, so that the caller can try again.
export async function verificationDocument(): Promise<VerificationDocument> {
  const { client } = harnessAPI()
  let report: VerificationReport
  try {
    report = await client.verify()
  } catch (cause) {
    const rejected = rejectedReport(cause)
    if (!rejected) throw cause
    report = rejected
  }
  return documentOf(client.enclave, report)
}
