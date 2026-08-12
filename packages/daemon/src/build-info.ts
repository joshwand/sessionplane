// Build identity of this daemon bundle. esbuild replaces __DAEMON_BUILD_ID__
// with a git short SHA (plus `-dirty`) and a build timestamp; unbundled dev
// runs (tsc + node out/main.js) have no such define and report DEV_BUILD_ID.

declare const __DAEMON_BUILD_ID__: string;

/** Reported when the daemon runs from tsc output rather than a stamped bundle. */
export const DEV_BUILD_ID = 'dev';

/** Package version reported in daemon.json, /healthz and daemon.status. */
export const DAEMON_VERSION = '0.0.1';

/** Name of the sidecar written next to the bundle, holding the same stamp. */
export const BUILD_SIDECAR_FILENAME = 'daemon-build.json';

export const BUILD_ID: string =
  typeof __DAEMON_BUILD_ID__ === 'string' ? __DAEMON_BUILD_ID__ : DEV_BUILD_ID;
