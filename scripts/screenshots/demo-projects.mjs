// Demo project definitions and session prompts for the README screenshots.

export const MODEL = 'haiku';
export const SCRATCH_ROOT = '/tmp/sessionplane-shots';
export const CLAUDE_TOOLS = 'Read,Edit,Write,Glob,Grep,Bash(cat:*),Bash(node:*),Bash(python3:*)';
// acceptEdits auto-approves read-only shell commands, so commands whose output shows the
// local account (file owners, user ids) must be denied explicitly.
export const DISALLOWED_TOOLS = 'Bash(ls:*),Bash(stat:*),Bash(id:*),Bash(whoami:*),Bash(find:*)';
export const PERMISSION_MODE = 'acceptEdits';
export const MAX_TURNS = '20';
export const SESSION_TIMEOUT_MS = 180_000;
export const GIT_IDENTITY = { name: 'Demo Author', email: 'demo@example.com' };

export const PROJECTS = [
  {
    name: 'todo-cli',
    files: {
      'package.json': JSON.stringify(
        { name: 'todo-cli', version: '0.1.0', type: 'module', bin: { todo: 'src/cli.js' } },
        null, 2) + '\n',
      'README.md': '# todo-cli\n\nA tiny command line todo list.\n\n    node src/cli.js add "buy milk"\n    node src/cli.js list\n',
      'src/store.js': `import fs from 'node:fs';

const FILE = 'todos.json';

export function load() {
  if (!fs.existsSync(FILE)) return [];
  return JSON.parse(fs.readFileSync(FILE, 'utf8'));
}

export function save(items) {
  fs.writeFileSync(FILE, JSON.stringify(items, null, 2));
}
`,
      'src/cli.js': `#!/usr/bin/env node
import { load, save } from './store.js';

const [cmd, ...rest] = process.argv.slice(2);
const items = load();

if (cmd === 'add') {
  items.push({ text: rest.join(' '), done: false });
  save(items);
} else if (cmd === 'list') {
  items.forEach((t, i) => console.log(\`\${i + 1}. [\${t.done ? 'x' : ' '}] \${t.text}\`));
} else {
  console.log('usage: todo add <text> | todo list');
}
`,
    },
    sessions: [
      'Read src/cli.js and src/store.js and explain in three short sentences how this CLI works.',
      'Add a "done <number>" command to src/cli.js that marks the numbered todo as done and saves it. Keep the change small, then stop.',
      'Update README.md to document the new "done" command with one example line. Edit only README.md.',
    ],
  },
  {
    name: 'word-stats',
    files: {
      'wordstats.py': `import sys
from collections import Counter


def count_words(text):
    return Counter(text.lower().split())


def main():
    counts = count_words(sys.stdin.read())
    for word, n in counts.most_common(10):
        print(f"{n:5d}  {word}")


if __name__ == "__main__":
    main()
`,
      'test_wordstats.py': `from wordstats import count_words


def test_counts_case_insensitively():
    assert count_words("A a b")["a"] == 2
`,
      'README.md': '# word-stats\n\nPrints the ten most common words read from stdin.\n',
    },
    sessions: [
      'Look at wordstats.py and tell me in two sentences what it does and one thing that could be improved.',
      'Strip leading and trailing punctuation from each word in count_words in wordstats.py, and add a test for it in test_wordstats.py. Do not run anything.',
    ],
  },
  {
    name: 'bakery-site',
    files: {
      'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Corner Bakery</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <h1>Corner Bakery</h1>
  <p>Fresh bread every morning.</p>
  <ul id="menu">
    <li>Sourdough</li>
    <li>Rye</li>
    <li>Croissant</li>
  </ul>
</body>
</html>
`,
      'style.css': `body { font-family: Georgia, serif; margin: 2rem auto; max-width: 40rem; }
h1 { color: #7a4b1e; }
`,
    },
    sessions: [
      'Add a footer to index.html with opening hours (Mon-Sat 7am to 3pm) and style it in style.css with a small grey font. Keep it brief.',
      'Suggest, in a short bulleted list, three accessibility improvements for index.html. Do not edit any files.',
    ],
  },
];
