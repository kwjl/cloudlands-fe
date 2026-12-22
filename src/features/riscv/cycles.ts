import { sameReplay, study } from './replay';
import { digest, verifyReview } from './search';
export { study } from './replay';

export function score(data: typeof study) {
  const { tests, proofs } = data;
  const axioms = new Set(['propext', 'Classical.choice', 'Quot.sound']);
  const audited =
    data.transitions.fetch === 105 &&
    data.transitions.fused === 103 &&
    data.transitions.badpc === 'counterexample' &&
    Object.keys(proofs).length === 10 &&
    Object.values(proofs).every((list) => list.length && list.every((a) => axioms.has(a)));
  const gains =
    tests.map((t) => t.name).join() === 'edges,chain,heldout' &&
    tests.every(
      (test) =>
        test.fetch.trace === test.sail &&
        test.fused.trace === test.sail &&
        test.fetch.cycles === 2 * test.retired &&
        test.fused.cycles === test.retired &&
        test.retired > 0,
    );
  const control = tests[0]?.mutant.difference;
  const eligible =
    audited &&
    gains &&
    control?.order === 0 &&
    tests[0].mutant.trace !== tests[0].sail &&
    sameReplay(data);
  return {
    eligible,
    before: tests.reduce((n, t) => n + t.fetch.cycles, 0),
    after: tests.reduce((n, t) => n + t.fused.cycles, 0),
    retired: tests.reduce((n, t) => n + t.retired, 0),
    control,
  };
}

export async function cycleProposal(reviewer: string) {
  const snapshot = {
    schema: 'intent.riscv.cycle-review.v1',
    scope: 'draft-only',
    reviewer,
    goal: 'fewer cycles on every image, all retirements identical to Sail',
    parent: 'fetch',
    selected: score(study).eligible ? 'fused' : undefined,
    evidence: await digest(study),
  };
  return { snapshot, id: await digest(snapshot) };
}

export type CycleProposal = Awaited<ReturnType<typeof cycleProposal>>;

export async function approveCycles(p: CycleProposal, signature: string) {
  const replay = await cycleProposal(p.snapshot.reviewer);
  if (!replay.snapshot.selected || p.id !== replay.id || p.id !== (await digest(p.snapshot)))
    return false;
  return verifyReview(p.snapshot.reviewer, signature, p.id);
}
