<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import Fa from 'svelte-fa';
  import {
    faCodeBranch,
    faCode,
    faListCheck,
    faFlask,
    faFileLines,
    faArrowRight,
    faTriangleExclamation,
    faCircleCheck,
  } from '@fortawesome/free-solid-svg-icons';
  import * as Tabs from '$lib/components/ui/tabs';
  import { Button } from '$lib/components/ui/button';
  import { m } from '$shared/paraglide/messages.js';
  import { compare, conflicts, type Variant } from './run';
  import { parent } from './search';
  import Design from './Design.svelte';
  import Trace from './Trace.svelte';
  import Evidence from './Evidence.svelte';
  import Improvement from './Improvement.svelte';

  let {
    variant: v,
    active,
    baseline,
    revision,
    example,
    save,
    openFile,
  }: {
    variant: Variant;
    active: boolean;
    baseline: Variant;
    revision: string;
    example: boolean;
    save?: (packet: string) => Promise<boolean>;
    openFile?: (file: string, line: number) => void;
  } = $props();
  const result = $derived(compare(v));
  const issues = $derived(
    conflicts(
      v.devices.map((d) =>
        d.name === v.movable && /^0x[\da-f]{1,16}$/i.test(base) ? { ...d, base } : d,
      ),
    ),
  );
  const first = $derived(result.rows.find((r) => r.diff));
  const labels = $derived({
    empty: m.riscv_empty(),
    incompatible: m.riscv_incompatible(),
    partial: m.riscv_partial(),
    failed: m.riscv_failed(),
    matched: m.riscv_match(),
  });
  let view = $state('design');
  // The parent keys this editor by immutable variant. A new import resets the cursor.
  const initial = untrack(() => first ?? result.rows[0]);
  let hart = $state(initial?.hart ?? 0);
  let order = $state(initial?.order ?? 0);
  let cores = $state(untrack(() => v.cores));
  let base = $state(untrack(() => parent(v).base));
  let mapping = $state<string | undefined>(
    initial?.b?.mapping ?? initial?.a?.mapping ?? untrack(() => v.maps[0]?.id),
  );
  let timer = $state<ReturnType<typeof setInterval>>();
  const rows = $derived(result.rows.filter((r) => r.hart === hart));
  const cursor = $derived(rows.findIndex((r) => r.order === order));
  const event = $derived(rows[cursor]);
  const stale = $derived(cores !== v.cores || base !== parent(v).base);
  function pause() {
    clearInterval(timer);
    timer = undefined;
  }
  onDestroy(pause);
  $effect(() => {
    if (!active) pause();
  });
  function select(i: number) {
    const row = rows[i];
    if (!row) return;
    order = row.order;
    mapping = row.b?.mapping ?? row.a?.mapping;
  }
  function play() {
    if (timer) {
      pause();
      return;
    }
    if (cursor >= rows.length - 1) select(0);
    timer = setInterval(() => {
      if (cursor >= rows.length - 1) pause();
      else select(cursor + 1);
    }, 450);
  }
  function navigate(next: string) {
    pause();
    view = next;
  }
  function jump() {
    if (first) {
      hart = first.hart;
      order = first.order;
      mapping = first.b?.mapping ?? first.a?.mapping;
    }
    navigate('trace');
  }
</script>

<div class="rv-body rv-stack">
  <div class="rv-split">
    <div>
      <div class="rv-row">
        <h2>{v.config}</h2>
        {#if stale}<span class="rv-tag text-warning-ink">{m.riscv_stale()}</span>{/if}
      </div>
      <small
        >{v.run} · {v.firmware.program} · {v.firmware.isa} · {v.cores}
        {m.riscv_harts()} · seed {v.seed}</small
      >
    </div>
    <div class="rv-row" aria-live="polite">
      {#if issues.length}<span class="text-danger">MMIO ×{issues.length}</span>{/if}
      <Button size="sm" variant="outline" onclick={jump}>
        {#if result.status === 'failed'}<Fa icon={faTriangleExclamation} class="text-danger" />
        {:else if result.status === 'matched'}<Fa icon={faCircleCheck} class="text-success" />{/if}
        {labels[result.status]}{first ? ' · h' + first.hart + ' #' + first.order : ''}
        <Fa icon={faArrowRight} />
      </Button>
    </div>
  </div>
  <Tabs.Root value={view} onValueChange={navigate} variant="underline" class="min-w-0">
    <Tabs.List class="w-full flex-wrap border-b border-border" aria-label={m.riscv_title()}>
      <Tabs.Trigger value="design"><Fa icon={faCodeBranch} />{m.riscv_design()}</Tabs.Trigger>
      <Tabs.Trigger value="trace"><Fa icon={faListCheck} />{m.riscv_compare()}</Tabs.Trigger>
      <Tabs.Trigger value="sources"><Fa icon={faCode} />{m.riscv_sources()}</Tabs.Trigger>
      <Tabs.Trigger value="evidence"><Fa icon={faFileLines} />{m.riscv_evidence()}</Tabs.Trigger>
      <Tabs.Trigger value="improve"><Fa icon={faFlask} />RSI</Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value="design">
      <Design {v} {baseline} bind:base bind:cores {jump} {navigate} {stale} />
    </Tabs.Content>
    <Tabs.Content value="trace">
      <Trace
        {v}
        {rows}
        {cursor}
        {hart}
        {select}
        {play}
        {pause}
        playing={!!timer}
        status={labels[result.status]}
        {navigate}
        {mapping}
        choose={(n) => {
          pause();
          hart = n;
          const start = rows.findIndex((r) => r.diff);
          select(Math.max(0, start));
          if (!rows.length) mapping = undefined;
        }}
      />
    </Tabs.Content>
    {#each ['sources', 'evidence'] as page}
      <Tabs.Content value={page}>
        <Evidence {v} bind:mapping {example} {openFile} {navigate} sources={page === 'sources'} />
      </Tabs.Content>
    {/each}
    <Tabs.Content value="improve">
      {#if view === 'improve'}<div aria-live="polite" class="sr-only">{m.riscv_goal()}</div>{/if}
    </Tabs.Content>
  </Tabs.Root>
  <div hidden={view !== 'improve'}>
    <Improvement
      {v}
      {example}
      {revision}
      {save}
      {event}
      {first}
      {cores}
      {base}
      apply={(next) => {
        base = next;
        cores = v.cores;
      }}
      {navigate}
    />
  </div>
</div>
