import { runRunnerSupervisor, type RunnerSupervisorConfig } from './runner-supervisor.js';

if (process.argv[2] !== '--runner-supervisor') {
  throw new Error('runner-supervisor must be started by the daemon.');
}
const config = await new Promise<RunnerSupervisorConfig>((resolve, reject) => {
  process.once('message', (message) => resolve(message as RunnerSupervisorConfig));
  process.once('disconnect', () => reject(new Error('runner-supervisor launch configuration was not delivered')));
});
const { ready, finished } = await runRunnerSupervisor(config);
process.send?.(ready, () => process.disconnect());
await finished;
process.exit(0);
