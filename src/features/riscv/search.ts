import { address, conflicts, end, limit, type Variant } from './run';

export const budget = 8;
const page = 4096n;
export function parent(v: Variant) {
  const device = v.devices.find((d) => d.name === v.movable);
  if (!device) throw new Error('Missing movable device');
  return device;
}

export function check(v: Variant, base: string) {
  if (!/^0x[\da-f]{1,16}$/i.test(base)) return 'range';
  const map = v.devices.map((d) => (d.name === v.movable ? { ...d, base } : d));
  const moved = { ...parent(v), base };
  if (end(moved) > limit) return 'range';
  if (BigInt(base) % page !== 0n) return 'alignment';
  if (conflicts(map).length) return 'overlap';
  return 'clear';
}

export type Trial = ReturnType<typeof trial>;
export function trial(v: Variant, step: number) {
  if (!Number.isInteger(step) || step < 0 || step >= budget) throw new RangeError('step');
  const base = address((BigInt(parent(v).base) / page + BigInt(step + 1)) * page);
  return { step: step + 1, base, result: check(v, base) };
}

// Seek a legal incumbent, then refine toward the parent. Address maps can
// contain holes, so validate the remaining pages before offering a winner.
function* candidates(v: Variant) {
  const remaining = Array.from({ length: budget }, (_, i) => i + 1);
  let offset = 1;
  let best = budget + 1;
  while (remaining.length) {
    remaining.splice(remaining.indexOf(offset), 1);
    const tested = trial(v, offset - 1);
    yield tested;
    if (tested.result === 'clear') best = Math.min(best, offset);
    const frontier = remaining.filter((n) => n < best);
    offset = frontier.length ? frontier[Math.floor(frontier.length / 2)] : remaining[0];
  }
}

export async function explore(v: Variant, signal: AbortSignal, progress: (t: Trial) => void) {
  const attempts: Trial[] = [];
  for (const t of candidates(v)) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (signal.aborted) return;

    attempts.push(t);
    progress(t);
  }
  return attempts;
}

export async function digest(data: unknown) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(data)),
  );
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function proposal(v: Variant, revision: string, reviewer: string, example: boolean) {
  const attempts = [...candidates(v)];
  const baseline = check(v, parent(v).base);
  const selected =
    baseline === 'clear'
      ? undefined
      : attempts.filter((t) => t.result === 'clear').sort((a, b) => a.step - b.step)[0];
  const snapshot = {
    schema: 'intent.riscv.map-review.v1',
    scope: 'draft-only',
    oracle: 'aligned-4k-u64-disjoint-v1',
    goal: 'first free higher page',
    example,
    revision,
    reviewer,
    evidence: await digest(v),
    run: v.run,
    config: v.config,
    build: v.build,
    seed: v.seed,
    devices: v.devices,
    movable: v.movable,
    baseline,
    attempts,
    selected,
  };
  return { snapshot, id: await digest(snapshot) };
}

export type Proposal = Awaited<ReturnType<typeof proposal>>;

const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function approve(p: Proposal, v: Variant, signature: string) {
  const { snapshot: s } = p;
  if (!s.selected || !s.reviewer || !signature || signature.length > 128) return false;
  try {
    const replay = await proposal(v, s.revision, s.reviewer, s.example);
    if (replay.id !== p.id || (await digest(s)) !== p.id) return false;
    return verifyReview(s.reviewer, signature, p.id);
  } catch {
    return false;
  }
}

export async function verifyReview(reviewer: string, signature: string, id: string) {
  if (!reviewer || !signature || signature.length > 128) return false;
  try {
    const key = await crypto.subtle.importKey('spki', decode(reviewer), 'Ed25519', false, [
      'verify',
    ]);
    return await crypto.subtle.verify(
      'Ed25519',
      key,
      decode(signature),
      new TextEncoder().encode(id),
    );
  } catch {
    return false;
  }
}
