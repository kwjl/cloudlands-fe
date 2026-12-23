<script module lang="ts">
  import { definePreview } from '$lib/component-catalog/preview-definition';
  export const preview = definePreview<{
    start: number;
    showCycles?: boolean;
    showFactory?: boolean;
  }>({
    id: 'riscv',
    title: 'RISC-V workbench',
    defaultState: 'failure',
    states: {
      factory: { props: { start: -1, showFactory: true } },
      cycles: { props: { start: -1, showCycles: true } },
      failure: { props: { start: 1 } },
      parent: { props: { start: 0 } },
      empty: { props: { start: -1 } },
    },
  });
</script>

<script lang="ts">
  import Workbench from './Workbench.svelte';
  let {
    start,
    showCycles,
    showFactory,
  }: { start: number; showCycles?: boolean; showFactory?: boolean } = $props();
</script>

<div
  class="h-[min(900px,94vh)] min-h-[480px] w-full max-w-[calc(100vw-48px)] min-w-0 overflow-hidden rounded-xl border border-border"
>
  <Workbench {start} {showCycles} {showFactory} />
</div>
