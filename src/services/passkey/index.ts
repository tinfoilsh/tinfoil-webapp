export {
  choosePasskey,
  wrapKeyWithTinfoilPasskey,
  type PasskeyChoice,
} from './existing-passkey'
export {
  PasskeyNotOnThisDeviceError,
  PasskeyTimeoutError,
  PrfNotSupportedError,
  createAndWrapTinfoilKey,
  describePasskeySetupFailure,
  passkeyKeyManager,
  rewrapKeyWithThisDevicesPasskey,
} from './kit'
export {
  getLocalPasskeyCredentialId,
  getRoamingPasskeyCredentialIds,
  getThisDevicePasskeyCredentialIds,
  setLocalPasskeyCredentialId,
} from './local-passkey-credential'
export {
  PasskeyCredentialConflictError,
  addWrappedKeyForCurrentKey,
  deletePasskeyCredential,
  getPasskeyCredentialState,
  getPasskeyDeviceState,
  loadPasskeyCredentials,
  recoverPasskeyKeyBundle,
  storeEncryptedKeys,
  tinfoilWrappedKeyBundleToEnclave,
  wrapTinfoilKeyBundle,
} from './passkey-key-storage'
export type {
  KeyBundle,
  PasskeyCredentialEntry,
  PasskeyCredentialState,
  PasskeyDeviceState,
  StoreEncryptedKeysOptions,
  TinfoilWrappedKeyBundle,
} from './passkey-key-storage'
export { isPrfSupported } from './prf-support'
