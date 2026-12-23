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
import { electricalFindings, layoutCommand, readLayout } from './layout';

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

function physicalReport() {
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
    netlistSha256: sha('netlist'),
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
  return { read, data, trace, receipt, status, packet };
}

it('requires matching Hammer statistics and a complete gate replay for a physical result', async () => {
  const { read, data, trace, receipt, status } = physicalReport();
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

it('counts explicit OpenSTA violations, including slack rounded to zero', () => {
  expect(
    electricalFindings(
      'max slew\nA/Z 0.20 0.20 -0.00 (VIOLATED)\nB/Z 0.20 0.19 0.01 (MET)\nmax capacitance\nA/Z 12 15 -3 (VIOLATED)\n\nC/Z 13 15 -2 (VIOLATED)',
    ),
  ).toEqual([
    { name: 'max slew', count: 1 },
    { name: 'max capacitance', count: 2 },
  ]);
  expect(electricalFindings('')).toEqual([]);
});

it('ties a routed layout to one design, mapped netlist, attempt and repeatable zero-delay simulation', async () => {
  const { read, data, receipt, status, packet } = physicalReport();
  const run = await readRun(read, id);
  const attempt = 'c'.repeat(32);
  expect(layoutCommand(id, attempt)).toBe(
    'python3 -B scripts/riscv/route.py ' + pathFor(id) + ' --attempt ' + attempt,
  );
  expect(() => layoutCommand(id, '../wrong')).toThrow();
  expect(layoutCommand(id, attempt, true)).toBe(layoutCommand(id, attempt) + ' --repair-loads');
  expect(layoutCommand(id, attempt, { from: id })).toBe(
    layoutCommand(id, attempt) + ' --repair-from ' + id,
  );
  expect(() => layoutCommand(id, attempt, { from: '../wrong' })).toThrow();
  expect(() => layoutCommand('../new', attempt)).toThrow();
  data['layout/latest'] = attempt;
  const root = 'layout/' + attempt + '/';
  const stream = {
    schema: 'intent.riscv.streamout.v1',
    status: 'passed',
    signoff: false,
    top: 'TinyChip',
    cells: 1200,
    defSha256: sha('def'),
    gdsSha256: sha('gds'),
    drc: { status: 'passed', violations: 0, rules: {}, reportSha256: sha('report') },
  };
  data[root + 'streamout.json'] = JSON.stringify(stream);
  data[root + 'replay/mapped.txt'] = samples;
  data[root + 'setup.rpt'] = 'setup slack (MET)';
  data[root + 'hold.rpt'] = 'hold slack (MET)';
  data[root + 'electrical.rpt'] = '';
  data[root + 'constraints.rpt'] = '';
  data[root + 'route.log'] =
    'worst slack max 1.1\nTinyChip violations 0\nTinyChip stage timing\nworst slack max 3.2\nworst slack min 0.02\ntns max 0\ntns min 0\nTinyChip stage complete\n';
  const report = {
    schema: 'intent.riscv.layout.v1',
    status: 'complete',
    top: 'TinyChip',
    signoff: false,
    periodNs: 10,
    corner: 'Nangate45 TT 1.1 V 25 C',
    attempt,
    run: id,
    schedule: 'fetch',
    stages: 'floorplan placement clock global routing extraction timing complete'.split(' '),
    hammerSha256: sha(data[status]),
    manifestSha256: sha(JSON.stringify(packet)),
    netlistSha256: receipt.netlistSha256,
    rtlSha256: receipt.rtlSha256,
    files: {
      'setup.rpt': sha(data[root + 'setup.rpt']),
      'hold.rpt': sha(data[root + 'hold.rpt']),
      'route.log': sha(data[root + 'route.log']),
      'constraints.rpt': sha(''),
      'electrical.rpt': sha(''),
      'routed.v': sha('v'),
      'TinyChip.gds': sha('gds'),
      'routed.def': sha('def'),
      'streamout.json': sha(JSON.stringify(stream)),
    },
    replay: {
      netlistSha256: sha('v'),
      gateHashes: { 'samples.txt': sha(samples), 'mapped.txt': sha(samples) },
    },
    violations: 0,
    setupNs: 3.2,
    holdNs: 0.02,
    setupTns: 0,
    holdTns: 0,
    constraintsClean: true,
    electricalClean: true,
    density: Array(1024).fill(1),
  };
  const change = (patch: object) => {
    data[root + 'status.json'] = JSON.stringify({ ...report, ...patch });
  };
  change({});
  const layout = await readLayout(read, run);
  expect(layout.status).toBe('complete');
  expect(tasks(run, layout)).toContain(root);
  expect(tasks(run, layout)).toContain(sha('gds'));
  expect(() => tasks(run, { ...layout, run: attempt })).toThrow();
  const route = vi.fn(async () => 'layout-script');
  const restore = vi.fn(async () => run);
  const runner: Runner = {
    read,
    route,
    restore,
    layout: (result, attempt) => readLayout(read, result, attempt),
    start: vi.fn(),
    stop: vi.fn(),
    log: async () => '',
    status: async () => ({ status: 'exited', runId: 'layout-job', exitCode: 0 }),
  };
  render(Factory, { runner });
  await fireEvent.click(screen.getByText(m.riscv_byId()));
  await fireEvent.input(screen.getByLabelText(m.riscv_byId()), { target: { value: id } });
  await fireEvent.click(screen.getByText(m.riscv_open()));
  await fireEvent.click(await screen.findByText(m.riscv_openLayout()));
  expect(restore).toHaveBeenCalledWith(id);
  expect(await screen.findByText('routed.v')).toBeTruthy();
  expect(screen.getByText('TinyChip.gds')).toBeTruthy();
  expect(route).not.toHaveBeenCalled();
  await fireEvent.click(screen.getByText(m.riscv_route()));
  await waitFor(() =>
    expect(route).toHaveBeenCalledWith(id, expect.stringMatching(/^[a-f0-9]{32}$/), false),
  );
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(screen.queryByText('routed.v')).toBeNull();
  for (const patch of [
    { signoff: true },
    { netlistSha256: sha('other') },
    { attempt: id },
    { run: attempt },
    { holdNs: -0.01 },
    { holdNs: 0.1 },
    { density: Array(1024).fill(0) },
    { setupTns: -0.2 },
    { violations: 1 },
    { electricalClean: false },
    { stages: [] },
  ]) {
    change(patch);
    await expect(readLayout(read, run, attempt)).rejects.toThrow();
  }
  const original = data[root + 'route.log'];
  data[root + 'route.log'] = original
    .replace('0.02', '-0.01')
    .replace('tns min 0', 'tns min -0.01');
  report.files['route.log'] = sha(data[root + 'route.log']);
  change({ status: 'violations', holdNs: -0.01, holdTns: -0.01 });
  expect((await readLayout(read, run)).holdNs).toBe(-0.01);
  data[root + 'route.log'] = original;
  report.files['route.log'] = sha(original);
  const violations = {
    status: 'failed',
    violations: 13,
    rules: { METAL5_ANTENNA: 13 },
    reportSha256: sha('report'),
  };
  const updateStream = (drc: object) => {
    data[root + 'streamout.json'] = JSON.stringify({ ...stream, drc });
    report.files['streamout.json'] = sha(data[root + 'streamout.json']);
    change({ status: 'violations' });
  };
  updateStream(violations);
  expect(tasks(run, await readLayout(read, run))).toContain('KLayout (13)');
  await fireEvent.click(screen.getByText(m.riscv_openLayout()));
  expect(await screen.findByText(m.riscv_repairLoads())).toBeTruthy();
  updateStream({ ...violations, violations: 1 });
  await expect(readLayout(read, run)).rejects.toThrow();
  updateStream(stream.drc);
  const prior = 'd'.repeat(32);
  const priorRoot = 'layout/' + prior + '/';
  const electrical =
    'max slew\n_76631_/ZN 0.20 0.20 -0.00 (VIOLATED)\n' +
    'max capacitance\n_48770_/Z 60.73 62.18 -1.45 (VIOLATED)\n_76631_/ZN 59.36 93.44 -34.08 (VIOLATED)\n';
  data[priorRoot + 'electrical.rpt'] = electrical;
  data[priorRoot + 'status.json'] = JSON.stringify({
    ...report,
    attempt: prior,
    status: 'violations',
    repairLoads: true,
    electricalClean: false,
    files: { ...report.files, 'electrical.rpt': sha(electrical) },
  });
  for (const [path, text] of Object.entries(data)) {
    if (path.startsWith(root) && !data[priorRoot + path.slice(root.length)])
      data[priorRoot + path.slice(root.length)] = text;
  }
  data['layout/latest'] = prior;
  await fireEvent.click(screen.getByText(m.riscv_openLayout()));
  await fireEvent.click(await screen.findByText(m.riscv_repairLoads()));
  await waitFor(() =>
    expect(route).toHaveBeenCalledWith(id, expect.stringMatching(/^[0-9a-f]{32}$/), {
      from: prior,
    }),
  );
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

  data['layout/latest'] = attempt;
  const feedback = {
    attempt: prior,
    sourceSha256: sha(data[priorRoot + 'status.json']),
    changes: ['_48770_/Z CLKBUF_X1 CLKBUF_X2', '_76631_/ZN NAND2_X1 NAND2_X2'],
  };
  const recordChanges = (changes: string[], source = feedback) => {
    data[root + 'route.log'] =
      changes.map((edit) => 'TinyChip change ' + edit + '\n').join('') + original;
    report.files['route.log'] = sha(data[root + 'route.log']);
    change({ repairLoads: true, feedback: { ...source, changes } });
  };
  recordChanges([feedback.changes[0], '_76631_/ZN NAND2_X1 NOR2_X2']);
  await expect(readLayout(read, run)).rejects.toThrow();
  recordChanges(feedback.changes);
  const repaired = await readLayout(read, run);
  expect(repaired.repairs).toEqual([{ attempt: prior, changes: feedback.changes, electrical }]);
  expect(tasks(run, repaired)).toContain(priorRoot + 'electrical.rpt');
  await fireEvent.click(screen.getByText(m.riscv_openLayout()));
  expect(await screen.findByText(/--repair-from/)).toBeTruthy();
  expect(screen.getByText('_76631_/ZN')).toBeTruthy();
  expect(screen.queryByText(m.riscv_repairLoads())).toBeNull();
  data[priorRoot + 'electrical.rpt'] = '';
  await expect(readLayout(read, run)).rejects.toThrow();
  data[priorRoot + 'electrical.rpt'] = electrical;
  change({ repairLoads: true, feedback: { ...feedback, sourceSha256: sha('different') } });
  await expect(readLayout(read, run)).rejects.toThrow();
  change({
    repairLoads: true,
    feedback: { ...feedback, changes: ['_48770_/Z CLKBUF_X1 CLKBUF_X3', feedback.changes[1]] },
  });
  await expect(readLayout(read, run)).rejects.toThrow();

  const intermediate = 'e'.repeat(32);
  const intermediateRoot = 'layout/' + intermediate + '/';
  const overload =
    'max capacitance\n_77116_/Z 60.73 78.95 -18.22 (VIOLATED)\n_84835_/Z 60.65 71.16 -10.51 (VIOLATED)\n';
  for (const [path, text] of Object.entries(data)) {
    if (path.startsWith(root)) data[intermediateRoot + path.slice(root.length)] = text;
  }
  data[intermediateRoot + 'electrical.rpt'] = overload;
  data[intermediateRoot + 'status.json'] = JSON.stringify({
    ...report,
    attempt: intermediate,
    status: 'violations',
    repairLoads: true,
    feedback,
    electricalClean: false,
    files: { ...report.files, 'electrical.rpt': sha(overload) },
  });
  data['layout/latest'] = intermediate;
  await fireEvent.click(screen.getByText(m.riscv_openLayout()));
  await fireEvent.click(await screen.findByText(m.riscv_repairLoads()));
  await waitFor(() =>
    expect(route).toHaveBeenLastCalledWith(id, expect.stringMatching(/^[0-9a-f]{32}$/), {
      from: intermediate,
    }),
  );
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

  data['layout/latest'] = attempt;
  const extra = ['_77116_/Z CLKBUF_X1 CLKBUF_X2', '_84835_/Z BUF_X1 BUF_X2'];
  const next = {
    attempt: intermediate,
    sourceSha256: sha(data[intermediateRoot + 'status.json']),
    changes: [...feedback.changes, ...extra],
  };
  recordChanges(next.changes, next);
  const final = await readLayout(read, run);
  expect(final.repairs).toEqual([
    { attempt: intermediate, changes: extra, electrical: overload },
    ...repaired.repairs,
  ]);
  expect(tasks(run, final)).toContain(intermediateRoot + 'electrical.rpt');
  expect(tasks(run, final)).toContain(priorRoot + 'electrical.rpt');
  await fireEvent.click(screen.getByText(m.riscv_openLayout()));
  expect(await screen.findAllByText(/--repair-from/)).toHaveLength(2);
  expect(screen.queryByText(m.riscv_repairLoads())).toBeNull();
  data[priorRoot + 'electrical.rpt'] = '';
  await expect(readLayout(read, run)).rejects.toThrow('electrical.rpt');
  data[priorRoot + 'electrical.rpt'] = electrical;
  recordChanges(extra, next);
  await expect(readLayout(read, run)).rejects.toThrow('layout/status.json');
  recordChanges([...next.changes, extra[0]], next);
  await expect(readLayout(read, run)).rejects.toThrow('route.log');

  data[root + 'route.log'] = original;
  report.files['route.log'] = sha(original);
  const changed = samples.replace('ffffffffffffffff', '0000000000000fff');
  data[root + 'replay/mapped.txt'] = changed;
  report.replay.gateHashes['mapped.txt'] = sha(changed);
  change({});
  await expect(readLayout(read, run)).rejects.toThrow();
});
