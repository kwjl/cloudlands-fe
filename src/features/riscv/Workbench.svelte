<script lang="ts">
  import { untrack } from 'svelte';
  import Fa from 'svelte-fa';
  import { faCube, faArrowUpFromBracket } from '@fortawesome/free-solid-svg-icons';
  import { Button } from '$lib/components/ui/button';
  import { FileInput } from '$lib/components/ui/file-input';
  import { m } from '$shared/paraglide/messages.js';
  import example from './example.json';
  import { maxBytes, parseImport, runSchema, type Run, type Receipt } from './run';
  import Cycles from './Cycles.svelte';
  import Factory from './Factory.svelte';
  import type { Runner } from './factory';
  import Session from './Session.svelte';
  import './workbench.css';

  let {
    workspace,
    start = -1,
    showCycles = false,
    showFactory = false,
    runner,
    team,
    save,
    openFile,
  }: {
    workspace?: string;
    start?: number;
    showCycles?: boolean;
    showFactory?: boolean;
    runner?: Runner;
    team?: (text: string) => Promise<boolean>;
    save?: (packet: string) => Promise<boolean>;
    openFile?: (file: string, line: number) => void;
  } = $props();
  const initial = untrack(() => start);
  const uid = $props.id();
  const sample = runSchema.parse(example);
  let run = $state.raw<Run | undefined>(initial >= 0 ? sample : undefined);
  let factory = $state(untrack(() => showFactory));
  let cycles = $state(untrack(() => showCycles));
  let index = $state(Math.max(0, initial));
  let receipt = $state.raw<Receipt>();
  let error = $state('');
  let picker: { openPicker: () => void };
  let files = $state<FileList>();
  let loading = $state(false);
  function load(data?: Run, selected = 0) {
    factory = false;
    cycles = false;
    run = data;
    index = selected;
    error = '';
    receipt = undefined;
  }
  async function read(input?: FileList) {
    const file = input?.[0];
    if (!file || loading) return;
    loading = true;
    try {
      if (file.size > maxBytes) {
        error = '2 MiB';
        return;
      }
      const result = parseImport(await file.text());
      if ('error' in result) {
        error = result.error;
        return;
      }
      if ('cycles' in result) {
        error = '';
        factory = false;
        cycles = true;
      } else if ('receipt' in result) {
        load();
        receipt = result.receipt;
      } else load(result.run);
    } catch {
      error = 'JSON';
    } finally {
      loading = false;
      files = undefined;
    }
  }
</script>

<section class="riscv" aria-label={m.riscv_title()}>
  <header class="rv-bar">
    <div class="rv-row">
      <Fa icon={faCube} class="text-primary-ink" size="lg" />
      <strong>{m.riscv_title()}</strong>
      {#if workspace}<small class="truncate">{workspace}</small>{/if}
    </div>
    <div class="rv-row">
      <Button
        size="sm"
        variant="outline"
        active={factory}
        aria-pressed={factory}
        onclick={() => {
          factory = !factory;
          cycles = false;
          error = '';
        }}>{m.riscv_factory()}</Button
      >
      <Button
        size="sm"
        variant="outline"
        active={cycles}
        aria-pressed={cycles}
        onclick={() => {
          factory = false;
          cycles = !cycles;
          error = '';
        }}>Lean 4 · Sail · RSI</Button
      >
      {#if !cycles && !factory && run?.synthetic}<span class="rv-tag text-warning-ink"
          >{m.riscv_example()}</span
        >
      {:else if !cycles && !factory && (run || receipt)}<span class="rv-tag"
          >{m.riscv_imported()}</span
        >{/if}
      <FileInput
        id={uid}
        bind:this={picker}
        bind:files
        hiddenHost
        accept=".json"
        onFilesChange={read}
      />
      <Button size="sm" variant="outline" {loading} onclick={() => picker.openPicker()}>
        <Fa icon={faArrowUpFromBracket} />{m.riscv_import()}
      </Button>
      {#if !cycles && !factory && (run || receipt)}<Button
          size="sm"
          variant="ghost"
          onclick={() => load()}>{m.riscv_clear()}</Button
        >{/if}
    </div>
  </header>
  {#if error}<p class="rv-alert" role="alert">
      {error === 'replay' ? m.riscv_cycleFrozen() : m.riscv_invalid() + ' · ' + error}
    </p>{/if}
  <div hidden={!factory}><Factory {runner} {openFile} {team} /></div>
  {#if cycles}<Cycles {save} {openFile} />{/if}
  <div hidden={cycles || factory} class="min-h-0">
    {#if run}
      <div class="rv-bar bg-surface-1">
        <div class="rv-row">
          {#each run.variants as variant, i (variant.run)}
            <Button
              size="sm"
              variant="ghost"
              active={index === i}
              aria-pressed={index === i}
              onclick={() => (index = i)}
            >
              {variant.config} · {variant.run}
            </Button>
          {/each}
        </div>
        <code>{run.revision}</code>
      </div>
      {#each run.variants as selected, i (selected)}
        <div hidden={index !== i}>
          <Session
            variant={selected}
            baseline={run.variants[0]}
            revision={run.revision}
            example={run.synthetic}
            active={!cycles && !factory && index === i}
            {save}
            {openFile}
          />
        </div>
      {/each}
    {:else if receipt}
      <div class="rv-body rv-stack">
        <h2>{receipt.tool} · {receipt.run}</h2>
        <strong>{receipt.status === 'dry_run' ? m.riscv_dry() : receipt.status}</strong>
        <p>{m.riscv_receipt()}</p>
        {#each receipt.artifacts as file}<code>{file}</code>{/each}
      </div>
    {:else}
      <div class="rv-empty rv-stack">
        <Fa icon={faCube} size="2x" class="text-primary-ink" />
        <h2>{m.riscv_empty()}</h2>
        <p>{m.riscv_format()}</p>
        <Button variant="primary" onclick={() => (factory = true)}>{m.riscv_create()}</Button>
        <Button variant="outline" onclick={() => load(sample, 1)}>{m.riscv_load()}</Button>
      </div>
    {/if}
  </div>
</section>
