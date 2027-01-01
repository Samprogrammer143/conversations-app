import { app, BrowserWindow, webContents } from "electron";
import { createHash, X509Certificate } from "node:crypto";
import https from "node:https";
import { selfSigned } from "../helpers/self-signed.mjs";
import { BrowserPane } from "../../src/main/browser/pane";
import { DEFAULT_BROWSER_PREFERENCES } from "../../src/main/browser/preferences";
import { Vault } from "../../src/main/browser/vault";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let step = "initialisation";
const check = (name, ok) => {
  step = name;
  if (!ok) throw new Error("check failed");
  console.log("PASS", name);
};
async function until(name, get, ms = 6000) {
  step = name;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await get()) return;
  throw new Error("timeout");
}
const user = '<input id="user" autocomplete="username">';
const pass = '<input id="pw" type="password" name="p" autocomplete="current-password">';
const button = '<button id="go" type="button">Sign in</button>';
const form = (inside, attrs = 'method="post"') => '<form id="login" ' + attrs + '>' + inside + button + '</form>';
const both = form(user + pass);
const after = (code) => '<script>go.onclick = () => { ' + code + ' };</script>';
const origin = "https://www.example.com";
const account = "https://account.example.com";
const other = "https://www.example.net";
const tenants = ["github.io", "vercel.app"];
const submit = '<button type="submit" id="submitter" form="login">Next</button>';
const postTo = url => form(user + pass, 'method="post" action="' + url + '"') + submit;
const pages = () => ({
  "/account": postTo(account + "/accepted"),
  "/redirect": postTo(account + "/redirect-post"),
  "/script": '<form id="login">' + user + '<input type="password" id="pw"><button type="submit">Sign in</button></form>' +
    '<script>login.onsubmit = e => { e.preventDefault(); document.title = "Handled" };</script>',
  "/plain": '<form id="login">' + user + pass + '</form>',
  "/override-ok": both + '<button type="submit" id="submitter" form="login" formaction="' + account + '/accepted">Next</button>',
  "/similar": postTo("https://example.com.example.net/deny"),
  "/github.io": postTo("https://pigeon-test-two.github.io/deny"),
  "/vercel.app": postTo("https://pigeon-test-two.vercel.app/deny"),
  "/http": postTo("http://account.example.com/deny"),
  "/port": postTo(account + ":8443/deny"),
  "/ip": postTo("https://127.0.0.1/deny"),
  "/malformed": postTo("https:///account.example.com/deny"),
  "/get-button": both + '<input type="image" form="login" formmethod="get">',
  "/other-target": form(user + pass, 'method="post" target="_blank"'),
  "/accepted": "<main>Success</main>",
  "/both": both,
  "/user": form(user),
  // The public Ads identifier page has no form, a WebAuthn token, a hidden
  // password input and a separate Next button. The second page is simulated.
  "/identifier": '<main><input type="text" id="identifierId" name="identifier" aria-label="Email or phone" autocomplete="username webauthn">' +
    '<button>Forgot email?</button><input type="password" name="hiddenPassword" tabindex="-1" aria-hidden="true" style="display:none">' +
    '<div id="identifierNext"><button type="button"><span>Next</span></button></div><button type="button">Create account</button></main>',
  "/challenge": '<main><input type="text" autocomplete="username" hidden><input id="pw" type="password" name="Passwd" autocomplete="current-password"><button type="button">Next</button></main>',
  "/token": '<form method="post"><input type="text" autocomplete="username webauthn" id="user"></form><button type="button">Next</button>',
  "/register": '<input autocomplete="username webauthn"><input type="password" autocomplete="new-password" hidden><button type="button">Next</button>',
  "/email-only": '<input type="email" autocomplete="email"><button type="button">Next</button>',
  "/pass": form(pass),
  "/new": form(user + '<input type="password" autocomplete="new-password">'),
  "/get": form(user + pass, 'method="get" action="/here"'),
  "/away": form(user + pass, 'method="post" action="' + other + '"'),
  "/override": both + '<button type="submit" form="login" formaction="' + other + '">Send</button>',
  "/signup": '<form><input type="email" autocomplete="email"><button>Subscribe</button></form>',
  "/hidden": form(user + '<input type="password" hidden>'),
  "/slow": both + after('setTimeout(() => login.remove(), 11000)'),
  "/wrong": both + after('document.title = "Wrong password"'),
  "/post": '<form method="post" action="/empty">' + user + pass + '<button id="go">Sign in</button></form>',
  "/good": both + after("login.remove()"),
  "/frame": '<iframe id="frame" src="/good" style="width:600px;height:200px"></iframe>',
  "/dynamic": '<script>setTimeout(() => { const f = document.createElement("iframe"); f.id = "frame"; f.width = 600; f.height = 200; f.src = "/good"; document.body.append(f); }, 50);</script>',
  "/cross": '<iframe id="frame" style="width:600px;height:200px" src="' + other + '/foreign"></iframe>',
  "/foreign": both + '<script>user.value = "foreign"; pw.value = "made-up-foreign"</script>' + after("login.remove()"),
  "/empty": "<main>Welcome</main>",
});

