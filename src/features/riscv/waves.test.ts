/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it } from 'vitest';
import { m } from '$shared/paraglide/messages.js';
import Waves from './Waves.svelte';
import { cycleAt, decodeInstruction, parseWaves, stepEvent, waveLane, waveView } from './waves';

afterEach(cleanup);

const idle = '1 0000000080000000 00000000 0 0000000000000000 0 0';
const text = [
  idle,
  '2 0000000080000000 fff00093 1 ffffffffffffffff 1 0',
  '3 0000000080000004 fff00093 1 ffffffffffffffff 0 0',
  '4 0000000080000004 03f00113 2 000000000000003f 1 0',
  '5 0000000080000008 03f00113 2 000000000000003f 0 0',
  '6 0000000080000008 00000000 0 0000000000000000 0 1',
].join('\n');

it('preserves all bits and steps between asserted events, including consecutive retirements', () => {
  const samples = parseWaves(text.replace('ffff 0 0', 'ffff 1 0') + '\n')!;
  expect(samples[1]).toEqual({
    pc: '0000000080000000',
    insn: 'fff00093',
    rd: 1,
    data: 'ffffffffffffffff',
    retire: 1,
    fault: 0,
  });
  expect(stepEvent(samples, 2, 1)).toBe(3);
  expect(stepEvent(samples, 4, 1)).toBe(6);
  expect(stepEvent(samples, 6, 1)).toBe(6);
  expect(stepEvent(samples, 6, -1)).toBe(4);
});

it('refuses malformed records, gaps and truncation instead of shifting cycle numbers', () => {
  expect(parseWaves('')).toEqual([]);
  for (const bad of [
    idle.slice(2),
    idle.replace('1 ', '0 '),
    text.replace('\n2 ', '\n3 '),
    text.replace('fff00093', 'fff0009x'),
    text.replace(' 2 000', ' 32 000'),
    idle.replace(' 0 0', ' 0  0'),
    idle.slice(0, -1) + '2',
    idle.replace('000000008', '0x000000008'),
    idle + '\n\n',
    text.slice(0, -1),
  ]) {
    expect(parseWaves(bad)).toBeNull();
  }
});

it('accepts 4096 samples and rejects a 4097th even when the byte budget allows it', () => {
  const full = Array.from({ length: 4096 }, (_, i) => i + 1 + idle.slice(1)).join('\n');
  expect(parseWaves(full)).toHaveLength(4096);
  expect(parseWaves(full + '\n4097' + idle.slice(1))).toBeNull();
});

it('decodes the TinyChip integer subset and leaves unsupported words undecoded', () => {
  expect(decodeInstruction('fff00093')).toBe('ADDI x1, x0, -1');
  expect(decodeInstruction('8001bb93')).toBe('SLTIU x23, x3, -2048');
  expect(decodeInstruction('40208633')).toBe('SUB x12, x1, x2');
  expect(decodeInstruction('4020d8b3')).toBe('SRA x17, x1, x2');
  expect(decodeInstruction('001f8fb3')).toBe('ADD x31, x31, x1');
  for (const word of ['00000000', '00101013', '02000033', '40007033']) {
    expect(decodeInstruction(word)).toBeUndefined();
  }
});

it('keeps the focused cycle in view and maps both edges to the visible samples', () => {
  const { first, count } = waveView(4096, 4096, 8);
  expect(first).toBe(4089);
  expect(cycleAt(first, count, -0.1)).toBe(4089);
  expect(cycleAt(first, count, 0.5)).toBe(4093);
  expect(cycleAt(first, count, 1)).toBe(4096);
  expect(waveView(4096, 4090, count, first).first).toBe(first);
  expect(waveView(4096, 2, count, first).first).toBe(1);
  expect(waveView(4096, 300, 1).first).toBe(300);
});

it('draws one value for each uninterrupted bus interval and keeps idle cycles in the trace', () => {
  const samples = parseWaves(text)!;
  expect(waveLane(samples, 'pc', 600).labels.map((label) => label.text)).toEqual([
    '0x80000000',
    '0x80000004',
    '0x80000008',
  ]);
  expect(waveLane(samples, 'retire', 600).path).toBe('M0 8H100V-8H200V8H300V-8H400V8H600');
});

const slider = () => screen.getByRole('slider', { name: m.riscv_cycles() });
const button = (name: string | RegExp) => screen.getByRole('button', { name });

