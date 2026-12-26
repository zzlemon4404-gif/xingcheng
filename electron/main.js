'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, clipboard } = require('electron');
const { COMMAND_NAMES, IPC_CHANNELS } = require('../src/contracts/index.ts');
const { DatabaseManager } = require('../src/main/database');
const { createBackupService } = require('../src/main/backup-service');
const { CommandBus } = require('../src/main/command-bus');
const { createDomainRegistry } = require('../src/main/domain-registry');
const { createIpcHandlers, isTrustedFrame } = require('../src/main/ipc');
const { createMobileSync } = require('./mobile-sync');
const { createLocationService } = require('../src/main/location-service');
const { createArchiveService } = require('../src/main/archive-service');
const { createTestResetService } = require('../src/main/test-reset-service');
const { createPermissionService } = require('../src/main/permission-service');

const appRoot = path.resolve(__dirname, '..');
let mainWindow = null;
let databaseManager = null;
let ipcHandlers = null;
let mobileSync = null;

function isLocalAppUrl(candidate) {
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'file:') return false;
    const filePath = path.resolve(require('node:url').fileURLToPath(url));
    const relative = path.relative(appRoot, filePath);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  } catch { return false; }
}

function createWindow() {
  const mainScript = path.join(appRoot, 'src', 'preload', 'index.js');
  const preloadConfig = encodeURIComponent(JSON.stringify({ commands: COMMAND_NAMES, channels: IPC_CHANNELS }));
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    icon: path.join(appRoot, 'icon-256.png'),
    webPreferences: {
      preload: mainScript,
      additionalArguments: [`--shishu-ipc=${preloadConfig}`],
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isLocalAppUrl(url)) event.preventDefault();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  void mainWindow.loadFile(path.join(appRoot, 'index.html'));
  return mainWindow;
}

const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
else app.whenReady().then(() => {
  const userDataPath = app.getPath('userData');
  const dataFile = path.join(userDataPath, 'shishu-inventory.sqlite');
  databaseManager = new DatabaseManager(dataFile);
  const backupService = createBackupService({ userDataPath: app.getPath('userData'), databaseManager });
  const locationService = createLocationService();
  const archiveService = createArchiveService();
  const testResetService = createTestResetService();
  const permissionService = createPermissionService({ databaseManager });
  const domain = createDomainRegistry({ databaseManager, userDataPath, permissionService });
  const systemHandlers = { ...backupService, ...locationService, ...archiveService, ...testResetService,
    editPermission: payload => permissionService.editPermission(payload) };
  let commandBus;
  commandBus = new CommandBus({
    databaseManager,
    domain,
    systemHandlers,
    onDataChanged: event => ipcHandlers?.broadcast(event)
  });
  ipcHandlers = createIpcHandlers({
    ipcMain,
    commandBus,
    appRoot,
    getWindow: () => mainWindow
  });
  mobileSync=createMobileSync({commandBus,clipboard,onSaved:event=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('shishu:mobile-feedback',event);}});
  ipcMain.handle('shishu:mobile-sync-control', (event,payload)=>{
    if(!isTrustedFrame(event,appRoot))return {ok:false,error:'此窗口无权开启手机同步。'};
    return mobileSync.control(payload);
  });
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch(error => {
  console.error('Application initialization failed:', error?.message || error);
  app.quit();
});

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});
app.on('before-quit', () => {
  mobileSync?.stop();
  ipcMain.removeHandler('shishu:mobile-sync-control');
  ipcHandlers?.dispose();
  databaseManager?.close();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
