'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const configArgument = process.argv.find(argument => argument.startsWith('--shishu-ipc='));
if (!configArgument) throw new Error('缺少主进程 IPC 配置');
const { commands, channels } = JSON.parse(decodeURIComponent(configArgument.slice('--shishu-ipc='.length)));
if (!Array.isArray(commands) || !channels || typeof channels !== 'object' || !commands.every(command => typeof channels[command] === 'string')) {
  throw new Error('主进程 IPC 配置无效');
}

const api = Object.fromEntries(commands.map(command => [
  command,
  payload => ipcRenderer.invoke(channels[command], payload)
]));
api.mobileSync = payload => ipcRenderer.invoke('shishu:mobile-sync-control', payload);
api.onMobileFeedback = listener => {
  if(typeof listener!=='function') throw new TypeError('需要监听函数');
  const wrapped=(_event,data)=>listener(data);
  ipcRenderer.on('shishu:mobile-feedback',wrapped);
  return ()=>ipcRenderer.removeListener('shishu:mobile-feedback',wrapped);
};
api.onDataChanged = listener => {
  if (typeof listener !== 'function') throw new TypeError('onDataChanged 需要函数监听器');
  const wrapped = (_event, data) => listener(data);
  ipcRenderer.on(channels.onDataChanged, wrapped);
  return () => ipcRenderer.removeListener(channels.onDataChanged, wrapped);
};

contextBridge.exposeInMainWorld('shishu', Object.freeze(api));
