import { z } from 'zod';
import { sameReplay } from './replay';

export const maxBytes = 2_097_152;
const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\x00-\x1f]+$/);
const name = z.string().regex(/^[a-zA-Z_][\w.-]{0,95}$/);
const hex = z
  .string()
  .regex(/^0x[0-9a-fA-F]{1,16}$/, { abort: true })
  .transform((x) => '0x' + BigInt(x).toString(16));
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();
const path = z
  .string()
  .max(220)
  .regex(/^(?:[\w.-]+\/)*[\w.-]+$/)
  .refine((s) => !s.split('/').some((p) => p === '.' || p === '..'));
const source = z.strictObject({
  stage: z.enum(['Chisel', 'FIRRTL', 'CIRCT', 'RTL', 'Firmware', 'Lean']),
  file: path,
  line: count.positive(),
  text: z.string().max(4096),
  signal: label,
});
const event = z.strictObject({
  hart: count,
  order: count,
  pc: hex,
  insn: hex,
  privilege: z.enum(['M', 'S', 'U']),
  write: z.strictObject({ rd: count.max(31), value: hex }).optional(),
  trap: hex.optional(),
  memory: z.strictObject({ op: z.enum(['r', 'w']), address: hex, value: hex }).optional(),
  cycle: count.optional(),
  mapping: name.optional(),
});
const trace = z.strictObject({
  tool: label,
  elf: sha,
  build: sha,
  inputs: sha,
  complete: z.boolean(),
  events: z.array(event).max(8192),
});
const device = z.strictObject({ name, base: hex, size: hex, bus: name });
const variant = z.strictObject({
  config: name,
  cores: count.min(1).max(64),
  build: sha,
  run: name,
  seed: count,
  tools: label,
  devices: z.array(device).max(64),
  movable: name,
  firmware: z.strictObject({
    elf: sha,
    isa: name,
    abi: name,
    entry: hex,
    program: path,
    inputs: sha,
  }),
  maps: z
    .array(z.strictObject({ id: name, instance: label, locations: z.array(source).max(32) }))
    .max(256),
  spike: trace.optional(),
  verilator: trace.optional(),
  firesim: z
    .strictObject({
      build: sha,
      board: label,
      image: label,
      driver: label,
      expectedDriver: label,
      milestone: label,
      report: path,
    })
    .optional(),
  hammer: z
    .strictObject({
      build: sha,
      stage: label,
      corner: label,
      setupNs: z.number(),
      holdNs: z.number(),
      report: path,
    })
    .optional(),
  lean: z
    .strictObject({
      build: sha,
      theorem: label,
      assumptions: z.array(label).max(32),
      audit: path,
      correspondence: path.optional(),
    })
    .optional(),
});
export type Variant = z.infer<typeof variant>;
export type EventRow = z.infer<typeof event>;
export type Device = z.infer<typeof device>;
export const limit = 1n << 64n;
export const end = (d: Device) => BigInt(d.base) + BigInt(d.size);
export const address = (n: bigint) => '0x' + n.toString(16);
const unique = (keys: string[]) => new Set(keys).size === keys.length;
export const runSchema = z
  .strictObject({
    schema: z.literal('intent.riscv.v1'),
    synthetic: z.boolean().default(false),
    revision: label,
    variants: z.array(variant).min(1).max(12),
  })
  .superRefine(({ variants }, ctx) => {
    const invalid = (path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message: 'inconsistent', path });
    if (!unique(variants.map((v) => v.run))) invalid(['variants', 'run']);
    variants.forEach((v, i) => {
      const at = (...keys: (string | number)[]) => invalid(['variants', i, ...keys]);
      if (!unique(v.devices.map((d) => d.name)) || !v.devices.some((d) => d.name === v.movable))
        at('movable');
      if (!unique(v.maps.map((d) => d.id))) at('maps');
      v.devices.forEach((d, j) => {
        if (!BigInt(d.size) || end(d) > limit) at('devices', j, 'size');
      });
      for (const tool of ['spike', 'verilator'] as const) {
        const events = v[tool]?.events ?? [];
        if (!unique(events.map((e) => e.hart + '/' + e.order))) at(tool, 'order');
        events.forEach((e, j) => {
          if (e.hart >= v.cores || BigInt(e.insn) > 0xffffffffn) at(tool, 'events', j);
        });
      }
    });
  });
