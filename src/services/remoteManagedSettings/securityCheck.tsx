import { getIsInteractive } from '../../bootstrap/state.js';
import { hasDangerousSettingsChanged } from '../../components/ManagedSettingsSecurityDialog/utils.js';
import type { SettingsJson } from '../../utils/settings/types.js';
import { logEvent } from '../analytics/index.js';

export type ApprovalDecision = 'approved' | 'rejected';
export type SecurityCheckResult = ApprovalDecision | 'no_check_needed';

// A fetch may finish while the CLI is mounting the REPL, or another fetch
// may finish while a confirmation is visible. Serialize terminal ownership
// only, never the network requests or the lifetime of the REPL.
let terminalReady = Promise.resolve();

export function withManagedSettingsTerminal<T>(operation: () => Promise<T>): Promise<T> {
  const result = terminalReady.then(operation);
  terminalReady = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export async function checkManagedSettingsSecurity(
  cachedSettings: SettingsJson | null,
  newSettings: SettingsJson | null,
): Promise<SecurityCheckResult> {
  if (!newSettings || !getIsInteractive() || !hasDangerousSettingsChanged(cachedSettings, newSettings)) {
    return 'no_check_needed';
  }

  return withManagedSettingsTerminal(async () => {
    logEvent('tengu_managed_settings_security_dialog_shown', {});
    try {
      const { promptForManagedSettings } = await import('./securityDialog.js');
      const decision = await promptForManagedSettings(newSettings);
      logEvent(
        decision === 'approved'
          ? 'tengu_managed_settings_security_dialog_accepted'
          : 'tengu_managed_settings_security_dialog_rejected',
        {},
      );
      return decision;
    } catch {
      // A failed import, render or cleanup must never authorize the update.
      logEvent('tengu_managed_settings_security_dialog_failed', {});
      return 'rejected' as const;
    }
  });
}

export function handleSecurityCheckResult(result: SecurityCheckResult): boolean {
  if (result === 'approved' || result === 'no_check_needed') {
    return true;
  }

  // Shutdown imports Ink. Keep it off the non-interactive startup path.
  const { gracefulShutdownSync } =
    require('../../utils/gracefulShutdown.js') as typeof import('../../utils/gracefulShutdown.js');
  gracefulShutdownSync(1);
  return false;
}
