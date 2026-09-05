/** A warning for a newly observed Codex availability/version state. */
export interface CodexStatus {
  state: 'available' | 'not-installed' | 'signed-out' | 'error';
  message?: string;
  versionWarning?: string;
}
export function codexStatusNotice(status: CodexStatus | undefined): string | undefined {
  if (status === undefined) return undefined;
  if (status.state === 'available') return status.versionWarning;
  const reason = status.message ?? ({
    'not-installed': 'Codex CLI is not installed.',
    'signed-out': 'Codex needs sign-in. Run codex login in a terminal.',
    error: 'Codex could not connect.',
  }[status.state]);
  return `${reason} Codex session history is unavailable.`;
}
export function codexStatusNotifier(notify: (message: string) => void): (status: CodexStatus | undefined) => void {
  let previous: string | undefined;
  return (status) => {
    const notice = codexStatusNotice(status);
    if (notice !== undefined && notice !== previous) notify(notice);
    previous = notice;
  };
}