export type Run = z.infer<typeof runSchema>;

// Import only passive fields from the workflow. Commands and host paths never enter state.
const receipt = z.discriminatedUnion('schema', [
  z.object({
    schema: z.literal('agentic_chipyard.tool_response.v1'),
    tool: label,
    status: z.enum(['ok', 'failed', 'blocked', 'dry_run']),
    run_id: label.nullish(),
    artifacts: z.array(z.string()).max(10000),
  }),
  z.object({
    schema: z.literal('agentic_chipyard.workflow_run.v1'),
    run_id: label,
    current_state: label,
    artifacts: z.array(z.string()).max(10000),
  }),
]);
export type Receipt = { run: string; tool: string; status: string; artifacts: string[] };
export function parseImport(
  raw: string,
): { cycles: true } | { run: Run } | { receipt: Receipt } | { error: string } {
  if (new TextEncoder().encode(raw).length > maxBytes) return { error: '2 MiB' };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { error: 'JSON' };
  }
  if (
    typeof data === 'object' &&
    data &&
    'schema' in data &&
    data.schema === 'intent.riscv.cycles.v1'
  ) {
    return sameReplay(data) ? { cycles: true } : { error: 'replay' };
  }
  const r = receipt.safeParse(data);
  if (r.success) {
    const v = r.data;
    return {
      receipt: {
        run: v.run_id ?? '—',
        tool: 'tool' in v ? v.tool : 'Workflow',
        status: 'status' in v ? v.status : v.current_state,
        artifacts: v.artifacts.map((a) => a.split(/[\\/]/).pop()?.slice(0, 120) ?? ''),
      },
    };
  }
  const pack = runSchema.safeParse(data);
  return pack.success
    ? { run: pack.data }
    : { error: pack.error.issues[0]?.path.join('.') || 'intent.riscv.v1' };
}

export function conflicts(devices: Device[]) {
  return devices.flatMap((a, i) =>
    devices
      .slice(i + 1)
      .filter((b) => BigInt(a.base) < end(b) && BigInt(b.base) < end(a))
      .map((b) => [a, b] as const),
  );
}

function mismatch(a?: EventRow, b?: EventRow) {
  if (!a || !b) return 'event';
  return (['pc', 'insn', 'privilege', 'trap', 'write', 'memory'] as const).find(
    (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
  );
}

export function compare(v: Variant) {
  const { spike, verilator, firmware } = v;
  const incompatible = [spike, verilator].some(
    (t) => t && (t.build !== v.build || t.elf !== firmware.elf || t.inputs !== firmware.inputs),
  );
  if (incompatible) return { status: 'incompatible', rows: [] } as const;
  const byKey = (t?: typeof spike) => new Map(t?.events.map((e) => [e.hart + '/' + e.order, e]));
  const left = byKey(spike),
    right = byKey(verilator);
  const rows = [...new Set([...left.keys(), ...right.keys()])]
    .map((key) => {
      const a = left.get(key),
        b = right.get(key);
      const event = a ?? b;
      if (!event) throw new Error('Missing trace event');
      const { hart, order } = event;
      return { hart, order, a, b, diff: mismatch(a, b) };
    })
    .sort((a, b) => a.hart - b.hart || a.order - b.order);
  const incomplete =
    !spike?.complete ||
    !verilator?.complete ||
    new Set(rows.map((r) => r.hart)).size !== v.cores ||
    rows.some((r, i) => r.order !== (rows[i - 1]?.hart === r.hart ? rows[i - 1].order + 1 : 0));
  const different = rows.some((r) => r.diff && r.a && r.b);
  const status = !rows.length
    ? 'empty'
    : different
      ? 'failed'
      : incomplete
        ? 'partial'
        : rows.some((r) => r.diff)
          ? 'failed'
          : 'matched';
  return { status, rows } as const;
}

export function draftConfig(cores: number) {
  if (!Number.isInteger(cores) || cores < 1 || cores > 64) return '';
  return `package chipyard

class WorkbenchRocket${cores}Config extends org.chipsalliance.cde.config.Config(
  new freechips.rocketchip.rocket.WithNHugeCores(${cores}) ++
  new chipyard.config.AbstractConfig)`;
}
