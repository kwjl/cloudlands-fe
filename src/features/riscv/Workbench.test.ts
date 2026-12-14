/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, it, expect, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { m } from '$shared/paraglide/messages.js';
import Workbench from './Workbench.svelte';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('takes an empty panel through diagnosis, cancellation, retry and an explicit handoff', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const save = vi.fn(async (_packet: string) => true);
  render(Workbench, { save });
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  await fireEvent.click(button(m.riscv_load()));
  await fireEvent.click(button(/demo-01/));
  expect(button(m.riscv_match())).toBeTruthy();
  await fireEvent.click(button(/demo-02/));
  await fireEvent.click(button(/h1 #3/));
  expect(await screen.findByText(/cycle 43/)).toBeTruthy();
  await fireEvent.click(button('Hart 0'));
  expect(button('#0').getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(button(/h1 #3/));
  await fireEvent.click(button(m.riscv_handoff()));
  await fireEvent.click(button(m.riscv_search()));
  await fireEvent.click(button(m.riscv_cancel()));
  await screen.findByText(new RegExp(m.riscv_cancelled()));
  await fireEvent.click(button(m.riscv_search()));
  await screen.findByText(/0x40001000 → 0x40003000/);
  expect(screen.queryByRole('button', { name: m.riscv_promote() })).toBeNull();
  expect(save).not.toHaveBeenCalled();
  await fireEvent.click(button(m.riscv_save()));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(JSON.parse(save.mock.calls[0][0])).toMatchObject({
    example: true,
    run: 'demo-02',
    focus: { hart: 1, order: 3 },
    approved: false,
    proposal: { snapshot: { selected: { base: '0x40003000' } } },
    rollback: '0x40001000',
  });
});
