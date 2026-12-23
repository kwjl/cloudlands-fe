<script lang="ts">
  import { writable } from 'svelte/store';
  import { store } from '$store/renderer/store';
  import { selectWorkspaceById } from '$store/renderer/slices/workspace/workspace-selectors';
  import { openTabInRightmostColumnRequested } from '$store/renderer/slices/panel-layout/panel-layout-slice';
  import { createNotePersistRequested } from '$store/renderer/slices/workspace-notes/workspace-notes-slice';
  import { NoteVisibility } from '$shared/types';
  import { m } from '$shared/paraglide/messages.js';
  import { factoryRunner } from '$features/riscv/factory-transport';
  import Workbench from '$features/riscv/Workbench.svelte';
  import type { TabTypeComponentProps } from './registry';

  let { workspaceId, layoutId }: TabTypeComponentProps = $props();
  const id = writable('');
  $effect.pre(() => id.set(workspaceId));
  const workspace = selectWorkspaceById(id);

  function openFile(filePath: string, line: number) {
    store.dispatch(
      openTabInRightmostColumnRequested(layoutId ?? workspaceId, {
        type: 'file',
        workspaceId,
        filePath,
        title: filePath.split('/').pop() ?? filePath,
        closable: true,
        data: { line, jumpTimestamp: Date.now() },
      }),
    );
  }
  async function save(packet: string, tasks = false) {
    const target = workspaceId;
    const title = m.riscv_handoff();
    const noteId = await store.dispatch(
      createNotePersistRequested(target, {
        title,
        content: tasks ? packet : '```json\n' + packet + '\n```',
        visibility: NoteVisibility.Private,
        tags: ['riscv'],
      }),
    );
    if (!noteId) return false;
    if (target === workspaceId)
      store.dispatch(
        openTabInRightmostColumnRequested(layoutId ?? target, {
          type: 'note',
          workspaceId: target,
          noteId,
          title,
          closable: true,
        }),
      );
    return true;
  }
</script>

{#if $workspace?.id === workspaceId}
  {#key workspaceId}
    <Workbench
      workspace={$workspace.title}
      runner={factoryRunner(workspaceId)}
      team={(content) => save(content, true)}
      {save}
      {openFile}
    />
  {/key}
{/if}
