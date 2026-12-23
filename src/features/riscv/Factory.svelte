<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import Fa from 'svelte-fa';
  import {
    faCube,
    faPlay,
    faCircleCheck,
    faTriangleExclamation,
    faUsers,
  } from '@fortawesome/free-solid-svg-icons';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import CopyButton from '$lib/components/ui/CopyButton.svelte';
  import { formatInteger } from '$lib/i18n/format';
  import { m } from '$shared/paraglide/messages.js';
  import Layout from './Layout.svelte';
  import type { Layout as LayoutResult } from './layout';
  import Waves from './Waves.svelte';
  import {
    command,
    tasks,
    stagesFor,
    architectures,
    ops,
    flows,
    programs,
    type Design,
    type Runner,
    type Result,
  } from './factory';
  let {
    runner,
    openFile,
    team,
  }: {
    runner?: Runner;
    openFile?: (file: string, line: number) => void;
    team?: (content: string) => Promise<boolean>;
  } = $props();
  let name = $state('Orbit');
  let schedule = $state<Design['schedule']>('fetch');
  let program = $state<Design['program']>('edges');
  let code = $state('fff00093 00108113 001101b3');
  let isa = $state(65535);
  let flow = $state<Design['flow']>('rtl');
  let defect = $state(false);
  const design = $derived({
    name,
    schedule,
    program,
    flow,
    defect,
    isa: isa.toString(16).padStart(4, '0'),
    code:
      program === 'custom'
        ? code
            .trim()
            .split(/[\s,]+/)
            .join(',')
        : '',
  });
  const cmd = $derived(command(design));
  const labels = $derived({
    fetch: m.riscv_cycleParent(),
    fused: m.riscv_cycleCandidate(),
    inorder: m.riscv_inorder(),
    ooo: m.riscv_ooo(),
    rtl: 'Verilator',
    verify: m.riscv_verifyFlow(),
    physical: 'Hammer',
    metasim: 'FireSim',
    all: 'Hammer + FireSim',
  });
  let result = $state.raw<Result>();
  let layout = $state.raw<LayoutResult>();
  let running = $state(false);
  let loading = $state(false);
  let routing = $state(false);
  const busy = $derived(running || routing || loading);
  let runs = $state.raw<Result[]>([]);
  const verified = $derived(
    runs.length === architectures.length &&
      runs.every(
        (r) =>
          !r.error &&
          r.bundle &&
          r.bundle.sail === runs[0].bundle?.sail &&
          r.bundle.files['program.elf'] === runs[0].bundle?.files['program.elf'],
      ),
  );
  const best = $derived(
    verified ? Math.min(...runs.map((r) => r.bundle?.cycles ?? Infinity)) : undefined,
  );
  function select(r: Result) {
    layout = undefined;
    result = r;
    name = r.name;
    schedule = r.schedule;
    program = r.program;
    flow = r.flow;
    defect = r.defect;
    isa = parseInt(r.isa, 16);
    if (r.code) code = r.code;
    saved = undefined;
    view = '';
  }
  let current = $state('');
  let script = $state('');
  let message = $state('');
  let output = $state('');
  let saved = $state<string>();
  const reviewId = $derived(layout?.attempt ?? result?.run);
  let stopping = $state(false);
  let gone = false;
  let viewer: HTMLPreElement | undefined = $state();
  let view = $state('');
  let text = $state('');
  const stale = $derived(!!result && command(result) !== cmd);
  const steps = $derived(stagesFor(flow));
  const stageLabels = $derived<Record<string, string>>({
    inputs: 'AsciiDoc',
    sail: 'Sail',
    spike: 'Spike',
    prove: 'Lean 4',
    diplomacy: 'Diplomacy',
    chisel: 'Chisel → FIRRTL → CIRCT',
    verilator: 'Verilator',
    smoke: 'TinySmoke',
    package: 'FireSim · Chisel',
    physical: 'Hammer',
    metasim: 'FireSim · Verilator',
  });
  const artifacts = $derived(
    (result?.files ?? []).filter(
      (x) =>
        /\.(adoc|scala|json|lean|log|txt|fir|sv|sail|trace|vcd)$/.test(x) &&
        !['proof.json', 'progress.json', 'stages.log'].includes(x) &&
        (!x.startsWith('firesim/') ||
          x.endsWith('manifest.json') ||
          x.endsWith('TinyHarness.scala')),
    ),
  );
  onDestroy(() => {
    gone = true;
  });
  function cancel() {
    if (script && runner) {
      stopping = true;
      runner.stop(script);
    }
  }
  async function inspect(file: string) {
    const r = result;
    if (!r || !runner || !artifacts.includes(file)) return;
    view = file;
    text = '';
    await tick();
    viewer?.scrollIntoView({ block: 'nearest' });
    try {
      const body = await runner.read(r.base + file);
      if (view === file && r === result)
        text = body.length > 20000 ? body.slice(0, 9500) + '\n…\n' + body.slice(-9500) : body;
    } catch {
      if (view === file) text = m.riscv_partial();
    }
  }
  let requested = $state('');
  async function loadRun(id?: string) {
    if (!runner || busy) return;
    loading = true;
    message = '';
    view = '';
    saved = undefined;
    layout = undefined;
    try {
      const r = await runner.restore(id);
      if (gone) return;
      runs = [];
      select(r);
    } catch {
      message = m.riscv_empty();
    } finally {
      loading = false;
    }
  }
  async function launch(fix = false, compare = false) {
    if (!runner || busy || !cmd) return;
    if (fix) defect = false;
    const input = { ...design };
    runs = [];
    result = undefined;
    layout = undefined;
    running = true;
    saved = undefined;
    stopping = false;
    message = output = view = script = current = '';
    try {
      for (const arch of compare ? architectures : [input.schedule]) {
        if (stopping || gone) break;
        schedule = arch;
        const config = { ...input, schedule: arch };
        current = output = script = '';
        const id = crypto.randomUUID().replaceAll('-', '');
        script = await runner.start(config, id);
        let runId: string | undefined;
        let unavailable = 0;
        while (!gone) {
          const state = await runner.status(script);
          if (!state || state.status === 'idle' || !state.runId) {
            if (++unavailable > 12) throw Error('script.status');
          } else {
            unavailable = 0;
            if (runId && runId !== state.runId) throw Error('script.runId');
            runId = state.runId;
            output = await runner.log(script);
            current = [...output.matchAll(/\[TinyChip\] ([a-z]+)/g)].at(-1)?.[1] ?? current;
            if (state.status === 'exited') {
              if (stopping) {
                message = m.riscv_cancelled();
                break;
              }
              const r = await runner.restore(id, config);
              if (
                (await runner.status(script))?.runId !== runId ||
                (!r.error && state.exitCode !== 0)
              )
                throw Error('script.exitCode');
              result = r;
              if (compare) runs = [...runs, r];
              if (r.error) return;
              break;
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
      }
    } catch (e) {
      message = stopping
        ? m.riscv_cancelled()
        : m.riscv_partial() + ' · ' + (e instanceof Error ? e.message : 'script');
    } finally {
      running = false;
      script = '';
    }
  }
  async function prepare() {
    if (!team || !result || busy) return;
    const id = reviewId;
    try {
      if (await team(tasks(result, layout))) saved = id;
      else message = m.riscv_retry();
    } catch {
      message = m.riscv_retry();
    }
  }
</script>

<section class="rv-body rv-stack">
  <div class="rv-split">
    <div>
      <small>RV64 · TinyChip · 0x80000000</small>
      <h2>{m.riscv_create()}</h2>
    </div>
    {#if runner}<Button size="sm" variant="ghost" disabled={busy} onclick={() => loadRun()}
        >{m.riscv_openLast()}</Button
      >{/if}
  </div>
  {#if runner}
    <details>
      <summary>{m.riscv_byId()}</summary>
      <div class="rv-row pt-2">
        <Input
          size="compact"
          maxlength={32}
          bind:value={requested}
          disabled={busy}
          aria-label={m.riscv_byId()}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !/^[a-f0-9]{32}$/.test(requested)}
          onclick={() => loadRun(requested)}>{m.riscv_open()}</Button
        >
      </div>
    </details>
  {/if}
  <div class="rv-grid">
    <div class="rv-card rv-stack">
      <label
        >{m.riscv_chipName()}<Input
          size="compact"
          bind:value={name}
          disabled={busy}
          maxlength={32}
        /></label
      >
      <h3>{m.riscv_core()}</h3>
      <div class="rv-row">
        {#each architectures as a}<Button
            size="sm"
            variant="outline"
            active={a === schedule}
            aria-pressed={a === schedule}
            disabled={busy}
            onclick={() => (schedule = a)}>{labels[a]}</Button
          >{/each}
      </div>
      <div class="rv-graph">
        <span class="rv-node">RAM · 1 KiB</span>→<span class="rv-node"
          ><Fa icon={faCube} /> {schedule}</span
        >→<code>x0…x31</code>
      </div>
      <details>
        <summary>ISA · {formatInteger(ops.filter((_, i) => isa & (1 << i)).length)} / 16</summary>
        <div class="rv-row pt-2">
          {#each ops as op, i}
            <Button
              size="sm"
              variant="outline"
              active={!!(isa & (1 << i))}
              aria-pressed={!!(isa & (1 << i))}
              disabled={busy}
              onclick={() => (isa ^= 1 << i)}>{op}</Button
            >
          {/each}
        </div>
      </details>
      <h3>{m.riscv_program()}</h3>
      <div class="rv-row">
        {#each programs as p}<Button
            size="sm"
            variant="outline"
            active={p === program}
            aria-pressed={p === program}
            disabled={busy}
            onclick={() => (program = p)}>{p === 'custom' ? m.riscv_custom() : p}</Button
          >{/each}
      </div>
      {#if program === 'custom'}<label
          >{m.riscv_hex()}<Textarea
            size="compact"
            bind:value={code}
            disabled={busy}
            maxlength={2600}
          /></label
        >{/if}
      <div class="rv-row">
        <Button
          size="sm"
          variant="ghost"
          active={defect}
          aria-pressed={defect}
          disabled={busy}
          onclick={() => (defect = !defect)}
          ><Fa icon={faTriangleExclamation} />{m.riscv_inject()}</Button
        >
      </div>
    </div>
    <div class="rv-card rv-stack">
      <h3>{m.riscv_flow()}</h3>
      <div class="rv-row">
        {#each flows as f}<Button
            size="sm"
            variant="outline"
            active={f === flow}
            aria-pressed={f === flow}
            disabled={busy}
            onclick={() => (flow = f)}>{labels[f]}</Button
          >{/each}
      </div>
      <div class="rv-row" aria-live="polite">
        {#each steps as stage, i}
          {@const done = running
            ? steps.indexOf(current) > i
            : !stale && result?.stages.includes(stage) && result.stages.at(-1) !== stage}
          <span class="rv-tag" class:text-primary-ink={running && current === stage}
            >{#if done}<Fa icon={faCircleCheck} />
            {/if}{stageLabels[stage]}</span
          >
        {/each}
      </div>
      {#if cmd}
        <div class="rv-code">
          <div class="rv-split"><small>{m.riscv_cost()}</small><CopyButton text={cmd} /></div>
          <pre>{cmd}</pre>
        </div>
        {#if runner}
          <small>{m.riscv_trust()}</small>
          {#if running}<Button variant="outline" disabled={!script || stopping} onclick={cancel}
              >{m.riscv_cancel()}</Button
            >
          {:else}<Button disabled={busy} variant="primary" onclick={() => launch()}
              ><Fa icon={faPlay} />{m.riscv_build()}</Button
            >
            {#if !defect}
              <Button disabled={busy} variant="outline" onclick={() => launch(false, true)}
                >{m.riscv_compareCores()}</Button
              >
            {/if}{/if}
        {/if}
      {:else}<p role="alert">{m.riscv_invalidDesign()}</p>{/if}
      {#if running || message}<pre>{output.slice(-900)}</pre>{/if}
      {#if message}<p role="alert">{message}</p>{/if}
      <small>{m.riscv_signoff()}</small>
    </div>
  </div>
  {#if runs.length}
    <div class="rv-card rv-stack">
      <div class="rv-split">
        <h3>RSI · {runs[0].program} · {runs.length} / {architectures.length}</h3>
        {#if best}<strong>{m.riscv_bestCycles({ count: formatInteger(best) })}</strong>{/if}
      </div>
      <div class="rv-table">
        <table>
          <thead
            ><tr
              ><th>{m.riscv_core()}</th><th>Sail</th><th>{m.riscv_cycles()}</th><th>CPI</th><th
                >{m.riscv_areaUnit()}</th
              ></tr
            ></thead
          >
          <tbody>
            {#each runs as entry (entry.run)}
              <tr class:current={result?.run === entry.run}>
                <td
                  ><Button size="sm" variant="ghost" disabled={busy} onclick={() => select(entry)}
                    >{labels[entry.schedule]}</Button
                  ></td
                >
                <td>{entry.bundle ? m.riscv_match() : '—'}</td>
                <td>{entry.bundle?.cycles ?? '—'}</td>
                <td
                  >{entry.bundle
                    ? (entry.bundle.cycles / entry.bundle.retired).toFixed(2)
                    : '—'}</td
                >
                <td>{entry.physical?.cellArea ?? '—'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <small>{m.riscv_scopeCycles()}</small>
    </div>
  {/if}
  {#if result && !running && !loading}
    {@const r = result}
    <div class="rv-split">
      <h3>{r.name} · {labels[r.schedule]} · {r.program} · {r.seconds} s</h3>
      {#if stale}<strong class="text-warning-ink">{m.riscv_stale()}</strong>{/if}
    </div>
    {#if r.error}<div class="rv-alert rv-stack" role="alert">
        <strong>{stageLabels[r.stages.at(-1) ?? '']} · {r.error}</strong>
        {#if r.diff}<pre>#{r.diff.order} · {r.diff.cycle}{'\n'}Sail      {r.diff.sail.join(
              ' ',
            )}{'\n'}Verilator {r.diff.chip.join(' ')}</pre>{/if}
        {#if r.defect && !stale}<Button variant="outline" onclick={() => launch(true)}
            >{m.riscv_fixed()}</Button
          >{/if}
      </div>{/if}
    {#if r.bundle}
      <div class="rv-split rv-code">
        <strong
          >{m.riscv_match()} · {formatInteger(r.bundle.retired)}
          {m.riscv_events()} · {formatInteger(r.bundle.cycles)}
          {m.riscv_cycles()}</strong
        >
        <small
          >{m.riscv_prepared()}{#if r.stages.at(-1) === 'prepared' && r.stages.includes('metasim')}
            · FireSim · Verilator ✓{/if}</small
        >
      </div>
    {/if}
    {#if r.bundle && r.flow !== 'rtl'}
      <div class="rv-row">
        <span class="rv-tag">Spike ✓</span>
        <Button size="sm" variant="outline" onclick={() => inspect('Proof.lean')}
          >Lean 4 · {m.riscv_modelScope()}</Button
        >
        <Button size="sm" variant="outline" onclick={() => inspect('diplomacy.json')}
          >Diplomacy · {m.riscv_busScope()}</Button
        >
      </div>
    {/if}
    {#if r.physical}
      {@const ph = r.physical}
      <details class="rv-card">
        <summary
          >Hammer · {ph.corner} · {ph.periodNs} ns {#if ph.cells && ph.cellArea}
            · {m.riscv_cells({ count: formatInteger(ph.cells) })} · {ph.cellArea}
            {m.riscv_areaUnit()}{/if}</summary
        >
        <div class="rv-stack pt-2">
          {#each ph.stages as item}
            <div>
              <strong class:text-warning-ink={item.status !== 'passed'}
                >{item.name.toUpperCase()} · {item.status}</strong
              >
              <p>{item.reason}</p>
            </div>
          {/each}
        </div>
      </details>
    {/if}
    {#if runner?.route && r.mapped && r.physical?.netlistSha256}
      {#key r.run}
        <Layout {runner} {stale} result={r} bind:busy={routing} bind:data={layout} {openFile} />
      {/key}
    {/if}
    {#if r.samples}{#key r.run}<Waves
          text={r.samples}
          mapped={r.mapped}
          routed={layout?.mapped}
          vcd={r.vcd}
          focus={r.diff?.cycle}
        />{/key}{/if}
    <div class="rv-card rv-stack">
      <div class="rv-split">
        <h3>{m.riscv_inspect()}</h3>
        {#if team}<Button
            size="sm"
            variant="outline"
            disabled={busy || saved === reviewId}
            onclick={prepare}
            ><Fa icon={faUsers} />{saved === reviewId ? m.riscv_complete() : m.riscv_team()}</Button
          >{/if}
      </div>
      <div class="rv-split"><code>{r.base}</code><CopyButton text={r.base} /></div>
      <div class="rv-row">
        {#each artifacts as file}<Button
            size="sm"
            variant="ghost"
            active={view === file}
            onclick={() => inspect(file)}>{file}</Button
          >{/each}
      </div>
      {#if view}
        <div class="rv-split">
          <code>{view}</code>{#if openFile}<Button
              size="sm"
              onclick={() => openFile?.(r.base + view, 1)}>{m.riscv_open()}</Button
            >{/if}
        </div>
        <pre bind:this={viewer} class="rv-code max-h-96 overflow-auto">{text}</pre>
      {/if}
    </div>
  {/if}
</section>
