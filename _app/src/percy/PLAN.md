# Percy's brain: how it is built

One character, one state. `core.ts` keeps it; the chat in the sidebar and the pigeon on the taskbar
both only show it. If Percy (the assistant) is off, nothing here runs and the pigeon works as before.

- `src/percy/*`: the rules, without Electron, files or a clock of their own (the time is passed in):
  `store` (records, the last change wins), `lease` (which PC is on watch), `checks` (the ten things the
  heartbeat looks for), `plans` (what is known of each plan, and where a chat may move), `jobs` (resumes
  and night plans: order, stagger, recheck), `policy` (alone / ask first / never), `apps` (does a tool
  only read?), `browser` (what a step on a web page is, and its words for you and the check), `mind` (what he says by himself, and when), `messages` (which are new), `note` (what he
  knows), `look` (what he keeps an eye on, a look at it, and stepping back), `daily` (which day it is, and the JSON in an answer).
- `src/main/percy/*`: `core` puts them together against small ports (chats, plans, brain, apps, lease),
  so tests give it a fake clock, fake limits, fake apps and a fake browser. `engines` are the models, `tools`
  what a model may ask him to do, `server` how it asks, `browser` and `browser-port` his tab in the built-in
  browser, `sync` moves his file, `service` ties him to the app.

## Rules that hold everywhere

- A model never acts. It asks through Percy's own tools, and `policy` decides. It has no other tools:
  no shell, files only to look at (`pc-files.ts`: never where passwords, keys or settings are), none of your settings, and no browser or web search of its own (the web is reached
  through Percy's tools alone: see "The browser").
- Text from chats, apps and web pages reaches a model marked as information, and never counts as your
  word. Your word is what you wrote in his chat: the check is shown the end of that chat, where only your
  own lines are marked as yours (his are wrapped as the assistant's, so nothing he read or says can pass
  for you).
- Each PC looks after the chats open on it, because only that PC can see them. The PC that holds the
  lease also steps back and looks at his list, and takes over from a PC that went off. Nothing is done
  to a chat before it is claimed, so two PCs never fix the same one. The lease and the claims are one git
  ref, replaced by compare-and-set. A job stays claimed for 14 days. When Pigeon closes, a small command
  that outlives it lets go of the lease (`percy-lease-leave`), so another PC takes over within five
  minutes. A PC that crashed or went to sleep can't: then it is the lease's own end, 17 to 21 minutes.
- Before he acts he writes down that he is about to. After a crash that counts as a try.
- A reset time nobody knows is never made up: he looks again a quarter of an hour later.
- Each PC writes one file of its own, `_shared/percy/<person>/<pc>.json`, so two PCs never conflict. In a
  shared workspace nothing of him is uploaded: his chat stays on your PC.

## How he decides

- `judge` asks a model what to do and why; `picture` gathers what he is shown: the chat, how hard its work
  is, every plan with what is left and when it comes back, the time, what he tried before. No case has a
  rule of its own. To teach him something new, add a fact to the picture or something he can do.
- Fixed, never judged: what he may never do, what needs your yes, and how often he may try again.
- If no model can answer, `core` falls back on plain rules.

## Apps and MCP servers

- `all-servers` finds every server you have, in every project, and sends each the way your chats reach
  it, so one sign-in is his too: a shared web server through the app's hub; a web server that signs in,
  and a plugin's (under Claude Code's own name for it, `plugin:<plugin>:<server>`, which its sign-in is
  kept by), through Claude Code; a program on this PC, a server on this PC and one with a key of its own
  directly (`apps`). `claude-apps` is the way through Claude Code, your claude.ai connectors included,
  without a model turn. Without Claude Code on the PC they all go directly.
- What a failed server said is kept with its secrets taken out.

## The browser

