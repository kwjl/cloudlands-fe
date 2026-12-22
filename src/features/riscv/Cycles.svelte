<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import CopyButton from '$lib/components/ui/CopyButton.svelte';
  import { formatInteger } from '$lib/i18n/format';
  import { m } from '$shared/paraglide/messages.js';
  import { study, score, cycleProposal, approveCycles, type CycleProposal } from './cycles';

  let {
    save,
    openFile,
  }: {
    save?: (text: string) => Promise<boolean>;
    openFile?: (path: string, line: number) => void;
  } = $props();
  const result = score(study);
  const control = result.control;
  let reviewer = $state('');
  let proposal = $state.raw<CycleProposal>();
  let signature = $state('');
  let pending = $state(false);
  let failed = $state(false);
  let rejected = $state(false);
  let approved = $state(false);
  let promoted = $state(false);
  let saved = $state(false);
  const draft = $derived(`new TinyChip(staged = ${!promoted}, badExtension = false)`);
  const packet = $derived(
    JSON.stringify(
      {
        schema: 'intent.riscv.handoff.v1',
        role: 'lean-proof-recursive-self-improvement-designer',
        request:
          'Replay the frozen Lean checks, Verilator and Sail locally. Inspect the sequential RTL gap before signing the cycle-only draft.',
        config: 'TinyChip',
        proposal,
        report: study,
        rollback: 'fetch',
        generator: draft,
        draft: promoted ? 'fused' : 'fetch',
        reviewSignature: approved ? signature.trim() : undefined,
      },
      null,
      2,
    ).replaceAll('`', '\\u0060'),
  );

  async function act(action: 'select' | 'verify' | 'save') {
    if (pending) return;
    pending = true;
    saved = failed = rejected = false;
    try {
      if (action === 'select') {
        approved = false;
        signature = '';
        proposal = await cycleProposal(reviewer.trim());
      } else if (action === 'verify' && proposal) {
        approved = await approveCycles(proposal, signature.trim());
        rejected = !approved;
      } else if (action === 'save' && save) {
        saved = await save(packet);
        failed = !saved;
      }
    } catch {
      failed = true;
    } finally {
      pending = false;
    }
  }
</script>

