<script lang="ts">
  import Fa from 'svelte-fa';
  import {
    faChevronLeft,
    faChevronRight,
    faFlag,
    faMagnifyingGlassMinus,
    faMagnifyingGlassPlus,
  } from '@fortawesome/free-solid-svg-icons';
  import { Button } from '$lib/components/ui/button';
  import { Slider } from '$lib/components/ui/slider';
  import { formatInteger } from '$lib/i18n/format';
  import { m } from '$shared/paraglide/messages.js';
  import {
    cycleAt,
    decodeInstruction,
    issueSignals,
    parseWaves,
    signals,
    stepEvent,
    waveLane,
    waveView,
  } from './waves';

  let {
    text,
    focus,
    vcd,
    mapped,
    routed,
  }: {
    text: string;
    focus?: number;
    vcd?: string;
    mapped?: string;
    routed?: string;
  } = $props();
  let source = $state<'rtl' | 'mapped' | 'routed'>('rtl');
  const gateTrace = $derived(
    source === 'routed' ? routed : source === 'mapped' ? mapped : undefined,
  );
  const rtl = $derived(parseWaves(text, vcd));
  const parsed = $derived(gateTrace ? parseWaves(gateTrace) : rtl);
  const samples = $derived(parsed ?? []);
  const pins = $derived(vcd && !gateTrace ? [...signals, ...issueSignals] : signals);
  const bypass = $derived(samples.findIndex((sample) => sample.issueBypass) + 1);
  const mismatch = $derived(focus && rtl?.[focus - 1] ? focus : undefined);
  // The captures share a cycle axis. Reset it only when the RTL input changes.
  let view = $derived(waveView(rtl?.length ?? 0, mismatch ?? 1));
  const { cycle, first, count } = $derived(view);
  const at = $derived(samples[cycle - 1]);
  const previous = $derived(stepEvent(samples, cycle, -1));
  const next = $derived(stepEvent(samples, cycle, 1));
  const position = $derived(
    m.riscv_waveCursor({ cycle: formatInteger(cycle), total: formatInteger(samples.length) }),
  );

  const ruler = 24;
  const row = 28;
  const height = $derived(ruler + row * pins.length);
  let width = $state(0);
  let slider = $state<HTMLElement | null>(null);
  const pitch = $derived(width / count);
  const stride = $derived(Math.max(1, 2 ** Math.ceil(Math.log2(48 / pitch))));
  const visible = $derived(samples.slice(first - 1, first - 1 + count));
  const hasFault = $derived(visible.some((sample) => sample.fault));
  const lanes = $derived(pins.map((signal) => waveLane(visible, signal, width)));
  const cursorX = $derived((cycle - first + 0.5) * pitch);

  function select(target: number) {
    view = waveView(samples.length, target, count, first);
  }

  function zoom(span: number) {
    view = waveView(samples.length, cycle, span);
  }

  function scrub(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    const svg = event.currentTarget;
    if (event.type === 'pointerdown' && event.button === 0) {
      event.preventDefault();
      svg.setPointerCapture(event.pointerId);
      slider?.focus({ preventScroll: true });
    }
    if (!svg.hasPointerCapture(event.pointerId)) return;
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width) return;
    const target = cycleAt(first, count, (event.clientX - bounds.left) / bounds.width);
    if (target !== cycle) select(target);
  }
</script>

