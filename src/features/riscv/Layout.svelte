<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Button } from '$lib/components/ui/button';
  import CopyButton from '$lib/components/ui/CopyButton.svelte';
  import { formatInteger } from '$lib/i18n/format';
  import { m } from '$shared/paraglide/messages.js';
  import { layoutCommand, type Layout, type LayoutRepair } from './layout';
  import type { Result, Runner } from './factory';

  let {
    result,
    runner,
    stale,
    busy = $bindable(false),
    data = $bindable(),
    openFile,
  }: {
    result: Result;
    runner: Runner;
    stale: boolean;
    busy?: boolean;
    data?: Layout;
    openFile?: (file: string, line: number) => void;
  } = $props();
  let output = $state('');
  let error = $state('');
  let script = $state('');
  let stopping = $state(false);
  let attempt = $state(crypto.randomUUID().replaceAll('-', ''));
  const cmd = $derived(layoutCommand(result.run, attempt));
  let gone = false;
  onDestroy(() => {
    gone = true;
  });

  async function run(restore = false, repair: LayoutRepair = false) {
    if (busy || !runner.route || !runner.layout || (!restore && stale)) return;
    busy = true;
    stopping = false;
    output = error = script = '';
    data = undefined;
    try {
      if (restore) {
        const latest = await runner.layout(result);
        if (!gone) data = latest;
        return;
      }
      script = await runner.route(result.run, attempt, repair);
      let id: string | undefined;
      let missing = 0;
      while (!gone) {
        const state = await runner.status(script);
        if (!state?.runId || state.status === 'idle') {
          if (++missing > 12) throw Error('script.status');
        } else {
          missing = 0;
          if (id && id !== state.runId) throw Error('script.runId');
          id = state.runId;
          const log = await runner.log(script);
          if ((await runner.status(script))?.runId !== id) throw Error('script.runId');
          output = log.slice(-850);
          if (state.status === 'exited') {
            if (stopping) {
              error = m.riscv_cancelled();
              return;
            }
            const receipt = await runner.layout(result, attempt);
            if (
              receipt.repairLoads !== Boolean(repair) ||
              receipt.feedback?.attempt !==
                (typeof repair === 'object' ? repair.from : undefined) ||
              (await runner.status(script))?.runId !== id ||
              state.exitCode !== (receipt.status === 'complete' ? 0 : 1)
            )
              throw Error('script.exitCode');
            if (!gone) data = receipt;
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    } catch {
      error = stopping
        ? m.riscv_cancelled()
        : m.riscv_partial() +
          ' · ' +
          result.base +
          'layout/' +
          (restore ? 'latest' : attempt + '/status.json');
    } finally {
      if (!restore) attempt = crypto.randomUUID().replaceAll('-', '');
      busy = false;
      script = '';
    }
  }
</script>

<section class="rv-card rv-stack">
  <div class="rv-split">
    <h3>OpenROAD · Nangate45 · 10 ns</h3>
    {#if data}
      <strong class:text-warning-ink={data.status !== 'complete'}
        >{data.status === 'complete' ? m.riscv_complete() : m.riscv_reviewViolations()}</strong
      >
    {/if}
  </div>
  <small>{m.riscv_research()}</small>
  <div class="rv-row">
    {#if busy}
      <Button
        variant="outline"
        disabled={!script || stopping}
        onclick={() => {
          stopping = true;
          runner.stop(script);
        }}>{m.riscv_cancel()}</Button
      >
    {:else}
      <Button variant="outline" size="sm" disabled={stale} onclick={() => run()}
        >{m.riscv_route()}</Button
      >
      <Button variant="ghost" size="sm" onclick={() => run(true)}>{m.riscv_openLayout()}</Button>
      <CopyButton text={cmd} />
      {#if data && (!data.electricalClean || (!data.repairLoads && Object.keys(data.gds.drc.rules).some( (rule) => rule.endsWith('_ANTENNA') )))}
        {@const repair = data.repairLoads ? { from: data.attempt } : true}
        <Button variant="outline" size="sm" disabled={stale} onclick={() => run(false, repair)}
          >{m.riscv_repairLoads()}</Button
        >
        <CopyButton text={layoutCommand(result.run, attempt, repair)} />
      {/if}
    {/if}
  </div>
  {#if busy || error}<pre aria-live="polite">{output}</pre>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if data}
    {@const peak = Math.max(1, ...data.density)}
    {#each data.repairs as step (step.attempt)}
      <details>
        <summary>OpenROAD · --repair-from {step.attempt.slice(0, 8)}</summary>
        {#each step.changes as change}
          {@const parts = change.split(' ')}
          <div class="rv-split">
            <code>{parts[0]}</code>
            <code
              >{parts[1]} {parts[2].startsWith('+') ? '+' : '→'} {parts[2].replace(/^\+/, '')}</code
            >
          </div>
        {/each}
        <pre class="rv-code max-h-80 overflow-auto">{step.electrical}</pre>
      </details>
    {/each}
    {#if data.repairLoads && !data.repairs.length}
      <small>OpenROAD · --repair-loads</small>
    {/if}
    <div class="rv-grid">
      <div class="rv-stack">
        <div class="rv-split">
          <strong>{m.riscv_cellDensity()}</strong><small>500 × 500 µm</small>
        </div>
        <svg
          class="max-w-64 w-full self-center text-primary-ink"
          viewBox="0 0 32 32"
          shape-rendering="crispEdges"
          role="img"
          aria-label={m.riscv_cellDensity()}
        >
          {#each data.density as count, i}
            <rect
              x={i % 32}
              y={Math.floor(i / 32)}
              width="1"
              height="1"
              fill="currentColor"
              opacity={count / peak}
              ><title>{m.riscv_placedCells({ count: formatInteger(count) })}</title></rect
            >
          {/each}
        </svg>
        <small
          >{m.riscv_placedCells({ count: formatInteger(data.density.reduce((s, n) => s + n, 0)) })} ·
          32 × 32</small
        >
      </div>
      <div class="rv-stack">
        <div class="rv-table">
          <table>
            <thead><tr><th>TT · ns</th><th>Slack</th><th>TNS</th></tr></thead>
            <tbody>
              {#each [[m.riscv_setupSlack(), data.setupNs, data.setupTns], [m.riscv_holdSlack(), data.holdNs, data.holdTns]] as row}
                <tr class:text-warning-ink={Number(row[1]) < 0 || Number(row[2]) < 0}
                  ><td>{row[0]}</td><td>{row[1]}</td><td>{row[2]}</td></tr
                >
              {/each}
            </tbody>
          </table>
        </div>
        <p class:text-warning-ink={data.violations > 0}>
          {m.riscv_routerViolations()} · {formatInteger(data.violations)}
        </p>
        {#if data.findings.length}
          <div class="text-warning-ink">
            {#each data.findings as finding}
              <div class="rv-split">
                <code>{finding.name}</code><strong>{formatInteger(finding.count)}</strong>
              </div>
            {/each}
          </div>
        {/if}
        <p class:text-warning-ink={data.gds.drc.status !== 'passed'}>
          KLayout · FreePDK45 DRC · {formatInteger(data.gds.drc.violations)}
        </p>
        {#if data.gds.drc.violations}
          <details>
            <summary class="text-warning-ink">TinyChip.lyrdb</summary>
            {#each Object.entries(data.gds.drc.rules) as [name, count]}
              <div class="rv-split"><code>{name}</code><strong>{formatInteger(count)}</strong></div>
            {/each}
            <CopyButton text={data.base + 'TinyChip.lyrdb'} />
          </details>
        {/if}
        <small>Verilator · {m.riscv_routedMatch()}</small>
        <div class="rv-split">
          <code>TinyChip.gds</code><CopyButton text={data.base + 'TinyChip.gds'} />
        </div>
      </div>
    </div>
    <div class="rv-split"><code>{data.base}</code><CopyButton text={data.base} /></div>
    {#each [['constraints', data.constraints], ['electrical', data.electrical], ['setup', data.setup], ['hold', data.hold]] as [kind, report]}
      {#if report.trim()}
        <details>
          <summary class:text-warning-ink={kind === 'electrical' || kind === 'constraints'}
            >{kind}.rpt</summary
          >
          <pre class="rv-code max-h-80 overflow-auto">{report}</pre>
        </details>
      {/if}
    {/each}
    {#if openFile}
      {@const base = data.base}
      <div class="rv-row">
        {#each ['status.json', 'route.log', 'constraints.rpt', 'electrical.rpt', 'streamout.json'] as file}
          <Button variant="ghost" size="sm" onclick={() => openFile?.(base + file, 1)}
            >{file}</Button
          >
        {/each}
      </div>
    {/if}
  {/if}
</section>
