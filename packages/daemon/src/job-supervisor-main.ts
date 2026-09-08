import { runJobSupervisor, type SupervisorLaunchConfig } from './job-supervisor.js';

if (process.argv[2] !== '--job-supervisor') {
  throw new Error('job-supervisor must be started by the daemon.');
}
const config = await new Promise<SupervisorLaunchConfig>((resolve, reject) => {
  process.once('message', (message) => resolve(message as SupervisorLaunchConfig));
  process.once('disconnect', () => reject(new Error('job-supervisor launch configuration was not delivered')));
});
await runJobSupervisor(config);
