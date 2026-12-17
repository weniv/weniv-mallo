// 커서 화면은 본체가 보내는 움직임을 받기만 한다.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("cursors", { on: (handler) => ipcRenderer.on("cursors", (event, message) => handler(message)) });
