# Percy, the desktop pet: plan

A small pigeon on the Windows taskbar that shows what the agents are doing. Off by default.
Design: Figma "Conversations app", page "Percy (for review)", P1 to P4. Branch `percy`, local only.

## Parts

| File | Does | Knows about |
| --- | --- | --- |
| `src/pet/grid.ts`, `art.ts`, `poses.ts` | The drawings and their loops | Nothing but pixels |
| `src/pet/state.ts` | Facts in, one state out: priority, holds, timers. The clock is passed in | No Electron, no drawing |
| `src/pet/walk.ts` | Where he is: walking, dropping, in the taskbar or on its edge | Rectangles only |
| `src/main/pet/facts.ts` | Turns Pigeon's events into facts | The chat manager, limits, usage, sync |
| `src/main/pet/windows.ts` | Reads Windows: full screen, Do Not Disturb, room in the taskbar, Explorer starting again | One hidden PowerShell helper |
| `src/main/pet/index.ts` | His window, clicks, menu, crash handling | Electron |
| `src/pet/window.ts` | Draws the state it is sent | The canvas |

## Where each state comes from

| State | Event that exists today |
| --- | --- |
| Needs me | `chat.pendingPermissions()`, `chat.on("permission")`; `questions` tells a question from an approval |
| Error, signed out | `ChatStatus.state === "error"` and `error.kind` ("auth", "limit" or none) |
| Moved at a limit | `LimitSwitcher`'s `modelSwitched` |
| Waiting at a limit | `LimitSwitcher`'s `waiting`, with its time |
| Finished | `AlertWatcher`, which already waits out queued follow-ups |
| Several agents | Working chats, plus each chat's `agents` with status "running" |
| Usage over 80% | `PlanUsage.meters`, Codex's and Antigravity's usage |
| Syncing, offline | The scheduler's `status`: `phase`, `noNetwork` |
| Update ready | `updateReady` in main.ts |

**One gap.** Reading, running and browsing exist only as text (`activity`: "Reading lib/x.ts"). A new
field `ChatStatus.doing` ("write", "read", "run", "browse", "other") is set where the tool's name or
kind is already known: Claude's `describeActivity`, Codex's item types, Antigravity's ACP kinds.

## Decisions

- **One Percy per PC.** Each open workspace is its own process. Each writes its facts (states and ids,
  and titles only while "Name the chat" is on) to a small file; the copy open longest shows him. A click on
  another workspace's chat starts that workspace with `--open-chat=<id>`, which its open window handles.
- **A small window that moves**, not a clear strip along the whole taskbar. Measured with a test
  window on this PC (24 threads, 200% scaling): 0.01% still, 0.32% animating, 0.13% moving.
- **Whole pixels.** An art pixel is a whole number of screen pixels at every scaling, so he is never
  blurred. At 125% he is therefore a little under or over 48 px.
- **Clicks** pass through except on his own pixels, tested against the drawing.
- **Screen sharing isn't detected: he is left out of it.** Windows can exclude a window from every
  capture (`setContentProtection`). Tested: 13,098 of its pixels in a capture before, none after.
- **Taskbar.** Electron's work area gives its edge on every screen. He is placed again
  when screens change, when it moves, and when Explorer restarts. Hidden taskbar: he stands on the
  screen's edge. At the side of the screen: he stands at the bottom, beside it.
- **Small, he stands in the taskbar**, in its longest empty stretch (Windows' UI Automation says where
  its buttons are, every six seconds), so he covers nothing of an app. Medium and Large stand on its top
  edge, and so does Small when there is no room. A click brings the taskbar in front of him: the
  helper hears of it from Windows and puts him back in front within a frame or so. The signs and the umbrella are low enough to fit.
- **He never leaves by himself.** A sync and a finished reply once had him fly off and back: with a sync
  after every reply he seemed to vanish at random. Now the letter is simply there.
- **Quiet.** Each loop plays for four seconds, then rests a few. With nothing to show he falls asleep after
  45 seconds, and gets up for a short walk every three to six minutes.
- **Let go, he flutters down**, sideways too when he can't stand right below.
- **Snoozed, he sleeps where he is**, and his menu says "Wake him". Gone altogether, he looked broken.
- **Do Not Disturb only silences him.** Windows switches it on by itself (a schedule, a game) and it can stay
  on for days: hiding, and later keeping still, both looked like faults. It has no documented reading.
- **Windows' own animation setting** off: one still picture for each state, no walking.
- **`broadcast()` sends chat text to every window.** His window is left out of it, and gets only his state.
- **A limit you have seen** no longer hides other chats' work; one with no known end goes once seen.
- **Seen** goes by the chat open in the main window (`pet:open`), not by the last one asked for.
- **Crashes.** He has a page process of his own, and every call into him is caught. After three crashes
  in ten minutes he stays off until the next start (another open workspace's copy may take over).
- **Mac**: nothing is loaded and the settings page isn't shown.

## Stages, each a commit with all tests run

1. This plan and the drawings.
2. `state.ts` and `walk.ts`, with tests: every pair of states, holds, night, reduced motion.
3. `ChatStatus.doing` for the three companies, with tests.
4. His window, the Windows helper, demo mode (`--percy-demo`).
5. The real events, clicks, menu, several workspaces.
6. Settings, sounds.
7. A picture of every state, CPU measured, an independent review, fixes.

## Only a person can test

A second screen with other scaling, a taskbar at the side, sharing in Teams or Zoom, a full-screen
game, turning Do Not Disturb on and off, and how his sounds sound.

## Checks

- `node scripts/pet-try.mjs`: this build beside the installed app; with `--demo`, every state in order.
- `node scripts/pet-shots.mjs <folder>`: the demo, with a picture of every state (of the screen: don't commit them).
- `node scripts/pet-cpu.mjs`: the processor he takes, state by state.
- `node test/e2e/pet.e2e.mjs <scratch folder>`: him in the real app. `windows.e2e.mjs`: with two workspaces.