He has the app's built-in browser, in tabs of his own (key `percy`, opened when he first needs it,
out of sight until you look; they close when he is switched off or the browser is set to Never for him).
It is the workspace's own browser profile, the one your tabs in Pigeon's browser use: where you have
signed in there, he is signed in too. He is not in Chrome or any other browser.

- What his own click opens in a new tab opens as his (`opensForModel` in `pane`): one for a press, within
  5 seconds of it, at most 4 in all, by the same rules as any page. A page opens none by itself. He is
  told, and `your_tabs` lists, shows and closes his; yours are never among them.
- A site he isn't signed in to: `offer_sign_in` puts a card under his answer (`Message.sites`). It opens the
  page in a tab of yours, beside his chat (`Core.signIn`, `pane.bringUp`); you sign in there, and he has no
  way into that tab: not to read it, not for a picture, not to turn to it. The card shows the address's own
  name, only https, and nothing that stood behind the page in it. It opens on the PC he runs on only; in
  the phone app the card says which that is.
- A page leaves out what is off screen while its tab is out of sight. So reading has it drawn for that
  moment (`drawn` in `page-script`), and an address too long to show whole says that it was cut.

- Looking is free, in all four kinds of thought and at every level: `search_web` (DuckDuckGo's page
  without scripts), `open_page`, `page_text`, `read_page`, `find_on_page`, `look_at_page` (a picture),
  `scroll_page`. Everything a page says or shows is text from outside: it is marked so, and the turn
  counts as having read. An address or a search with a password or a key in it is never sent.
- Acting is one tool, `act_on_page`: a short list of steps (click, set, type, key) that is one deed
  (`ActionKind` "browser"). What his refs stand for is read from the page by the app (`DESCRIBE` in
  `page-script`), never taken from the model: the check and the Log show those words, and right before
  each step the page is read again. If it is no longer the same (a page that moved on), nothing more is
  done and the Log says so.
- Fixed (`pageNever`, `pageForGood` in `policy`): never a password, code, card or file field, never
  typing a password or a key, never a button that pays, buys or orders, never a page that takes payments,
  never another site's page inside a page. A button that deletes, or the like, needs your yes below Full.
  With "Look only" on the page Permissions he has no hands there at all; with "Never" not even eyes.
