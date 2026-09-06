# vsagent

Manage coding-agent sessions (Claude Code and friends) from VS Code: browse every session on the machine, resume and chat with streaming output, approve permissions inline, and keep sessions running after the editor quits via a standalone daemon.

Session chats use VS Code's native Find widget (`Cmd+F` / `Ctrl+F`), which searches the messages currently rendered in the virtualized chat window. Use the sidebar transcript search when you need to search the full persisted session history.

Distributed privately as a VSIX attached to GitHub Releases on [joshwand/vsagent](https://github.com/joshwand/vsagent). To install or update on a machine with `gh` authenticated:

```sh
gh release download -R joshwand/vsagent --pattern '*.vsix' -O /tmp/vsagent.vsix --clobber
code --install-extension /tmp/vsagent.vsix
```

See the repository README for the release process.
