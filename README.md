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

## Installation from Source

### Prerequisites

- [VS Code](https://code.visualstudio.com/) 1.80.0 or higher
- [Node.js](https://nodejs.org/) (LTS recommended)
- npm (comes with Node.js)

### Steps

1. **Clone the repository**

   ```bash
   git clone https://github.com/your-org/shell-notebook.git
   cd shell-notebook
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Build the extension**

   ```bash
   npm run compile
   ```

4. **Package as a `.vsix` file**

   ```bash
   npm run package
   ```

   This produces `shell-notebook-0.1.0.vsix` in the project root.

5. **Install the `.vsix` in VS Code**

   Using the CLI:

   ```bash
   code --install-extension shell-notebook-0.1.0.vsix
   ```

   Or via the UI:
   - Open VS Code
   - Go to **Extensions** (Ctrl+Shift+X)
   - Click the `···` menu at the top of the Extensions pane
   - Select **Install from VSIX...**
   - Choose the generated `.vsix` file

6. **Reload VS Code** — the extension activates automatically for `.shellbook` files.

## Development

```bash
# Install dependencies
npm install

# Compile (production build)
npm run compile

# Watch mode (rebuilds on file changes)
npm run watch

# Launch in VS Code Extension Development Host
# Press F5 in VS Code
```

> **Tip:** During development, use `F5` to launch the Extension Development Host — this loads the extension from source without needing to package or install a `.vsix`.

## Requirements

- VS Code 1.80.0 or higher
- Node.js (for local execution)
- SSH key or credentials (for remote execution)