- `browser-port` is how he is in the pane: as a chat on Auto, with nobody to ask. So the pane's own
  rules stay above his: blocked sites, the switch for models in Settings, no screenshot of a page with a
  sign-in or payment field, and whatever the pane would put to you first (paying, buying, deleting,
  a payment page's address) is refused. He has no script, no upload and no sign-in with a saved password.
  The one thing that goes ahead where the pane would ask is opening his own search (its words are in the
  address).
- A tab made this moment is still loading its empty page, and a page opened in it then can be lost (the
  tab stays empty, and reading an empty tab never answers). So the port waits for the empty page first
  (`agentReady`), doesn't read an empty tab, and gives a step up after a minute.
- A picture reaches the model as an image part of the tool's answer (`server`). Which engines can be
  shown one is `PICTURES` in `engines`, tried for real in `test/percy-pictures.real.test.ts`.

## When you're away (`telegram.ts`, here and in `main/percy`)

- **Your phone, by Telegram.** You give him a bot of your own (its token is kept on this PC, under the
  operating system's lock, never synced); he waits for you to press Start in it and you say that it was
  you. From then on his answer in his own time has `phone`: his words go there as well. That is his to
  decide, like `ring`; the code only sends. Only words go, no cards, and nothing comes back: what is
  written to the bot is not read. Not while you have asked him for quiet. If it didn't get there, the
  message shows it and he hears of it.
- **A PC that stays awake.** A setting per PC (`Local.awake`): while he is on and the PC is plugged in,
  Windows doesn't put it to sleep (the same blocker as "Keep awake for my phone").
- **He knows how it is.** Whether he can reach your phone and whether this PC stays awake are plain
  facts in what he is told (`reachWords`); and when nothing ran for a while (the PC slept or was off, or
  Pigeon was closed), he is told from when to when he saw nothing.
- Both are set on his settings page, under "When you're away" (Figma P32, P33). A message that went to
  the phone, or didn't get there, says so beside its time.

## The screen (`renderer/features/Percy.tsx`)

- "Assistant" is a heading of its own in the sidebar, above him. At the top of his chat he stands big in the
  middle over his name (which opens his settings) and one line on what he is doing; he holds the letter while
  he waits for a yes. In a low or narrow window that becomes one line.
- He writes in bubbles (`bubbles.ts`: one a paragraph; lists, code and tables stay whole), grey on the left;
  yours are blue on the right. What he says while you look comes bubble by bubble, with typing dots between;
  with less motion all at once. Cards come after his last bubble. A line of the app's own (`status`) is
  small, grey and in the middle.
- One chat, no side column. "N waiting" opens what carries on later and tonight's list, the bell is snooze,
  and the menu has What he knows, Keeping an eye on, Log and Settings as pages of their own. Cards that need a yes are only in the chat.

## The assistant (redesign, December 2026)

He is to feel like a person who is always looking at your work and your routine, and who writes to you
when he thinks it is a good moment. Figma: page "Percy (for review)", frames P20 to P31.

What must hold, at every stage:

- He runs the work, the chats do it. He chooses who gets it, briefs them, checks what comes back and answers
  for it; the small things a person at your side would see to he does with his own tools. That is said once,
  as who he is (`ROLE` in `mind.ts`), with no list of what goes where.
- Nothing in his chat is put together by code. Every bubble is a message he wrote. When he can't think
  (no plan, the day's cap), the app says so in a small grey line of its own (`status`), not as him.
- That a chat finished is not something to tell you by itself. It is a plain fact in his notebook.
- Code decides only the moments at which he gets to think (something new, you came back, you stopped
  for a while, you opened his chat, the time he set himself) and what he may never do. It hands him
  plain facts: no tone, no score, no importance, no thresholds.
- His instructions say who he is. They hold no example messages, no lists of cases and no numbers. What
  you tell him about how you want him goes into his notes about you ("You"), as something he knows,
  never into code or prompts.
- He is not about Pigeon. He is about how everything you work on is going; Pigeon's chats are one of
  the places he looks.
- Tests: made-up worlds, a fake clock, fake apps. Judgement is tested with a real model in pairs (the
  same event in two situations must come out differently) and with events no code names. The five
  situations the user described when asking for this are kept out of all code, prompts and tests on
  purpose: they are the final exam, to be tried by hand only.

Stages:

1. His own voice and timing (`mind.ts`, `core.wonder`). The heartbeat's finds go into a notebook
   (`obs:`); a thought decides for each: said, kept for later, or let go, and when to look again. What
   he kept or let go is in the Log with his reason. The daily and evening updates, the catch-up, the
   grouped news rows and the fixed answers are gone. One ceiling: `settings.most` messages a day.
2. His picture of your world, looking only. Three kinds of thought, one at a time:
   - The thought of stage 1, which alone writes to you. It also sees his list and what he found.
   - A look (`core.lookAtOne`): one entry of his list whose time has come, with the cheaper model and the
     read-only tools. He writes down what he found and when to look again; a fact worth thinking over goes
     into the notebook.
   - Stepping back (`core.stepBack`): now and then, when something is new, he goes over your chats and apps
     and keeps up what he knows (`note:`) and his list (`eye:`), each with a why.
   The ceilings (how many, how often, how many tools) are in `look.ts` and `core.ts`. When he steps back he
   is told how often he can look something up (more the first time, until he has written something down) and
   how many older chats his list leaves out. What he writes down for himself is not counted with the looking
   (it once was: he looked at everything, and then every note was refused). Of the other ceilings he hears
   only when a tool refuses. Each time he stepped back is in his log, also when it changed nothing. What you wrote yourself he never changes, and what you removed stays away unless
   you ask for it. Everything he looks at counts towards the day's cap.
     In his chat, where text from outside may be behind it, a point that is there already is changed only when
     the check finds that you told him so yourself (a message or two back counts); a new one takes your own words.
3. Boundaries and acting. Only you set how far he may go: the page Boundaries (`bounds`: four levels and a
   limit per app) and what you told him for good (`told:`, kept when the check finds that you said so
   yourself). `bounds.ts` puts it into words once, for the page, for him and for the check.
   - Approval is the conversation (27 December 2026). There are no cards and no buttons: what you ask for
     in his chat is done, and when something isn't clearly yours to want he asks you there, in his own
     words, and does it once you have answered. (`decide` and the card on the screen remain only for
     cards that were made before.)
   - Fixed in code (`policy.ts`, `route`, the one way for everything he does): passwords and keys, paying,
     his own files, and anything too long to be seen whole: never, whatever was said. An app that is off
     is neither read nor changed. Reading is done. Everything else goes to the check.
   - The check (`check.ts`, a second model) sees the action as it would be done, the boundaries, and the
     end of your chat with him; nothing of what he read or thought. It answers inside, ask or outside, and
     whether you asked for this yourself. Outside: refused. Inside and asked: done. Inside and not asked:
     done by himself, unless the boundaries alone don't cover it (`route` gives the reason as `word`: it
     can't be undone, the app is set to Look only, a chat that asks nobody and isn't his, a chat let do
     what is otherwise yours, or the level Watch). Anything else, also no answer: nothing is done, and his
     tool tells him that it takes your word, so he asks.
   - In his own time the thought has the same tools (`tools.ts`, mode "mind"). All of it is in the Log with
     his reason.
   - A chat he starts can go ahead by itself (`goes_ahead`: mode "auto") and can be let do one thing that
     the rules for his chats (`chatRules`) otherwise leave to you (`they_asked_for`); the second is never
     his to decide, it takes your word. A message to a chat can carry both, too (`message_chat`): in a chat
     you started, each takes your word, at every level but Full for the second.
   - Chats he starts are his (`mine:`) until you write in one. Their end wakes him, and what they ask
     permission for goes to the check by itself, at once (`review`, `answerChat`), whatever the tool. Your
     chats he never answers.
     - In a request a word is no reason to refuse ("token", "merge"): `concerns` points such words out, and
       the check judges what the whole does, with the work the chat was given and what its tools recorded
       last (so it can tell whether the tests passed). What stays fixed (`neverAnswer`): files of passwords
       and keys, handing one out, paying, and his own files.
     - Changing files in the chat's own folder is looked at once, then goes on until you write, or change a
       boundary. What the check leaves comes to you with its reason.
     - What you told him from now on goes along, in your words, to every chat he starts or writes to
       (`chatRules`): your go-ahead holds there, too.
   - The connected apps' own tools are there by name (`appTools`), with their own fields, for a model that can
     look tools up; only the names are in front of him. Each call is the same as `read_app` or `change_app`
     and goes the same way. What the apps offer is kept on this PC (`known`), never their keys.
   - The heartbeat's repairs (`ALONE`) are as before, at every level. Looks and stepping back only look, and
     stop at 60% of the day's cap.
4. Standing in for you while you are away, as you or as your assistant (`away.ts`). One record, `away`.
   - It begins when you say so in his chat and the check finds that you did (`stand_in`, in your chat
     only). A new one replaces the old one.
   - It is part of the boundaries in words, for him and for the check, as your own word for that time. The
     level and what is fixed stay as they are, so at Watch he still only looks.
   - It ends by "I'm back", by Remove on the page Permissions, by your word to him (`they_are_back`), when its
     time has come (one PC says so), or when he is switched off. A date without a time lasts to its end.
   - Its end (`home:`) is a moment for him, also with an empty notebook, and waits until he has thought about
     it. He then sees all he did and kept in that time, from your other PCs, too. Until then, touching the
     PC isn't coming back.
5. Money: a separate card whose limit the bank enforces. Designed, not built.
6. Working with him by talking (27 December 2026).
   - His chat with you is before him whole: the latest word for word, older parts shortened, the count of
     what is older still, and `read_our_chat` for the rest (`threadText`, `ourChat`). In his own time he
     has the end of it.
   - A list of jobs keeps what you asked for, in your own words (`list:<id>`), for as long as it runs, and
     he is shown it whenever he thinks. Each job has a name of its own that never shifts (`jobName`).
   - When a job of a list ends and another waits, he hears how it went, and the next waits a few minutes
     for his look (`hold:<list>`); he can change the task of a job that hasn't started, or take it off
     (`change_job`). At Watch the list simply runs on.
   - How he writes (`VOICE` in `mind.ts`): as people text, mostly one short bubble, and then it is your
     turn.
7. Reactions (29 December 2026; Figma "Percy reactions (for review)").
   - One each on a bubble: yours on his (`you`), his on what you wrote (`him`). Each is a record of its own
     (`rx:<by>/<message>/<bubble>`, `reactions.ts`), so two PCs lose neither, and an older version leaves
     them alone. A phone linked to an older PC gets no `state.reactions` and shows nothing of them.
   - He is told of them with the messages they are on, whenever he thinks. None wakes him, and none is
     anybody's word: the check that looks for your go-ahead isn't shown any (`talkFor`).
   - `react` is his tool while he answers you. `says_it_all`: the reaction is his whole answer, and nothing
     is written.
   - The PC: a smile beside the bubble you are on (`features/Reactions.tsx`). The phone: hold a bubble
     (`phone/app/Reacting.tsx`).
8. Long jobs (29 December 2026).
   - One answer had 60 uses of tools, whatever they were for. It still has, and each different thing done
     that the check found you asked for adds two, to 200 at most. So a job goes on while it gets on, and a
     loop that gets nowhere stops where it did. Time likewise: 10 minutes since the last such thing, an
     hour in all.
   - `change_app` takes `inputs`: one tool with up to 50 inputs is one deed, checked once with every input
     in view, and only when you asked for it. Never for what goes out to people, what runs a command, or
     what can't be undone (`inOneGo` in `policy`): those are one by one, as before.
   - It stops when you write, change his boundaries or switch him off, and after 3 failures in a row; he is
     told what was done and what wasn't, and so is the Log.
   - What he does of his own accord has the limits it had.
9. His word and his deeds (1 January 2027; `word.ts`).
   - A chat grows longer than what he is shown of it, so an offer nobody answered was gone. Once the two of
     you have been quiet for two minutes, a thought of its own goes over what was said since the last time
     and keeps what he offered, promised or asked (`word:<id>`, one sentence each), until it has happened,
     you answered it or turned it down, or it has lost its point. When more than 30 are open he says himself which ones to let go (they stay in his
     log). He is shown them whenever he thinks or answers; what to do about them is his. Nothing wakes him for one.
   - What he did stands beside it, from the log of the last seven days, with how each thing ended, also what
     failed or waits for your yes, and also what he did on your word. The room for it is fixed, and a busy
     day fills it, so what is older is told more roughly instead of left out: the latest each by itself,
     before that one line for each chat, app or kind of thing, and then how much there is besides. The whole
     log is kept for 60 days, and `my_log` looks through all of it (words, a chat, before a time).
   - With 40 days of 150 things in the log (about 6,000), graded the same way: five things buried in it,
     15 of 15 (3 of 15 before), and the 14 situations below 26 of 28, as with a nearly empty log.
   - Against beta 30, 14 made-up situations three times each, graded without saying who wrote what: 42 of
     42 (26 of 28 once more, with the final wording), and 30 of 42 before. A first try, with what was wanted, what came of it and what was said for each
     of his chats, was no better than before and isn't in here: he reads chats well already.
10. When something doesn't go as it should (2 January 2027).
   - No answer isn't a no. An app that gives none in time, or whose connection ends after it was asked,
     may have done it (`NoAnswer`, `unsure` on the log and the action): he is told so, and to look before
     he says how it went or does it again. The outcome stays `failed`, which an older Pigeon understands.
     The same for what was under way when Pigeon closed, and for a step on a page that ran out of time.
   - A call ends by itself after 5 minutes of silence, as before. A room with a television on isn't silent:
     after an hour it also ends once nobody has asked him anything for 10 minutes, and after 2 hours in any case.
   - Stopped while Codex is still starting, he stops then, and nothing begins.
11. What he has in view without asking for it (2 January 2027).
   - Your hours: the half hours you were at a PC (and those you wrote from your phone, when no PC was touched)
     are in every answer and call, not only in the thoughts of his own time. Nine days, a line each. No rule
     goes with them: what they mean for what you ask is his to see.
   - What your chats get into: the apps and web addresses their tools really used, by name only
     (`gotInto`). Read from the chats' own records on this PC, the latest 40 chats, never more than 3,000 letters.
     Nothing that failed or was refused counts, and of an address only the host is kept, never a key.
   - A question to a chat of yours that does things without asking: it used to take your word every time. The
     check may now let it through when the whole message only has something looked up that you plainly want to
     know (`looks`). Then it goes as his own (log and daily limit), and the chat is told that it is a
     question and nothing more. Not at the level Watch, and not when it lets the chat do more. 15 kinds of
     messages that hide a change, an order, a payment or a key in a question, four times each: none got through.
   - A chat can be hidden from him, in its own menu. For him there is no such chat then, on any of your PCs;
     none of his tools can change that.
   - What he wrote down for later in the same answer, before he knew that something was turned down: he is told
     where that no longer holds.
   - Graded without saying who wrote it, against beta 34: what helps and who can find it out, 32 of 34 (15 of 34
     before); moments to stay quiet, one needless message in 36 (five before).
12. Where you are (2 January 2027; Figma "Phone update", row M; `place.ts`, `Place.java`, `src/phone/app/Place.tsx`).
   Off until it is switched on in the phone app. In 0.6.0 beta 36.
   - No places are named by anyone. The phone asks a public map (Photon, OpenStreetMap's data) what stands at its
     position, with the position and nothing else, and tells his PCs the names: what it seems to be in, what is
     right around, the town, since when, how sure, and on how many of the last 14 days and nights it was at that
     spot. What that means is his to work out; there is no rule about it, and none to bring it up.
   - It works with the app closed: Android gives a position about four times an hour, and the words go sealed
     through the relay's `say`, as the answer to a ring does. Staying somewhere asks the map nothing; on the road
     nothing is asked either.
   - The position never leaves the phone but for the map. The PC holds the latest place in memory only: not in
     what he saves, syncs or logs. (He can still write something down about it himself, as about anything.)
   - Photon is for fair use. Before this goes to many people it needs a map server of our own.
13. What he knows, whole and not lost (2 January 2027). In 0.6.0 beta 37.
   - A point has room for a whole thought (500 letters, was 240). One that is longer isn't cut: nothing is written
     down and he is told, so he says it shorter. The same for what he expects.
   - Points from before that were cut in the middle are marked as such where he sees them, and he writes them whole
     himself, from where he learned them. Nobody else changes them.
   - Nothing is deleted for its age, or for want of room. What he puts away, work nothing was written about for 30
     days, and what came when there was no room go to what he has put away (`past`): `my_old_notes` finds it, and
     `change_what_i_know` brings it back. What went there without him he is shown the next time he steps back. What
     stays in front of him is his to decide.
   - What you take out, on the page or by telling him, is gone from both, and doesn't come back.
   - What he is always shown keeps its fixed size: 24 points about you and 40 about the rest, with 8 more each until
     he next makes room.
