import { Client, ConnectConfig } from 'ssh2';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { parseSSHConfig } from './sshConfigParser';
import { SSHConnectionStatus } from './types';
import { ExecutionResult } from '../execution/executor';

export class SSHConnectionManager implements vscode.Disposable {
  private client: Client | null = null;
  private connected = false;
  private currentHost = '';

  private readonly _onStatusChange = new vscode.EventEmitter<SSHConnectionStatus>();
  readonly onStatusChange = this._onStatusChange.event;

  get isConnected(): boolean {
    return this.connected;
  }

  get hostName(): string {
    return this.currentHost;
  }

  async promptConnect(): Promise<void> {
    const sshConfigPath = path.join(os.homedir(), '.ssh', 'config');
    const options: vscode.QuickPickItem[] = [
      { label: '$(edit) Enter manually...', description: 'Type host, user, auth details' }
    ];

    if (fs.existsSync(sshConfigPath)) {
      const hosts = parseSSHConfig(sshConfigPath);
      for (const h of hosts) {
        options.push({
          label: `$(server) ${h.host}`,
          description: `${h.user || 'default'}@${h.hostname}:${h.port || 22}`
        });
      }
    }

    const pick = await vscode.window.showQuickPick(options, {
      title: 'SSH Connection',
      placeHolder: 'Select a host or enter manually'
    });
    if (!pick) {
      return;
    }

    let config: ConnectConfig;
    if (pick.label.includes('Enter manually')) {
      const manualConfig = await this.promptManualConfig();
      if (!manualConfig) {
        return;
      }
      config = manualConfig;
    } else {
      const hostName = pick.label.replace('$(server) ', '');
      const hostConfig = await this.configFromSSHConfig(hostName);
      if (!hostConfig) {
        return;
      }
      config = hostConfig;
    }

    await this.connect(config);
  }

  private async promptManualConfig(): Promise<ConnectConfig | null> {
    const host = await vscode.window.showInputBox({
      prompt: 'Hostname or IP address',
      placeHolder: 'e.g., 192.168.1.100 or myserver.com'
    });
    if (!host) {
      return null;
    }

    const username = await vscode.window.showInputBox({
      prompt: 'Username',
      value: os.userInfo().username
    });
    if (!username) {
      return null;
    }

    const portStr = await vscode.window.showInputBox({
      prompt: 'Port',
      value: '22'
    });
    const port = parseInt(portStr || '22', 10);

    const authMethod = await vscode.window.showQuickPick(
      ['Password', 'SSH Key File'],
      { title: 'Authentication Method' }
    );
    if (!authMethod) {
      return null;
    }

    const config: ConnectConfig = { host, username, port };

    if (authMethod === 'Password') {
      const password = await vscode.window.showInputBox({
        prompt: 'Password',
        password: true
      });
      if (!password) {
        return null;
      }
      config.password = password;
    } else {
      const keyUri = await vscode.window.showOpenDialog({
        defaultUri: vscode.Uri.file(path.join(os.homedir(), '.ssh')),
        title: 'Select SSH Private Key File',
        canSelectMany: false
      });
      if (!keyUri || keyUri.length === 0) {
        return null;
      }
      config.privateKey = fs.readFileSync(keyUri[0].fsPath);
      const passphrase = await vscode.window.showInputBox({
        prompt: 'Key passphrase (leave empty if none)',
        password: true
      });
      if (passphrase) {
        config.passphrase = passphrase;
      }
    }

    return config;
  }

  private async configFromSSHConfig(hostAlias: string): Promise<ConnectConfig | null> {
    const sshConfigPath = path.join(os.homedir(), '.ssh', 'config');
    const hosts = parseSSHConfig(sshConfigPath);
    const entry = hosts.find(h => h.host === hostAlias);
    if (!entry) {
      vscode.window.showErrorMessage(`SSH host "${hostAlias}" not found in config`);
      return null;
    }

    const config: ConnectConfig = {
      host: entry.hostname,
      port: entry.port || 22,
      username: entry.user || os.userInfo().username
    };

    if (entry.identityFile) {
      const resolvedPath = entry.identityFile.replace(/^~/, os.homedir());
      try {
        config.privateKey = fs.readFileSync(resolvedPath);
      } catch (err) {
        vscode.window.showErrorMessage(`Cannot read key file: ${resolvedPath}`);
        return null;
      }
      const passphrase = await vscode.window.showInputBox({
        prompt: `Passphrase for ${entry.identityFile} (leave empty if none)`,
        password: true
      });
      if (passphrase) {
        config.passphrase = passphrase;
      }
    } else {
      const password = await vscode.window.showInputBox({
        prompt: `Password for ${entry.user || 'user'}@${entry.hostname}`,
        password: true
      });
      if (!password) {
        return null;
      }
      config.password = password;
    }

    return config;
  }

  async connect(config: ConnectConfig): Promise<void> {
    // Disconnect existing connection first
    if (this.connected) {
      this.disconnect();
    }

    return new Promise<void>((resolve, reject) => {
      this.client = new Client();
      this.client
        .on('ready', () => {
          this.connected = true;
          this.currentHost = config.host || 'unknown';
          this._onStatusChange.fire({ connected: true, host: this.currentHost });
          vscode.window.showInformationMessage(`SSH connected to ${this.currentHost}`);
          resolve();
        })
        .on('error', (err) => {
          this.connected = false;
          this.currentHost = '';
          this._onStatusChange.fire({ connected: false, host: '' });
          vscode.window.showErrorMessage(`SSH connection failed: ${err.message}`);
          reject(err);
        })
        .on('close', () => {
          if (this.connected) {
            this.connected = false;
            this.currentHost = '';
            this._onStatusChange.fire({ connected: false, host: '' });
            vscode.window.showWarningMessage('SSH connection closed');
          }
        })
        .connect(config);
    });
  }

  async executeCommand(command: string): Promise<ExecutionResult> {
    if (!this.client || !this.connected) {
      throw new Error('Not connected via SSH');
    }

    return new Promise((resolve, reject) => {
      this.client!.exec(command, (err, stream) => {
        if (err) {
          return reject(err);
        }

        let stdout = '';
        let stderr = '';

        stream
          .on('close', (code: number) => {
            resolve({ stdout, stderr, exitCode: code ?? 0 });
          })
          .on('data', (data: Buffer) => {
            stdout += data.toString();
          })
          .stderr.on('data', (data: Buffer) => {
            stderr += data.toString();
          });
      });
    });
  }

  disconnect(): void {
    if (this.client) {
      this.client.end();
      this.client = null;
    }
    this.connected = false;
    this.currentHost = '';
    this._onStatusChange.fire({ connected: false, host: '' });
  }

  dispose(): void {
    this.disconnect();
    this._onStatusChange.dispose();
  }
}
