import * as vscode from 'vscode';
import { SSHConnectionManager } from '../ssh/sshConnectionManager';

export class SSHStatusProvider implements vscode.TreeDataProvider<SSHStatusItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<SSHStatusItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly sshManager: SSHConnectionManager) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: SSHStatusItem): vscode.TreeItem {
    return element;
  }

  async getChildren(): Promise<SSHStatusItem[]> {
    const items: SSHStatusItem[] = [];

    if (this.sshManager.isConnected) {
      const hostItem = new SSHStatusItem(
        `Connected: ${this.sshManager.hostName}`,
        'connected',
        new vscode.ThemeIcon('vm-active', new vscode.ThemeColor('testing.iconPassed'))
      );
      items.push(hostItem);

      const disconnectItem = new SSHStatusItem(
        'Disconnect',
        'disconnect',
        new vscode.ThemeIcon('debug-disconnect')
      );
      disconnectItem.command = {
        command: 'shellNotebook.disconnectSSH',
        title: 'Disconnect SSH'
      };
      items.push(disconnectItem);
    } else {
      const statusItem = new SSHStatusItem(
        'Not connected',
        'disconnected',
        new vscode.ThemeIcon('vm-outline')
      );
      items.push(statusItem);

      const connectItem = new SSHStatusItem(
        'Connect to host...',
        'connect',
        new vscode.ThemeIcon('remote')
      );
      connectItem.command = {
        command: 'shellNotebook.connectSSH',
        title: 'Connect SSH'
      };
      items.push(connectItem);
    }

    return items;
  }
}

class SSHStatusItem extends vscode.TreeItem {
  constructor(
    label: string,
    public readonly contextValue: string,
    icon?: vscode.ThemeIcon
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
    if (icon) {
      this.iconPath = icon;
    }
  }
}
