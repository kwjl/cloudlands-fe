import { appClient } from '$lib/client';
import { store } from '$store/renderer/store';
import {
  createScriptDefinitionRequested,
  startScriptRequested,
  stopScriptRequested,
} from '$store/renderer/slices/scripts/scripts-slice';
import { layoutCommand, readLayout } from './layout';
import { command, readRun, type Runner } from './factory';

// Bind to the workspace at launch, even when the active tab changes mid-build.
// Each command gets its own script and attempt directory. No imported command is executed.
export function factoryRunner(workspaceId: string): Runner {
  async function read(file: string) {
    const record = await appClient.files.read(workspaceId, file);
    if (!record || record.truncated || record.isBinary || record.originalContent == null)
      throw Error(file);
    return record.originalContent;
  }
  async function launch(name: string, cmd: string) {
    if (!cmd) throw Error('design.json');
    const script = await store.dispatch(
      createScriptDefinitionRequested(workspaceId, {
        name,
        command: cmd,
        mode: 'command',
        purpose: 'oneOff',
        category: 'build',
      }),
    );
    if (!script?.id || script.command !== cmd) throw Error('script.create');
    store.dispatch(startScriptRequested(workspaceId, script.id));
    return script.id;
  }
  return {
    start: (design, id) =>
      launch('TinyChip · ' + design.name + ' · ' + id.slice(0, 8), command(design, id)),
    layout: (result, attempt) => readLayout(read, result, attempt),
    route: (id, attempt, repairLoads) =>
      launch('OpenROAD · ' + id.slice(0, 8), layoutCommand(id, attempt, repairLoads)),
    status: (id) => appClient.scripts.status(workspaceId, id),
    log: (id) => appClient.scripts.output(workspaceId, id, 10),
    stop(id) {
      store.dispatch(stopScriptRequested(workspaceId, id));
    },
    read,
    async restore(id, expected) {
      return readRun(read, id ?? (await read('.dev/designs/latest')).trim(), expected);
    },
  };
}
