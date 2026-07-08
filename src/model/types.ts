export interface ShellbookDocument {
  version: number;
  metadata: DocumentMetadata;
  lines: ShellbookLine[];
  sshProfile: SSHProfile | null;
}

export interface DocumentMetadata {
  createdAt: string;
  lastModifiedAt: string;
}

export interface ShellbookLine {
  id: string;
  content: string;
  locked: boolean;
  masks: MaskRegion[];
  executions: Execution[];
}

export interface MaskRegion {
  start: number;
  end: number;
}

export interface Execution {
  id: string;
  command: string;
  timestamp: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  executedVia: 'local' | 'ssh';
  sshHost?: string;
}

export interface SSHProfile {
  host: string;
  port: number;
  username: string;
  authMethod: 'password' | 'key';
  privateKeyPath?: string;
}

// Message types: Webview -> Extension Host
export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'updateContent'; lineId: string; content: string }
  | { type: 'executeLine'; lineId: string }
  | { type: 'toggleLock'; lineId: string }
  | { type: 'maskRegion'; lineId: string; start: number; end: number }
  | { type: 'unmaskRegion'; lineId: string; start: number; end: number }
  | { type: 'addLine'; afterLineId: string }
  | { type: 'splitLine'; lineId: string; cursorOffset: number }
  | { type: 'deleteLine'; lineId: string }
  | { type: 'deleteLines'; lineIds: string[] }
  | { type: 'deleteSelection'; selections: Array<{ lineId: string; start: number; end: number }>; mergeRemainder: boolean }
  | { type: 'connectSSH' }
  | { type: 'disconnectSSH' }
  | { type: 'requestState' };

// Message types: Extension Host -> Webview
export type ExtensionMessage =
  | { type: 'documentUpdate'; document: ShellbookDocument }
  | { type: 'executionStarted'; lineId: string }
  | { type: 'executionResult'; lineId: string; execution: Execution }
  | { type: 'executionError'; lineId: string; error: string }
  | { type: 'sshStatusUpdate'; connected: boolean; host: string }
  | { type: 'lineError'; lineId: string; error: string };
