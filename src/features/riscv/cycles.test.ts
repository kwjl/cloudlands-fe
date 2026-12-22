/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign, webcrypto } from 'node:crypto';
import { m } from '$shared/paraglide/messages.js';
import { approveCycles, cycleProposal, score, study } from './cycles';
import { parseImport } from './run';
import Workbench from './Workbench.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('requires the exact frozen replay, the axiom policy and a failing control', () => {
  expect(score(study)).toMatchObject({ eligible: true, before: 684, after: 342, retired: 342 });
  expect(parseImport(JSON.stringify(study))).toEqual({ cycles: true });
  for (const change of [
    (r: typeof study) => r.tests.pop(),
    (r: typeof study) => (r.transitions.badpc = 'missed'),
    (r: typeof study) => r.tests[1].fused.cycles++,
    (r: typeof study) => (r.tests[0].mutant.trace = r.tests[0].sail),
    (r: typeof study) => (r.tests[2].fused.trace = '0'.repeat(64)),
    (r: typeof study) => r.proofs.chip.push('sorryAx'),
    (r: typeof study) => (r.inputs['Tiny.scala'] = '0'.repeat(64)),
  ]) {
    const altered = structuredClone(study);
    change(altered);
    expect(score(altered).eligible).toBe(false);
    expect(parseImport(JSON.stringify(altered))).toEqual({ error: 'replay' });
  }
});

it('binds a reviewer signature to the exact candidate and report', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const p = await cycleProposal(key);
  const signature = sign(null, Buffer.from(p.id), privateKey).toString('base64');
  expect(await approveCycles(p, signature)).toBe(true);
  p.snapshot.selected = 'mutant';
  expect(await approveCycles(p, signature)).toBe(false);
  expect(await approveCycles(await cycleProposal(''), signature)).toBe(false);
});

it('keeps the recorded experiment separate and restores the baseline after draft promotion', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const save = vi.fn(async (_text: string) => true);
  const openFile = vi.fn();
  render(Workbench, { save, start: 1, openFile });
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  await fireEvent.click(button(/Lean 4/));
  expect(screen.getByText(/684 → 342/)).toBeTruthy();
  await fireEvent.click(screen.getByText('Tiny.chip'));
  await fireEvent.click(screen.getByText(new RegExp('Chip.lean #' + study.declarations.chip.line)));
  expect(openFile).toHaveBeenCalledWith('scripts/riscv/Chip.lean', study.declarations.chip.line);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  await fireEvent.input(screen.getByRole('textbox', { name: m.riscv_key() }), {
    target: { value: key },
  });
  await fireEvent.click(button(m.riscv_search()));
  const field = await screen.findByLabelText(m.riscv_signature());
  expect(button(m.riscv_promote()).hasAttribute('disabled')).toBe(true);
  await fireEvent.input(field, { target: { value: 'invalid' } });
  await fireEvent.click(button(m.riscv_verify()));
  await screen.findByText(m.riscv_rejected());
  expect(button(m.riscv_promote()).hasAttribute('disabled')).toBe(true);
  await fireEvent.click(button(m.riscv_save()));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const packet = JSON.parse(save.mock.calls[0][0]);
  expect(packet).toMatchObject({
    config: 'TinyChip',
    draft: 'fetch',
    rollback: 'fetch',
    report: study,
  });
  const value = sign(null, Buffer.from(packet.proposal.id), privateKey).toString('base64');
  await fireEvent.input(field, { target: { value } });
  await fireEvent.click(button(m.riscv_verify()));
  await waitFor(() => expect(button(m.riscv_promote()).hasAttribute('disabled')).toBe(false));
  await fireEvent.click(button(m.riscv_promote()));
  await fireEvent.click(button(m.riscv_rollback()));
  expect(button(m.riscv_promote()).hasAttribute('disabled')).toBe(true);
  await fireEvent.click(button(/Lean 4/));
  expect(button(/h1 #3/)).toBeTruthy();
});
