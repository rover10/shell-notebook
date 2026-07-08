import * as vscode from 'vscode';
import { v4 as uuidv4 } from 'uuid';
import { ShellbookDocument, ShellbookLine, WebviewMessage, Execution } from './model/types';
import { getWebviewContent } from './webview/webviewContent';
import { SSHConnectionManager } from './ssh/sshConnectionManager';
import { LocalExecutor } from './execution/localExecutor';
import { RemoteExecutor } from './execution/remoteExecutor';
import { IExecutor } from './execution/executor';

export class ShellbookEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = 'shellNotebook.editor';

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly sshManager: SSHConnectionManager
  ) {}

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'src', 'webview', 'assets')
      ]
    };

    // Parse document
    const model = this.parseDocument(document);

    // Set HTML content
    webviewPanel.webview.html = getWebviewContent(
      webviewPanel.webview,
      this.context.extensionUri,
      model
    );

    // Track whether a document change was triggered by the webview itself
    let suppressNextDocUpdate = false;

    // Function to apply document edits and optionally notify webview
    const updateDocument = (updatedModel: ShellbookDocument, notifyWebview = true) => {
      updatedModel.metadata.lastModifiedAt = new Date().toISOString();
      const json = JSON.stringify(updatedModel, null, 2);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        document.uri,
        new vscode.Range(0, 0, document.lineCount, 0),
        json
      );
      suppressNextDocUpdate = true;
      // Send update to webview FIRST (before applyEdit) so it renders immediately
      if (notifyWebview) {
        postMessage({ type: 'documentUpdate', document: updatedModel });
      }
      vscode.workspace.applyEdit(edit);
    };

    // Function to send message to webview
    const postMessage = (msg: unknown) => {
      webviewPanel.webview.postMessage(msg);
    };

    // Handle messages from webview
    const messageDisposable = webviewPanel.webview.onDidReceiveMessage(
      async (message: WebviewMessage) => {
        const currentModel = this.parseDocument(document);
        await this.handleMessage(message, currentModel, updateDocument, postMessage);
      }
    );

    // Listen for text document changes (external edits, undo/redo)
    // Only push updates to webview when changes come from OUTSIDE (e.g., git, undo/redo)
    const changeDisposable = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() === document.uri.toString() && e.contentChanges.length > 0) {
        if (suppressNextDocUpdate) {
          suppressNextDocUpdate = false;
          return;
        }
        const updatedModel = this.parseDocument(document);
        postMessage({ type: 'documentUpdate', document: updatedModel });
      }
    });

    // Listen for SSH status changes
    const sshDisposable = this.sshManager.onStatusChange((status) => {
      postMessage({ type: 'sshStatusUpdate', connected: status.connected, host: status.host });
    });

    // Send initial SSH status
    postMessage({
      type: 'sshStatusUpdate',
      connected: this.sshManager.isConnected,
      host: this.sshManager.hostName
    });

    // Clean up on dispose
    webviewPanel.onDidDispose(() => {
      messageDisposable.dispose();
      changeDisposable.dispose();
      sshDisposable.dispose();
    });
  }

  private async handleMessage(
    message: WebviewMessage,
    model: ShellbookDocument,
    updateDocument: (model: ShellbookDocument, notifyWebview?: boolean) => void,
    postMessage: (msg: unknown) => void
  ): Promise<void> {
    switch (message.type) {
      case 'ready':
        postMessage({ type: 'documentUpdate', document: model });
        break;

      case 'updateContent': {
        const line = model.lines.find(l => l.id === message.lineId);
        if (!line) { return; }
        if (line.locked) {
          postMessage({ type: 'lineError', lineId: message.lineId, error: 'Line is locked. Unlock it first.' });
          postMessage({ type: 'documentUpdate', document: model });
          return;
        }
        line.content = message.content;
        // Trim masks that exceed new content length
        line.masks = line.masks.filter(m => m.start < message.content.length).map(m => ({
          start: m.start,
          end: Math.min(m.end, message.content.length)
        }));
        // Don't notify webview — user is typing, webview already has the content
        updateDocument(model, false);
        break;
      }

      case 'executeLine': {
        const line = model.lines.find(l => l.id === message.lineId);
        if (!line || !line.content.trim()) { return; }

        postMessage({ type: 'executionStarted', lineId: message.lineId });

        const executor: IExecutor = this.sshManager.isConnected
          ? new RemoteExecutor(this.sshManager)
          : new LocalExecutor();

        const startTime = Date.now();

        try {
          const result = await executor.execute(line.content);
          const execution: Execution = {
            id: uuidv4(),
            command: line.content,
            timestamp: new Date().toISOString(),
            stdout: result.stdout,
            stderr: result.stderr,
            exitCode: result.exitCode,
            durationMs: Date.now() - startTime,
            executedVia: this.sshManager.isConnected ? 'ssh' : 'local',
            sshHost: this.sshManager.isConnected ? this.sshManager.hostName : undefined
          };
          line.executions.push(execution);
          updateDocument(model, false);
          postMessage({ type: 'executionResult', lineId: message.lineId, execution });
        } catch (err: unknown) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          postMessage({ type: 'executionError', lineId: message.lineId, error: errorMessage });
        }
        break;
      }

      case 'toggleLock': {
        const line = model.lines.find(l => l.id === message.lineId);
        if (!line) { return; }
        line.locked = !line.locked;
        updateDocument(model);
        break;
      }

      case 'maskRegion': {
        const line = model.lines.find(l => l.id === message.lineId);
        if (!line) { return; }

        // Add the new mask region and merge all overlapping masks
        line.masks.push({ start: message.start, end: message.end });
        line.masks = this.mergeMasks(line.masks);
        updateDocument(model);
        break;
      }

      case 'unmaskRegion': {
        const line = model.lines.find(l => l.id === message.lineId);
        if (!line) { return; }

        // Remove mask coverage in the specified region
        // Split or shrink existing masks that overlap with [start, end)
        const newMasks: Array<{start: number; end: number}> = [];
        for (const mask of line.masks) {
          if (mask.end <= message.start || mask.start >= message.end) {
            // No overlap - keep as-is
            newMasks.push(mask);
          } else {
            // Overlap - split around the unmask region
            if (mask.start < message.start) {
              newMasks.push({ start: mask.start, end: message.start });
            }
            if (mask.end > message.end) {
              newMasks.push({ start: message.end, end: mask.end });
            }
          }
        }
        line.masks = newMasks;
        updateDocument(model);
        break;
      }

      case 'addLine': {
        const idx = model.lines.findIndex(l => l.id === message.afterLineId);
        const newLine: ShellbookLine = {
          id: uuidv4(),
          content: '',
          locked: false,
          masks: [],
          executions: []
        };
        if (idx >= 0) {
          model.lines.splice(idx + 1, 0, newLine);
        } else {
          model.lines.push(newLine);
        }
        updateDocument(model);
        break;
      }

      case 'splitLine': {
        const line = model.lines.find(l => l.id === message.lineId);
        if (!line || line.locked) { return; }
        const idx = model.lines.indexOf(line);
        const offset = message.cursorOffset;

        // Save original masks before modifying
        const originalMasks = [...line.masks];

        // Text after cursor goes to the new line
        const textBefore = line.content.slice(0, offset);
        const textAfter = line.content.slice(offset);

        // Masks for the new line (those that extend past the split point)
        const newLineMasks = originalMasks
          .filter(m => m.end > offset)
          .map(m => ({ start: Math.max(0, m.start - offset), end: m.end - offset }));

        // Update current line — keep only masks within textBefore
        line.content = textBefore;
        line.masks = originalMasks
          .filter(m => m.start < offset)
          .map(m => ({ start: m.start, end: Math.min(m.end, offset) }));

        // Create new line with text after cursor
        const newLine: ShellbookLine = {
          id: uuidv4(),
          content: textAfter,
          locked: false,
          masks: newLineMasks,
          executions: []
        };

        model.lines.splice(idx + 1, 0, newLine);
        updateDocument(model);
        break;
      }

      case 'deleteLine': {
        const line = model.lines.find(l => l.id === message.lineId);
        if (!line) { return; }
        if (line.locked) {
          postMessage({ type: 'lineError', lineId: message.lineId, error: 'Cannot delete a locked line.' });
          return;
        }
        model.lines = model.lines.filter(l => l.id !== message.lineId);
        // Always keep at least one line
        if (model.lines.length === 0) {
          model.lines.push({
            id: uuidv4(),
            content: '',
            locked: false,
            masks: [],
            executions: []
          });
        }
        updateDocument(model);
        break;
      }

      case 'deleteLines': {
        const idsToDelete = new Set(message.lineIds);
        // Filter out locked lines from deletion
        model.lines = model.lines.filter(l => {
          if (idsToDelete.has(l.id)) {
            return l.locked; // Keep if locked
          }
          return true; // Keep if not in delete set
        });
        // Always keep at least one line
        if (model.lines.length === 0) {
          model.lines.push({
            id: uuidv4(),
            content: '',
            locked: false,
            masks: [],
            executions: []
          });
        }
        updateDocument(model);
        break;
      }

      case 'deleteSelection': {
        const sels = message.selections.filter(s => {
          const l = model.lines.find(line => line.id === s.lineId);
          return l && !l.locked;
        });
        if (sels.length === 0) { break; }

        if (sels.length === 1) {
          // Single line partial delete
          const sel = sels[0];
          const line = model.lines.find(l => l.id === sel.lineId)!;
          line.content = line.content.slice(0, sel.start) + line.content.slice(sel.end);
          line.masks = this.adjustMasksAfterDelete(line.masks, sel.start, sel.end);
          updateDocument(model);
        } else if (message.mergeRemainder) {
          // Multi-line delete with merge:
          // Keep text BEFORE selection on first line + text AFTER selection on last line → merged into first line
          // Remove all middle lines entirely
          const firstSel = sels[0];
          const lastSel = sels[sels.length - 1];
          const firstLine = model.lines.find(l => l.id === firstSel.lineId)!;
          const lastLine = model.lines.find(l => l.id === lastSel.lineId)!;

          const textBefore = firstLine.content.slice(0, firstSel.start);
          const textAfter = lastLine.content.slice(lastSel.end);

          // Merge into first line
          firstLine.content = textBefore + textAfter;
          // Keep masks before the cut on first line
          firstLine.masks = firstLine.masks.filter(m => m.end <= firstSel.start);
          // Shift masks from after the cut on last line
          const lastLineMasksAfter = lastLine.masks
            .filter(m => m.start >= lastSel.end)
            .map(m => ({ start: textBefore.length + (m.start - lastSel.end), end: textBefore.length + (m.end - lastSel.end) }));
          firstLine.masks = [...firstLine.masks, ...lastLineMasksAfter];

          // Remove all lines in selection except the first
          const idsToRemove = new Set(sels.slice(1).map(s => s.lineId));
          model.lines = model.lines.filter(l => !idsToRemove.has(l.id));
        } else {
          // Multi-line delete without merge (each line keeps its remainder)
          for (const sel of sels) {
            const line = model.lines.find(l => l.id === sel.lineId)!;
            const isFullLine = sel.start === 0 && sel.end >= line.content.length;
            if (isFullLine) {
              model.lines = model.lines.filter(l => l.id !== sel.lineId);
            } else {
              line.content = line.content.slice(0, sel.start) + line.content.slice(sel.end);
              line.masks = this.adjustMasksAfterDelete(line.masks, sel.start, sel.end);
            }
          }
        }

        // Always keep at least one line
        if (model.lines.length === 0) {
          model.lines.push({
            id: uuidv4(),
            content: '',
            locked: false,
            masks: [],
            executions: []
          });
        }
        updateDocument(model);
        break;
      }

      case 'connectSSH':
        await this.sshManager.promptConnect();
        break;

      case 'disconnectSSH':
        this.sshManager.disconnect();
        break;

      case 'requestState':
        postMessage({ type: 'documentUpdate', document: model });
        break;
    }
  }

  private parseDocument(document: vscode.TextDocument): ShellbookDocument {
    const text = document.getText();
    if (!text.trim()) {
      return this.createEmptyDocument();
    }
    try {
      return JSON.parse(text) as ShellbookDocument;
    } catch {
      vscode.window.showErrorMessage('Failed to parse .shellbook file. Creating a new document.');
      return this.createEmptyDocument();
    }
  }

  private createEmptyDocument(): ShellbookDocument {
    return {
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
  }

  private adjustMasksAfterDelete(masks: Array<{start: number; end: number}>, delStart: number, delEnd: number): Array<{start: number; end: number}> {
    const delLen = delEnd - delStart;
    return masks
      .map(m => {
        if (m.end <= delStart) { return m; }
        if (m.start >= delEnd) { return { start: m.start - delLen, end: m.end - delLen }; }
        // Overlapping — remove
        return null;
      })
      .filter((m): m is {start: number; end: number} => m !== null);
  }

  private mergeMasks(masks: Array<{start: number; end: number}>): Array<{start: number; end: number}> {
    if (masks.length <= 1) { return masks; }
    const sorted = [...masks].sort((a, b) => a.start - b.start);
    const merged: Array<{start: number; end: number}> = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      const last = merged[merged.length - 1];
      if (sorted[i].start <= last.end) {
        // Overlapping or adjacent — merge
        last.end = Math.max(last.end, sorted[i].end);
      } else {
        merged.push(sorted[i]);
      }
    }
    return merged;
  }
}
