import { expect, test } from 'bun:test';
import { Text } from '@anthropic/ink';
import { useSettings } from '../../hooks/useSettings.js';
import { renderToString } from '../../utils/staticRender.js';
import { createTeammateContext, runWithTeammateContext } from '../../utils/teammateContext.js';
import * as publicState from '../AppState.js';
import {
  AppStoreContext,
  useAppState,
  useAppStateMaybeOutsideOfProvider,
  useAppStateStore,
  useSetAppState,
} from '../appStateAccess.js';
import { getDefaultAppState } from '../AppStateStore.js';
import { IDLE_SPECULATION_STATE } from '../speculation.js';

test('the public provider and standalone hooks share one store and stable setter', async () => {
  expect(publicState.AppStoreContext).toBe(AppStoreContext);
  expect(publicState.useAppState).toBe(useAppState);
  expect(publicState.useAppStateStore).toBe(useAppStateStore);
  const initial = getDefaultAppState();
  const stores = new Set<publicState.AppStateStore>();
  function Probe() {
    const store = useAppStateStore();
    stores.add(store);
    const select = useAppState(s => s.settings);
    const sameSettings = select === useSettings();
    const stable = useSetAppState() === store.setState;
    const verbose = useAppStateMaybeOutsideOfProvider(s => s.verbose);
    return <Text>{sameSettings && stable && verbose === false ? 'connected' : 'disconnected'}</Text>;
  }
  const result = await renderToString(
    <publicState.AppStateProvider initialState={initial}>
      <Probe />
    </publicState.AppStateProvider>,
  );
  expect(result.trim()).toBe('connected');
  expect(stores.size).toBe(1);
  const [store] = stores;
  expect(store.getState().settings).toBe(initial.settings);
});

test('optional selectors outside a provider never execute', async () => {
  let calls = 0;
  function Probe() {
    const result = useAppStateMaybeOutsideOfProvider(state => {
      calls++;
      return state.verbose;
    });
    return <Text>{result === undefined ? 'absent' : 'present'}</Text>;
  }
  expect((await renderToString(<Probe />)).trim()).toBe('absent');
  expect(calls).toBe(0);
});

test('each default state reads its teammate context and shares the idle speculation sentinel', () => {
  expect(publicState.IDLE_SPECULATION_STATE).toBe(IDLE_SPECULATION_STATE);
  for (const planModeRequired of [true, false]) {
    const teammate = createTeammateContext({
      agentId: 'worker@demo',
      agentName: 'worker',
      teamName: 'demo',
      planModeRequired,
      parentSessionId: 'parent',
      abortController: new AbortController(),
    });
    const state = runWithTeammateContext(teammate, getDefaultAppState);
    expect(state.speculation).toBe(IDLE_SPECULATION_STATE);
    expect(state.toolPermissionContext.mode).toBe(planModeRequired ? 'plan' : 'default');
  }
});
