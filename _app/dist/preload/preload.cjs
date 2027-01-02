"use strict";

// src/preload/preload.ts
var import_electron = require("electron");

// src/shared/follow.ts
var NAMES = ["view", "count", "look", "add", "stop", "choose", "answer", "allowGone", "confirm", "mend", "sync", "bringList", "bringPick", "bring", "askOther", "cancelAsk", "everyday", "leave", "kept", "putBack", "open"];
var FOLLOW_CHANNELS = NAMES.map((n) => `follow:${n}`);
var followApi = (invoke) => Object.fromEntries(NAMES.map((n) => [n, (...args) => invoke(`follow:${n}`, ...args)]));

// src/shared/guide.ts
var NAMES2 = ["state", "begin", "mark", "show", "putAway", "open", "accept", "close", "workspaces", "take", "takeAddress", "makeNew", "retry", "leaveDownload", "openWorkspace", "accounts", "signIn", "cancelSignIn", "signInCode", "openPage", "copyPage", "pairing", "ask", "stopAsking", "wordsMatch", "recovery", "answer", "approve", "decline"];
var GUIDE_CHANNELS = NAMES2.map((n) => `guide:${n}`);
var guideApi = (invoke) => Object.fromEntries(NAMES2.map((n) => [n, (...args) => invoke(`guide:${n}`, ...args)]));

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
      phoneAsking: () => invoke("phone:asking"),
      phones: () => invoke("phone:list"),
      getPhoneApp: () => invoke("phone:getApp"),
      phoneAnswer: (id, yes) => invoke("phone:answer", id, yes),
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
      bringIn: (folders, others) => invoke("setup:bringIn", folders, others),
      makeRepo: () => invoke("setup:makeRepo"),
      connect: (remote) => invoke("setup:connect", remote),
      skipSync: () => invoke("setup:skipSync"),
      move: () => invoke("setup:move"),
      keepOther: () => invoke("setup:keepOther"),
      openSync: () => invoke("setup:openSync")
    },
    guide: guideApi(invoke),
    follow: followApi(invoke),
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
      setUploadQuiet: (seconds) => invoke("sync:setUploadQuiet", seconds),
      setLeaveOut: (what, on2) => invoke("sync:setLeaveOut", what, on2)
    },
    cli: {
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
      set: (patch) => invoke("settings:set", patch),
      confirmBypass: () => invoke("settings:confirmBypass")
    },
    pet: {
      get: () => invoke("pet:get"),
      set: (patch) => invoke("pet:set", patch),
      open: (id) => invoke("pet:open", id)
    },
    connections: {
      list: () => invoke("connections:list"),
      came: () => invoke("connections:came"),
      asks: () => invoke("connections:asks"),
      notNow: (chat) => invoke("connections:notNow", chat),
      check: () => invoke("connections:check"),
      again: (name) => invoke("connections:again", name),
      suggestions: () => invoke("connections:suggestions"),
      search: (text) => invoke("connections:search", text),
      logo: (id) => invoke("connections:logo", id),
      ideas: (id) => invoke("connections:ideas", id),
      connect: (id, o) => invoke("connections:connect", id, o),
      other: (what, title) => invoke("connections:other", what, title),
      signIn: (name) => invoke("connections:signIn", name),
      cancel: (name) => invoke("connections:cancel", name),
      remove: (name) => invoke("connections:remove", name),
      tools: (name) => invoke("connections:tools", name),
      setModel: (names, company, on2) => invoke("connections:setModel", names, company, on2),
      tryIt: (text) => invoke("connections:tryIt", text)
    },
    percy: {
      state: () => invoke("percy:state"),
      brief: () => invoke("percy:brief"),
      set: (patch) => invoke("percy:set", patch),
      write: (text, images) => images?.length ? invoke("percy:write", text, images) : invoke("percy:write", text),
      image: (id, whole) => invoke("percy:image", id, whole === true),
      react: (id, n, emoji) => invoke("percy:react", id, n, emoji),
      signIn: (id, n) => invoke("percy:signIn", id, n),
      retry: (id) => invoke("percy:retry", id),
      decide: (id, yes) => invoke("percy:decide", id, yes),
      cancelJob: (id) => invoke("percy:cancelJob", id),
      startJob: (id) => invoke("percy:startJob", id),
      undo: (id) => invoke("percy:undo", id),
      editPoint: (id, change) => invoke("percy:editPoint", id, change),
      stopEye: (id) => invoke("percy:stopEye", id),
      setBounds: (change) => invoke("percy:setBounds", change),
      addOrder: (text) => invoke("percy:addOrder", text),
      forgetOrder: (id) => invoke("percy:forgetOrder", id),
      endAway: (how) => invoke("percy:endAway", how),
      hidden: (chat) => invoke("percy:hidden", chat),
      hide: (chat, on2) => invoke("percy:hide", chat, on2),
      plans: () => invoke("percy:plans"),
      apps: () => invoke("percy:apps"),
      browser: () => invoke("percy:browser"),
      phoneStart: (token) => invoke("percy:phoneStart", token),
      phoneYes: () => invoke("percy:phoneYes"),
      phoneNo: () => invoke("percy:phoneNo"),
      phoneRemove: () => invoke("percy:phoneRemove"),
      phoneTest: () => invoke("percy:phoneTest"),
      setAwake: (on2) => invoke("percy:setAwake", on2),
      checkApps: () => invoke("percy:checkApps"),
      againApp: (name) => invoke("percy:againApp", name),
      open: (on2) => invoke("percy:open", on2),
      snooze: (until) => invoke("percy:snooze", until),
      call: (sdp) => invoke("percy:call", sdp),
      callEnd: (id) => invoke("percy:callEnd", id),
      callWords: (id) => invoke("percy:callWords", id),
      callKey: (value) => invoke("percy:callKey", value)
    },
    rest: {
      compare: () => invoke("rest:compare"),
      bring: (ids) => invoke("rest:bring", ids),
      keepOff: (ids, off) => invoke("rest:keepOff", ids, off !== false),
      different: (id) => invoke("rest:different", id),
      choose: (id, which) => invoke("rest:choose", id, which),
      undo: () => invoke("rest:undo"),
      share: (on2) => invoke("rest:share", on2),
      signIn: (ids) => invoke("rest:signIn", ids)
    },
    project: {
      place: (choose) => invoke("project:place", choose),
      create: (name, parent) => invoke("project:create", name, parent),
      open: () => invoke("project:open"),
      changeFolder: (id) => invoke("project:changeFolder", id),
      rename: (id, name) => invoke("project:rename", id, name),
      remove: (id) => invoke("project:remove", id),
      show: (id) => invoke("project:show", id),
      group: (id, group) => invoke("project:group", id, group),
      move: (id, delta) => invoke("project:move", id, delta),
      sortOpen: () => invoke("project:sortOpen"),
      sortLook: () => invoke("project:sortLook"),
      tidyLook: () => invoke("project:tidyLook"),
      tidyApply: (choice) => invoke("project:tidyApply", choice),
      split: (id) => invoke("project:split", id),
      renameGroup: (group, name) => invoke("project:renameGroup", group, name),
      sortApply: (list) => invoke("project:sortApply", list),
      sortUndo: (undo) => invoke("project:sortUndo", undo)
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
      importPlan: (id, pickFiles) => invoke("workspace:importPlan", id, pickFiles),
      importSizes: (id) => invoke("workspace:importSizes", id),
      keptChats: (id) => invoke("workspace:keptChats", id),
      syncKept: (id, folders) => invoke("workspace:syncKept", id, folders),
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
      focus: (scope) => invoke("browser:focus", scope),
      adopt: (draft, conversationId) => invoke("browser:adopt", draft, conversationId),
      preferences: (workspaceId) => invoke("browser:preferences", workspaceId),
      configure: (workspaceId, change) => invoke("browser:configure", workspaceId, change),
      passwords: (workspaceId) => invoke("browser:passwords", workspaceId),
      savePassword: (workspaceId, login) => invoke("browser:savePassword", workspaceId, login),
      forgetPassword: (workspaceId, id) => invoke("browser:forgetPassword", workspaceId, id),
      quietSignIn: (workspaceId, id, on2) => invoke("browser:quietSignIn", workspaceId, id, on2),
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
      chooseLogin: (tabId, key, index) => invoke("browser:chooseLogin", tabId, key, index),
      open: (url) => invoke("browser:open", url),
      navigate: (typed) => invoke("browser:navigate", typed),
      back: () => invoke("browser:back"),
      forward: () => invoke("browser:forward"),
      reload: () => invoke("browser:reload"),
      select: (id) => invoke("browser:select", id),
      close: (id) => invoke("browser:close", id),
      setShown: (shown) => invoke("browser:setShown", shown),
      stopAgent: (id) => invoke("browser:stopAgent", id),
      setBounds: (b, scope) => send("browser:bounds", b, scope)
    },
    devices: {
      list: (workspaceId) => invoke("devices:list", workspaceId),
      removePc: (workspaceId, slug) => invoke("devices:removePc", workspaceId, slug),
      removePhone: (workspaceId, id) => invoke("devices:removePhone", workspaceId, id),
      rejoin: (workspaceId) => invoke("devices:rejoin", workspaceId)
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
var tick = null;
var confirming = false;
if (kindArg === "--window-kind=settings") {
  window.addEventListener("click", (e) => {
    const target = e.target;
    if (!e.isTrusted || !(target instanceof Element)) return;
    if (target instanceof HTMLInputElement && target.hasAttribute("data-bypass-tick")) tick = target.checked ? target : null;
    if (target.closest("[data-bypass-confirm]") && tick?.isConnected && tick.checked) {
      tick = null;
      confirming = true;
      setTimeout(() => confirming = false, 0);
    }
  }, true);
}
var api = makeApi({
  invoke: (channel, ...args) => {
    if (channel === "settings:confirmBypass") {
      if (!confirming) return Promise.reject(new Error("Confirm in Settings."));
      confirming = false;
    }
    return import_electron.ipcRenderer.invoke(channel, ...args);
  },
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
