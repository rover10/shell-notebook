import * as vscode from 'vscode';
import { ShellbookDocument } from '../model/types';

export function getWebviewContent(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  document: ShellbookDocument
): string {
  const styleUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'src', 'webview', 'assets', 'editor.css')
  );
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'src', 'webview', 'assets', 'editor.js')
  );
  const nonce = getNonce();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
  <link href="${styleUri}" rel="stylesheet">
  <title>Shell Notebook</title>
</head>
<body>
  <div id="toolbar">
    <div class="toolbar-left">
      <button id="btn-add-line" title="Add new line">+ Line</button>
      <button id="btn-mask" title="Mask selected text (Ctrl+Shift+M)">🔒 Mask</button>
      <button id="btn-unmask" title="Unmask selected text">🔓 Unmask</button>
    </div>
    <div class="toolbar-right">
      <button id="btn-ssh" title="SSH Connection">
        <span id="ssh-icon">⚡</span>
        <span id="ssh-label">Local</span>
      </button>
    </div>
  </div>
  <div id="editor-container"></div>
  <script nonce="${nonce}">
    const initialData = ${JSON.stringify(document)};
  </script>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
