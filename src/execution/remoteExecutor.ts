import { IExecutor, ExecutionResult } from './executor';
import { SSHConnectionManager } from '../ssh/sshConnectionManager';

export class RemoteExecutor implements IExecutor {
  constructor(private sshManager: SSHConnectionManager) {}

  async execute(command: string): Promise<ExecutionResult> {
    return this.sshManager.executeCommand(command);
  }
}
