import * as vscode from 'vscode';
import { v4 as uuidv4 } from 'uuid';
import { ShellbookEditorProvider } from './shellbookEditorProvider';
import { SSHConnectionManager } from './ssh/sshConnectionManager';
import { ShellbookFilesProvider } from './views/shellbookFilesProvider';
import { SSHStatusProvider } from './views/sshStatusProvider';
import { ShellbookDocument } from './model/types';

let sshManager: SSHConnectionManager;

export function activate(context: vscode.ExtensionContext): void {
  sshManager = new SSHConnectionManager();

  // Register the custom editor provider
  const provider = new ShellbookEditorProvider(context, sshManager);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      ShellbookEditorProvider.viewType,
      provider,
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: false
      }
    )
  );

  // Register sidebar tree views
  const filesProvider = new ShellbookFilesProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('shellNotebook.files', filesProvider)
  );

  const sshStatusProvider = new SSHStatusProvider(sshManager);
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('shellNotebook.sshStatus', sshStatusProvider)
  );

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand('shellNotebook.newFile', createNewShellbook),
    vscode.commands.registerCommand('shellNotebook.openFile', openShellbook),
    vscode.commands.registerCommand('shellNotebook.connectSSH', () => sshManager.promptConnect()),
    vscode.commands.registerCommand('shellNotebook.disconnectSSH', () => sshManager.disconnect()),
    vscode.commands.registerCommand('shellNotebook.refreshFiles', () => filesProvider.refresh())
  );

  // Refresh SSH status view when connection changes
  sshManager.onStatusChange(() => sshStatusProvider.refresh());

  // Watch for .shellbook file changes to refresh sidebar
  const watcher = vscode.workspace.createFileSystemWatcher('**/*.shellbook');
  watcher.onDidCreate(() => filesProvider.refresh());
  watcher.onDidDelete(() => filesProvider.refresh());
  watcher.onDidChange(() => filesProvider.refresh());
  context.subscriptions.push(watcher);

  // Register the SSH manager for disposal
  context.subscriptions.push(sshManager);
}

export function deactivate(): void {
  sshManager?.dispose();
}

async function createNewShellbook(): Promise<void> {
  const uri = await vscode.window.showSaveDialog({
    filters: { 'Shell Notebook': ['shellbook'] },
    title: 'Create New Shell Notebook'
  });

  if (!uri) {
    return;
  }

  const emptyDoc: ShellbookDocument = {
    version: 1,
    metadata: {
      createdAt: new Date().toISOString(),
      lastModifiedAt: new Date().toISOString()
    },
    lines: [{
      id: uuidv4(),
      content: '',
      locked: false,
      masks: [],
      executions: []
    }],
    sshProfile: null
  };

  const content = Buffer.from(JSON.stringify(emptyDoc, null, 2), 'utf-8');
  await vscode.workspace.fs.writeFile(uri, content);
  await vscode.commands.executeCommand('vscode.openWith', uri, ShellbookEditorProvider.viewType);
}

async function openShellbook(): Promise<void> {
  const uris = await vscode.window.showOpenDialog({
    filters: { 'Shell Notebook': ['shellbook'] },
    title: 'Open Shell Notebook',
    canSelectMany: false
  });

  if (uris && uris.length > 0) {
    await vscode.commands.executeCommand('vscode.openWith', uris[0], ShellbookEditorProvider.viewType);
  }
}
