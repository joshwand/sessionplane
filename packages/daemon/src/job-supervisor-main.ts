import { runJobSupervisor, type SupervisorLaunch } from './job-supervisor.js';

if (process.argv[2] !== '--job-supervisor') {
  throw new Error('job-supervisor must be started by the daemon.');
}
const config = await new Promise<Omit<SupervisorLaunch, 'supervisorScript'>>((resolve, reject) => {
  process.once('message', (message) => resolve(message as Omit<SupervisorLaunch, 'supervisorScript'>));
  process.once('disconnect', () => reject(new Error('job-supervisor launch configuration was not delivered')));
});
await runJobSupervisor(config);
