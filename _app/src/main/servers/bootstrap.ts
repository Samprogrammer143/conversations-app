// What SSH runs on the server: a short shell script that starts Pigeon's helper, putting it (and
// a Node of its own) in ~/.pigeon-server the first time. Written for plain sh, needs no admin
// rights, and says how it is getting on in lines that begin with a mark of their own (a server's
// greeting may come first).

export const MARK = "\u0001PIGEON ";

/** The Node the helper and Codex run on: the newest of this line, from nodejs.org, checked against its checksums. */
const NODE = "latest-v22.x";

export function bootstrapScript(version: string): string {
  if (!/^[\w.-]+$/.test(version)) throw new Error("bad helper version");
  return `
say() { printf '\\001PIGEON %s\\n' "$1"; }
D="$HOME/.pigeon-server"; PIGEON_UMASK=$(umask); export PIGEON_UMASK; umask 077
mkdir -p "$D" || { say "fail Pigeon couldn't make its folder there ($D)."; exit 1; }
cd "$HOME" || exit 1
N="$D/node/bin/node"
if ! "$N" -v >/dev/null 2>&1; then
  say "node"
  case "$(uname -s)" in Linux) o=linux;; Darwin) o=darwin;; *) say "fail Pigeon works with Linux and macOS servers, not $(uname -s)."; exit 1;; esac
  case "$(uname -m)" in x86_64|amd64) a=x64;; aarch64|arm64) a=arm64;; *) say "fail Pigeon doesn't work with this kind of processor yet ($(uname -m))."; exit 1;; esac
  if command -v curl >/dev/null 2>&1; then get() { curl -fsSL --retry 2 "$1"; }
  elif command -v wget >/dev/null 2>&1; then get() { wget -qO- "$1"; }
  else say "fail The server needs curl or wget. Install one of them there, then try again."; exit 1; fi
  T="$D/node.new.$$"; rm -rf "$T"; mkdir -p "$T"
  B="https://nodejs.org/dist/${NODE}"
  get "$B/SHASUMS256.txt" > "$T/sums" || { rm -rf "$T"; say "fail The server couldn't reach nodejs.org. Check its internet connection, then try again."; exit 1; }
  L=$(grep "node-v[0-9.]*-$o-$a.tar.gz\\$" "$T/sums" | head -n 1); F=\${L##* }
  get "$B/$F" > "$T/$F" || { rm -rf "$T"; say "fail Node couldn't be downloaded on the server. Try again."; exit 1; }
  if command -v sha256sum >/dev/null 2>&1; then S=$(sha256sum "$T/$F"); else S=$(shasum -a 256 "$T/$F"); fi
  [ -n "$F" ] && [ "\${S%% *}" = "\${L%% *}" ] || { rm -rf "$T"; say "fail What the server downloaded isn't what nodejs.org published, so it wasn't used. Try again."; exit 1; }
  mkdir "$T/node" && tar -xzf "$T/$F" -C "$T/node" --strip-components 1 || { rm -rf "$T"; say "fail Node couldn't be unpacked on the server. Is its disk full?"; exit 1; }
  rm -rf "$D/node"; mv "$T/node" "$D/node"; rm -rf "$T"
  "$N" -v >/dev/null 2>&1 || { say "fail Node doesn't run on this server ($(uname -sm)). Pigeon needs a usual Linux, such as Ubuntu or Debian."; exit 1; }
fi
H="$D/helper-${version}.mjs"
if [ ! -s "$H" ]; then
  say "need"
  "$N" -e 'const fs=require("fs"),f=process.argv[1];let b="";const t=()=>{let c=Buffer.alloc(65536);for(;;){let n;try{n=fs.readSync(0,c,0,1)}catch(e){if(e.code==="EAGAIN")continue;throw e}if(!n)process.exit(1);if(c[0]===10)return;b+=String.fromCharCode(c[0])}};t();fs.writeFileSync(f+".new",Buffer.from(b,"base64"));fs.renameSync(f+".new",f)' "$H" || { say "fail Pigeon's helper couldn't be saved on the server. Is its disk full?"; exit 1; }
fi
exec "$N" "$H" attach
`;
}

/** The script as one command that any login shell (bash, zsh, fish, csh) hands to sh unchanged. */
export function bootstrapCommand(version: string): string {
  return `sh -c 'eval "$(echo ${Buffer.from(bootstrapScript(version)).toString("base64")} | (base64 -d 2>/dev/null || base64 -D))"'`;
}
