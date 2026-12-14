import { createRoot, instances } from '@anthropic/ink';
import { ManagedSettingsSecurityDialog } from '../../components/ManagedSettingsSecurityDialog/ManagedSettingsSecurityDialog.js';
import { KeybindingSetup } from '../../keybindings/KeybindingProviderSetup.js';
import { AppStateProvider } from '../../state/AppState.js';
import { getBaseRenderOptions } from '../../utils/renderOptions.js';
import type { SettingsJson } from '../../utils/settings/types.js';
import { withResolvers } from '../../utils/withResolvers.js';
import type { ApprovalDecision } from './securityCheck.jsx';

export async function promptForManagedSettings(settings: SettingsJson): Promise<ApprovalDecision> {
  // Background refresh can run after the REPL is mounted. Rendering into
  // that instance would replace the REPL and unmount it on confirmation.
  const previous = instances.get(process.stdout);
  previous?.enterAlternateScreen();
  try {
    const dialog = await createRoot({
      ...getBaseRenderOptions(false),
      patchConsole: !previous,
    });
    try {
      const choice = withResolvers<ApprovalDecision>();
      // Subscribe before rendering so even a synchronous exit is observed.
      const closed = dialog.waitUntilExit().then(
        () => 'rejected' as const,
        () => 'rejected' as const,
      );
      dialog.render(
        <AppStateProvider>
          <KeybindingSetup>
            <ManagedSettingsSecurityDialog
              settings={settings}
              onAccept={() => choice.resolve('approved')}
              onReject={() => choice.resolve('rejected')}
            />
          </KeybindingSetup>
        </AppStateProvider>,
      );
      return await Promise.race([choice.promise, closed]);
    } finally {
      dialog.unmount();
    }
  } finally {
    if (previous) {
      instances.set(process.stdout, previous);
      previous.exitAlternateScreen();
    }
  }
}
