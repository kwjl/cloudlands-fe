<script lang="ts">
  import Fa from 'svelte-fa';
  import {
    faPlay,
    faPause,
    faChevronRight,
    faChevronLeft,
  } from '@fortawesome/free-solid-svg-icons';
  import { Button } from '$lib/components/ui/button';
  import { m } from '$shared/paraglide/messages.js';
  import type { Variant, EventRow, compare } from './run';
  let {
    v,
    rows,
    cursor,
    hart,
    select,
    play,
    pause,
    playing,
    status,
    navigate,
    mapping,
    choose,
  }: {
    v: Variant;
    rows: ReturnType<typeof compare>['rows'][number][];
    cursor: number;
    hart: number;
    select: (i: number) => void;
    play: () => void;
    pause: () => void;
    playing: boolean;
    status: string;
    navigate: (name: string) => void;
    mapping?: string;
    choose: (n: number) => void;
  } = $props();
  const at = $derived(rows[cursor]);
  function step(i: number) {
    pause();
    select(i);
  }
  function summary(e?: EventRow) {
    if (!e) return '—';
    return (
      [
        e.write ? 'x' + e.write.rd + ' ← ' + e.write.value : '',
        e.trap ? 'trap ' + e.trap : '',
        e.memory ? [e.memory.op, e.memory.address, e.memory.value].join(' ') : '',
      ]
        .filter(Boolean)
        .join(' · ') || e.insn
    );
  }
  function detail(e?: EventRow) {
    return e
      ? [e.pc, e.insn, e.privilege, summary(e), 'cycle ' + (e.cycle ?? '—')].join(' · ')
      : '—';
  }
</script>

<div class="rv-stack">
  <div class="rv-split">
    <div class="rv-row">
      {#each Array(v.cores) as _, i}
        <Button
          size="sm"
          variant="ghost"
          active={i === hart}
          aria-pressed={i === hart}
          onclick={() => choose(i)}>Hart {i}</Button
        >
      {/each}
    </div>
    <small>{status} · {rows.length} {m.riscv_events()}</small>
  </div>
  {#if at}
    <div class="rv-card rv-stack">
      <div class="rv-split">
        <div class="rv-row">
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={m.riscv_previous()}
            disabled={cursor === 0}
            onclick={() => step(cursor - 1)}><Fa icon={faChevronLeft} /></Button
          >
          <Button size="sm" onclick={play} disabled={rows.length < 2}
            ><Fa icon={playing ? faPause : faPlay} />{playing
              ? m.riscv_pause()
              : m.riscv_replay()}</Button
          >
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={m.riscv_next()}
            disabled={cursor >= rows.length - 1}
            onclick={() => step(cursor + 1)}><Fa icon={faChevronRight} /></Button
          >
        </div>
        <code aria-live="polite" class:text-danger={!!at.diff}
          >h{hart} #{at.order} · {at.diff ?? '='}</code
        >
      </div>
      <div class="rv-table">
        <table>
          <thead><tr><th>#</th><th>PC</th><th>Spike</th><th>Verilator</th></tr></thead>
          <tbody>
            {#each rows.slice(Math.max(0, cursor - 3), cursor + 5) as row, i (row.order)}
              <tr class:current={row === at} class:text-danger={!!row.diff}>
                <td
                  ><Button
                    size="sm"
                    variant="ghost"
                    active={row === at}
                    aria-pressed={row === at}
                    onclick={() => step(Math.max(0, cursor - 3) + i)}>#{row.order}</Button
                  ></td
                >
                <td>{row.a?.pc ?? row.b?.pc}</td><td>{summary(row.a)}</td><td>{summary(row.b)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#each [[v.spike?.tool, detail(at.a)], [v.verilator?.tool, detail(at.b)]] as item}
        <div class="rv-stack"><strong>{item[0]}</strong><code>{item[1]}</code></div>
      {/each}
      <div class="rv-row">
        <Button size="sm" variant="outline" onclick={() => navigate('sources')}
          >{mapping ?? m.riscv_unmapped()} → {m.riscv_sources()}</Button
        >
        <Button size="sm" variant="primary" onclick={() => navigate('improve')}
          >{m.riscv_handoff()}</Button
        >
      </div>
    </div>
  {:else}
    <div class="rv-card rv-stack">
      <p>{status}</p>
      <Button onclick={() => navigate('evidence')}>{m.riscv_evidence()}</Button>
    </div>
  {/if}
</div>
