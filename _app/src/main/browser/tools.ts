// The browser's tools for models: a small MCP server (streamable HTTP, JSON replies) on this PC
// only (127.0.0.1), for Claude Code and Codex alike. Each chat gets its own address,
// /mcp/<secret>/<chat key>: the secret keeps other programs on this PC out, the key says which
// chat is acting (its own tab, its glowing logo). The tools are Claude in Chrome's (their names,
// descriptions and inputs), with this app's file_upload (paths on this PC) and browser_sign_in.
// Nothing here can read a password field or type into one.

import http from "node:http";
import { randomBytes } from "node:crypto";
import { AgentRefused, parseModifiers, type AgentOwner, type BrowserPane } from "./pane";

export interface ToolServer {
  /** The address a chat's engine connects to. */
  urlFor(key: string): string;
  close(): void;
}

const TAB_ID = (what: string) => ({ type: "number", description: `Tab ID to ${what}. Must be a tab in the current group. Use tabs_context_mcp first if you don't have a valid tab ID.` });
const REF_DESCRIPTION = 'Element reference ID from read_page or find tools (e.g., "ref_38", "ref_412877")';
const ACTS = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
const READS = { readOnlyHint: true, openWorldHint: true };

const TOOLS = [
  {
    name: "tabs_context_mcp",
    description: "Get context information about the current MCP tab group. Returns all tab IDs inside the group if it exists. CRITICAL: You must get the context at least once before using other browser automation tools so you know what tabs exist. Each new conversation should create its own new tab (using tabs_create_mcp) rather than reusing existing tabs, unless the user explicitly asks to use an existing tab.",
    inputSchema: { type: "object", properties: { createIfEmpty: { type: "boolean", description: "Creates a new MCP tab group if none exists, creates a new Window with a new tab group containing an empty tab (which can be used for this conversation). If the group exists but its first tab was closed, this opens a new empty tab in it. Otherwise it has no effect." } }, required: [] },
    annotations: READS,
  },
  {
    name: "tabs_create_mcp",
    description: "Creates a new empty tab in the MCP tab group.",
    inputSchema: { type: "object", properties: {}, required: [] },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "navigate",
    description: "Navigate to a URL, or go forward/back in browser history. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: 'The URL to navigate to. Can be provided with or without protocol (defaults to https://). Use "forward" to go forward in history or "back" to go back in history.' },
        tabId: TAB_ID("navigate"),
        force: { type: "boolean", description: 'If the page shows a "Leave site?" dialog because of unsaved changes, discard those changes and navigate anyway. Defaults to false: navigation is blocked and an error is returned so you can decide first.' },
      },
      required: ["url", "tabId"],
    },
    annotations: ACTS,
  },
  {
    name: "read_page",
    description: "Get an accessibility tree representation of elements on the page. By default returns all elements including non-visible ones. Output is limited to 50000 characters. If the output exceeds this limit it is truncated at a line boundary, with a note giving the full size: pass a larger max_chars, or use depth/ref_id to focus on part of the page. Optionally filter for only interactive elements. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.",
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "string", enum: ["interactive", "all"], description: 'Filter elements: "interactive" for buttons/links/inputs only, "all" for all elements including non-visible ones (default: all elements)' },
        tabId: TAB_ID("read from"),
        depth: { type: "number", description: "Maximum depth of the tree to traverse (default: 15). Use a smaller depth if output is too large." },
        ref_id: { type: "string", description: "Reference ID of a parent element to read. Will return the specified element and all its children. Use this to focus on a specific part of the page when output is too large." },
        max_chars: { type: "number", description: "Maximum characters for output (default: 50000). Set to a higher value if your client can handle large outputs." },
      },
      required: ["tabId"],
    },
    annotations: READS,
  },
  {
    name: "find",
    description: 'Find elements on the page using natural language. Can search for elements by their purpose (e.g., "search bar", "login button") or by text content (e.g., "organic mango product"). Returns up to 20 matching elements with references that can be used with other tools. If more than 20 matches exist, you\'ll be notified to use a more specific query. If you don\'t have a valid tab ID, use tabs_context_mcp first to get available tabs.',
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: 'Natural language description of what to find (e.g., "search bar", "add to cart button", "product title containing organic")' },
        tabId: TAB_ID("search in"),
      },
      required: ["query", "tabId"],
    },
    annotations: READS,
  },
  {
    name: "computer",
    description: "Use a mouse and keyboard to interact with a web browser, and take screenshots. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.\n* Whenever you intend to click on an element like an icon, you should consult a screenshot to determine the coordinates of the element before moving the cursor.\n* If you tried clicking on a program or link but it failed to load, even after waiting, try adjusting your click location so that the tip of the cursor visually falls on the element that you want to click.\n* Make sure to click any buttons, links, icons, etc with the cursor tip in the center of the element. Don't click boxes on their edges unless asked.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["left_click", "right_click", "type", "screenshot", "wait", "scroll", "key", "left_click_drag", "double_click", "triple_click", "zoom", "scroll_to", "hover"],
          description: "The action to perform:\n* `left_click`: Click the left mouse button at the specified coordinates.\n* `right_click`: Click the right mouse button at the specified coordinates to open context menus.\n* `double_click`: Double-click the left mouse button at the specified coordinates.\n* `triple_click`: Triple-click the left mouse button at the specified coordinates.\n* `type`: Type a string of text.\n* `screenshot`: Take a screenshot of the screen.\n* `wait`: Wait for a specified number of seconds.\n* `scroll`: Scroll up, down, left, or right at the specified coordinates.\n* `key`: Press a specific keyboard key.\n* `left_click_drag`: Drag from start_coordinate to coordinate.\n* `zoom`: Take a screenshot of a specific region for closer inspection.\n* `scroll_to`: Scroll an element into view using its element reference ID from read_page or find tools.\n* `hover`: Move the mouse cursor to the specified coordinates or element without clicking. Useful for revealing tooltips, dropdown menus, or triggering hover states.",
        },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "(x, y): The x (pixels from the left edge) and y (pixels from the top edge) coordinates. Required for `left_click`, `right_click`, `double_click`, `triple_click`, and `scroll`. For `left_click_drag`, this is the end position." },
        text: { type: "string", description: 'The text to type (for `type` action) or the key(s) to press (for `key` action). For `key` action: Provide space-separated keys (e.g., "Backspace Backspace Delete"). Supports keyboard shortcuts using the platform\'s modifier key (use "cmd" on Mac, "ctrl" on Windows/Linux, e.g., "cmd+a" or "ctrl+a" for select all). Page zoom shortcuts (e.g. "cmd+=", "ctrl+-", "cmd+0") are not supported and will return an error - use the `zoom` action to magnify a region of the page instead.' },
        duration: { type: "number", minimum: 0, maximum: 10, description: "The number of seconds to wait. Required for `wait`. Maximum 10 seconds." },
        scroll_direction: { type: "string", enum: ["up", "down", "left", "right"], description: "The direction to scroll. Required for `scroll`." },
        scroll_amount: { type: "number", minimum: 1, maximum: 10, description: "The number of scroll wheel ticks. Optional for `scroll`, defaults to 3." },
        start_coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "(x, y): The starting coordinates for `left_click_drag`." },
        region: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "(x0, y0, x1, y1): The rectangular region to capture for `zoom`. Coordinates define a rectangle from top-left (x0, y0) to bottom-right (x1, y1) in pixels from the viewport origin. Required for `zoom` action. Useful for inspecting small UI elements like icons, buttons, or text." },
        scale: { type: "number", minimum: 0.1, maximum: 1, description: "For `screenshot` and `zoom` only. Scale factor in [0.1, 1] for the returned image; 1 (default) uses the full image token budget, 0.5 returns an image at half the width and height (~quarter of the tokens). Coordinates are ALWAYS in the full-resolution coordinate frame (reported with every scaled screenshot), never in the scaled image's own pixels." },
        repeat: { type: "number", minimum: 1, maximum: 100, description: "Number of times to repeat the key sequence. Only applicable for `key` action. Must be a positive integer between 1 and 100. Default is 1. Useful for navigation tasks like pressing arrow keys multiple times." },
        ref: { type: "string", description: REF_DESCRIPTION + ". Required for `scroll_to` action. Can be used as alternative to `coordinate` for click actions." },
        modifiers: { type: "string", description: 'Modifier keys for click actions. Supports: "ctrl", "shift", "alt", "cmd" (or "meta"), "win" (or "windows"). Can be combined with "+" (e.g., "ctrl+shift", "cmd+alt"). Optional.' },
        prompt_answer: { type: "string", description: "Only for a click or key after which the page asked for text in a pop-up box (window.prompt), as the last result told you: the answer it gets when the same press makes it ask again." },
        tabId: TAB_ID("execute the action on"),
      },
      required: ["action", "tabId"],
    },
    annotations: ACTS,
  },
  {
    name: "form_input",
    description: "Set values in form elements using element reference ID from read_page or find tools. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", description: REF_DESCRIPTION },
        value: { type: ["string", "boolean", "number"], description: "The value to set. For checkboxes use boolean, for selects use option value or text, for other inputs use appropriate string/number" },
        tabId: TAB_ID("set form value in"),
      },
      required: ["ref", "value", "tabId"],
    },
    annotations: ACTS,
  },
  {
    name: "get_page_text",
    description: "Extract raw text content from the page, prioritizing article content. Ideal for reading articles, blog posts, or other text-heavy pages. Returns plain text without HTML formatting. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs. Output is limited to 50000 characters by default. If the output exceeds this limit it is truncated at a line boundary, with a note giving the full size: pass a larger max_chars, or use read_page with a ref_id to focus on a smaller section.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: TAB_ID("extract text from"),
        max_chars: { type: "number", description: "Maximum characters for output (default: 50000). Set to a higher value if your client can handle large outputs." },
      },
      required: ["tabId"],
    },
    annotations: READS,
  },
  {
    name: "javascript_tool",
    description: "Execute JavaScript code in the context of the current page. The code runs in the page's context and can interact with the DOM, window object, and page variables. Returns the result of the last expression or any thrown errors. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs. In the Pigeon browser it runs only if the user turned scripts on in Settings > Browser, never on pages with sign-in or payment fields, sites with a saved password, or payment and account pages; the user sees the code first unless the chat is on Auto (or has no restrictions). What it changes in the page stays.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", description: "Must be set to 'javascript_exec'" },
        text: { type: "string", description: "The JavaScript code to execute. Evaluated in the page context with REPL semantics: top-level `await` works, and the result of the last expression is returned automatically: write the expression you want (e.g. `window.myData.value`, or `await fetch(url).then(r=>r.json())`) rather than `return ...`. You can access and modify the DOM, call page functions, and interact with page variables." },
        tabId: TAB_ID("execute the code in"),
      },
      required: ["action", "text", "tabId"],
    },
    annotations: ACTS,
  },
  {
    name: "file_upload",
    description: "Upload one or multiple files from this PC to a file input element on the page, by their full paths. Do not click on file upload buttons or file inputs: clicking opens a native file picker dialog that you cannot see or interact with. Instead, use read_page or find to locate the file input element (or the button or drop area that opens it), then use this tool with its ref to upload files directly. The user is asked first. Files in folders of keys or sign-ins, and ones named like secrets (.env, .pem, keys), are refused.",
    inputSchema: {
      type: "object",
      properties: {
        paths: { type: "array", items: { type: "string" }, description: "Full paths of the files on this PC to upload (e.g. C:\\Users\\me\\Documents\\report.pdf)." },
        ref: { type: "string", description: 'Element reference ID of the file input from read_page or find tools (e.g., "ref_38", "ref_412877").' },
        tabId: { type: "number", description: "Tab ID where the file input is located. Use tabs_context_mcp first if you don't have a valid tab ID." },
      },
      required: ["paths", "ref", "tabId"],
    },
    annotations: ACTS,
  },
  {
    name: "update_plan",
    description: "Present a plan to the user for approval before taking actions. The user will see the domains you intend to visit and your approach. Once approved, you can proceed with actions on the approved domains without additional permission prompts.",
    inputSchema: {
      type: "object",
      properties: {
        domains: { type: "array", items: { type: "string" }, description: "List of domains you will visit (e.g., ['github.com', 'stackoverflow.com']). These domains will be approved for the session when the user accepts the plan." },
        approach: { type: "array", items: { type: "string" }, description: "High-level description of what you will do. Focus on outcomes and key actions, not implementation details. Be concise - aim for 3-7 items." },
      },
      required: ["domains", "approach"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "browser_sign_in",
    description: "Sign in to the site in this chat's tab with the user's saved password: the app fills the sign-in form in and sends it (after the user confirms with Windows Hello or the approval card, or at once on a site where they let chats sign in without asking). You never see the password. Use it when the page asks you to sign in; if nothing is saved, ask the user to sign in.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
] as const;

const MAX_CHARS = 50_000;

/** Output cut at a line boundary past max, with a note giving the full size. */
function truncated(text: string, max: number, hint: string): string {
  if (text.length <= max) return text;
  let at = text.lastIndexOf("\n", max);
  if (at <= 0) at = Math.max(0, max);
  return text.slice(0, at) + `\n\n[output truncated at ${max} of ${text.length} characters. Pass a larger max_chars (default 50000) to see more, ${hint}.]`;
}

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** A chat's calls run one after another (a model calling tools in parallel can't interleave input). */
const queues = new Map<string, { tail: Promise<unknown>; signal: AbortSignal }>();
const refused = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });
export function runTool(pane: BrowserPane, key: string, owner: AgentOwner, name: string, args: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  // Percy aborts his entire queue on timeout. The renderer may never finish
  // the old read, so his replacement tab must not wait for that promise.
  const previous = queues.get(key);
  const wait = previous && !(owner.quiet && previous.signal.aborted) ? previous.tail : Promise.resolve();
  const run = wait.then(() => owner.signal.aborted
    ? refused("This browser request was cancelled.")
    : runToolNow(pane, key, owner, name, args));
  const tail = run.catch(() => {});
  queues.set(key, { tail, signal: owner.signal });
  void tail.then(() => queues.get(key)?.tail === tail && queues.delete(key));
  return run;
}

