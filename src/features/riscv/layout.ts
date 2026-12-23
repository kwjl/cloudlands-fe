import { z } from 'zod';
import { fingerprintOf, pathFor, type Read, type Result } from './factory';
import { parseWaves, signals } from './waves';

const identifier = z.string().regex(/^[0-9a-f]{32}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const driverChange = z
  .string()
  .regex(/^[A-Za-z0-9_]+\/(?:[ZQ] [A-Z0-9_]+ \+?[A-Z0-9_]+|ZN NAND2_X1 NAND2_X2)$/);

export type LayoutRepair = boolean | { from: string };

export function layoutCommand(run: string, attempt: string, repair: LayoutRepair = false) {
  const flags =
    typeof repair === 'object'
      ? ' --repair-from ' + identifier.parse(repair.from)
      : repair
        ? ' --repair-loads'
        : '';
  return (
    'python3 -B scripts/riscv/route.py ' +
    pathFor(run) +
    ' --attempt ' +
    identifier.parse(attempt) +
    flags
  );
}

const receipt = z.object({
  schema: z.literal('intent.riscv.layout.v1'),
  signoff: z.literal(false),
  top: z.literal('TinyChip'),
  attempt: identifier,
  run: identifier,
  schedule: z.string(),
  rtlSha256: digest,
  netlistSha256: digest,
  hammerSha256: digest,
  manifestSha256: digest,
  status: z.enum(['complete', 'violations']),
  periodNs: z.literal(10),
  corner: z.literal('Nangate45 TT 1.1 V 25 C'),
  setupNs: z.number().finite(),
  holdNs: z.number().finite(),
  setupTns: z.number().finite().nonpositive(),
  holdTns: z.number().finite().nonpositive(),
  violations: z.number().int().nonnegative(),
  constraintsClean: z.boolean(),
  electricalClean: z.boolean(),
  repairLoads: z.boolean().default(false),
  feedback: z
    .object({
      attempt: identifier,
      sourceSha256: digest,
      changes: z.array(driverChange).min(1),
    })
    .optional(),
  stages: z.array(z.string()),
  files: z.record(z.string(), digest),
  replay: z.object({ netlistSha256: digest, gateHashes: z.record(z.string(), digest) }),
  density: z.array(z.number().int().nonnegative()).length(1024),
});
const stream = z.object({
  schema: z.literal('intent.riscv.streamout.v1'),
  signoff: z.literal(false),
  top: z.literal('TinyChip'),
  status: z.literal('passed'),
  cells: z.number().int().positive(),
  defSha256: digest,
  gdsSha256: digest,
  drc: z.object({
    status: z.enum(['passed', 'failed']),
    violations: z.number().int().nonnegative(),
    rules: z.record(z.string(), z.number().int().positive()),
    reportSha256: digest,
  }),
});

// Preserve OpenSTA's report headings. Negative slack can print as -0.00,
// so count its explicit verdict instead of comparing rounded numbers.
export function electricalFindings(report: string) {
  const counts = new Map<string, number>();
  let heading = '';
  for (const row of report.split('\n')) {
    const line = row.trim();
    if (/^max (slew|capacitance|fanout)$/.test(line)) heading = line;
    if (line.endsWith('(VIOLATED)')) {
      if (!heading) return [];
      counts.set(heading, (counts.get(heading) ?? 0) + 1);
    }
  }
  return Array.from(counts, ([name, count]) => ({ name, count }));
}

const hash = (s: string) => fingerprintOf(new TextEncoder().encode(s).buffer);

async function repairHistory(read: Read, root: string, data: z.infer<typeof receipt>, log: string) {
  const changes = [...log.matchAll(/^TinyChip change (.+)$/gm)].map((row) => row[1]);
  if (
    changes.join('\n') !== (data.feedback?.changes ?? []).join('\n') ||
    new Set(changes).size !== changes.length
  )
    throw Error('route.log');

  const repairs: { attempt: string; changes: string[]; electrical: string }[] = [];
  const seen = new Set([data.attempt]);
  let feedback = data.feedback;
  while (feedback) {
    const { attempt, sourceSha256, changes } = feedback;
    if (!data.repairLoads || seen.has(attempt)) throw Error('layout/status.json');
    seen.add(attempt);
    const source = root + attempt + '/';
    const raw = await read(source + 'status.json');
    const prior = receipt.parse(JSON.parse(raw));
    if (
      (await hash(raw)) !== sourceSha256 ||
      prior.attempt !== attempt ||
      prior.run !== data.run ||
      prior.schedule !== data.schedule ||
      prior.netlistSha256 !== data.netlistSha256 ||
      prior.rtlSha256 !== data.rtlSha256 ||
      prior.hammerSha256 !== data.hammerSha256 ||
      prior.manifestSha256 !== data.manifestSha256 ||
      prior.status !== 'violations' ||
      prior.electricalClean ||
      !prior.repairLoads
    )
      throw Error('layout/status.json');

    // Only the newly appended edits should correspond to this report's failing pins.
    const prefix = prior.feedback?.changes ?? [];
    if (!prefix.every((edit, i) => changes[i] === edit)) throw Error('layout/status.json');
    const added = changes.slice(prefix.length);
    const electrical = await read(source + 'electrical.rpt');
    const pins = new Set(
      electrical
        .split('\n')
        .filter((line) => line.trim().endsWith('(VIOLATED)'))
        .map((line) => line.trim().split(/\s+/)[0]),
    );
    if (
      (await hash(electrical)) !== prior.files['electrical.rpt'] ||
      !pins.size ||
      added.length !== pins.size ||
      !added.every((change) => pins.delete(change.split(' ')[0]))
    )
      throw Error('electrical.rpt');
    repairs.push({ attempt, changes: added, electrical });
    feedback = prior.feedback;
  }
  return repairs;
}

export async function readLayout(read: Read, r: Result, attempt?: string) {
  const root = pathFor(r.run) + 'layout/';
  const id = identifier.parse(attempt ?? (await read(root + 'latest')).trim());
  const base = root + id + '/';
  const data = receipt.parse(JSON.parse(await read(base + 'status.json')));
  const load = async (file: string, expected = data.files[file]) => {
    const text = await read(base + file);
    if ((await hash(text)) !== expected) throw Error(file);
    return text;
  };
  if (
    !r.mapped ||
    r.error ||
    data.run !== r.run ||
    data.attempt !== id ||
    data.schedule !== r.schedule ||
    data.rtlSha256 !== r.physical?.rtlSha256 ||
    data.netlistSha256 !== r.physical.netlistSha256 ||
    data.replay.netlistSha256 !== data.files['routed.v'] ||
    data.replay.gateHashes['samples.txt'] !== r.physical.gateHashes?.['samples.txt'] ||
    data.stages.join(' ') !==
      'floorplan placement clock global routing extraction timing complete' ||
    data.hammerSha256 !== (await hash(await read(r.base + 'physical/status.json'))) ||
    data.manifestSha256 !== (await hash(await read(r.base + 'firesim/manifest.json')))
  )
    throw Error('layout/status.json');
  const [out, mapped, setup, hold, log, constraints, electrical] = await Promise.all([
    load('streamout.json'),
    load('replay/mapped.txt', data.replay.gateHashes['mapped.txt']),
    load('setup.rpt'),
    load('hold.rpt'),
    load('route.log'),
    load('constraints.rpt'),
    load('electrical.rpt'),
  ]);
  const timing = log.split('TinyChip stage timing\n');
  const repairs = await repairHistory(read, root, data, log);
  function metric(text: string, prefix: string) {
    const lines = text.split('\n').filter((line) => line.startsWith(prefix + ' '));
    const value = lines[0]?.slice(prefix.length).trim();
    if (lines.length !== 1 || !value || !Number.isFinite(Number(value))) throw Error('route.log');
    return Number(value);
  }
  if (
    timing.length !== 2 ||
    !timing[1].includes('TinyChip stage complete\n') ||
    metric(log, 'TinyChip violations') !== data.violations ||
    metric(timing[1], 'worst slack max') !== data.setupNs ||
    metric(timing[1], 'worst slack min') !== data.holdNs ||
    metric(timing[1], 'tns max') !== data.setupTns ||
    metric(timing[1], 'tns min') !== data.holdTns ||
    !setup.includes('slack (') ||
    !hold.includes('slack (') ||
    data.constraintsClean !== !constraints.trim() ||
    data.electricalClean !== !electrical.trim()
  )
    throw Error('route.log');
  const gds = stream.parse(JSON.parse(out));
  const rtl = parseWaves(r.samples);
  const gates = parseWaves(mapped);
  const clean =
    data.violations === 0 &&
    data.constraintsClean &&
    data.electricalClean &&
    Math.min(data.setupNs, data.holdNs, data.setupTns, data.holdTns) >= 0 &&
    gds.drc.status === 'passed';
  if (
    !rtl ||
    !gates ||
    rtl.length !== gates.length ||
    rtl.some((row, i) => {
      const gate = gates[i];
      return (
        (row.retire || row.fault || gate.retire || gate.fault) &&
        signals.some((pin) => row[pin] !== gate[pin])
      );
    }) ||
    gds.defSha256 !== data.files['routed.def'] ||
    gds.gdsSha256 !== data.files['TinyChip.gds'] ||
    !data.density.some(Boolean) ||
    data.density.reduce((sum, n) => sum + n, 0) > gds.cells ||
    Object.values(gds.drc.rules).reduce((sum, n) => sum + n, 0) !== gds.drc.violations ||
    (gds.drc.status === 'passed') !== (gds.drc.violations === 0) ||
    (data.status === 'complete') !== clean
  )
    throw Error('layout/streamout.json');
  return {
    ...data,
    gds,
    base,
    setup,
    hold,
    constraints,
    electrical,
    repairs,
    findings: electricalFindings(electrical),
    mapped,
  };
}
export type Layout = Awaited<ReturnType<typeof readLayout>>;
