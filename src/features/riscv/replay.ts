import report from './cycles.json';
export const study = report;
const frozen = JSON.stringify(report);

// V1 has a fixed budget, program suite, oracle and proof policy. Only accept
// replays of this exact experiment. An imported file never authorizes a run.
export function sameReplay(value: unknown) {
  return JSON.stringify(value) === frozen;
}
