import { z } from 'zod';
import type { Layout, LayoutRepair } from './layout';
import { study } from './replay';
import { parseWaves, signals } from './waves';

export const ops = [
  'ADD',
  'SLL',
  'SLT',
  'SLTU',
  'XOR',
  'SRL',
  'OR',
  'AND',
  'SUB',
  'SRA',
  'ADDI',
  'SLTI',
  'SLTIU',
  'XORI',
  'ORI',
  'ANDI',
];
export const architectures = ['fetch', 'fused', 'inorder', 'ooo'] as const;
export const programs = ['edges', 'chain', 'heldout', 'custom'] as const;
export const flows = ['rtl', 'verify', 'metasim', 'physical', 'all'] as const;
const runId = z.string().regex(/^[a-f0-9]{32}$/);
const schema = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/),
  schedule: z.enum(architectures),
  program: z.enum(programs),
  code: z.string().max(2303),
  isa: z
    .string()
    .regex(/^[a-f0-9]{4}$/)
    .refine((s) => s !== '0000'),
  flow: z.enum(flows),
  defect: z.boolean(),
});
export type Design = z.infer<typeof schema>;
export function command(design: Design, id?: string) {
  if (!schema.safeParse(design).success || (id !== undefined && !runId.safeParse(id).success))
    return '';
  const { name, schedule, program, code, isa, flow, defect } = design;
  if (program === 'custom' ? !/^[a-fA-F0-9]{8}(,[a-fA-F0-9]{8}){0,255}$/.test(code) : !!code)
    return '';
  return (
    'python3 -B scripts/riscv/design.py --name ' +
    name +
    ' --schedule ' +
    schedule +
    ' --program ' +
    program +
    ' --isa ' +
    isa +
    ' --flow ' +
    flow +
    (code ? ' --words ' + code : '') +
    (defect ? ' --defect' : '') +
    (id ? ' --run ' + id : '')
  );
}
export const pathFor = (id: string) => '.dev/designs/' + runId.parse(id) + '/';
const resultSchema = schema.extend({
  run: runId,
  seconds: z.number().nonnegative(),
  error: z.string().max(1200),
  files: z.array(z.string().regex(/^(?:(?:firesim|physical)\/)?[\w-][\w.-]*$/)).max(500),
  stages: z
    .array(z.string().regex(/^[a-z]+$/))
    .min(1)
    .max(20),
});
const hex = z.string().regex(/^0x[a-f0-9]{1,16}$/);
const mismatch = z.object({
  cycle: z.number().int().positive().max(4096),
  order: z.number().int().nonnegative(),
  sail: z.array(hex).length(4),
  chip: z.array(hex).length(4),
});
export function stagesFor(flow: Design['flow']) {
  return [
    'inputs',
    'sail',
    ...(flow === 'rtl' ? [] : ['spike', 'prove', 'diplomacy']),
    'chisel',
    'verilator',
    'smoke',
    'package',
    ...(flow === 'all' || flow === 'physical' ? ['physical'] : []),
    ...(flow === 'all' || flow === 'metasim' ? ['metasim'] : []),
  ];
}
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const mapping = z.object({
  schema: z.literal('intent.riscv.physical.v1'),
  status: z.enum(['estimated', 'failed', 'blocked']),
  signoff: z.literal(false),
  directory: z.string().regex(/^physical\/attempt-[a-zA-Z0-9_-]+$/),
  gateHashes: z.object({ 'samples.txt': fingerprint, 'mapped.txt': fingerprint }).optional(),
  rtlSha256: fingerprint.nullable(),
  netlistSha256: fingerprint.optional(),
  cells: z.number().int().positive().optional(),
  cellArea: z.number().positive().optional(),
  corner: z.string(),
  periodNs: z.number().positive(),
  stages: z
    .array(
      z.object({
        name: z.string(),
        reason: z.string(),
        report: z.string().optional(),
        status: z.enum(['passed', 'failed', 'blocked']),
      }),
    )
    .max(30),
});
const packet = z.object({
  top: z.literal('TinyChip'),
  harts: z.literal(1),
  ramBytes: z.literal(1024),
  entry: z.literal('0x80000000'),
  sail: fingerprint,
  smokeTicks: z.number().int().positive(),
  schema: z.literal('intent.riscv.design.v1'),
  run: runId,
  retired: z.number().int().positive().max(256),
  cycles: z.number().int().positive().max(4096),
  files: z.record(z.string(), fingerprint),
  frozenRtl: z.boolean(),
  firesim: z.object({
    status: z.literal('prepared'),
    design: z.literal('TinyHarness'),
    platformConfig: z.literal('F2Config'),
    targetConfig: z.literal('NoConfig'),
    revision: z.literal('e1bdea8bb042b900995436ecc3d7c44100eb9da0'),
  }),
});
export type Read = (file: string) => Promise<string>;
export async function fingerprintOf(data: ArrayBuffer) {
  const bytes = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Reload the reports for this exact Hammer attempt before crediting its area or gate replay.
// Like physical.py, ignore unspecified payloads only when both traces are idle.
async function readGates(
  read: Read,
  base: string,
  files: string[],
  physical: z.infer<typeof mapping>,
  samples: string,
  rtl: NonNullable<ReturnType<typeof parseWaves>>,
) {
  const report = (name: string, suffix: string) => {
    const path = physical.directory + '-' + suffix;
    const stage = physical.stages.find((s) => s.name === name);
    if (!files.includes(path) || stage?.status !== 'passed' || stage.report !== path)
      throw Error('physical/status.json');
    return read(base + path);
  };
  const [mapped, stats] = await Promise.all([
    report('gates', 'mapped.txt'),
    report('synthesis', 'stats.json'),
  ]);
  const top = JSON.parse(stats)?.modules?.['\\TinyChip'];
  if (top?.num_cells !== physical.cells || top?.area !== physical.cellArea)
    throw Error('physical/status.json');
  const gates = parseWaves(mapped);
  const hashes = physical.gateHashes;
  if (
    !hashes ||
    (await fingerprintOf(new TextEncoder().encode(samples).buffer)) !== hashes['samples.txt'] ||
    (await fingerprintOf(new TextEncoder().encode(mapped).buffer)) !== hashes['mapped.txt'] ||
    !gates ||
    gates.length !== rtl.length ||
    rtl.some((row, i) => {
      const gate = gates[i];
      if (!row.retire && !row.fault && !gate.retire && !gate.fault) return false;
      return signals.some((pin) => row[pin] !== gate[pin]);
    })
  )
    throw Error('mapped.txt');
  return mapped;
}

// Same little-endian QIBQ layout as measure.trace_id. Preserve 64-bit data.
async function traceDigest(rows: NonNullable<ReturnType<typeof parseWaves>>) {
  const buffer = new ArrayBuffer(rows.length * 21);
  const view = new DataView(buffer);
  rows.forEach((row, i) => {
    const offset = i * 21;
    view.setBigUint64(offset, BigInt('0x' + row.pc), true);
    view.setUint32(offset + 8, parseInt(row.insn, 16), true);
    view.setUint8(offset + 12, row.rd);
    view.setBigUint64(offset + 13, BigInt('0x' + row.data), true);
  });
  return fingerprintOf(buffer);
}
export async function readRun(read: Read, id: string, expected?: Design) {
  const base = pathFor(id);
  const r = resultSchema.parse(JSON.parse(await read(base + 'result.json')));
  const stages = [...stagesFor(r.flow), 'prepared'];
  if (
    r.stages.some((name, i) => stages[i] !== name) ||
    !!r.error === (r.stages.at(-1) === 'prepared')
  )
    throw Error('stages.log');
  const mismatchPath = 'mismatch.json';
  if (r.run !== id || !command(r) || (expected && command(expected) !== command(r)))
    throw Error('design.json');
  const diff = r.files.includes(mismatchPath)
    ? mismatch.parse(JSON.parse(await read(base + mismatchPath)))
    : undefined;
  const samples = r.files.includes('samples.txt') ? await read(base + 'samples.txt') : '';
  const vcd =
    samples && ['inorder', 'ooo'].includes(r.schedule) && r.files.includes('waves.vcd')
      ? await read(base + 'waves.vcd')
      : undefined;
  const rows = parseWaves(samples, vcd);
  if (!rows || (diff && (!r.error || !rows[diff.cycle - 1]))) throw Error('samples.txt');
  const manifest = 'firesim/manifest.json';
  const raw = r.files.includes(manifest) ? await read(base + manifest) : undefined;
  const evidence = raw ? JSON.parse(raw) : undefined;
  const bundle = evidence ? packet.parse(evidence) : undefined;
  const physical = r.files.includes('physical/status.json')
    ? mapping.parse(JSON.parse(await read(base + 'physical/status.json')))
    : undefined;
  if (
    physical &&
    (!bundle ||
      !r.stages.includes('physical') ||
      (physical.rtlSha256 && physical.rtlSha256 !== bundle.files['TinyChip.sv']))
  )
    throw Error('physical/status.json');
  if (
    !r.error &&
    stages.includes('physical') &&
    (physical?.status !== 'estimated' ||
      !physical.cells ||
      !physical.cellArea ||
      !physical.rtlSha256 ||
      !physical.stages.some((s) => s.name === 'hammer' && s.status === 'passed'))
  )
    throw Error('physical/status.json');
  const mapped =
    physical?.status === 'estimated' && !r.error
      ? await readGates(read, base, r.files, physical, samples, rows)
      : undefined;
  if (bundle) {
    const words = r.program === 'custom' ? r.code.split(',') : undefined;
    const expectedCount =
      words?.length ?? { edges: 22, chain: 64, heldout: 256, custom: 0 }[r.program];
    const retired = rows.filter((row) => row.retire);
    const stop = rows.at(-1);
    if (
      !stop?.fault ||
      stop.retire ||
      parseInt(stop.insn, 16) !== 0 ||
      parseInt(stop.pc, 16) !== 0x80000000 + 4 * expectedCount ||
      rows.slice(0, -1).some((row) => row.fault) ||
      retired.length !== expectedCount ||
      bundle.retired !== expectedCount ||
      bundle.smokeTicks !== 256 + rows.length ||
      !rows[bundle.cycles - 1]?.retire ||
      rows.slice(bundle.cycles).some((row) => row.retire) ||
      retired.some(
        (row, i) =>
          parseInt(row.pc, 16) !== 0x80000000 + 4 * i ||
          (words && row.insn !== words[i].toLowerCase()),
      ) ||
      !r.files.includes('waves.vcd') ||
      (await traceDigest(retired)) !== bundle.sail
    )
      throw Error('samples.txt');
    if (
      r.flow !== 'rtl' &&
      !['Proof.lean', 'spike.json', 'lean.json', 'diplomacy.json'].every(
        (f) => r.files.includes(f) && bundle.files[f],
      )
    )
      throw Error('lean.json');
    const checks = [
      'design.json',
      'program.sail',
      'TinyChip.sv',
      ...(r.flow === 'rtl' ? [] : ['spike.json', 'lean.json', 'Proof.lean', 'diplomacy.json']),
    ];
    await Promise.all(
      checks.map(async (file) => {
        const bytes = new TextEncoder().encode(await read(base + file));
        if ((await fingerprintOf(bytes.buffer)) !== bundle.files[file]) throw Error(file);
      }),
    );
    if (!r.error && stages.includes('metasim')) {
      const log = await read(base + 'metasim.log');
      const match = log.match(/^Bundle verified ([a-f0-9]{64})$/m);
      if (
        !match ||
        (await fingerprintOf(new TextEncoder().encode(raw).buffer)) !== match[1] ||
        !log.split('\n').includes('FireSim run-verilator passed for ' + match[1])
      )
        throw Error('metasim.log');
    }
    const rtl = bundle.files['TinyChip.sv'];
    if (
      diff ||
      bundle.run !== id ||
      !rtl ||
      !bundle.files['program.elf'] ||
      r.defect ||
      command(schema.parse({ ...evidence, code: r.code })) !== command(r) ||
      (bundle.frozenRtl &&
        (r.schedule === 'ooo' || r.schedule === 'inorder' || rtl !== study.rtl[r.schedule]))
    )
      throw Error(manifest);
  }
  if (!r.error && (!bundle || r.stages.at(-1) !== 'prepared')) throw Error('result.json');
  return { ...r, diff, samples, vcd, bundle, physical, mapped, base };
}
export type Result = Awaited<ReturnType<typeof readRun>>;
export interface Runner {
  start: (design: Design, id: string) => Promise<string>;
  layout?: (result: Result, attempt?: string) => Promise<Layout>;
  route?: (id: string, attempt: string, repair?: LayoutRepair) => Promise<string>;
  status: (
    script: string,
  ) => Promise<{ status: string; runId?: string; exitCode?: number | null; error?: string } | null>;
  log: (script: string) => Promise<string>;
  stop: (script: string) => void;
  read: Read;
  restore: (id?: string, expected?: Design) => Promise<Result>;
}
export function tasks(r: Result, layout?: Layout) {
  if (layout && (layout.run !== r.run || layout.rtlSha256 !== r.physical?.rtlSha256))
    throw Error('layout/status.json');
  const layoutReview = layout
    ? ' Inspect layout/' +
      layout.attempt +
      '/ for the routed replay, setup, hold, routing and KLayout reports. Confirm GDS SHA-256 ' +
      layout.gds.gdsSha256 +
      '. Check ' +
      [
        `router (${layout.violations})`,
        `KLayout (${layout.gds.drc.violations})`,
        ...layout.findings.map(({ name, count }) => `${name} (${count})`),
      ].join(', ') +
      ' against the raw reports. This is research evidence only.' +
      layout.repairs
        .map(
          (step) =>
            ' Compare the changes with layout/' +
            step.attempt +
            '/electrical.rpt and the new routed netlist. ' +
            step.changes.join(', ') +
            '.',
        )
        .join('')
    : '';
  const work = [
    [
      'Chisel and Diplomacy',
      'Review Design.scala, TinyChip.fir and diplomacy.json. Separate negotiated capabilities from actual wires.',
    ],
    [
      'ISA and Lean',
      'Check ISA.adoc against program.sail, spike.json and Proof.lean. State exactly which properties were proved.',
    ],
    [
      'Verilator',
      'Compare samples.txt and waves.vcd against the oracle. Identify the first divergent cycle or confirm complete retirement and stop.',
    ],
    [
      'FireSim and Hammer',
      'Check the target manifest, metasimulation and physical/status.json.' +
        layoutReview +
        ' List missing evidence for signoff.',
    ],
  ];
  return work
    .map(
      ([role, goal]) =>
        '@@@task\n# ' +
        role +
        ' · ' +
        r.name +
        '\nReview ' +
        r.base +
        ' for run ' +
        r.run +
        '. ' +
        goal +
        ' Report missing artifacts. Read only. No allocation, publication or promotion.\n@@@',
    )
    .join('\n\n');
}
