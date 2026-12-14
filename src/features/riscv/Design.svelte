<script lang="ts">
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import CopyButton from '$lib/components/ui/CopyButton.svelte';
  import { m } from '$shared/paraglide/messages.js';
  import { address, end, conflicts, draftConfig, type Variant } from './run';
  import { check, parent } from './search';
  let {
    v,
    baseline,
    cores = $bindable(),
    base = $bindable(),
    stale,
    jump,
    navigate,
  }: {
    v: Variant;
    baseline: Variant;
    cores: number;
    base: string;
    stale: boolean;
    jump: () => void;
    navigate: (name: string) => void;
  } = $props();
  const reference = $derived(baseline.devices.find((d) => d.name === v.movable));
  const reason = $derived(check(v, base));
  const devices = $derived(
    v.devices.map((d) => (d.name === v.movable && reason !== 'range' ? { ...d, base } : d)),
  );
  const collisions = $derived(conflicts(devices));
  const scala = $derived(draftConfig(cores));
  let probe = $state(untrack(() => base));
  const hits = $derived(
    /^0x[\da-f]{1,16}$/i.test(probe)
      ? devices.filter((d) => BigInt(d.base) <= BigInt(probe) && BigInt(probe) < end(d))
      : [],
  );
</script>

<div class="rv-grid">
  <section class="rv-card rv-stack">
    <h3>{m.riscv_generator()}</h3>
    <div class="rv-row"><code>{baseline.config}</code> → <code>{v.config}</code></div>
    <div class="rv-fields">
      <label
        >{m.riscv_harts()} · {baseline.cores} →
        <Input
          type="number"
          size="compact"
          min={1}
          max={64}
          bind:value={cores}
          aria-invalid={!scala}
        />
      </label>
      <label
        >{v.movable} · MMIO {reference && reference.base !== base ? reference.base + ' →' : ''}
        <Input size="compact" bind:value={base} aria-invalid={reason !== 'clear'} />
      </label>
    </div>
    <small>{m.riscv_template()}</small>
    {#if scala}
      <div class="rv-code">
        <div class="rv-split">
          <small>WorkbenchRocket{cores}Config.scala</small><CopyButton text={scala} />
        </div>
        <pre>{scala}</pre>
      </div>
    {:else}<p role="alert" class="text-danger">{m.riscv_harts()} · 1–64</p>{/if}
    <code>chipyard.ChipTop<br />chipyard.harness.TestHarness</code>
    <div class="rv-row">
      <Button size="sm" variant="outline" onclick={() => navigate('sources')}
        >{m.riscv_sources()}</Button
      >
      <Button
        size="sm"
        variant="ghost"
        disabled={!stale}
        onclick={() => {
          cores = v.cores;
          base = parent(v).base;
          probe = base;
        }}>{m.riscv_reset()}</Button
      >
    </div>
  </section>
  <section class="rv-card rv-stack">
    <h3>{m.riscv_map()}</h3>
    <div class="rv-graph">
      <span class="rv-node">CPU ×{cores || '?'}</span>
      <span aria-hidden="true">→</span>
      <div class="rv-stack">
        {#each [...new Set(devices.map((d) => d.bus))] as bus}
          <div class="rv-row">
            <code>{bus} →</code>
            {#each devices.filter((d) => d.bus === bus) as d (d.name)}
              <Button
                size="sm"
                active={hits.some((h) => h.name === d.name)}
                variant="outline"
                onclick={() => (probe = d.base)}>{d.name}</Button
              >
            {/each}
          </div>
        {/each}
      </div>
    </div>
    <label
      >{m.riscv_probe()}
      <Input size="compact" bind:value={probe} />
    </label>
    <code aria-live="polite"
      >{hits.map((d) => d.name + ' + ' + address(BigInt(probe) - BigInt(d.base))).join(' / ') ||
        '—'}</code
    >
    {#each devices as d (d.name)}
      <div class="rv-split" class:text-danger={collisions.some((pair) => pair.includes(d))}>
        <strong>{d.name}</strong><code>{d.base} – {address(end(d) - 1n)}</code>
      </div>
    {/each}
    {#if reason !== 'clear'}
      <div class="rv-alert" role="status">
        {#if reason === 'overlap'}{m.riscv_overlap()} · {collisions
            .map(([a, b]) => a.name + ' ↔ ' + b.name)
            .join(', ')}
        {:else}{m.riscv_addressError()}{/if}
      </div>
    {/if}
    <div class="rv-row">
      <Button size="sm" variant="primary" onclick={jump}>{m.riscv_compare()}</Button>
      <Button size="sm" variant="outline" onclick={() => navigate('improve')}
        >{m.riscv_search()}</Button
      >
    </div>
  </section>
</div>