<section class="rv-card rv-stack waves" aria-label={m.riscv_waves()}>
  <header class="rv-split">
    <h3>{m.riscv_waves()}</h3>
    {#if mapped}
      <div class="rv-row">
        <Button
          size="sm"
          variant="outline"
          active={!gateTrace}
          aria-pressed={!gateTrace}
          onclick={() => (source = 'rtl')}>TinyChip.sv</Button
        >
        <Button
          size="sm"
          variant="outline"
          active={source === 'mapped'}
          aria-pressed={source === 'mapped'}
          onclick={() => (source = 'mapped')}>TinyChip.mapped.v</Button
        >
        {#if routed}
          <Button
            size="sm"
            variant="outline"
            active={source === 'routed'}
            aria-pressed={source === 'routed'}
            onclick={() => (source = 'routed')}>routed.v</Button
          >
        {/if}
      </div>
    {/if}
    {#if at}
      <div class="rv-row">
        {#if bypass}
          <Button
            size="sm"
            variant="outline"
            active={cycle === bypass}
            onclick={() => select(bypass)}>issueBypass · {formatInteger(bypass)}</Button
          >
        {/if}
        {#if mismatch}
          <Button
            size="sm"
            variant="outline"
            tooltip={m.riscv_waveJump()}
            active={cycle === mismatch}
            onclick={() => select(mismatch)}
            ><Fa icon={faFlag} class="text-danger" /><span class="jump-text"
              >{m.riscv_waveJump()} ·</span
            >{formatInteger(mismatch)}</Button
          >
        {/if}
        <div class="flex gap-2">
          <div class="flex">
            <Button
              size="icon-sm"
              variant="ghost"
              tooltip={m.riscv_previous()}
              disabled={previous === cycle}
              onclick={() => select(previous)}><Fa icon={faChevronLeft} /></Button
            >
            <Button
              size="icon-sm"
              variant="ghost"
              tooltip={m.riscv_next()}
              disabled={next === cycle}
              onclick={() => select(next)}><Fa icon={faChevronRight} /></Button
            >
          </div>
          <div class="flex">
            <Button
              size="icon-sm"
              variant="ghost"
              tooltip={m.ui_zoomPanViewport_zoomOut_ariaLabel()}
              disabled={count === samples.length}
              onclick={() => zoom(count * 2)}><Fa icon={faMagnifyingGlassMinus} /></Button
            >
            <Button
              size="icon-sm"
              variant="ghost"
              tooltip={m.ui_zoomPanViewport_zoomIn_ariaLabel()}
              disabled={count === 1}
              onclick={() => zoom(Math.ceil(count / 2))}><Fa icon={faMagnifyingGlassPlus} /></Button
            >
          </div>
        </div>
      </div>
    {/if}
  </header>
  {#if !parsed}
    <p role="alert">{m.riscv_waveInvalid()}</p>
  {:else if !at}
    <p>{m.riscv_empty()}</p>
  {:else}
    <div class="rv-split">
      <strong class:text-danger={cycle === mismatch}>{position}</strong>
      <code>{decodeInstruction(at.insn) ?? '—'}</code>
    </div>
    <div
      class="scope"
      style:--ruler={ruler + 'px'}
      style:--row={row + 'px'}
      aria-live="polite"
      aria-atomic="true"
    >
      <span class="sr-only">{position}</span>
      <div class="legend" aria-hidden="true">
        {#each pins as signal}
          <div>{signal}</div>
        {/each}
      </div>
      <dl>
        {#each pins as signal}
          <div>
            <dt>{signal}</dt>
            <dd class:text-danger={signal === 'fault' && at.fault === 1}>
              {#if signal === 'retire' || signal === 'fault' || signal === 'issueValid' || signal === 'issueBypass'}{at[
                  signal
                ]}
              {:else if signal === 'rd'}x{at.rd}
              {:else}0x{at[signal]}{/if}
            </dd>
          </div>
        {/each}
      </dl>
      <div class="plot" bind:clientWidth={width}>
        <svg
          aria-hidden="true"
          width="100%"
          {height}
          onpointerdown={scrub}
          onpointermove={scrub}
          text-anchor="middle"
        >
          {#if width}
            {#each Array(Math.ceil(count / stride)) as _, i}
              {@const index = i * stride}
              {@const x = (index + 0.5) * pitch}
              {@const tick = formatInteger(first + index)}
              <path d={`M${index * pitch} ${ruler}V${height}`} stroke="var(--color-border)" />
              {#if Math.min(x, width - x) >= tick.length * 3.5}
                <text {x} y="14" fill="var(--color-muted-foreground)">{tick}</text>
              {/if}
            {/each}
            <rect
              x={cursorX - pitch / 2}
              y={ruler}
              width={pitch}
              height={height - ruler}
              fill="var(--color-selected)"
            />
            {#if mismatch && mismatch !== cycle && mismatch >= first && mismatch < first + count}
              {@const x = (mismatch - first + 0.5) * pitch}
              <path
                d={`M${x} ${ruler}V${height}`}
                stroke="var(--color-danger)"
                stroke-dasharray="4 3"
                stroke-width="2"
                stroke-opacity="0.6"
              />
            {/if}
            <g color={cycle === mismatch ? 'var(--color-danger)' : 'var(--color-foreground)'}>
              <path
                d={`M${cursorX} ${ruler}V${height}`}
                stroke="currentColor"
                stroke-opacity="0.55"
              />
              <path d={`M${cursorX} ${ruler + 4}l-5 -8h10Z`} fill="currentColor" />
            </g>
            {#each lanes as lane, i}
              <g transform={`translate(0 ${ruler + (i + 0.5) * row})`}>
                <path
                  d={lane.path}
                  class:text-danger={lane.signal === 'fault' && hasFault}
                  class:text-muted-foreground={lane.signal === 'fault' && !hasFault}
                  class:text-primary-ink={lane.signal !== 'fault'}
                  stroke="currentColor"
                  stroke-width={lane.bit ? 2 : 1.25}
                  fill={lane.bit ? 'none' : 'currentColor'}
                  fill-opacity="0.08"
                />
                {#each lane.labels as label}
                  <text
                    x={label.x}
                    y="4"
                    fill="var(--color-foreground)"
                    paint-order="stroke"
                    stroke="var(--color-card)"
                    stroke-width="2">{label.text}</text
                  >
                {/each}
              </g>
            {/each}
          {/if}
        </svg>
      </div>
    </div>
    <Slider
      bind:ref={slider}
      min={1}
      max={samples.length}
      value={cycle}
      disabled={samples.length === 1}
      onValueChange={select}
      aria-label={m.riscv_cycles()}
      aria-valuetext={position}
      formatValue={formatInteger}
    />
  {/if}
</section>

<style>
  .waves {
    container-type: inline-size;
  }
  .scope {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 12px;
    font: 12px / var(--row) var(--font-mono);
  }
  dl,
  .legend {
    padding-top: var(--ruler);
  }
  dl > div {
    display: flex;
    gap: 12px;
    justify-content: space-between;
  }
  dl {
    min-width: 26ch;
  }
  dt,
  .legend {
    color: var(--color-muted-foreground);
  }
  dd {
    user-select: text;
  }
  .legend {
    display: none;
  }
  .plot {
    grid-area: 1 / 2;
  }
  svg {
    display: block;
    font-size: 11px;
    cursor: crosshair;
    touch-action: pan-y;
    user-select: none;
  }
  @container (max-width: 560px) {
    .legend {
      display: block;
    }
    dl {
      grid-column: 1 / -1;
      grid-row: 2;
      display: flex;
      gap: 0 16px;
      flex-wrap: wrap;
      min-width: 0;
      padding-top: 8px;
    }
    dl > div {
      gap: 6px;
    }
  }
  @container (max-width: 360px) {
    .jump-text {
      display: none;
    }
  }
</style>
