/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { m } from '$shared/paraglide/messages.js';
import {
  architectures,
  command,
  pathFor,
  readRun,
  stagesFor,
  tasks,
  type Design,
  type Runner,
} from './factory';
import Factory from './Factory.svelte';

const design: Design = {
  name: 'Probe',
  schedule: 'fetch',
  program: 'custom',
  code: 'fff00093',
  isa: '0400',
  flow: 'rtl',
  defect: false,
};
const id = 'b'.repeat(32);
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const samples =
  '1 0000000080000000 00000000 0 0000000000000000 0 0\n2 0000000080000000 fff00093 1 ffffffffffffffff 1 0\n3 0000000080000004 fff00093 1 ffffffffffffffff 0 0\n4 0000000080000004 00000000 0 0000000000000000 0 1\n';
function report() {
  vi.stubGlobal('crypto', webcrypto);
  const sources: Record<string, string> = {
    'design.json': JSON.stringify(design),
    'program.sail': 'reference',
    'TinyChip.sv': 'RTL',
    'program.elf': 'elf',
  };
  const packet = {
    ...design,
    run: id,
    schema: 'intent.riscv.design.v1',
    top: 'TinyChip',
    harts: 1,
    ramBytes: 1024,
    entry: '0x80000000',
    retired: 1,
    cycles: 2,
    smokeTicks: 260,
    sail: sha(Buffer.from('00000080000000009300f0ff01ffffffffffffffff', 'hex')),
    frozenRtl: false,
    files: Object.fromEntries(Object.entries(sources).map(([file, s]) => [file, sha(s)])),
    firesim: {
      status: 'prepared',
      design: 'TinyHarness',
      platformConfig: 'F2Config',
      targetConfig: 'NoConfig',
      revision: 'e1bdea8bb042b900995436ecc3d7c44100eb9da0',
    },
  };
  const result = {
    ...design,
    run: id,
    error: '',
    seconds: 1,
    files: ['samples.txt', 'waves.vcd', 'firesim/manifest.json', ...Object.keys(sources)],
    stages: [...stagesFor('rtl'), 'prepared'],
  };
  const data: Record<string, string> = { ...sources, 'samples.txt': samples };
  const read = async (path: string) => {
    expect(path.startsWith(pathFor(id))).toBe(true);
    const file = path.slice(pathFor(id).length);
    if (file === 'result.json') return JSON.stringify(result);
    if (file === 'firesim/manifest.json') return JSON.stringify(packet);
    if (!(file in data)) throw Error(file);
    return data[file];
  };
  return { data, read, result, packet };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('only constructs local commands from bounded fields', () => {
  expect(command(design, id)).toContain('--words fff00093 --run ' + id);
  for (const bad of [
    { name: 'a;exit' },
    { name: 'a\n' },
    { code: 'fff00093 --run bad' },
    { code: '00000013,'.repeat(256) + '00000013' },
    { isa: '0000' },
    { program: 'edges' as const },
  ]) {
    expect(command({ ...design, ...bad })).toBe('');
  }
  expect(command(design, '../someFile')).toBe('');
  expect(() => pathFor('../a')).toThrow();
});

it('binds the waveform and four private reviewer tasks to a single run', async () => {
  const { read, data } = report();
  const r = await readRun(read, id, design);
  expect(r.bundle?.cycles).toBe(2);
  expect(tasks(r).split('@@@task')).toHaveLength(5);
  expect(tasks(r).split(pathFor(id))).toHaveLength(5);
  data['samples.txt'] = samples.replace('ffffffffffffffff', '0000000000000fff');
  await expect(readRun(read, id)).rejects.toThrow('samples');
  data['samples.txt'] = samples;
  data['TinyChip.sv'] = 'another RTL';
  await expect(readRun(read, id)).rejects.toThrow('TinyChip.sv');
});

it('requires matching Hammer statistics and a complete gate replay for a physical result', async () => {
  const { read, data, result, packet } = report();
  packet.flow = result.flow = 'physical';
  result.stages = [...stagesFor('physical'), 'prepared'];
  for (const file of ['spike.json', 'Proof.lean', 'lean.json', 'diplomacy.json']) {
    data[file] = file;
    packet.files[file] = sha(file);
    result.files.push(file);
  }
  const status = 'physical/status.json';
  const directory = 'physical/attempt-test';
  const stats = directory + '-stats.json';
  const trace = directory + '-mapped.txt';
  result.files.push(status, stats, trace);
  data[stats] = JSON.stringify({ modules: { '\\TinyChip': { num_cells: 13, area: 28 } } });
  // Gate-level idle data is allowed to differ.
  data[trace] = samples.replace('0000000000000000 0 0', '0000000000000001 0 0');
  const receipt = {
    schema: 'intent.riscv.physical.v1',
    status: 'estimated',
    signoff: false,
    directory,
    cells: 13,
    cellArea: 28,
    periodNs: 10,
    corner: 'TT',
    rtlSha256: packet.files['TinyChip.sv'],
    gateHashes: { 'samples.txt': sha(samples), 'mapped.txt': sha(data[trace]) },
    stages: [
      { name: 'hammer', status: 'passed', reason: '' },
      { name: 'synthesis', status: 'passed', reason: '', report: stats },
      { name: 'gates', status: 'passed', reason: '', report: trace },
    ],
  };
  data[status] = JSON.stringify(receipt);
  expect((await readRun(read, id)).mapped).toBe(data[trace]);
  data[status] = JSON.stringify({ ...receipt, cellArea: 20 });
  await expect(readRun(read, id)).rejects.toThrow('status.json');
  data[status] = JSON.stringify({ ...receipt, stages: receipt.stages.slice(0, 2) });
  await expect(readRun(read, id)).rejects.toThrow('status.json');
  data[status] = JSON.stringify(receipt);
  data[trace] = samples;
  await expect(readRun(read, id)).rejects.toThrow('mapped.txt');
  data[trace] = samples.replace('ffffffffffffffff', '0000000000000fff');
  receipt.gateHashes['mapped.txt'] = sha(data[trace]);
  data[status] = JSON.stringify(receipt);
  await expect(readRun(read, id)).rejects.toThrow('mapped.txt');
});

it('rejects an altered configuration, completion, directory, cycle or proof credit', async () => {
  const { read, result, packet } = report();
  await expect(readRun(read, id, { ...design, defect: true })).rejects.toThrow();
  result.files.push('../private');
  await expect(readRun(read, id)).rejects.toThrow();
  result.files.pop();
  packet.frozenRtl = true;
  await expect(readRun(read, id)).rejects.toThrow();
  packet.frozenRtl = false;
  packet.cycles = 3;
  await expect(readRun(read, id)).rejects.toThrow();
  packet.cycles = 2;
  result.stages.splice(1, 1);
  await expect(readRun(read, id)).rejects.toThrow();
});

it('selects the fault and retries under a fresh attempt ID without modifying the program', async () => {
  const { read } = report();
  const good = await readRun(read, id);
  const start = vi.fn(async (_: Design, attempt: string) => attempt);
  const runner: Runner = {
    start,
    status: async (script) => ({
      status: 'exited',
      runId: script,
      exitCode: start.mock.calls.length === 1 ? 1 : 0,
    }),
    stop: vi.fn(),
    log: async () => '',
    read,
    restore: async (run, d) => ({
      ...good,
      ...d,
      run: run!,
      error: d?.defect ? 'Wrong extension' : '',
      diff: d?.defect ? { cycle: 2, order: 0, chip: ['0xfff'], sail: ['0xffff'] } : undefined,
    }),
  };
  render(Factory, { runner });
  await fireEvent.click(screen.getByText(m.riscv_inject()));
  await fireEvent.click(screen.getByText(m.riscv_build()));
  await fireEvent.click(await screen.findByText(m.riscv_fixed()));
  await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  const [fault, correct] = start.mock.calls;
  expect(fault[0]).toEqual({ ...correct[0], defect: true });
  expect(correct[0].defect).toBe(false);
  expect(fault[1]).not.toBe(correct[1]);
});

it('compares all four schedules on matching input', async () => {
  const { read } = report();
  const good = await readRun(read, id);
  const started: string[] = [];
  const runner: Runner = {
    start: async (d, attempt) => {
      started.push(d.schedule);
      return attempt;
    },
    status: async (script) => ({ status: 'exited', runId: script, exitCode: 0 }),
    stop: vi.fn(),
    log: async () => '',
    read,
    restore: async (run, d) => ({ ...good, ...d, run: run! }),
  };
  render(Factory, { runner });
  await fireEvent.click(screen.getByText(m.riscv_compareCores()));
  await waitFor(() => expect(started).toEqual(architectures));
  expect(await screen.findByText(m.riscv_bestCycles({ count: '2' }))).toBeTruthy();
});
