import * as vscode from 'vscode';
import * as path from 'path';

export class ShellbookFilesProvider implements vscode.TreeDataProvider<ShellbookFileItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<ShellbookFileItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: ShellbookFileItem): vscode.TreeItem {
    return element;
  }

  async getChildren(): Promise<ShellbookFileItem[]> {
    if (!vscode.workspace.workspaceFolders) {
      return [];
    }

    const files = await vscode.workspace.findFiles('**/*.shellbook', '**/node_modules/**');
    return files.map(uri => new ShellbookFileItem(uri));
  }
}

class ShellbookFileItem extends vscode.TreeItem {
  constructor(public readonly uri: vscode.Uri) {
    const fileName = path.basename(uri.fsPath);
    super(fileName, vscode.TreeItemCollapsibleState.None);

    this.tooltip = uri.fsPath;
    this.description = vscode.workspace.asRelativePath(uri, false);
    this.iconPath = new vscode.ThemeIcon('file');

    this.command = {
      command: 'vscode.openWith',
      title: 'Open Shell Notebook',
      arguments: [uri, 'shellNotebook.editor']
    };

    this.contextValue = 'shellbookFile';
  }
}
