<script module lang="ts">
  import { definePreview } from '$lib/component-catalog/preview-definition';
  export const preview = definePreview<{ start: number }>({
    id: 'riscv',
    title: 'RISC-V workbench',
    defaultState: 'failure',
    states: {
      failure: { props: { start: 1 } },
      parent: { props: { start: 0 } },
      empty: { props: { start: -1 } },
    },
  });
</script>

<script lang="ts">
  import Workbench from './Workbench.svelte';
  let { start }: { start: number } = $props();
</script>

<div
  class="h-[min(900px,94vh)] min-h-[480px] w-full min-w-0 overflow-hidden rounded-xl border border-border"
>
  <Workbench {start} />
</div>
