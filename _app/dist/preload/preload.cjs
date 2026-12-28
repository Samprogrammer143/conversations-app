"use strict";

// src/preload/preload.ts
var import_electron = require("electron");

// src/shared/make-api.ts
function makeApi({ invoke, send, on, windowKind, platform }) {
  return {
    app: {
      info: () => invoke("app:info"),
      openExternal: (url) => invoke("app:openExternal", url),
      openPath: (p) => invoke("app:openPath", p),
      pickFiles: () => invoke("app:pickFiles"),
      pickFolder: () => invoke("app:pickFolder"),
      updateReady: () => invoke("app:updateReady"),
      autoUpdates: () => invoke("app:autoUpdates"),
      setAutoUpdates: (on2) => invoke("app:setAutoUpdates", on2),
      checkForUpdates: () => invoke("app:checkForUpdates"),
      betas: () => invoke("app:betas"),
      setBetas: (on2) => invoke("app:setBetas", on2),
      restart: () => invoke("app:restart"),
      showSettings: (section) => invoke("app:showSettings", section),
      showMain: (conversationId) => invoke("app:showMain", conversationId),
      toggleFlyout: () => invoke("app:toggleFlyout"),
      copyText: (text) => invoke("app:copyText", text),
      checkClaude: () => invoke("app:checkClaude"),
      installClaude: () => invoke("app:installClaude"),
      finishWelcome: (acceptedTerms) => invoke("app:finishWelcome", acceptedTerms),
      windowKind: () => windowKind,
      platform: () => platform
    },
    setup: {
      state: () => invoke("setup:state"),
      install: (only) => invoke("setup:install", only),
      cancel: () => invoke("setup:cancel"),
      next: () => invoke("setup:next"),
      choose: (id, on2) => invoke("setup:choose", id, on2),
      bringIn: (folders) => invoke("setup:bringIn", folders),
      makeRepo: () => invoke("setup:makeRepo"),
      connect: (remote) => invoke("setup:connect", remote),
      skipSync: () => invoke("setup:skipSync"),
      move: () => invoke("setup:move"),
      keepOther: () => invoke("setup:keepOther"),
      openSync: () => invoke("setup:openSync")
    },
    window: {
      setWelcomeHeight: (height) => send("window:welcomeHeight", height),
      minimize: () => send("window:minimize"),
      toggleMaximize: () => send("window:toggleMaximize"),
      close: () => send("window:close"),
      setTitleBarColors: (colors) => send("window:titleBarColors", colors),
      setBrowserCaption: (open) => send("window:browserCaption", open),
      setFlyoutHeight: (height) => send("window:flyoutHeight", height)
    },
    list: {
      sidebar: () => invoke("list:sidebar"),
      conversations: (q) => invoke("list:conversations", q),
      detail: (id) => invoke("list:detail", id),
      items: (id, beforeSeq, limit) => invoke("list:items", id, beforeSeq, limit),
      markSeen: (id) => invoke("list:markSeen", id),
      search: (text, opts) => invoke("list:search", text, opts),
      image: (key) => invoke("list:image", key),
      inlineImage: (id, ref, full) => invoke("list:inlineImage", id, ref, full)
    },
    edit: {
      apply: (id, field, value, more) => invoke("edit:apply", id, field, value, more)
    },
    sync: {
      status: () => invoke("sync:status"),
      now: () => invoke("sync:now"),
      signIn: () => invoke("sync:signIn"),
      setPaused: (paused) => invoke("sync:setPaused", paused),
      openLog: () => invoke("sync:openLog"),
      setUploadQuiet: (seconds) => invoke("sync:setUploadQuiet", seconds)
    },
    cli: {
      open: (id) => invoke("cli:open", id),
      newChat: (projectId) => invoke("cli:newChat", projectId)
    },
    chat: {
      send: (id, text, opts) => invoke("chat:send", id, text, opts),
      stop: (id) => invoke("chat:stop", id),
      setPrivate: (id, on2, evenIfUploaded) => invoke("chat:setPrivate", id, on2, evenIfUploaded === true),
      copy: (id) => invoke("chat:copy", id),
      cancelResume: (id) => invoke("chat:cancelResume", id),
      goal: (id, action) => invoke("chat:goal", id, action),
      resumes: () => invoke("chat:resumes"),
      stopShell: (key) => invoke("chat:stopShell", key),
      mcp: (id, projectId, folder, opts) => invoke("chat:mcp", id, projectId, folder, opts ?? {}),
      mcpAction: (id, name, action, opts) => invoke("chat:mcpAction", id, name, action, opts ?? {}),
      respond: (requestId, decision) => invoke("chat:respond", requestId, decision),
      answer: (requestId, answers) => invoke("chat:answer", requestId, answers),
      setModel: (id, model) => invoke("chat:setModel", id, model),
      setEffort: (id, level) => invoke("chat:setEffort", id, level),
      commands: (id, projectId, folder) => invoke("chat:commands", id, projectId, folder ?? null),
      setPermissionMode: (id, mode) => invoke("chat:setPermissionMode", id, mode),
      bypassBlocked: (id) => invoke("chat:bypassBlocked", id),
      status: (id) => invoke("chat:status", id),
      agent: (id, agentId) => invoke("chat:agent", id, agentId),
      stopAgent: (id, agentId) => invoke("chat:stopAgent", id, agentId),
      models: () => invoke("chat:models"),
      pending: () => invoke("chat:pending"),
      usage: () => invoke("chat:usage")
    },
    settings: {
      get: () => invoke("settings:get"),
      set: (patch) => invoke("settings:set", patch)
    },
    project: {
      place: (choose) => invoke("project:place", choose),
      create: (name, parent) => invoke("project:create", name, parent),
      open: () => invoke("project:open"),
      rename: (id, name) => invoke("project:rename", id, name),
      remove: (id) => invoke("project:remove", id),
      show: (id) => invoke("project:show", id)
    },
    server: {
      list: () => invoke("server:list"),
      connect: (s) => invoke("server:connect", s),
      confirm: (id) => invoke("server:confirm", id),
      cancel: (id) => invoke("server:cancel", id),
      retry: (id) => invoke("server:retry", id),
      password: (id, password, remember) => invoke("server:password", id, password, remember),
      setup: (id) => invoke("server:setup", id),
      signIn: (id, tool) => invoke("server:signIn", id, tool),
      signInCode: (id, tool, code) => invoke("server:signInCode", id, tool, code),
      signInCancel: (id, tool) => invoke("server:signInCancel", id, tool),
      folders: (id, path) => invoke("server:folders", id, path),
      openFolder: (id, path) => invoke("server:openFolder", id, path),
      remove: (id) => invoke("server:remove", id),
      answer: (askId, text) => invoke("server:answer", askId, text),
      asked: () => invoke("server:asked"),
      pickKey: () => invoke("server:pickKey")
    },
    workspace: {
      list: () => invoke("workspace:list"),
      switch: (id, force) => invoke("workspace:switch", id, force === true),
      openWindow: (id) => invoke("workspace:openWindow", id),
      add: (input) => invoke("workspace:add", input),
      signIn: (id) => invoke("workspace:signIn", id),
      rename: (id, name) => invoke("workspace:rename", id, name),
      codexStatus: (id) => invoke("workspace:codexStatus", id),
      codexSignIn: (id) => invoke("workspace:codexSignIn", id),
      codexSignInCancel: (id) => invoke("workspace:codexSignInCancel", id),
      importPlan: (id) => invoke("workspace:importPlan", id),
      importChats: (id, opts) => invoke("workspace:importChats", id, opts),
      signInCode: (id, code) => invoke("workspace:signInCode", id, code),
      signInCancel: (id) => invoke("workspace:signInCancel", id),
      signOut: (id, confirmed) => invoke("workspace:signOut", id, confirmed === true),
      disconnect: (id, force) => invoke("workspace:disconnect", id, force === true),
      reconnect: (id) => invoke("workspace:reconnect", id),
      team: (id) => invoke("workspace:team", id ?? null),
      setTeam: (id, change) => invoke("workspace:setTeam", id, change)
    },
    keys: {
      list: (workspaceId) => invoke("keys:list", workspaceId),
      save: (workspaceId, input) => invoke("keys:save", workspaceId, input),
      setChats: (workspaceId, keyId, chats) => invoke("keys:setChats", workspaceId, keyId, chats),
      remove: (workspaceId, keyId) => invoke("keys:remove", workspaceId, keyId),
      copy: (workspaceId, keyId) => invoke("keys:copy", workspaceId, keyId),
      importEnv: (workspaceId) => invoke("keys:importEnv", workspaceId)
    },
    codex: {
      account: () => invoke("codex:account"),
      signIn: () => invoke("codex:signIn"),
      signOut: () => invoke("codex:signOut"),
      install: () => invoke("codex:install"),
      usage: () => invoke("codex:usage"),
      claudeOnly: () => invoke("codex:claudeOnly")
    },
    agy: {
      account: () => invoke("agy:account"),
      signIn: () => invoke("agy:signIn"),
      signOut: () => invoke("agy:signOut"),
      signInCancel: () => invoke("agy:signInCancel"),
      install: () => invoke("agy:install"),
      usage: () => invoke("agy:usage")
    },
    automations: {
      list: () => invoke("auto:list"),
      create: (a) => invoke("auto:create", a),
      update: (id, patch) => invoke("auto:update", id, patch),
      remove: (id) => invoke("auto:remove", id),
      run: (id) => invoke("auto:run", id),
      reviewed: (runId) => invoke("auto:reviewed", runId)
    },
    browser: {
      state: () => invoke("browser:state"),
      preferences: (workspaceId) => invoke("browser:preferences", workspaceId),
      configure: (workspaceId, change) => invoke("browser:configure", workspaceId, change),
      passwords: (workspaceId) => invoke("browser:passwords", workspaceId),
      forgetPassword: (workspaceId, id) => invoke("browser:forgetPassword", workspaceId, id),
      resetPasswords: (workspaceId) => invoke("browser:resetPasswords", workspaceId),
      passwordSync: (workspaceId) => invoke("browser:passwordSync", workspaceId),
      passwordJoin: (workspaceId) => invoke("browser:passwordJoin", workspaceId),
      passwordJoinConfirm: (workspaceId, code) => invoke("browser:passwordJoinConfirm", workspaceId, code),
      passwordAnswer: (workspaceId, pcId) => invoke("browser:passwordAnswer", workspaceId, pcId),
      passwordRepublish: (workspaceId) => invoke("browser:passwordRepublish", workspaceId),
      importPick: (workspaceId) => invoke("browser:importPick", workspaceId),
      importRun: (workspaceId, token, options) => invoke("browser:importRun", workspaceId, token, options),
      importCancel: (workspaceId) => invoke("browser:importCancel", workspaceId),
      exportPasswords: (workspaceId) => invoke("browser:exportPasswords", workspaceId),
      googleAccounts: (workspaceId) => invoke("browser:googleAccounts", workspaceId),
      googleAdd: (workspaceId) => invoke("browser:googleAdd", workspaceId),
      googleSignOut: (workspaceId) => invoke("browser:googleSignOut", workspaceId),
      passwordApprove: (workspaceId, pcId, code) => invoke("browser:passwordApprove", workspaceId, pcId, code),
      passwordDecline: (workspaceId, pcId) => invoke("browser:passwordDecline", workspaceId, pcId),
      passwordRecoveryNew: (workspaceId) => invoke("browser:passwordRecoveryNew", workspaceId),
      passwordRecoveryConfirm: (workspaceId) => invoke("browser:passwordRecoveryConfirm", workspaceId),
      passwordRecoveryCancel: (workspaceId) => invoke("browser:passwordRecoveryCancel", workspaceId),
      passwordRecoveryUse: (workspaceId, words) => invoke("browser:passwordRecoveryUse", workspaceId, words),
      answerSave: (tabId, answer) => invoke("browser:answerSave", tabId, answer),
      open: (url) => invoke("browser:open", url),
      navigate: (typed) => invoke("browser:navigate", typed),
      back: () => invoke("browser:back"),
      forward: () => invoke("browser:forward"),
      reload: () => invoke("browser:reload"),
      select: (id) => invoke("browser:select", id),
      close: (id) => invoke("browser:close", id),
      setShown: (shown) => invoke("browser:setShown", shown),
      stopAgent: (id) => invoke("browser:stopAgent", id),
      setBounds: (b) => send("browser:bounds", b)
    },
    copy: {
      can: (projectId, folder) => invoke("copy:can", projectId, folder),
      get: (id) => invoke("copy:get", id),
      diff: (id, file) => invoke("copy:diff", id, file),
      merge: (id) => invoke("copy:merge", id),
      discard: (id) => invoke("copy:discard", id)
    },
    composer: {
      load: () => invoke("composer:load"),
      save: (patch) => invoke("composer:save", patch)
    },
    on
  };
}

// src/preload/preload.ts
var kindArg = process.argv.find((a) => a.startsWith("--window-kind="));
var api = makeApi({
  invoke: (channel, ...args) => import_electron.ipcRenderer.invoke(channel, ...args),
  send: (channel, ...args) => import_electron.ipcRenderer.send(channel, ...args),
  on: (event, cb) => {
    const listener = (_e, payload) => cb(payload);
    import_electron.ipcRenderer.on(`event:${event}`, listener);
    return () => import_electron.ipcRenderer.removeListener(`event:${event}`, listener);
  },
  windowKind: kindArg ? kindArg.slice("--window-kind=".length) : "main",
  platform: process.platform
});
import_electron.contextBridge.exposeInMainWorld("conversations", api);