<section class="rv-body rv-stack" aria-label={m.riscv_cycleGoal()}>
  <div class="rv-split">
    <div>
      <small>TinyChip · RV64 · RSI</small>
      <h2>{m.riscv_cycleGoal()}</h2>
    </div>
    <span class="rv-tag">{m.riscv_cycleRecorded()}</span>
  </div>
  <div class="rv-stack rv-card">
    <div class="rv-split">
      <h3>{m.riscv_cycles()} · {formatInteger(result.before)} → {formatInteger(result.after)}</h3>
      <small>{formatInteger(result.retired)} {m.riscv_events()}</small>
    </div>
    {#each ['fetch', 'fused'] as name}
      {@const n = name === 'fetch' ? result.before : result.after}
      <label
        >{name === 'fetch' ? m.riscv_cycleParent() : m.riscv_cycleCandidate()} · {formatInteger(n)}
        <progress class="w-full accent-primary" value={n} max={result.before}></progress>
      </label>
    {/each}
    <p>{m.riscv_cycleScope()}</p>
    <div class="rv-table">
      <table class="rv-cycles">
        <thead><tr><th>ELF</th><th>fetch</th><th>fused</th><th>Sail</th></tr></thead>
        <tbody>
          {#each study.tests as t}
            <tr
              ><td>{t.name}</td><td>{formatInteger(t.fetch.cycles)}</td><td
                >{formatInteger(t.fused.cycles)}</td
              >
              <td
                >{t.sail === t.fused.trace && t.sail === t.fetch.trace
                  ? m.riscv_match()
                  : m.riscv_failed()}</td
              >
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if control}
      <details class="rv-alert">
        <summary>{m.riscv_cycleMutant()} · h0 #{control.order}</summary>
        <pre>{control.sail[0]} · {control.sail[1]}
ADDI x1, x0, -1
Sail      {control.sail[3]}
Verilator {control.chip[3]}</pre>
      </details>
    {/if}
  </div>
  <div class="rv-grid">
    <div class="rv-stack rv-card">
      <h3>Lean 4 → Sail · {m.riscv_evidence()}</h3>
      <p>{m.riscv_cycleProof()}</p>
      <small>Yosys · Z3 · fetch ×{study.transitions.fetch} · fused ×{study.transitions.fused}</small
      >
      {#each Object.entries(study.proofs) as [name, axioms]}
        {@const declaration = study.declarations[name as keyof typeof study.declarations]}
        <details>
          <summary><code>Tiny.{name}</code></summary>
          <pre class="rv-code">{declaration.statement}</pre>
          <small>{axioms.join(' · ')}</small>
          {#if openFile}
            <Button
              size="sm"
              variant="ghost"
              onclick={() => openFile?.('scripts/riscv/' + declaration.file, declaration.line)}
            >
              {m.riscv_open()} · {declaration.file} #{declaration.line}
            </Button>
          {/if}
        </details>
      {/each}
      <details>
        <summary>{m.riscv_provenance()}</summary>
        <pre class="rv-code max-h-56 overflow-auto">{JSON.stringify(study, null, 2)}</pre>
      </details>
      <code>bash scripts/riscv/check.sh</code>
    </div>
    <div class="rv-stack rv-card">
      <h3>{m.riscv_handoff()} · {promoted ? 'fused' : 'fetch'}</h3>
      <pre class="rv-code">{draft}</pre>
      <p>{m.riscv_cycleRule()}</p>
      <small>{m.riscv_review()}</small>
      <label
        >{m.riscv_key()}
        <Input
          size="compact"
          bind:value={reviewer}
          disabled={pending || promoted}
          maxlength={100}
          oninput={() => {
            proposal = undefined;
            approved = saved = rejected = false;
          }}
          placeholder="Ed25519 · SPKI · Base64"
        />
      </label>
      {#if !result.eligible}
        <p role="alert">{m.riscv_cycleFrozen()}</p>
      {:else if promoted}
        <Button
          size="sm"
          disabled={pending}
          onclick={() => {
            promoted = approved = saved = false;
            signature = '';
          }}>{m.riscv_rollback()}</Button
        >
      {:else}
        <Button size="sm" variant="primary" disabled={pending} onclick={() => act('select')}
          >{m.riscv_search()}</Button
        >
      {/if}
      {#if proposal}
        <strong
          >fetch → {proposal.snapshot.selected} · {approved
            ? m.riscv_complete()
            : m.riscv_check()}</strong
        >
        <small>SHA-256 · {proposal.id}</small>
        <div class="rv-row">
          <CopyButton text={packet} label={m.riscv_handoff()} />
          {#if save}<Button size="sm" disabled={pending} onclick={() => act('save')}
              >{m.riscv_save()}</Button
            >{/if}
          {#if saved}<span role="status">{m.riscv_complete()}</span>{/if}
        </div>
        {#if proposal.snapshot.reviewer && !promoted}
          <label
            >{m.riscv_signature()}
            <Input
              size="compact"
              maxlength={128}
              bind:value={signature}
              disabled={pending || approved}
            />
          </label>
          <Button
            size="sm"
            disabled={!signature || pending || approved}
            onclick={() => act('verify')}>{m.riscv_verify()}</Button
          >
          <Button
            size="sm"
            variant="primary"
            disabled={pending || !approved}
            onclick={() => {
              promoted = true;
              saved = false;
            }}>{m.riscv_promote()}</Button
          >
        {/if}
      {/if}
      {#if rejected}<p role="alert">{m.riscv_rejected()}</p>{/if}
      {#if failed}<p role="alert">{m.riscv_retry()}</p>{/if}
    </div>
  </div>
</section>
