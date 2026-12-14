<script lang="ts">
  import { FileInput } from '$lib/components/ui/file-input';
  import { inspectElf } from './firmware';
  import { Button } from '$lib/components/ui/button';
  import { m } from '$shared/paraglide/messages.js';
  import type { Variant } from './run';
  let {
    v,
    mapping = $bindable(),
    example,
    openFile,
    navigate,
    sources,
  }: {
    v: Variant;
    mapping?: string;
    example: boolean;
    openFile?: (file: string, line: number) => void;
    navigate: (name: string) => void;
    sources: boolean;
  } = $props();
  const uid = $props.id();
  let image = $state<Awaited<ReturnType<typeof inspectElf>>>();
  let busy = $state(false);
  let invalid = $state(false);
  async function readImage(files?: FileList) {
    const file = files?.[0];
    if (!file || busy) return;
    busy = true;
    image = undefined;
    try {
      if (file.size <= 32 * 1024 * 1024) image = await inspectElf(await file.arrayBuffer(), f);
    } catch {
      image = undefined;
    } finally {
      busy = false;
      invalid = !image;
    }
  }
  const map = $derived(v.maps.find((x) => x.id === mapping));
  const f = $derived(v.firmware);
  const evidence = $derived([
    {
      name: 'FireSim',
      fields: 'board · image · driver / expectedDriver · milestone · report',
      data: v.firesim,
      issue: v.firesim && v.firesim.driver !== v.firesim.expectedDriver ? 'ABI' : null,
    },
    {
      name: 'Hammer',
      fields: 'stage · corner · setupNs · holdNs · report',
      data: v.hammer,
      issue: [
        (v.hammer?.setupNs ?? 0) < 0 ? 'setup' : null,
        (v.hammer?.holdNs ?? 0) < 0 ? 'hold' : null,
      ]
        .filter(Boolean)
        .join(' + '),
    },
    {
      name: 'Lean',
      fields: 'theorem · assumptions · audit · correspondence ↔ RTL',
      data: v.lean,
      issue: v.lean && !v.lean.correspondence ? 'RTL ↔ Lean' : null,
    },
  ]);
</script>

<div class="rv-stack">
  <div class="rv-card rv-stack">
    <div class="rv-split">
      <h3>Firmware · {f.program}</h3>
      <Button size="sm" variant="outline" onclick={() => navigate('trace')}
        >{m.riscv_compare()}</Button
      >
    </div>
    <code>{f.isa} / {f.abi} · PC {f.entry}</code>
    <small>ELF SHA-256 · {f.elf}</small>
    {#if sources}
      <FileInput
        id={uid}
        label="ELF · SHA-256"
        accept=".elf,.axf,.bin"
        onFilesChange={readImage}
        {busy}
      />
      {#if invalid}<p role="alert">{m.riscv_invalid()} · RISC-V ELF32/64 LE · 32 MiB</p>
      {:else if image}
        <code class:text-danger={!image.matches} aria-live="polite"
          >{image.matches ? m.riscv_verified() : m.riscv_incompatible()} · RV{image.bits} · PC {image.entry}
          · SHA-256 {image.sha}</code
        >
      {/if}
    {/if}
  </div>
  {#if sources}
    <div class="rv-row">
      {#each v.maps as group (group.id)}
        <Button
          size="sm"
          variant="ghost"
          active={map === group}
          aria-pressed={map === group}
          onclick={() => (mapping = group.id)}>{group.instance}</Button
        >
      {/each}
    </div>
    {#if !map}<p>{m.riscv_unmapped()}</p>
    {:else}
      {#each ['Chisel', 'FIRRTL', 'CIRCT', 'RTL', 'Firmware', 'Lean'] as stage}
        {@const matches = map.locations.filter((l) => l.stage === stage)}
        <section class="rv-card rv-stack">
          <h3>{stage}{matches.length > 1 ? ' ×' + matches.length : ''}</h3>
          {#each matches as loc}
            <div class="rv-split">
              <code>{loc.file} · L{loc.line} · {loc.signal}</code>
              {#if openFile && !example}
                <Button variant="outline" size="sm" onclick={() => openFile?.(loc.file, loc.line)}
                  >{m.riscv_open()}</Button
                >
              {/if}
            </div>
            <pre class="rv-code">{loc.text}</pre>
          {:else}<small>{m.riscv_unmapped()}</small>{/each}
        </section>
      {/each}
    {/if}
  {:else}
    <div class="rv-card rv-stack">
      <h3>{m.riscv_provenance()}</h3>
      <code>{v.tools}</code>
      <small>Build SHA-256 · {v.build}</small>
      <small>Inputs SHA-256 · {f.inputs}</small>
      {#each [v.spike, v.verilator] as trace}
        {#if trace}
          <strong>{trace.tool} · {trace.complete ? m.riscv_complete() : m.riscv_partial()}</strong>
          {#each [['build', trace.build, v.build], ['ELF', trace.elf, f.elf], ['inputs', trace.inputs, f.inputs]] as pair}
            {#if pair[1] !== pair[2]}<code class="text-danger">{pair[0]} ≠ {pair[1]}</code>{/if}
          {/each}
        {/if}
      {/each}
    </div>
    <p>{m.riscv_receipt()}</p>
    {#each evidence as item}
      <section class="rv-card rv-stack">
        <div class="rv-split">
          <h3>{item.name}</h3>
          {#if !item.data}<small>{m.riscv_empty()}</small>
          {:else if item.data.build !== v.build}<strong class="text-danger"
              >{m.riscv_incompatible()}</strong
            >
          {:else if item.issue}<strong class="text-danger">{item.issue} · {m.riscv_check()}</strong>
          {:else}<small>{m.riscv_imported()}</small>{/if}
        </div>
        {#if item.data}
          {#each Object.entries(item.data) as [key, value]}
            <div class="rv-split">
              <small>{key}</small><code>{JSON.stringify(value)}</code>
              {#if openFile && !example && ['report', 'audit', 'correspondence'].includes(key) && typeof value === 'string'}
                <Button size="sm" variant="outline" onclick={() => openFile?.(value, 1)}
                  >{m.riscv_open()}</Button
                >
              {/if}
            </div>
          {/each}
        {:else}<code>{item.fields}</code>
        {/if}
      </section>
    {/each}
  {/if}
</div>