const tls = selfSigned("www.example.com");
const fingerprint = new X509Certificate(tls.cert).fingerprint256;
let accepted = 0, denied = 0, redirected = 0;
const server = https.createServer(tls, (req, res) => {
  const pathname = req.url.split("?")[0];
  if (req.method === "POST" && req.headers.host === "account.example.com") {
    if (pathname === "/accepted") accepted++;
    if (pathname === "/redirect-post") {
      redirected++;
      res.writeHead(307, { Location: other + "/deny" });
      return res.end();
    }
  }
  if (pathname === "/deny") denied++;
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  res.end("<!doctype html>" + (pages()[pathname] ?? ""));
});
async function run() {
  const prefs = { ...DEFAULT_BROWSER_PREFERENCES };
  let duringHello = async () => {};
  let refused = false;
  const vault = new Vault(app.getPath("userData"), {
    available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString(),
  }, async (challenge) => {
    await duringHello();
    return refused ? "refused" : createHash("sha256").update(challenge).digest();
  });
  await vault.add(origin, "one", "made-up-one", true);
  await vault.add(origin, "two", "made-up-two", true);
  for (const host of tenants) await vault.add("https://pigeon-test-one." + host, "two", "made-up-two", true);
  const win = new BrowserWindow({ show: false, x: -15000, y: -15000, skipTaskbar: true });
  await win.loadURL("about:blank");
  win.showInactive();
  const pane = new BrowserPane(() => win, "forms", () => prefs, () => vault);
  // Trust only this test's ephemeral local certificate in this partition.
  pane.session.setCertificateVerifyProc(({ certificate }, done) =>
    done(new X509Certificate(certificate.data).fingerprint256 === fingerprint ? 0 : -2));
  const conversationId = "login-fixture";
  pane.focus(conversationId);
  pane.setBounds({ x: 0, y: 0, width: 800, height: 500 });
  const id = pane.open(origin + "/both");
  const wc = webContents.fromId(id);
  wc.setBackgroundThrottling(false);
  const js = (code) => wc.executeJavaScript(code);
  const state = () => pane.state().tabs.find((t) => t.id === id);
  const offer = () => state().fillOffer;
  const go = async (url) => {
    step = "navigate " + url;
    await wc.loadURL(url.startsWith("/") ? origin + url : url);
    await until("page ready " + url, () => !wc.isLoadingMainFrame());
    await pane.checkForm(id);
  };
  const choose = async () => {
    await until("form offered", () => offer());
    return pane.chooseLogin(id, offer().key, offer().usernames.indexOf("two"));
  };
  await until("a login is offered", () => offer());
  check("two choices and empty fields", offer().usernames.length === 2 && await js("!user.value && !pw.value"));
  const stale = offer().key;
  await pane.chooseLogin(id, stale, null);
  await pane.checkForm(id);
  check("dismissal and stale requests do nothing", !offer() && !(await pane.chooseLogin(id, stale, 0)).ok && await js("!pw.value"));
  await go("/both");
  refused = true;
  check("Hello cancellation leaves both fields empty", !(await choose()).ok && await js("!user.value && !pw.value"));
  refused = false;
  check("only the selected account fills, without submitting", (await choose()).ok && await js("user.value === 'two' && pw.value === 'made-up-two'"));
  check("no secret in app state or the page's main world globals", !JSON.stringify(pane.state()).includes("made-up") && await js("window.__cvFilled === undefined"));
  check("a late off-site submission is stopped", await js(`(() => {
    login.action = "${other}";
    return !login.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  })()`));
  await go("/user");
  check("username first", offer()?.step === "username" && (await choose()).ok && await js("user.value === 'two'"));
  await go("/pass");
  check("same account first, still waits for an explicit second choice", offer()?.usernames[0] === "two" && await js("!pw.value") && (await choose()).ok && await js("pw.value === 'made-up-two'"));
  await go("/identifier");
  check("formless identifier offers a username without filling either input", offer()?.step === "username" &&
    await js("!identifierId.value && !document.querySelector('input[type=password]').value"));
  check("the person picks the username and the hidden password stays empty", (await choose()).ok &&
    await js("identifierId.value === 'two' && !document.querySelector('input[type=password]').value"));
  await go("/challenge");
  check("the separate challenge waits for the same account to be chosen again", offer()?.step === "password" &&
    offer().usernames[0] === "two" && await js("!pw.value") && (await choose()).ok && await js("pw.value === 'made-up-two'"));
  await go("/token");
  check("username is a token even when Next is outside the form", offer()?.step === "username" && (await choose()).ok);
  for (const url of ["/register", "/email-only", other + "/identifier", other + "/challenge"])
    await go(url), check("no identifier or password offer on " + url, !offer());
  for (const url of [other + "/both", "/away", "/get", "/override", "/new", "/signup", "/cross"])
    await go(url), check("no offer on " + url, !offer());
  await go("/both");
  duringHello = () => wc.loadURL(other + "/both");
  check("moving during Hello cannot fill another origin", !(await choose()).ok && await js("!pw.value"));
  duringHello = async () => {};
  await go("/both");
  await js("user.oninput = () => { login.action = '" + other + "' }; true");
  check("an action changed by a username listener blocks the password", !(await choose()).ok && await js("!pw.value"));
  await go("/both");
  await js("pw.replaceWith(pw.cloneNode())");
  check("a replaced password field needs a new choice", !(await choose()).ok && await js("!pw.value"));
  await go("/both");
  pane.scripted.add(id);
  check("a script ran since the offer", !(await choose()).ok && await js("!pw.value"));
  await go("/both");
  pane.owners.set(id, { key: "fixture", control: new AbortController() });
  await pane.checkForm(id);
  check("no personal login offer to a model-controlled tab", !offer());
  pane.owners.delete(id);

  const blocked = ["/away", "/override", "/plain", "/get", "/similar", "/http", "/port", "/ip", "/malformed", "/get-button", "/other-target",
    ...tenants.map(host => "https://pigeon-test-one." + host + "/" + host)];
  for (const url of blocked) {
    await go(url);
    check("manual destination refused " + url, !offer() && await js("!pw.value"));
  }
  await go(account + "/both");
  check("the other subdomain cannot use the saved login", !offer());
  await go("/account");
  check("offer on the exact site for a same-site POST", offer() && await js("!pw.value"));
  await js("login.action = '" + account + "/deny'");
  check("even a same-site URL changed after the offer is refused", !(await choose()).ok && await js("!pw.value"));
  await go("/account");
  duringHello = () => js("submitter.formAction = '" + other + "/deny'");
  check("changing an external button during Hello is refused", !(await choose()).ok && await js("!pw.value"));
  duringHello = async () => {};
  await go("/account");
  check("manual choice fills the same-site form", (await choose()).ok && await js("!!pw.value"));
  await js(`fetch("${account}/accepted", { method: "POST", mode: "no-cors" }).catch(() => {}); true`);
  await pause(250);
  check("no cross-origin fetch permission accompanies a fill", !accepted);
  await js("login.requestSubmit(submitter)");
  await until("manual POST", () => accepted === 1 && wc.getURL() === account + "/accepted");
  check("manual submission reached the selected endpoint", denied === 0);
  await go("/override-ok");
  check("a button can post to a verified sibling", (await choose()).ok);
  await js("submitter.formAction = '" + other + "/deny'; login.requestSubmit(submitter)");
  await pause(300);
  check("a changed button after filling cannot send", !denied && wc.getURL() === origin + "/override-ok");
  await go("/account");
  await choose();
  await js("login.onsubmit = () => { login.action = '" + other + "/deny' }; login.requestSubmit()");
  await pause(300);
  check("an onsubmit action change is stopped", !denied && wc.getURL() === origin + "/account");
  await go("/account");
  await choose();
  pane.fillGuards.delete(id); // Even after the temporary URL guard expires.
  await js("login.action = '" + account + "/deny'; login.submit()");
  await pause(350);
  check("a direct submit cannot switch paths after a long delay", !denied);
  await go("/redirect");
  await choose();
  await js("login.requestSubmit()");
  await until("first leg of redirect", () => redirected);
  await pause(400);
  check("a 307 cannot forward the approved POST off site", !denied);

  // Exercise BrowserPane's actual model sign-in path with a fake local owner.
  let approvals = 0, onApprove = async () => true;
  const owner = { model: "gpt-test", conversationId, signal: new AbortController().signal, confirm: async () => { approvals++; return onApprove(); } };
  pane.owners.set(id, { key: "fixture", control: new AbortController(), owner });
  const signIn = () => pane.agentSignIn("fixture", owner).catch(() => null);
  for (const url of [...blocked, account + "/both"]) {
    await go(url);
    check("model destination refused " + url, !(await signIn()) && await js("!pw.value"));
  }
  await go("/account");
  prefs.sites = [{ origin: account, access: "block" }];
  check("a model's blocked sibling remains blocked before filling", !(await signIn()) && await js("!pw.value"));
  prefs.sites = [];
  onApprove = async () => false;
  check("model approval is still required", !(await signIn()) && await js("!pw.value"));
  onApprove = async () => { prefs.signInForModels = false; return true; };
  check("turning sign-in off during approval stops the fill", !(await signIn()) && await js("!pw.value"));
  prefs.signInForModels = true;
  await go("/account");
  onApprove = async () => { await js("login.action = '" + account + "/deny'"); return true; };
  check("model rechecks the action after approval", !(await signIn()) && await js("!pw.value"));
  onApprove = async () => true;
  await go("/account");
  await js("user.oninput = () => { login.action = '" + other + "/deny' }; true");
  check("model rechecks the action after the username", !(await signIn()) && await js("!pw.value"));
  await go("/account");
  await js("pw.oninput = () => { submitter.formAction = '" + other + "/deny' }; true");
  check("model rechecks the button after the password", !(await signIn()) && await js("!pw.value"));
  await go("/account");
  await js("login.onsubmit = () => { login.action = '" + other + "/deny' }; true");
  check("a model submission also blocks a late change", !(await signIn()) && !denied && wc.getURL() === origin + "/account");
  await go("/override-ok");
  const prev = approvals;
  const foreign = await pane.agentSignIn("fixture", { ...owner, conversationId: "another-chat" }).catch(() => null);
  check("another chat cannot use this sign-in tab even with the same key", !foreign && approvals === prev && await js("!pw.value"));
  const result = await signIn();
  check("model approved for the page only, posts to the exact sibling URL", result && approvals === prev + 1 &&
    accepted === 2 && !denied && wc.getURL() === account + "/accepted");
  check("no password in the model result or state", !JSON.stringify([result, pane.state()]).includes("made-up"));
  await go("/script");
  check("script-only login with no named password still works", await signIn() && await js("document.title === 'Handled'"));
  pane.owners.delete(id);

  async function send(url, framed = false) {
    await go(url);
    await pause(350);
    const xy = await js(`(() => {
      const doc = ${framed ? "frame.contentDocument" : "document"};
      doc.querySelector("#user").value = "new";
      doc.querySelector("#pw").value = "made-up-new";
      doc.querySelector("#go").focus();
      const r = doc.querySelector("#go").getBoundingClientRect();
      const offset = ${framed ? "frame.getBoundingClientRect()" : "{x:0,y:0}"};
      return { x: Math.round(r.x + offset.x + 8), y: Math.round(r.y + offset.y + 8) };
    })()`);
    wc.focus();
    await pause(150);
    for (const type of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type, ...xy, button: "left", clickCount: 1 });
    await pause(1900);
    return xy;
  }
  await go("/good");
  await js("pw.value='made-up-new'; go.click()");
  await pane.gatherLogin(id);
  await pane.offerIfSignedIn(id);
  check("page-generated click ignored", !state().saveOffer);
  await send("/wrong");
  check("failed login stays unoffered", await js("document.title === 'Wrong password'") && !state().saveOffer);
  await js("history.pushState({}, '', '/try-again')");
  await js("pw.focus()");
  await wc.insertText("correction");
  await js("login.remove()");
  await pane.offerIfSignedIn(id);
  check("correcting a failed password invalidates the earlier submission", !state().saveOffer && !pane.candidate.has(id));
  await send("/post");
  await until("same-site POST", () => state().saveOffer);
  check("ordinary form submission survives a page change", wc.getURL() === origin + "/empty" && state().saveOffer?.username === "new");
  await pane.answerSave(id, "dismiss");
  await send("/slow");
  await pause(7200);
  check("no offer while the password field remains", await js("!!document.querySelector('#pw')") && !state().saveOffer);
  await until("slow login eventually offered", () => state().saveOffer, 8000);
  check("a delayed button sign-in offers only the account", state().saveOffer?.username === "new" && !JSON.stringify(pane.state()).includes("made-up"));
  await pane.answerSave(id, "dismiss");
  const point = await send("/frame", true);
  await until("same-origin frame", () => state().saveOffer);
  check("same-origin frame offers the correct account", state().saveOffer?.username === "new");
  check("explicit save opens in the vault", (await pane.answerSave(id, "save")).ok &&
    (await vault.reveal(vault.forOrigin(origin).find((l) => l.username === "new").id, "test")) === "made-up-new");
  await send("/dynamic", true);
  await until("dynamically inserted frame", () => state().saveOffer);
  check("a late same-site frame offers an update", state().saveOffer?.update && state().saveOffer.username === "new");
  await pane.answerSave(id, "dismiss");
  await go("/cross");
  await pause(350);
  for (const type of ["mouseDown", "mouseUp"]) wc.sendInputEvent({ type, ...point, button: "left", clickCount: 1 });
  await pause(1900);
  check("a third-party frame cannot save under the top site", !state().saveOffer && !pane.candidate.has(id));
  prefs.savePasswords = false;
  await send("/good");
  check("saving disabled", !state().saveOffer && !pane.candidate.has(id));
  prefs.savePasswords = true;
  vault.setNever(origin, true);
  await send("/good");
  check("never for this site", !state().saveOffer);
  pane.close(id);
  win.destroy();
}

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
server.listen(0, "127.0.0.1", () => {
  const local = "127.0.0.1:" + server.address().port;
  const hosts = ["example.com", "example.net", ...tenants];
  app.commandLine.appendSwitch("host-resolver-rules", hosts.map(h => "MAP *." + h + " " + local).join(", ") + ", MAP * ~NOTFOUND");
  app.whenReady().then(run).then(() => app.exit(0), (e) => {
    // The script sent to Chromium can contain a test credential. Never dump it on failure.
    console.error("FAIL", step, e.name, e.stack?.match(/test\.cjs:\d+:\d+/g));
    app.exit(1);
  });
});
