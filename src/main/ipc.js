'use strict';

const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { COMMAND_NAMES, IPC_CHANNELS } = require('../contracts/index.ts');
const { CommandError, errorPayload } = require('./errors');

function isTrustedFrame(event, appRoot) {
  if (!event?.sender || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;
  try {
    const url = new URL(event.senderFrame.url);
    if (url.protocol !== 'file:') return false;
    const filePath = path.resolve(fileURLToPath(url));
    const relative = path.relative(path.resolve(appRoot), filePath);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  } catch { return false; }
}

function createIpcHandlers({ ipcMain, commandBus, appRoot, getWindow }) {
  const registered = [];
  for (const command of COMMAND_NAMES) {
    const channel = IPC_CHANNELS[command];
    const handler = async (event, payload) => {
      if (!isTrustedFrame(event, appRoot)) {
        return {
          ok: false,
          requestId: typeof payload?.requestId === 'string' ? payload.requestId : null,
          revision: commandBus.databaseManager.revision,
          affectedViews: [],
          error: errorPayload(new CommandError('PERMISSION', '此窗口无权访问应用数据。', { retryable: false }))
        };
      }
      return commandBus.dispatch(command, payload);
    };
    ipcMain.handle(channel, handler);
    registered.push(channel);
  }

  const broadcast = event => {
    const window = getWindow();
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    window.webContents.send(IPC_CHANNELS.onDataChanged, event);
  };
  return {
    broadcast,
    dispose() { for (const channel of registered) ipcMain.removeHandler(channel); }
  };
}

module.exports = { createIpcHandlers, isTrustedFrame };
