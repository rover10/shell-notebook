export interface SSHHostEntry {
  host: string;
  hostname: string;
  port?: number;
  user?: string;
  identityFile?: string;
}

export interface SSHConnectionStatus {
  connected: boolean;
  host: string;
}
