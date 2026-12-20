// 화면과 앱 본체 사이의 좁은 문. 화면은 여기 적힌 부탁만 할 수 있다.
const { contextBridge, ipcRenderer } = require("electron");

const CALLS = [
  "ready", "run", "stop", "answer", "hide", "quit", "copy", "open-link", "new-chat", "listen", "listening", "voice", "voice-live", "ears-talking", "ears-heard", "ears-failed", "spoke", "settings", "auto-start",
  "chatgpt-connect", "chatgpt-cancel", "chatgpt-disconnect", "welcome-done", "claude-key", "claude-app", "login-add", "login-remove", "refresh-apps", "find-local", "family-install", "phone", "traffic", "open-logs", "clear-logs", "past", "past-remove", "past-clear", "wiki", "wiki-graph", "wiki-open", "wiki-remove", "wiki-clear", "wiki-tidy", "work-folder", "work-wiki", "work-stop", "work-open", "skill-add", "skill-turn", "skill-open", "skill-remove", "open-hints", "hot", "drag", "reset-spot",
  "open-talk", "talk-send", "topics", "topic", "topic-rename", "topic-remove", "topic-enter", "later-remove", "image", "open-claude", "agent-use", "agent-cancel", "agent-refresh", "talk-listen", "talk-fold", "talk-zoom", "open-url",
];
const EVENTS = ["state", "listen-start", "listen-stop", "speak", "hush", "view", "ears", "shown", "cool", "go", "heard"];

contextBridge.exposeInMainWorld("mallo", {
  call: (name, ...args) => (CALLS.includes(name) ? ipcRenderer.invoke(name, ...args) : Promise.reject(new Error(name))),
  on: (name, handler) => {
    if (EVENTS.includes(name)) ipcRenderer.on(name, (event, value) => handler(value));
  },
});
