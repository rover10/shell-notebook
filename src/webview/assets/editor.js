// @ts-nocheck
(function () {
  // VS Code API
  const vscode = acquireVsCodeApi();

  // State
  let state = initialData;
  let expandedPanels = new Set();
  let contextMenu = null;
  let activeEditLineId = null; // Tracks the line currently being typed in
  let focusLineIdAfterRender = null; // Line to focus after next render (e.g., new line from Enter)
  let focusCursorOffsetAfterRender = 0; // Cursor offset to set after focus
  let selectedLineIds = new Set(); // Multi-select: tracks selected line IDs (for gutter selection)

  // Icons
  const ICON_LOCK_OPEN = '🔓';
  const ICON_LOCK_CLOSED = '🔒';
  const ICON_PLAY = '▶';
  const ICON_SPINNER = '⟳';
  const ICON_DELETE = '✕';

  // Initialize
  function initialize() {
    const savedState = vscode.getState();
    if (savedState) {
      state = savedState;
    }
    renderAll();
    setupToolbar();
    setupGlobalEvents();
    vscode.postMessage({ type: 'ready' });
  }

  // Setup toolbar
  function setupToolbar() {
    const addLineBtn = document.getElementById('btn-add-line');
    addLineBtn.addEventListener('click', () => {
      const lastLine = state.lines[state.lines.length - 1];
      if (lastLine) {
        vscode.postMessage({ type: 'addLine', afterLineId: lastLine.id });
      }
    });

    // Mask button - uses mousedown to preserve selection
    const maskBtn = document.getElementById('btn-mask');
    maskBtn.addEventListener('mousedown', (e) => {
      e.preventDefault(); // Prevent button click from stealing focus/selection
    });
    maskBtn.addEventListener('click', () => {
      handleMaskSelection();
    });

    // Unmask button
    const unmaskBtn = document.getElementById('btn-unmask');
    unmaskBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });
    unmaskBtn.addEventListener('click', () => {
      handleUnmaskAtCursor();
    });

    const sshBtn = document.getElementById('btn-ssh');
    sshBtn.addEventListener('click', () => {
      if (sshBtn.classList.contains('connected')) {
        vscode.postMessage({ type: 'disconnectSSH' });
      } else {
        vscode.postMessage({ type: 'connectSSH' });
      }
    });
  }

  // Setup global events
  function setupGlobalEvents() {
    // Escape key clears selection
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && selectedLineIds.size > 0) {
        selectedLineIds.clear();
        renderAll();
      }

      // When in cross-line selection mode (no active edit line), handle Shift+Arrow to extend
      if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !activeEditLineId) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
          // Let browser handle extending the native selection — don't prevent default
          // since content is non-editable, browser will extend across elements
        }
      }
    });

    // Close context menu on click outside
    document.addEventListener('click', (e) => {
      if (contextMenu && !contextMenu.contains(e.target)) {
        closeContextMenu();
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      // Ctrl+Enter to run focused line
      if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        const focused = document.activeElement;
        if (focused && focused.classList.contains('content')) {
          const lineId = focused.dataset.lineId;
          if (lineId) {
            vscode.postMessage({ type: 'executeLine', lineId });
          }
        }
      }

      // Ctrl+Shift+M to mask selection
      if (e.ctrlKey && e.shiftKey && (e.key === 'M' || e.key === 'm')) {
        e.preventDefault();
        handleMaskSelection();
      }

      // Delete/Backspace to delete gutter-selected lines
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLineIds.size > 0) {
        const focused = document.activeElement;
        const isEditingContent = focused && focused.contentEditable === 'true';
        if (!isEditingContent) {
          e.preventDefault();
          vscode.postMessage({ type: 'deleteLines', lineIds: Array.from(selectedLineIds) });
          selectedLineIds.clear();
        }
      }

      // Delete/Backspace with native multi-line text selection
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLineIds.size === 0) {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          const contentDivs = document.querySelectorAll('.content');
          const selections = [];

          for (const div of contentDivs) {
            if (!range.intersectsNode(div)) {
              if (selections.length > 0) break; // Past the selection
              continue;
            }

            const lineId = div.dataset.lineId;
            const lineData = state.lines.find(l => l.id === lineId);
            if (!lineData) continue;

            // Calculate start offset within this div
            const divRange = document.createRange();
            divRange.selectNodeContents(div);

            let startInDiv = 0;
            if (range.compareBoundaryPoints(Range.START_TO_START, divRange) > 0) {
              const preRange = document.createRange();
              preRange.selectNodeContents(div);
              preRange.setEnd(range.startContainer, range.startOffset);
              startInDiv = preRange.toString().length;
            }

            // Calculate end offset within this div
            let endInDiv = lineData.content.length;
            if (range.compareBoundaryPoints(Range.END_TO_END, divRange) < 0) {
              const preRange = document.createRange();
              preRange.selectNodeContents(div);
              preRange.setEnd(range.endContainer, range.endOffset);
              endInDiv = preRange.toString().length;
            }

            selections.push({ lineId, start: startInDiv, end: endInDiv });
          }

          if (selections.length > 0) {
            e.preventDefault();
            // Set focus to the first affected line at the start of the deleted region
            focusLineIdAfterRender = selections[0].lineId;
            focusCursorOffsetAfterRender = selections[0].start;
            vscode.postMessage({ type: 'deleteSelection', selections, mergeRemainder: true });
            sel.removeAllRanges();
          }
        }
      }
    });

    // Intercept copy event to copy real plain text (handles masked text and multi-line)
    document.addEventListener('copy', (e) => {
      // Gutter-selected lines: copy all
      if (selectedLineIds.size > 0) {
        const lines = state.lines.filter(l => selectedLineIds.has(l.id));
        const plainText = lines.map(l => l.content).join('\n');
        e.clipboardData.setData('text/plain', plainText);
        e.preventDefault();
        return;
      }

      // Native text selection — get real content from state (handles masked text)
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;

      // Find all content divs that intersect the selection
      const range = sel.getRangeAt(0);
      const contentDivs = document.querySelectorAll('.content');
      let copyText = '';
      let foundStart = false;

      for (const div of contentDivs) {
        if (!range.intersectsNode(div)) {
          if (foundStart) break; // Past the selection
          continue;
        }
        foundStart = true;
        const lineId = div.dataset.lineId;
        const lineData = state.lines.find(l => l.id === lineId);
        if (!lineData) continue;

        // Determine the portion of this line that's selected
        const divRange = document.createRange();
        divRange.selectNodeContents(div);

        // Get start offset within this div
        let startInDiv = 0;
        if (range.compareBoundaryPoints(Range.START_TO_START, divRange) > 0) {
          const preRange = document.createRange();
          preRange.selectNodeContents(div);
          preRange.setEnd(range.startContainer, range.startOffset);
          startInDiv = preRange.toString().length;
        }

        // Get end offset within this div
        let endInDiv = lineData.content.length;
        if (range.compareBoundaryPoints(Range.END_TO_END, divRange) < 0) {
          const preRange = document.createRange();
          preRange.selectNodeContents(div);
          preRange.setEnd(range.endContainer, range.endOffset);
          endInDiv = preRange.toString().length;
        }

        if (copyText) copyText += '\n';
        copyText += lineData.content.slice(startInDiv, endInDiv);
      }

      if (copyText) {
        e.clipboardData.setData('text/plain', copyText);
        e.preventDefault();
      }
    });
  }

  // Render all lines
  function renderAll() {
    const container = document.getElementById('editor-container');
    container.innerHTML = '';
    state.lines.forEach((line, index) => {
      const lineEl = renderLine(line, index);
      container.appendChild(lineEl);

      // Response panel
      const panel = renderResponsePanel(line);
      container.appendChild(panel);
    });
  }

  // Render a single line
  function renderLine(line, index) {
    const row = document.createElement('div');
    row.className = 'line-row' + (line.locked ? ' locked' : '') +
      (selectedLineIds.has(line.id) ? ' selected' : '');
    row.dataset.lineId = line.id;

    // Gutter click for whole-line selection (used for delete operations)
    row.addEventListener('mousedown', (e) => {
      const target = e.target;
      const isGutter = target.classList.contains('line-number') ||
        target.classList.contains('gutter') || target.classList.contains('lock-icon-display');
      if (isGutter) {
        e.preventDefault();
        if (e.shiftKey && selectedLineIds.size > 0) {
          // Range select from last to this
          const lastId = Array.from(selectedLineIds).pop();
          const startIdx = state.lines.findIndex(l => l.id === lastId);
          const from = Math.min(startIdx, index);
          const to = Math.max(startIdx, index);
          for (let i = from; i <= to; i++) {
            selectedLineIds.add(state.lines[i].id);
          }
        } else {
          selectedLineIds.clear();
          selectedLineIds.add(line.id);
        }
        renderAll();
      } else if (selectedLineIds.size > 0) {
        // Clicking content clears gutter selection
        selectedLineIds.clear();
        renderAll();
      }
    });

    // Gutter
    const gutter = document.createElement('div');
    gutter.className = 'gutter';

    // Only show lock icon if this line is locked
    if (line.locked) {
      const lockIcon = document.createElement('span');
      lockIcon.className = 'lock-icon-display';
      lockIcon.textContent = ICON_LOCK_CLOSED;
      lockIcon.title = 'Line is locked (right-click to unlock)';
      gutter.appendChild(lockIcon);
    }

    const lineNum = document.createElement('span');
    lineNum.className = 'line-number';
    lineNum.textContent = String(index + 1);

    // Right-click on gutter (line number) for lock/unlock
    gutter.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showContextMenu(e.clientX, e.clientY, line);
    });

    gutter.appendChild(lineNum);

    // Content
    const content = document.createElement('div');
    content.className = 'content' + (line.locked ? ' locked-line' : '');
    // Start as non-editable so native text selection works across lines
    // Becomes editable on click (single click without drag)
    content.contentEditable = (activeEditLineId === line.id && !line.locked) ? 'true' : 'false';
    content.spellcheck = false;
    content.dataset.lineId = line.id;
    content.innerHTML = renderMaskedContent(line.content, line.masks);

    // Handle input changes
    if (!line.locked) {
      // Single click activates edit mode for this line
      content.addEventListener('click', (e) => {
        if (content.contentEditable !== 'true') {
          // Enter edit mode
          activeEditLineId = line.id;
          content.contentEditable = 'true';
          content.focus();
          // Place cursor at click position
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0) {
            // Browser may have already set the cursor from the click
          }
        }
        if (selectedLineIds.size > 0) {
          selectedLineIds.clear();
        }
      });

      content.addEventListener('focus', () => {
        activeEditLineId = line.id;
        content.contentEditable = 'true';
      });

      content.addEventListener('blur', () => {
        if (activeEditLineId === line.id) {
          activeEditLineId = null;
        }
        // Exit edit mode so native selection can span across lines again
        content.contentEditable = 'false';
      });

      content.addEventListener('input', (e) => {
        const newContent = e.target.textContent || '';
        // Update local state immediately (no re-render needed)
        const localLine = state.lines.find(l => l.id === line.id);
        if (localLine) {
          localLine.content = newContent;
          vscode.setState(state);
        }
        // Tell extension host to persist; this won't echo back (notifyWebview=false on host)
        vscode.postMessage({
          type: 'updateContent',
          lineId: line.id,
          content: newContent
        });
      });

      // Handle Enter, Backspace, and Arrow keys
      content.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.ctrlKey && !e.shiftKey) {
          e.preventDefault();
          // Get cursor position to split line
          const sel = window.getSelection();
          let cursorOffset = content.textContent.length; // default: end
          if (sel && sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            const preRange = document.createRange();
            preRange.selectNodeContents(content);
            preRange.setEnd(range.startContainer, range.startOffset);
            cursorOffset = preRange.toString().length;
          }
          activeEditLineId = null;
          focusLineIdAfterRender = '__next_after__' + line.id;
          vscode.postMessage({ type: 'splitLine', lineId: line.id, cursorOffset });
        }
        // Backspace on empty line to delete - focus previous line
        if (e.key === 'Backspace' && !content.textContent) {
          e.preventDefault();
          activeEditLineId = null;
          const idx = state.lines.findIndex(l => l.id === line.id);
          if (idx > 0) {
            focusLineIdAfterRender = state.lines[idx - 1].id;
          }
          vscode.postMessage({ type: 'deleteLine', lineId: line.id });
        }
        // Arrow Up - move to previous line (without Shift)
        if (e.key === 'ArrowUp' && !e.shiftKey) {
          const idx = state.lines.findIndex(l => l.id === line.id);
          if (idx > 0) {
            e.preventDefault();
            const prevLineId = state.lines[idx - 1].id;
            const prevEl = document.querySelector(`.content[data-line-id="${prevLineId}"]`);
            if (prevEl) {
              activeEditLineId = prevLineId;
              prevEl.contentEditable = 'true';
              content.contentEditable = 'false';
              prevEl.focus();
              restoreCursor(prevEl, (prevEl.textContent || '').length);
            }
          }
        }
        // Arrow Down - move to next line (without Shift)
        if (e.key === 'ArrowDown' && !e.shiftKey) {
          const idx = state.lines.findIndex(l => l.id === line.id);
          if (idx < state.lines.length - 1) {
            e.preventDefault();
            const nextLineId = state.lines[idx + 1].id;
            const nextEl = document.querySelector(`.content[data-line-id="${nextLineId}"]`);
            if (nextEl) {
              activeEditLineId = nextLineId;
              nextEl.contentEditable = 'true';
              content.contentEditable = 'false';
              nextEl.focus();
              restoreCursor(nextEl, 0);
            }
          }
        }
        // Shift+ArrowUp - extend selection to previous line
        if (e.key === 'ArrowUp' && e.shiftKey) {
          const idx = state.lines.findIndex(l => l.id === line.id);
          if (idx > 0) {
            e.preventDefault();
            // Get current cursor position as anchor
            const sel = window.getSelection();
            let anchorNode = sel ? sel.anchorNode : null;
            let anchorOffset = sel ? sel.anchorOffset : 0;
            // Save anchor info before switching to non-editable
            const cursorInfo = getNodeAndOffset(content, getCursorOffset(content));

            // Switch to non-editable for cross-line selection
            content.contentEditable = 'false';
            activeEditLineId = null;

            // Target: beginning of previous line
            const prevEl = document.querySelector(`.content[data-line-id="${state.lines[idx - 1].id}"]`);
            if (prevEl && sel) {
              const focusInfo = getNodeAndOffset(prevEl, 0);
              if (cursorInfo.node && focusInfo.node) {
                sel.setBaseAndExtent(cursorInfo.node, cursorInfo.offset, focusInfo.node, focusInfo.offset);
              }
            }
          }
        }
        // Shift+ArrowDown - extend selection to next line
        if (e.key === 'ArrowDown' && e.shiftKey) {
          const idx = state.lines.findIndex(l => l.id === line.id);
          if (idx < state.lines.length - 1) {
            e.preventDefault();
            const sel = window.getSelection();
            const cursorInfo = getNodeAndOffset(content, getCursorOffset(content));

            content.contentEditable = 'false';
            activeEditLineId = null;

            const nextEl = document.querySelector(`.content[data-line-id="${state.lines[idx + 1].id}"]`);
            if (nextEl && sel) {
              const endOffset = (nextEl.textContent || '').length;
              const focusInfo = getNodeAndOffset(nextEl, endOffset);
              if (cursorInfo.node && focusInfo.node) {
                sel.setBaseAndExtent(cursorInfo.node, cursorInfo.offset, focusInfo.node, focusInfo.offset);
              }
            }
          }
        }
      });
    }

    // Double-click: select word only (no trailing spaces)
    content.addEventListener('dblclick', (e) => {
      e.preventDefault();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;

      // Get cursor position in the text
      const range = sel.getRangeAt(0);
      const preRange = document.createRange();
      preRange.selectNodeContents(content);
      preRange.setEnd(range.startContainer, range.startOffset);
      const cursorPos = preRange.toString().length;

      const text = line.content;
      if (!text || cursorPos >= text.length) return;

      // Find word boundaries (non-space characters)
      let wordStart = cursorPos;
      let wordEnd = cursorPos;

      // Expand left to find start of word
      while (wordStart > 0 && text[wordStart - 1] !== ' ') {
        wordStart--;
      }
      // Expand right to find end of word
      while (wordEnd < text.length && text[wordEnd] !== ' ') {
        wordEnd++;
      }

      if (wordStart === wordEnd) return;

      // Set selection to the word only
      restoreSelection(content, wordStart, wordEnd);
    });

    // Context menu for masking
    content.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showContextMenu(e.clientX, e.clientY, line);
    });

    // Actions
    const actions = document.createElement('div');
    actions.className = 'actions';

    const runBtn = document.createElement('button');
    runBtn.className = 'run-btn';
    runBtn.textContent = ICON_PLAY;
    runBtn.title = 'Run this line (Ctrl+Enter)';
    runBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'executeLine', lineId: line.id });
    });

    const counterBadge = document.createElement('button');
    const count = line.executions.length;
    counterBadge.className = 'counter-badge' + (count === 0 ? ' hidden' : '');
    counterBadge.textContent = count > 0 ? String(count) : '';
    counterBadge.title = `${count} execution${count !== 1 ? 's' : ''} - click to show/hide`;
    counterBadge.addEventListener('click', () => {
      toggleResponsePanel(line.id);
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'delete-btn';
    deleteBtn.textContent = ICON_DELETE;
    deleteBtn.title = 'Delete line';
    deleteBtn.addEventListener('click', () => {
      if (line.locked) {
        return; // Can't delete locked line
      }
      vscode.postMessage({ type: 'deleteLine', lineId: line.id });
    });

    actions.appendChild(runBtn);
    actions.appendChild(counterBadge);
    actions.appendChild(deleteBtn);

    row.appendChild(gutter);
    row.appendChild(content);
    row.appendChild(actions);

    return row;
  }

  // Render masked content
  function renderMaskedContent(text, masks) {
    if (!masks || masks.length === 0) {
      return escapeHtml(text);
    }

    // Sort masks by start position
    const sorted = [...masks].sort((a, b) => a.start - b.start);
    let result = '';
    let lastEnd = 0;

    for (const mask of sorted) {
      // Clamp mask to text bounds
      const start = Math.min(mask.start, text.length);
      const end = Math.min(mask.end, text.length);

      if (start > lastEnd) {
        result += escapeHtml(text.slice(lastEnd, start));
      }

      const maskedLen = end - start;
      if (maskedLen > 0) {
        result += `<span class="masked-text" data-start="${start}" data-end="${end}">` +
          'x'.repeat(maskedLen) + '</span>';
      }
      lastEnd = end;
    }

    if (lastEnd < text.length) {
      result += escapeHtml(text.slice(lastEnd));
    }

    return result;
  }

  // Render a single execution entry
  function renderExecutionEntry(exec) {
    const entry = document.createElement('div');
    entry.className = 'history-entry';

    // Show the command that was executed
    if (exec.command) {
      const cmdLine = document.createElement('div');
      cmdLine.className = 'history-command';
      cmdLine.textContent = '$ ' + exec.command;
      entry.appendChild(cmdLine);
    }

    const header = document.createElement('div');
    header.className = 'history-header';

    const timestamp = document.createElement('span');
    timestamp.className = 'timestamp';
    timestamp.textContent = new Date(exec.timestamp).toLocaleString();

    const exitCode = document.createElement('span');
    exitCode.className = 'exit-code ' + (exec.exitCode === 0 ? 'success' : 'error');
    exitCode.textContent = `exit: ${exec.exitCode}`;

    const duration = document.createElement('span');
    duration.className = 'duration';
    duration.textContent = `${exec.durationMs}ms`;

    const via = document.createElement('span');
    via.className = 'via';
    via.textContent = exec.executedVia + (exec.sshHost ? ` (${exec.sshHost})` : '');

    header.appendChild(timestamp);
    header.appendChild(exitCode);
    header.appendChild(duration);
    header.appendChild(via);
    entry.appendChild(header);

    if (exec.stdout) {
      const stdout = document.createElement('pre');
      stdout.className = 'history-stdout';
      stdout.textContent = exec.stdout;
      entry.appendChild(stdout);
    }

    if (exec.stderr) {
      const stderr = document.createElement('pre');
      stderr.className = 'history-stderr';
      stderr.textContent = exec.stderr;
      entry.appendChild(stderr);
    }

    return entry;
  }

  // Render response panel: ALL hidden by default, click counter badge to show
  function renderResponsePanel(line) {
    const panel = document.createElement('div');
    panel.className = 'response-panel';
    panel.dataset.lineId = line.id;

    const executions = line.executions;
    if (!executions || executions.length === 0) {
      panel.classList.add('collapsed');
      return panel;
    }

    // Hidden by default — only visible when user clicks the counter badge
    const isVisible = expandedPanels.has(line.id);
    if (!isVisible) {
      panel.classList.add('collapsed');
      return panel;
    }

    // Show the latest execution
    const latest = executions[executions.length - 1];
    const latestEntry = renderExecutionEntry(latest);
    latestEntry.classList.add('latest-entry');
    panel.appendChild(latestEntry);

    // If there are older executions, show a toggle for history
    if (executions.length > 1) {
      const historyToggle = document.createElement('div');
      historyToggle.className = 'history-toggle';
      const isHistoryExpanded = expandedPanels.has(line.id + '__history');
      historyToggle.innerHTML = `<span class="history-toggle-icon">${isHistoryExpanded ? '▼' : '▶'}</span> ` +
        `<span>${executions.length - 1} previous run${executions.length - 1 > 1 ? 's' : ''}</span>`;
      historyToggle.addEventListener('click', () => {
        if (expandedPanels.has(line.id + '__history')) {
          expandedPanels.delete(line.id + '__history');
        } else {
          expandedPanels.add(line.id + '__history');
        }
        renderAll();
      });
      panel.appendChild(historyToggle);

      // Older executions
      if (isHistoryExpanded) {
        const historyContainer = document.createElement('div');
        historyContainer.className = 'history-container';
        const older = executions.slice(0, -1).reverse();
        for (const exec of older) {
          historyContainer.appendChild(renderExecutionEntry(exec));
        }
        panel.appendChild(historyContainer);
      }
    }

    return panel;
  }

  // Toggle response panel visibility (counter badge click)
  function toggleResponsePanel(lineId) {
    if (expandedPanels.has(lineId)) {
      expandedPanels.delete(lineId);
      expandedPanels.delete(lineId + '__history');
    } else {
      expandedPanels.add(lineId);
    }
    renderAll();
  }

  // Determine if a character position is inside a mask
  function isPositionMasked(masks, pos) {
    return masks.some(m => pos >= m.start && pos < m.end);
  }

  // Check if entire selection range is fully masked
  function isRangeFullyMasked(masks, start, end) {
    for (let i = start; i < end; i++) {
      if (!isPositionMasked(masks, i)) return false;
    }
    return true;
  }

  // Check if selection contains any plain (unmasked) text
  function rangeHasPlainText(masks, start, end) {
    for (let i = start; i < end; i++) {
      if (!isPositionMasked(masks, i)) return true;
    }
    return false;
  }

  // Context menu
  function showContextMenu(x, y, line) {
    closeContextMenu();

    const menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';

    // Capture selection NOW before clicking menu items collapses it
    const selection = window.getSelection();
    const hasSelection = selection && !selection.isCollapsed && selection.rangeCount > 0;
    let savedStart = -1;
    let savedEnd = -1;

    if (hasSelection) {
      const contentEl = document.querySelector(`.content[data-line-id="${line.id}"]`);
      if (contentEl) {
        const range = selection.getRangeAt(0);
        const preRange = document.createRange();
        preRange.selectNodeContents(contentEl);
        preRange.setEnd(range.startContainer, range.startOffset);
        savedStart = preRange.toString().length;
        savedEnd = savedStart + range.toString().length;
      }
    }

    const masks = line.masks || [];

    if (hasSelection && savedStart >= 0 && savedEnd > savedStart) {
      // Determine if the selection is entirely masked or has any plain text
      const fullyMasked = isRangeFullyMasked(masks, savedStart, savedEnd);

      if (fullyMasked) {
        // Selection is all masked → show Unmask only
        const unmaskItem = createMenuItem('🔓 Unmask', () => {
          vscode.postMessage({ type: 'unmaskRegion', lineId: line.id, start: savedStart, end: savedEnd });
          closeContextMenu();
        });
        menu.appendChild(unmaskItem);
      } else {
        // Selection has plain text (maybe mixed with masked) → show Mask only
        // This will mask the entire selection including already-masked parts (they merge)
        const maskItem = createMenuItem('🔒 Mask', () => {
          vscode.postMessage({ type: 'maskRegion', lineId: line.id, start: savedStart, end: savedEnd });
          closeContextMenu();
        });
        menu.appendChild(maskItem);
      }
    } else {
      // No selection — check if right-click was on a masked character
      // Use the cursor position (caret)
      const contentEl = document.querySelector(`.content[data-line-id="${line.id}"]`);
      let cursorPos = -1;
      if (contentEl) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          const preRange = document.createRange();
          preRange.selectNodeContents(contentEl);
          preRange.setEnd(range.startContainer, range.startOffset);
          cursorPos = preRange.toString().length;
        }
      }

      if (cursorPos >= 0 && isPositionMasked(masks, cursorPos)) {
        // Cursor is on masked text → show Unmask (unmask the mask region at this position)
        const maskRegion = masks.find(m => cursorPos >= m.start && cursorPos < m.end);
        if (maskRegion) {
          const unmaskItem = createMenuItem('🔓 Unmask', () => {
            vscode.postMessage({ type: 'unmaskRegion', lineId: line.id, start: maskRegion.start, end: maskRegion.end });
            closeContextMenu();
          });
          menu.appendChild(unmaskItem);
        }
      } else if (cursorPos >= 0 && line.content.length > 0) {
        // Cursor is on plain text → show Mask (but need a selection to mask)
        const maskItem = createMenuItem('🔒 Mask (select text first)', () => {
          closeContextMenu();
        });
        maskItem.style.opacity = '0.5';
        menu.appendChild(maskItem);
      }
    }

    const sep = document.createElement('div');
    sep.className = 'context-menu-separator';
    menu.appendChild(sep);

    const runItem = createMenuItem('▶ Run Line', () => {
      vscode.postMessage({ type: 'executeLine', lineId: line.id });
      closeContextMenu();
    });
    menu.appendChild(runItem);

    const lockItem = createMenuItem(
      line.locked ? '🔓 Unlock Line' : '🔒 Lock Line',
      () => {
        vscode.postMessage({ type: 'toggleLock', lineId: line.id });
        closeContextMenu();
      }
    );
    menu.appendChild(lockItem);

    document.body.appendChild(menu);
    contextMenu = menu;

    // Adjust position if menu goes off screen
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      menu.style.left = (window.innerWidth - rect.width - 5) + 'px';
    }
    if (rect.bottom > window.innerHeight) {
      menu.style.top = (window.innerHeight - rect.height - 5) + 'px';
    }
  }

  function createMenuItem(text, onClick) {
    const item = document.createElement('div');
    item.className = 'context-menu-item';
    item.textContent = text;
    item.addEventListener('click', onClick);
    return item;
  }

  function closeContextMenu() {
    if (contextMenu) {
      contextMenu.remove();
      contextMenu = null;
    }
  }

  // Get selection offsets for the currently focused content element
  function getSelectionOffsets() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return null;
    }

    // Find the .content element containing the selection
    let contentEl = null;
    let node = selection.anchorNode;
    while (node && node !== document.body) {
      if (node.nodeType === Node.ELEMENT_NODE && node.classList && node.classList.contains('content')) {
        contentEl = node;
        break;
      }
      node = node.parentNode;
    }

    if (!contentEl) { return null; }

    const lineId = contentEl.dataset.lineId;
    if (!lineId) { return null; }

    const range = selection.getRangeAt(0);
    const preRange = document.createRange();
    preRange.selectNodeContents(contentEl);
    preRange.setEnd(range.startContainer, range.startOffset);
    const start = preRange.toString().length;
    const end = start + range.toString().length;

    if (start >= end) { return null; }

    return { lineId, start, end };
  }

  // Handle unmask - unmasks selected region or all masks on focused line
  function handleUnmaskAtCursor() {
    const offsets = getSelectionOffsets();
    if (offsets) {
      // Unmask the selected region
      vscode.postMessage({ type: 'unmaskRegion', lineId: offsets.lineId, start: offsets.start, end: offsets.end });
      window.getSelection().removeAllRanges();
      return;
    }
    // No selection: unmask entire line
    let lineId = null;
    const focused = document.activeElement;
    if (focused && focused.classList && focused.classList.contains('content')) {
      lineId = focused.dataset.lineId;
    }
    if (!lineId && activeEditLineId) {
      lineId = activeEditLineId;
    }
    if (!lineId) { return; }
    const line = state.lines.find(l => l.id === lineId);
    if (line && line.masks.length > 0) {
      // Unmask the entire line content
      vscode.postMessage({ type: 'unmaskRegion', lineId: lineId, start: 0, end: line.content.length });
    }
  }

  // Handle mask selection (toolbar button or Ctrl+Shift+M)
  function handleMaskSelection() {
    const offsets = getSelectionOffsets();
    if (!offsets) {
      showNotification('No text selected. Select text first, then mask.', 'error');
      return;
    }

    const lineData = state.lines.find(l => l.id === offsets.lineId);
    if (!lineData) { return; }

    // Validate against actual content length
    if (offsets.end <= lineData.content.length) {
      vscode.postMessage({ type: 'maskRegion', lineId: offsets.lineId, start: offsets.start, end: offsets.end });
    }

    window.getSelection().removeAllRanges();
  }

  // Handle messages from extension
  window.addEventListener('message', (event) => {
    const msg = event.data;
    switch (msg.type) {
      case 'documentUpdate':
        state = msg.document;
        vscode.setState(state);

        // Save which line had focus and cursor position
        const focusedLineId = activeEditLineId;
        let cursorOffset = 0;
        if (focusedLineId) {
          const focusedEl = document.querySelector(`.content[data-line-id="${focusedLineId}"]`);
          if (focusedEl) {
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
              const range = sel.getRangeAt(0);
              const preRange = document.createRange();
              preRange.selectNodeContents(focusedEl);
              preRange.setEnd(range.startContainer, range.startOffset);
              cursorOffset = preRange.toString().length;
            }
          }
        }

        renderAll();

        // If a specific line needs focus (e.g., new line from Enter, or prev line from Backspace)
        if (focusLineIdAfterRender) {
          let targetLineId = focusLineIdAfterRender;
          let targetCursorOffset = focusCursorOffsetAfterRender;
          focusLineIdAfterRender = null;
          focusCursorOffsetAfterRender = 0;

          // Handle the "__next_after__<id>" pattern for new lines
          if (targetLineId.startsWith('__next_after__')) {
            const afterId = targetLineId.replace('__next_after__', '');
            const idx = state.lines.findIndex(l => l.id === afterId);
            if (idx >= 0 && idx + 1 < state.lines.length) {
              targetLineId = state.lines[idx + 1].id;
            } else {
              targetLineId = null;
            }
            targetCursorOffset = 0; // New line always starts at beginning
          }

          if (targetLineId) {
            const targetEl = document.querySelector(`.content[data-line-id="${targetLineId}"]`);
            if (targetEl) {
              activeEditLineId = targetLineId;
              targetEl.contentEditable = 'true';
              targetEl.focus();
              restoreCursor(targetEl, targetCursorOffset);
            }
          }
        }
        // Restore focus and cursor for existing edit
        else if (focusedLineId) {
          const restoredEl = document.querySelector(`.content[data-line-id="${focusedLineId}"]`);
          if (restoredEl) {
            restoredEl.focus();
            restoreCursor(restoredEl, cursorOffset);
          }
        }
        break;

      case 'executionStarted': {
        const row = document.querySelector(`.line-row[data-line-id="${msg.lineId}"]`);
        if (row) {
          row.classList.add('executing');
          const runBtn = row.querySelector('.run-btn');
          if (runBtn) {
            runBtn.textContent = ICON_SPINNER;
            runBtn.classList.add('running');
          }
        }
        break;
      }

      case 'executionResult': {
        // Update local state and re-render
        const line = state.lines.find(l => l.id === msg.lineId);
        if (line) {
          line.executions.push(msg.execution);
          vscode.setState(state);
          renderAll();
        }
        break;
      }

      case 'executionError': {
        const row = document.querySelector(`.line-row[data-line-id="${msg.lineId}"]`);
        if (row) {
          row.classList.remove('executing');
          const runBtn = row.querySelector('.run-btn');
          if (runBtn) {
            runBtn.textContent = ICON_PLAY;
            runBtn.classList.remove('running');
          }
        }
        // Show error briefly
        showNotification(`Error: ${msg.error}`, 'error');
        break;
      }

      case 'sshStatusUpdate': {
        const sshBtn = document.getElementById('btn-ssh');
        const sshLabel = document.getElementById('ssh-label');
        if (msg.connected) {
          sshBtn.classList.add('connected');
          sshLabel.textContent = msg.host;
        } else {
          sshBtn.classList.remove('connected');
          sshLabel.textContent = 'Local';
        }
        break;
      }

      case 'lineError':
        showNotification(msg.error, 'error');
        break;
    }
  });

  // Notification helper
  function showNotification(text, type) {
    const notification = document.createElement('div');
    notification.style.cssText = `
      position: fixed;
      bottom: 16px;
      right: 16px;
      padding: 8px 16px;
      border-radius: 4px;
      font-size: 12px;
      z-index: 10000;
      background: ${type === 'error' ? 'var(--error-color)' : 'var(--success-color)'};
      color: white;
      opacity: 1;
      transition: opacity 0.5s;
    `;
    notification.textContent = text;
    document.body.appendChild(notification);
    setTimeout(() => {
      notification.style.opacity = '0';
      setTimeout(() => notification.remove(), 500);
    }, 3000);
  }

  // Restore cursor position inside a contenteditable element
  function restoreCursor(el, offset) {
    const sel = window.getSelection();
    if (!sel) return;

    // Walk text nodes to find the right position
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let currentOffset = 0;
    let node = walker.nextNode();

    while (node) {
      const nodeLen = node.textContent.length;
      if (currentOffset + nodeLen >= offset) {
        const range = document.createRange();
        range.setStart(node, offset - currentOffset);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      currentOffset += nodeLen;
      node = walker.nextNode();
    }

    // Fallback: place cursor at end
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // Get the cursor offset (character count from start) within an element
  function getCursorOffset(el) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return 0;
    const range = sel.getRangeAt(0);
    const preRange = document.createRange();
    preRange.selectNodeContents(el);
    preRange.setEnd(range.startContainer, range.startOffset);
    return preRange.toString().length;
  }

  // Get the actual DOM node and local offset for a character position within an element
  function getNodeAndOffset(el, charOffset) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let accumulated = 0;
    let node = walker.nextNode();

    while (node) {
      const len = node.textContent.length;
      if (accumulated + len >= charOffset) {
        return { node, offset: charOffset - accumulated };
      }
      accumulated += len;
      node = walker.nextNode();
    }

    // Fallback: if element is empty or offset is past end
    if (el.childNodes.length === 0) {
      // Empty element — add empty text node
      const textNode = document.createTextNode('');
      el.appendChild(textNode);
      return { node: textNode, offset: 0 };
    }
    // Return last text node at end
    const lastWalker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let lastNode = lastWalker.nextNode();
    let finalNode = lastNode;
    while (lastNode) {
      finalNode = lastNode;
      lastNode = lastWalker.nextNode();
    }
    if (finalNode) {
      return { node: finalNode, offset: finalNode.textContent.length };
    }
    return { node: el, offset: 0 };
  }

  // Set a selection range (start to end offset) inside a contenteditable element
  function restoreSelection(el, startOffset, endOffset) {
    const sel = window.getSelection();
    if (!sel) return;

    const range = document.createRange();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let currentOffset = 0;
    let startNode = null, startLocal = 0;
    let endNode = null, endLocal = 0;
    let node = walker.nextNode();

    while (node) {
      const nodeLen = node.textContent.length;
      if (!startNode && currentOffset + nodeLen >= startOffset) {
        startNode = node;
        startLocal = startOffset - currentOffset;
      }
      if (!endNode && currentOffset + nodeLen >= endOffset) {
        endNode = node;
        endLocal = endOffset - currentOffset;
      }
      if (startNode && endNode) break;
      currentOffset += nodeLen;
      node = walker.nextNode();
    }

    if (startNode && endNode) {
      range.setStart(startNode, startLocal);
      range.setEnd(endNode, endLocal);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  // Utility
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // Start
  initialize();
})();
