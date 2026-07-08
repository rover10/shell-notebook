import { exec } from 'child_process';
import { IExecutor, ExecutionResult } from './executor';

export class LocalExecutor implements IExecutor {
  async execute(command: string): Promise<ExecutionResult> {
    return new Promise((resolve) => {
      exec(command, {
        timeout: 30000,
        maxBuffer: 1024 * 1024 * 5, // 5MB
        shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/bash'
      }, (error, stdout, stderr) => {
        resolve({
          stdout: stdout || '',
          stderr: stderr || '',
          exitCode: error ? (error.code ?? 1) : 0
        });
      });
    });
  }
}
