# Shell Notebook - VS Code Extension

A custom text editor for running shell commands interactively. Supports SSH connections, secret masking, line locking, and execution history.

## Features

### 🖊️ Editable Command Lines
- Write and edit shell commands directly in the editor
- Each line is independently executable
- Press `Enter` to add a new line, `Backspace` on empty line to delete

### ▶️ Command Execution with History
- Click the play button or press `Ctrl+Enter` to execute a line
- Each execution's output (stdout/stderr), exit code, and duration are captured
- A counter badge on the right shows how many times a line has been run
- Click the counter to expand/collapse the execution history panel

### 🔌 SSH Connection
- Connect to remote hosts to execute commands remotely
- Supports manual connection (host, user, password/key file)
- Reads `~/.ssh/config` to offer saved hosts
- SSH status indicator in the toolbar

### 🔒 Line Locking
- Click the lock icon on the left gutter to lock/unlock a line
- Locked lines cannot be edited or deleted
- Prevents accidental modification of critical commands

### 🙈 Secret Masking
- Select text and press `Ctrl+Shift+M` to mask it
- Masked text displays as `••••••` in the editor
- The actual value is preserved in the file (for execution)
- Right-click for context menu options to mask/unmask

## Usage

1. Create a new `.shellbook` file: `Shell Notebook: New File` from the command palette
2. Or create a file with `.shellbook` extension — it opens automatically in Shell Notebook editor
3. Type commands, one per line
4. Press `Ctrl+Enter` to execute the current line
5. Click the counter badge to see execution history

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Enter` | Run current line |
| `Ctrl+Shift+M` | Mask/unmask selected text |
| `Enter` | Add new line below |
| `Backspace` (empty line) | Delete current line |

## File Format

Shell Notebook uses `.shellbook` files (JSON format) that store:
- Line content and order
- Lock state per line
- Mask regions per line
- Full execution history per line
- SSH profile (if configured)

## Development

```bash
# Install dependencies
npm install

# Compile
npm run compile

# Watch mode
npm run watch

# Launch in VS Code Extension Development Host
# Press F5 in VS Code
```

## Requirements

- VS Code 1.80.0 or higher
- Node.js (for local execution)
- SSH key or credentials (for remote execution)
