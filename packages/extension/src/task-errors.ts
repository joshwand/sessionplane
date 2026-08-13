// Wording for the two delegated-task RPCs that can fail in ways the user has
// to act on differently. Kept free of the vscode module so it can be unit
// tested; chat-panel.ts posts whatever these return straight to the webview.

import { RpcErrorCodes } from '@vsagent/protocol';

import { DaemonRpcError } from './daemon-client.js';

/** A stop the daemon refused because the task had already settled. */
const STOP_TASK_ALREADY_FINISHED =
  'That task has already finished, so there was nothing left to stop.';

/** A stop the daemon refused because the session has no live runner. */
const STOP_TASK_NO_RUNNER =
  'This session has no running agent. Its tasks ended when the runner did.';

const STOP_TASK_UNSUPPORTED_DAEMON =
  'This daemon does not support stopping tasks yet. Restart the daemon to pick up the update.';

const SUBAGENT_TRANSCRIPT_MISSING =
  'No sidecar transcript exists for this subagent. A subagent writes one only once it starts working.';

const SUBAGENT_TRANSCRIPT_NO_RUNNER =
  'This session has no running agent, and no sidecar transcript was found for this subagent.';

const SUBAGENT_TRANSCRIPT_UNSUPPORTED_DAEMON =
  'This daemon does not support reading subagent transcripts yet. Restart the daemon to pick up the update.';

/**
 * The session the read was addressed to is gone from the daemon's index — a
 * transcript deleted or a daemon that has forgotten it since the panel opened.
 */
const SUBAGENT_TRANSCRIPT_SESSION_GONE =
  'This session is no longer known to the daemon, so its subagent transcripts cannot be read.';

/**
 * The daemon refused the arguments. Reachable when a row asks with neither an
 * agentId nor a toolUseId, which is a bug in this extension rather than
 * anything the user did — hence a plain statement instead of the daemon's own
 * wording, with the detail left to the log.
 */
const SUBAGENT_TRANSCRIPT_BAD_REQUEST =
  'This subagent could not be identified, so its transcript could not be read.';

/** Anything else. The raw failure goes to the log, not into the panel. */
const SUBAGENT_TRANSCRIPT_FAILED =
  'Could not read the subagent transcript. The vsagent log has the details.';

/** Human-readable text for a caught error: the message for Error instances, String() otherwise. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function rpcCode(error: unknown): number | undefined {
  return error instanceof DaemonRpcError ? error.code : undefined;
}

/**
 * What to tell the user about a refused `sessions.stopTask`.
 *
 * The two refusals a user can act on are told apart rather than folded into
 * one failure: a task that already settled needs nothing from them, while a
 * session with no runner means the whole turn is over and every other Cancel
 * on screen is equally dead.
 */
export function stopTaskFailureMessage(error: unknown): string {
  switch (rpcCode(error)) {
    case RpcErrorCodes.TaskNotFound:
      return STOP_TASK_ALREADY_FINISHED;
    case RpcErrorCodes.NotAttached:
      return STOP_TASK_NO_RUNNER;
    case RpcErrorCodes.MethodNotFound:
      return STOP_TASK_UNSUPPORTED_DAEMON;
    default:
      return `Could not stop the task: ${errorMessage(error)}`;
  }
}

/**
 * What to tell the user about a failed `sessions.subagentTranscript` read.
 *
 * Every code the daemon actually throws is answered here, including the two
 * that used to fall through and put a raw daemon string in the panel. The
 * default is a sentence rather than that string: chat-panel.ts logs the real
 * error on every one of these paths, so nothing is lost by keeping daemon
 * internals out of the transcript.
 */
export function subagentTranscriptFailureMessage(error: unknown): string {
  switch (rpcCode(error)) {
    case RpcErrorCodes.TaskNotFound:
      return SUBAGENT_TRANSCRIPT_MISSING;
    case RpcErrorCodes.SessionNotFound:
      return SUBAGENT_TRANSCRIPT_SESSION_GONE;
    case RpcErrorCodes.InvalidParams:
      return SUBAGENT_TRANSCRIPT_BAD_REQUEST;
    case RpcErrorCodes.NotAttached:
      return SUBAGENT_TRANSCRIPT_NO_RUNNER;
    case RpcErrorCodes.MethodNotFound:
      return SUBAGENT_TRANSCRIPT_UNSUPPORTED_DAEMON;
    default:
      return SUBAGENT_TRANSCRIPT_FAILED;
  }
}