/** The tools that act in (or read) the chat's tab, so take its tabId. */
const IN_TAB = new Set(["navigate", "read_page", "find", "computer", "form_input", "get_page_text", "javascript_tool", "file_upload"]);

/** Runs one tool for a chat; a refusal comes back as the tool's error text. */
async function runToolNow(pane: BrowserPane, key: string, owner: AgentOwner, name: string, args: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  const r = await runIn(pane, key, owner, name, args);
  // What came of an earlier press only after it was answered (a page that opened a tab a while later).
  const late = IN_TAB.has(name) && !r.isError ? pane.takeSaid(Number(args.tabId)) : "";
  return late ? { ...r, content: [...r.content, { type: "text", text: late }] } : r;
}

async function runIn(pane: BrowserPane, key: string, owner: AgentOwner, name: string, args: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  const text = (v: unknown): { content: Content[] } => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });
  const image = (r: { data: string; note: string }): { content: Content[] } => ({ content: [{ type: "image", data: r.data, mimeType: "image/png" }, { type: "text", text: r.note }] });
  const refOf = (value: unknown, required = true): number | undefined => {
    if (value === undefined && !required) return undefined;
    const m = typeof value === "string" ? /^ref_(\d{1,6})$/.exec(value.trim()) : null;
    if (!m || Number(m[1]) < 1) throw new AgentRefused('Use an element reference ID from read_page or find (such as "ref_12").');
    return Number(m[1]);
  };
  const point = (value: unknown, what: string, size = 2): number[] => {
    if (!Array.isArray(value) || value.length !== size || !value.every((n) => typeof n === "number" && Number.isFinite(n))) throw new AgentRefused(`${what} must be ${size} numbers.`);
    return value as number[];
  };
  const chars = (value: unknown) => (typeof value === "number" && value > 0 ? Math.min(Math.floor(value), 2_000_000) : MAX_CHARS);
  try {
    if (IN_TAB.has(name)) {
      pane.requireTab(key, owner, args.tabId);
      // You share the tab: while you're clicking or typing in it, the model's step waits.
      await pane.yourTurn(key, owner);
      pane.requireTab(key, owner, args.tabId);
    }
    const answer = args.prompt_answer;
    if (answer !== undefined && (typeof answer !== "string" || answer.length > 2000)) return refused("prompt_answer is text, up to 2,000 characters.");
    switch (name) {
      case "tabs_context_mcp":
        return text(pane.agentTabsContext(key, owner, args.createIfEmpty === true));
      case "tabs_create_mcp":
        return text(pane.agentTabsCreate(key, owner));
      case "navigate":
        if (typeof args.url !== "string" || !args.url.trim() || args.url.length > 8000) return refused("Give a URL (or \"back\" or \"forward\").");
        return text(await pane.agentNavigate(key, owner, args.url, args.force === true));
      case "read_page": {
        const depth = typeof args.depth === "number" && args.depth >= 0 ? Math.min(Math.floor(args.depth), 200) : 15;
        const r = await pane.agentReadPage(key, owner, { filter: args.filter === "interactive" ? "interactive" : "all", depth, ref: args.ref_id === undefined ? null : refOf(args.ref_id)! });
        const tree = truncated(r.text || "(nothing on this part of the page)", chars(args.max_chars), "or use depth/ref_id to focus on part of the page");
        return text(`Page: ${r.title}\nURL: ${r.url}\n\n${tree}\n\nViewport: ${r.viewport}`);
      }
      case "find": {
        const query = typeof args.query === "string" ? args.query.replace(/\s+/g, " ").trim() : "";
        if (!query || query.length > 500) return refused("Query parameter is required");
        const r = await pane.agentFind(key, owner, query);
        if (!r.matches.length) return refused(`Page: ${r.title}\nURL: ${r.url}\n\nNo matching elements found`);
        const lines = r.matches.map((m) => `- ref_${m.ref}: ${m.role}${m.name ? ` "${m.name}"` : ""}${m.attrs ? ` (${m.attrs})` : ""} - ${m.why}`);
        return text(`Page: ${r.title}\nURL: ${r.url}\n\nFound ${r.total} matching element${r.total === 1 ? "" : "s"}${r.total > r.matches.length ? ` (showing first ${r.matches.length}, use a more specific query to narrow results)` : ""}\n\n${lines.join("\n")}`);
      }
      case "get_page_text": {
        const r = await pane.agentPageText(key, owner);
        const body = truncated(r.text || "(no text content found: the page may contain only images, videos, or canvas-based content)", chars(args.max_chars), "or use read_page with a ref_id to focus on a smaller section");
        return text(`Title: ${r.title}\nURL: ${r.url}\nSource element: <${r.source}>${r.fellBack ? " (the page's main content element had almost no text, so this is all of <body>)" : ""}\n---\n${body}`);
      }
      case "computer": {
        const action = args.action;
        const modifiers = typeof args.modifiers === "string" && args.modifiers.trim() ? parseModifiers(args.modifiers) : [];
        const aim = () => ({ ref: refOf(args.ref, false), coordinate: args.ref === undefined ? point(args.coordinate, "coordinate") : undefined });
        const scale = typeof args.scale === "number" && args.scale >= 0.1 && args.scale <= 1 ? args.scale : 1;
        switch (action) {
          case "left_click":
          case "right_click":
          case "double_click":
          case "triple_click":
            return text(await pane.agentClick(key, owner, { ...aim(), button: action === "right_click" ? "right" : "left", count: action === "double_click" ? 2 : action === "triple_click" ? 3 : 1, modifiers, answer }));
          case "hover":
            return text(await pane.agentHover(key, owner, aim()));
          case "type":
            if (typeof args.text !== "string" || !args.text || args.text.length > 10_000) return refused("Give the text to type (up to 10,000 characters).");
            return text(await pane.agentType(key, owner, args.text));
          case "key": {
            if (typeof args.text !== "string" || !args.text.trim()) return refused("Give the key(s) to press in text (such as \"Enter\" or \"ctrl+a\").");
            const repeat = args.repeat === undefined ? 1 : Number(args.repeat);
            if (!Number.isInteger(repeat) || repeat < 1 || repeat > 100) return refused("repeat must be a whole number from 1 to 100.");
            return text(await pane.agentKey(key, owner, args.text, repeat, answer));
          }
          case "screenshot":
            return image(await pane.agentScreenshot(key, owner, scale));
          case "zoom":
            return image(await pane.agentZoom(key, owner, point(args.region, "region (x0, y0, x1, y1)", 4), scale));
          case "wait": {
            const duration = Number(args.duration);
            if (!Number.isFinite(duration) || duration < 0 || duration > 10) return refused("duration must be a number of seconds from 0 to 10.");
            return text(await pane.agentWait(key, owner, duration));
          }
          case "scroll": {
            const direction = args.scroll_direction;
            if (direction !== "up" && direction !== "down" && direction !== "left" && direction !== "right") return refused("scroll_direction must be up, down, left or right.");
            const amount = args.scroll_amount === undefined ? 3 : Number(args.scroll_amount);
            if (!Number.isFinite(amount) || amount < 1 || amount > 10) return refused("scroll_amount must be from 1 to 10.");
            return text(await pane.agentScroll(key, owner, direction, amount, args.coordinate === undefined ? undefined : point(args.coordinate, "coordinate")));
          }
          case "left_click_drag":
            return text(await pane.agentDrag(key, owner, point(args.start_coordinate, "start_coordinate"), point(args.coordinate, "coordinate"), modifiers));
          case "scroll_to":
            return text(await pane.agentScrollTo(key, owner, refOf(args.ref)!));
          default:
            return refused(`Invalid computer action: ${String(action)}`);
        }
      }
      case "form_input": {
        const value = args.value;
        if (typeof value !== "string" && typeof value !== "boolean" && typeof value !== "number") return refused("Value parameter is required");
        if (typeof value === "string" && value.length > 10_000) return refused("Use a value of up to 10,000 characters.");
        return text(await pane.agentFormInput(key, owner, refOf(args.ref)!, value));
      }
      case "javascript_tool":
        if (args.action !== "javascript_exec") return refused("'javascript_exec' is the only supported action");
        if (typeof args.text !== "string" || !args.text.trim() || args.text.length > 4000) return refused("Give code of up to 4,000 characters (the user reads all of it before it runs).");
        return text(await pane.agentScript(key, owner, args.text));
      case "file_upload": {
        const paths = args.paths;
        if (!Array.isArray(paths) || !paths.length || !paths.every((p) => typeof p === "string")) return refused("Give paths: the full paths of the files on this PC.");
        return text(await pane.agentUpload(key, owner, refOf(args.ref)!, paths as string[]));
      }
      case "update_plan":
        if (!Array.isArray(args.domains) || !Array.isArray(args.approach))
          return refused(JSON.stringify({ type: "validation_error", message: "Invalid plan format. Both 'domains' and 'approach' are required arrays." }));
        return text(await pane.agentPlan(key, owner, args.domains.slice(0, 50), args.approach.slice(0, 20)));
      case "browser_sign_in":
        return text(await pane.agentSignIn(key, owner));
      default:
        return { content: [{ type: "text", text: `No tool called ${name}` }], isError: true };
    }
  } catch (e) {
    const msg = e instanceof AgentRefused ? e.message : `The browser couldn't do that: ${(e as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Starts the server; owners(key) says which running chat owns a key. */
export async function startToolServer(pane: () => BrowserPane, owners: (key: string) => AgentOwner | null, version: string): Promise<ToolServer> {
  const secret = randomBytes(24).toString("base64url");
  const server = http.createServer((req, res) => {
    const respond = (status: number, body?: unknown) => {
      if (res.destroyed) return;
      res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const address = server.address();
    const match = /^\/mcp\/([\w-]+)\/([\w-]{8,80})$/.exec(req.url ?? "");
    if (!address || typeof address !== "object" || req.headers.host !== "127.0.0.1:" + address.port || req.headers.origin || !match || match[1] !== secret)
      return respond(404);
    if (req.method !== "POST") return respond(405);
    const key = match[2];
    const disconnected = new AbortController();
    res.once("close", () => disconnected.abort());
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("error", () => disconnected.abort());
    req.on("end", () => {
      const handle = async () => {
        const error = (id: unknown, code: number, message: string) => respond(200, { jsonrpc: "2.0", id, error: { code, message } });
        let message: unknown;
        try {
          message = JSON.parse(raw);
        } catch {
          return error(null, -32700, "Parse error");
        }
        if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string")
          return error(null, -32600, "Invalid request");
        const { id, method } = message;
        if (id === undefined) return respond(202);
        if (id !== null && typeof id !== "number" && typeof id !== "string")
          return error(null, -32600, "Invalid request ID");
        const params = isRecord(message.params) ? message.params : {};
        const ok = (result: unknown) => respond(200, { jsonrpc: "2.0", id, result });
        switch (method) {
          case "initialize":
            return ok({ protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "conversations-browser", version }, instructions: "This is the browser built into the Pigeon app, shown beside this chat: it is the one the user means by \"the browser\". Use it for any web page unless the user names Chrome or Claude in Chrome. Call tabs_context_mcp first (createIfEmpty: true opens this chat's own tab) and use its tabId with the other tools; each chat has one tab of its own here, and a page that a click opens in a new tab is another of its tabs (the result gives its tabId). Saved sign-ins are filled in for you (browser_sign_in); you never see passwords. To be quick: call tabs_context_mcp once per chat (the tabId stays the same; call it again if a tool says the tab is gone); read a page once (read_page, find or get_page_text) and work from its refs, keeping big pages short with read_page's filter \"interactive\" or ref_id; on canvas apps (Figma, maps, editors), where the page's text says little, look with a screenshot (scale 0.5) instead of reading the whole page after every step." });
          case "ping":
            return ok({});
          case "tools/list":
            return ok({ tools: TOOLS });
          case "tools/call": {
            if (typeof params.name !== "string" || (params.arguments !== undefined && !isRecord(params.arguments)))
              return error(id, -32602, "Invalid tool parameters");
            const owner = owners(key);
            if (!owner) return ok(refused("There is no active chat for this browser request."));
            const signal = AbortSignal.any([owner.signal, disconnected.signal]);
            // The chat's mode is read again whenever it's asked (a call waiting in the chat's queue
            // goes by the mode when it runs, not when it arrived).
            const live = () => owners(key) ?? owner;
            const result = await runTool(pane(), key, {
              ...owner,
              signal,
              get mode() { return live().mode; },
              get auto() { return live().auto; },
            }, params.name, params.arguments ?? {});
            return ok(signal.aborted ? refused("This browser request was cancelled.") : result);
          }
          default:
            return error(id, -32601, "Method not found");
        }
      };
      void handle().catch(() => respond(500));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as { port: number }).port;
  return {
    urlFor: (key) => "http://127.0.0.1:" + port + "/mcp/" + secret + "/" + key,
    close: () => server.close(),
  };
}