it('aligns pipeline issue with the retiring instruction and rejects a different VCD', async () => {
  const pins = [
    'clock',
    'pc',
    'insn',
    'rd',
    'data',
    'retire',
    'fault',
    'issueValid',
    'issuePc',
    'issueBypass',
  ];
  const vcd = [
    ...pins.map((pin, i) => `$var wire 1 ${i} ${pin} $end`),
    '$var wire 32 z insn [31:0] $end',
    '#2',
    '00',
    'b10000000000000000000000000000000 1',
    'b0 2',
    'b0 3',
    'b0 4',
    '05',
    '06',
    '07',
    'b0 8',
    '09',
    'b111 z',
    '#3',
    '10',
    '#4',
    '00',
    '17',
    'b10000000000000000000000000001100 8',
    '19',
    '#5',
    '10',
  ].join('\n');
  const words = idle + '\n2' + idle.slice(1);
  expect(parseWaves(words, vcd.replace('b0 2', 'b1 2'))).toBeNull();
  expect(parseWaves(words, vcd.replace('#4', '#6'))).toBeNull();
  expect(parseWaves(words, vcd.replace('17', '07'))).toBeNull();
  render(Waves, { text: words, vcd, mapped: words, routed: words });
  await fireEvent.click(button(/issueBypass/));
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
  expect(screen.getByText('0x000000008000000c')).toBeTruthy();
  await fireEvent.click(button('TinyChip.mapped.v'));
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
  expect(screen.queryByText('0x000000008000000c')).toBeNull();
  await fireEvent.click(button('routed.v'));
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
  expect(button('routed.v').getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(button('TinyChip.sv'));
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
  expect(screen.getByText('0x000000008000000c')).toBeTruthy();
});

it('starts at the mismatch, steps to the stop fault, and returns from a single-cycle zoom', async () => {
  render(Waves, { text, focus: 2 });
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
  expect(screen.getByText('ADDI x1, x0, -1')).toBeTruthy();
  expect(screen.getByText('0xffffffffffffffff')).toBeTruthy();
  expect(screen.getByText('x1')).toBeTruthy();
  const zoomIn = button(m.ui_zoomPanViewport_zoomIn_ariaLabel());
  for (let i = 0; i < 3; i++) await fireEvent.click(zoomIn);
  expect(zoomIn.hasAttribute('disabled')).toBe(true);
  await fireEvent.click(button(m.riscv_next()));
  expect(slider().getAttribute('aria-valuenow')).toBe('4');
  await fireEvent.click(button(m.riscv_next()));
  expect(slider().getAttribute('aria-valuenow')).toBe('6');
  expect(button(m.riscv_next()).hasAttribute('disabled')).toBe(true);
  await fireEvent.click(button(new RegExp(m.riscv_waveJump())));
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
  expect(button(m.riscv_previous()).hasAttribute('disabled')).toBe(true);
  await fireEvent.click(button(m.ui_zoomPanViewport_zoomOut_ariaLabel()));
  expect(zoomIn.hasAttribute('disabled')).toBe(false);
  await fireEvent.keyDown(slider(), { key: 'ArrowRight' });
  expect(slider().getAttribute('aria-valuenow')).toBe('3');
  expect(screen.getByText('0x0000000080000004')).toBeTruthy();
  await fireEvent.click(button(m.riscv_previous()));
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
});

it('replaces the cursor and values when the capture changes and clears rejected evidence', async () => {
  const { rerender } = render(Waves, { text, focus: 2 });
  await fireEvent.keyDown(slider(), { key: 'End' });
  await rerender({ text: text.replace('ffffffffffffffff', '0000000000000fff'), focus: 2 });
  expect(slider().getAttribute('aria-valuenow')).toBe('2');
  expect(screen.getByText('0x0000000000000fff')).toBeTruthy();
  await rerender({ text: idle, focus: 2 });
  expect(slider().getAttribute('aria-valuenow')).toBe('1');
  expect(screen.queryByRole('button', { name: new RegExp(m.riscv_waveJump()) })).toBeNull();
  await rerender({ text: 'broken' });
  expect(screen.getByRole('alert').textContent).toBe(m.riscv_waveInvalid());
  expect(screen.queryByRole('slider')).toBeNull();
});
