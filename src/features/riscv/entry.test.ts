/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, it, expect, vi } from 'vitest';
import { store } from '$store/renderer/store';
import { setWorkspaceEntity } from '$store/renderer/slices/workspace/workspace-slice';
import { labelWorkspace } from '../../test/fixtures/workspace-labels-state';
import { registerAllTabTypes } from '$features/layout/tab-types/register-all';
import { tabTypeRegistry } from '$features/layout/tab-types/registry';
import { runPaletteCommand } from '$lib/components/command-palette-actions';
import { COMMAND_PALETTE_COMMANDS } from '$lib/components/command-palette-commands';
import { m } from '$shared/paraglide/messages.js';
import { panelTabsAreEquivalent } from '$store/renderer/slices/panel-layout/panel-tab-identity';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('routes the palette command to the current workspace and resets imports on workspace change', async () => {
  store.init();
  registerAllTabTypes();
  const first = labelWorkspace(crypto.randomUUID(), { title: 'Design A' });
  const second = labelWorkspace(crypto.randomUUID(), { title: 'Design B' });
  for (const ws of [first, second]) store.dispatch(setWorkspaceEntity(ws));
  const dispatch = vi.spyOn(store, 'dispatch');
  const ctx = {
    commands: COMMAND_PALETTE_COMMANDS,
    workspaceId: first.id,
    hidesAgentLifecycleActions: false,
    isCollaborator: false,
    canUseBrowser: false,
  };
  expect(ctx.commands.find((c) => c.id === 'riscv')?.label).toBe(m.riscv_title());
  runPaletteCommand('riscv', { ...ctx, workspaceId: undefined });
  expect(dispatch).not.toHaveBeenCalled();
  runPaletteCommand('riscv', ctx);
  const tab = {
    id: crypto.randomUUID(),
    type: 'riscv' as const,
    workspaceId: first.id,
    closable: true,
    title: m.riscv_title(),
  };
  expect(dispatch).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'panelLayout/openTabInRightmostColumnRequested',
      payload: expect.objectContaining({
        wsId: first.id,
        tab: expect.objectContaining({ type: 'riscv', workspaceId: first.id }),
      }),
    }),
  );
  expect(panelTabsAreEquivalent(tab, { ...tab })).toBe(true);
  expect(panelTabsAreEquivalent(tab, { ...tab, workspaceId: second.id })).toBe(false);
  const Component = await tabTypeRegistry.loadComponent('riscv');
  const props = { tab, workspaceId: first.id, isActive: true, isPanelFocused: true };
  const panel = render(Component, props);
  expect(await screen.findByText(first.title)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: m.riscv_load() }));
  expect(screen.getByText(m.riscv_example())).toBeTruthy();
  await panel.rerender({
    ...props,
    workspaceId: second.id,
    tab: { ...tab, workspaceId: second.id },
  });
  expect(await screen.findByText(second.title)).toBeTruthy();
  expect(screen.queryByText(m.riscv_example())).toBeNull();
});
