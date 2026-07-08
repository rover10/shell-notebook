export interface ExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface IExecutor {
  execute(command: string): Promise<ExecutionResult>;
}
