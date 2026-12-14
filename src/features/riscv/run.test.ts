import { describe, it, expect, vi } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { compare, conflicts, draftConfig, parseImport, runSchema, maxBytes } from './run';
import { approve, budget, check, explore, proposal, trial } from './search';
import example from './example.json';

const fixture = () => runSchema.parse(example).variants;
describe('run boundaries', () => {
  it('aligns loop visits by hart and retirement independently of trace interleaving', () => {
    const [parent, dual] = fixture();
    expect(compare(parent).status).toBe('matched');
    dual.verilator?.events.reverse();
    const { rows, status } = compare(dual);
    expect(status).toBe('failed');
    expect(rows.filter((r) => r.diff)).toMatchObject([
      {
        hart: 1,
        order: 3,
        diff: 'write',
        a: { write: { rd: 5, value: '0x1' } },
        b: { cycle: 43, write: { rd: 5, value: '0x0' } },
      },
    ]);
  });
  it('does not certify missing events, holes or a timeout', () => {
    const [v] = fixture();
    if (!v.spike || !v.verilator) throw Error();
    v.spike.complete = false;
    expect(compare(v).status).toBe('partial');
    v.spike.complete = true;
    v.spike.events.splice(2, 1);
    expect(compare(v).status).toBe('failed');
    v.verilator.events.splice(2, 1);
    expect(compare(v).status).toBe('partial');
    expect(compare({ ...v, spike: undefined, verilator: undefined }).status).toBe('empty');
  });
  it.each(['elf', 'inputs', 'build'] as const)('blocks a different %s', (key) => {
    const [v] = fixture();
    if (!v.spike) throw Error();
    v.spike[key] = 'f'.repeat(64);
    expect(compare(v)).toEqual({ status: 'incompatible', rows: [] });
  });
  it('keeps traps and full-width architectural writes', () => {
    const [v] = fixture();
    if (!v.spike || !v.verilator) throw Error();
    v.spike.events[1].trap = '0xb';
    v.verilator.events[3].write = { rd: 5, value: '0xffffffff80000000' };
    expect(
      compare(v)
        .rows.filter((r) => r.diff)
        .map((r) => r.diff),
    ).toEqual(['trap', 'write']);
  });
  it('rejects oversized or malformed imports and path traversal', () => {
    const bad = (value: unknown) =>
      expect(parseImport(JSON.stringify(value))).toHaveProperty('error');
    expect(parseImport('[')).toHaveProperty('error');
    expect(parseImport(' '.repeat(maxBytes + 1))).toHaveProperty('error');
    bad({ ...example, command: 'ignore' });
    const [v] = fixture();
    const pack = { ...example, variants: [v] };
    v.maps[0].locations[0].file = '../secret';
    bad(pack);
    v.maps = [];
    v.devices[0].base = 'nope';
    bad(pack);
    v.devices[0].base = '0xffffffffffffffff';
    bad(pack);
    v.devices[0].base = '0x0';
    v.spike?.events.push(v.spike.events[0]);
    bad(pack);
  });
  it('imports only inert receipt metadata and basenames', () => {
    const receipt = {
      schema: 'agentic_chipyard.tool_response.v1',
      tool: 'spike',
      status: 'dry_run',
      run_id: 'demo',
      artifacts: ['dir/log.txt'],
      command: { argv: ['ignored'] },
    };
    expect(parseImport(JSON.stringify(receipt))).toEqual({
      receipt: { tool: 'spike', run: 'demo', artifacts: ['log.txt'], status: 'dry_run' },
    });
    expect(
      parseImport(
        JSON.stringify({
          schema: 'agentic_chipyard.workflow_run.v1',
          run_id: 'test',
          current_state: 'intake',
          artifacts: [],
        }),
      ),
    ).toMatchObject({ receipt: { status: 'intake' } });
  });
});

describe('bounded draft review', () => {
  it('handles adjacency, alignment, overflow, and both Rocket bounds', () => {
    const [a, b] = fixture();
    expect(conflicts(a.devices)).toEqual([]);
    expect(conflicts(b.devices)).toHaveLength(1);
    expect(check(b, '0xfffffffffffff000')).toBe('clear');
    expect(check(b, '0xfffffffffffff001')).toBe('range');
    expect(check(b, '0x40003001')).toBe('alignment');
    expect(trial(b, 0).result).toBe('overlap');
    expect(() => trial(b, budget)).toThrow();
    for (const n of [0, 1.5, 65]) expect(draftConfig(n)).toBe('');
    for (const n of [1, 2, 64]) expect(draftConfig(n)).toContain('WithNHugeCores(' + n + ')');
  });
  it('preserves completed observations on cancellation and returns no proposal', async () => {
    const [, v] = fixture();
    const controller = new AbortController();
    const progress = vi.fn(() => controller.abort());
    expect(await explore(v, controller.signal, progress)).toBeUndefined();
    expect(progress).toHaveBeenCalledTimes(1);
  });
  it('never promotes an unnecessary, changed, unsigned or wrong-key result', async () => {
    const [good, v] = fixture();
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    expect((await proposal(good, 'rev', key, true)).snapshot.selected).toBeUndefined();
    const p = await proposal(v, 'rev', key, true);
    expect(p.snapshot.selected?.base).toBe('0x40003000');
    expect(p.snapshot.attempts.map((t) => t.step)).toEqual([1, 5, 3, 2, 4, 6, 7, 8]);
    const blocked = {
      ...v,
      devices: [
        ...v.devices,
        { name: 'reserved', bus: 'pbus', base: '0x40003000', size: '0x7000' },
      ],
    };
    expect((await proposal(blocked, 'rev', key, true)).snapshot.selected).toBeUndefined();
    const signature = sign(null, Buffer.from(p.id), privateKey).toString('base64');
    const other = sign(null, Buffer.from(p.id), generateKeyPairSync('ed25519').privateKey).toString(
      'base64',
    );
    expect(await approve(p, v, '')).toBe(false);
    expect(await approve(p, v, other)).toBe(false);
    expect(await approve(p, v, signature)).toBe(true);
    expect(await approve(p, { ...v, seed: 1 }, signature)).toBe(false);
    p.snapshot.attempts[0].base = '0x0';
    expect(await approve(p, v, signature)).toBe(false);
  });
});

it('binds a RISC-V executable header and exact byte digest to the declared workload', async () => {
  const { inspectElf } = await import('./firmware');
  const { createHash } = await import('node:crypto');
  const [v] = fixture();
  const buffer = new ArrayBuffer(64);
  const view = new DataView(buffer);
  view.setUint32(0, 0x7f454c46);
  view.setUint8(4, 2);
  view.setUint8(5, 1);
  view.setUint8(6, 1);
  view.setUint16(16, 2, true);
  view.setUint16(18, 243, true);
  view.setBigUint64(24, 0x80000000n, true);
  const f = {
    ...v.firmware,
    elf: createHash('sha256').update(new Uint8Array(buffer)).digest('hex'),
  };
  expect(await inspectElf(buffer, f)).toMatchObject({ bits: 64, matches: true });
  view.setUint8(63, 1);
  expect((await inspectElf(buffer, f))?.matches).toBe(false);
  view.setUint16(18, 62, true);
  expect(await inspectElf(buffer, f)).toBeUndefined();
  expect(await inspectElf(buffer.slice(0, 10), f)).toBeUndefined();
});
