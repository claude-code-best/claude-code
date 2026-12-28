import {
  getOriginalCwd,
  setOriginalCwd,
  setCwdState,
  setDirectConnectServerUrl,
} from '../../bootstrap/state.js'
import { createDirectConnectSession } from '../../server/createDirectConnectSession.js'
import type { DirectConnectConfig } from '../../server/directConnectManager.js'
export { DirectConnectError } from '../../server/createDirectConnectSession.js'

type ConnectionRequest = Omit<
  Parameters<typeof createDirectConnectSession>[0],
  'cwd'
>

/** Publish the new working directory only after a session has been created. */
export async function connectCliSession(
  request: ConnectionRequest,
): Promise<DirectConnectConfig> {
  const session = await createDirectConnectSession({
    ...request,
    cwd: getOriginalCwd(),
  })
  if (session.workDir) {
    setOriginalCwd(session.workDir)
    setCwdState(session.workDir)
  }
  setDirectConnectServerUrl(request.serverUrl)
  return session.config
}
