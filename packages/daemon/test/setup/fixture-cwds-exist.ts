// Most daemon tests build sessions from transcripts whose cwd is an invented
// path such as /Users/test/profile. Resume now refuses to spawn into a cwd
// that is not a directory, so this setup file makes the resolver accept the
// session's recorded cwd as-is. Tests of the resolver itself, and of the
// resume RPC's handling of missing directories, call
// vi.unmock('../src/resume-cwd.js') to get the real implementation.

import { vi } from 'vitest';

vi.mock('../../src/resume-cwd.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/resume-cwd.js')>()),
  resolveResumeCwd: (session: { project: { rootPath: string } }) => ({ cwd: session.project.rootPath }),
}));
