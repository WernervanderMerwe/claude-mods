# Review card

Status: spec, awaiting Werner's approval. No tracker in this repo yet; tickets come from `/to-tickets` once approved.

## Problem statement

Claude's chat replies run to screens of text that repeat themselves. When side sessions report back, a single reply can hold five reports, three decisions and a set of commands, and Werner can't tell which part needs him without reading all of it. Instructions he asked about scroll out of sight as the chat grows. A `terse` output style and a per-prompt reminder hook already exist, but they're instructions, and long replies still get through.

## Solution

A Claude Code mod, installed for every project, draws a small card above the message input. Claude puts anything Werner must decide, do or know onto the card as numbered items (`ac1`, `ac2`, ...). Collapsed, the card is one line: the open count, the oldest open item's title and its buttons. A chevron opens the full list of open items. A History button lists finished items one line each; opening one shows it as it looked on the card, with a Reopen button.

Werner reads the card and rarely the chat. In chat he can refer to items by id ("ac2 point 2, what do you mean", "ac5 no, explore X"), and Claude updates the item or adds a new one. A Stop hook blocks any chat reply over 5 lines that didn't use the card, so Claude has to rewrite it.

## User stories

1. As Werner, I want a reply that fits in 5 lines to stay in chat, so that small answers cost me nothing extra.
2. As Werner, I want anything longer, or anything I must decide or do, to land on the card, so that I know where to look.
3. As Werner, I want the collapsed card to be one line, so that it never takes over the screen.
4. As Werner, I want the collapsed line to show the number of open decisions, so that I know at a glance whether I'm needed.
5. As Werner, I want the collapsed line to show the oldest open item and its buttons, so that I can answer it without opening anything.
6. As Werner, I want a chevron to open and close the full list of open items, so that I see more only when I choose to.
7. As Werner, I want every item to have a short id like `ac4`, so that I can refer to it in chat.
8. As Werner, I want ids never reused within a session, so that "ac4" always means the same thing.
9. As Werner, I want decision items with Yes and Expand, so that I can accept Claude's recommendation in one click.
10. As Werner, I want instruction items that stay open until I mark them done, so that steps I have to run never scroll away.
11. As Werner, I want a Copy button on every command in an instruction item, so that I can paste it without selecting text.
12. As Werner, I want FYI items with Ack and Expand, so that I know what happened without reading a report.
13. As Werner, I want warning items for security issues and pitfalls, so that risks don't hide inside a status update.
14. As Werner, I want warnings pinned above everything else until I ack them, so that I can't miss one.
15. As Werner, I want an item's body to aim for 3 to 5 lines, so that I read one small thing and move on.
16. As Werner, I want closely related points on one item of up to 10 lines, so that I never scroll between items to hold context.
17. As Werner, I want Expand to rewrite the item on the card with more detail, so that the explanation sits where the question is.
18. As Werner, I want to write "ac5 no, explore X" in chat and have Claude open a new item for it, so that follow-ups stay on the card.
19. As Werner, I want clicking Yes or Ack to mark the item done without sending a message, so that answering doesn't start a turn.
20. As Werner, I want Claude to see my clicks on its next turn, so that I never have to repeat an answer in chat.
21. As Werner, I want Yes on an item Claude is blocked on to send a prompt, so that the work continues at once.
22. As Werner, I want finished items to move to a History list, so that the open list holds only what needs me.
23. As Werner, I want History to show one line per item until I open one, so that it stays scannable.
24. As Werner, I want an opened history item to look as it did on the card, so that I can check what I decided before changing it.
25. As Werner, I want a Reopen button on an opened history item, so that I can bring a decision back among the open items.
26. As Werner, I want Reopen to tell Claude which item came back, so that Claude revisits that work.
27. As Werner, I want reports from side sessions turned into items on this session's card, so that five reports become a few lines.
28. As Werner, I want the card and its history to survive a compaction, a resume and an app restart, so that nothing I haven't answered disappears.
29. As Werner, I want Claude's chat reply to name the items it posted ("ac4–ac6 on card"), so that I know the card changed.
30. As Werner, I want chat replies over 5 lines without a card post to be blocked, so that the rule holds even when Claude forgets it.
31. As Werner, I want the card in the desktop Code tab and in the terminal, so that it works wherever I run Claude.
32. As Werner, I want the mod installed once at user level, so that every project gets it.
33. As Werner, I want card text to be plain and robotic, so that it says what happened and what's next and nothing else.

## Implementation decisions

- **One mod, user scope.** It lives in the `claude-mods` repo, which also serves as a local marketplace, so `/plugin install` from a terminal installs it for every project.
- **Item model.** An item has an id (`ac<n>`, per session, never reused), a type (`decision`, `instruction`, `fyi`, `warning`), a title (one line), a body (aim 3 to 5 lines, hard cap 10), an optional list of commands (instruction items only), a `blocking` flag, a status (`open`, `done`), Werner's answer (`yes`, `ack`, `done`), and timestamps. Reopen sets the status back to `open` and keeps the id.
- **Card store.** A pure module owns the item list and every transition: post, update, answer, reopen, ordering (warnings first, then oldest open first), the next id, and the collapsed summary. The mod's tools, buttons and drawing all go through it. Neither the store nor its tests know about the mod runtime.
- **Model tools.** The mod registers tools for Claude: post an item (returns its id), update an item's title or body (used by Expand and by chat follow-ups), and list items by status. The tool rejects a body over 10 lines.
- **Persistence.** The store is saved per session in the mod's persistent storage, keyed by session id, so it survives compaction, resume and restart.
- **Feedback to Claude.** Clicks change the store only. When Claude's next turn starts, the mod adds the answers since its last turn to the context ("ac3 yes, ac4 ack"). Yes on a blocking item, Expand and Reopen also submit a short prompt to the session ("yes ac3", "expand ac3", "reopen ac4").
- **Drawing.** A band above the prompt. Collapsed: the open count, the oldest open item's title, its buttons and a chevron. Expanded: every open item with its buttons, plus a History button. History: one line per finished item; opening one shows the full item and a Reopen button.
- **Enforcement.** A global Stop hook reads the turn's final assistant message. If it is over 5 lines and the turn made no card tool call, the hook blocks the stop and tells Claude to move the content to the card. Code blocks Werner asked for to paste are exempt.
- **Global rule.** One line in the user-level CLAUDE.md says when to use the card: over 5 lines, or anything Werner must decide, do or know. Card text and chat status are plain, with no unslop voice.

## Testing decisions

- Tests check behaviour through a module's interface, never its internals: given these calls, this is the item list and this is the collapsed line.
- **Seam 1, the card store.** Every transition and rule above is tested here: id sequence, no reuse after reopen, warnings ordered first, oldest open first, the 10-line cap, answer and reopen, and the collapsed summary text. This is the main seam; almost all logic sits behind it.
- **Seam 2, the Stop hook's decision.** A function takes a transcript excerpt and returns block or allow. Fixtures cover a short reply, a long reply with a card post, a long reply without one, and a long reply that is only a requested paste block.
- The mod's tool handlers and drawing are thin wrappers and get no unit tests. A smoke test covers them: install as a dev mod, post one item of each type, click every button, restart, and confirm the card is still there. Run it once in the desktop Code tab and once in a terminal session.
- No prior art. This is a new repo; the runner is vitest at the fleet's pinned version.

## Out of scope

- An inbox across independent sessions. Side sessions already report to their parent, and the parent posts the items.
- A text field on the card. Free-text answers go through chat.
- Changing the app's "Summary and next steps" box. It stays; Werner reads the card first.
- Styling beyond what's needed to fit one line collapsed.

## Further notes

- **Spike results (2026-12-20).** Band draws in the desktop Code tab with Claude Code in WSL: yes. A button's `$.prompt.submit` with `consent` starts a turn: yes. The mod's own `prompt.submit` hook did not attach answers to the prompt the mod itself submitted; on the next typed prompt they arrived as context, so the feed works one turn late for mod-submitted prompts. The Yes prompt text itself carries the answer, so that's enough. State writes need a literal `{ plugin, key }` reference in `$.state.set`, not an atom. Restart: the item survived, but the band only drew it once the first turn started (see the restart ticket). Terminal: band draws and Yes works; card state there is separate from the desktop session.
- **Unverified: WSL.** Nothing in the mod docs confirms that a band draws in the desktop app when Claude Code runs in WSL. The first dev-mod smoke test settles it before anything else is built.
- **Unverified: adding context on turn start.** Adding answers to context when the next turn starts needs a mod hook on prompt submit. If none exists, Claude calls the list tool at the start of each turn instead, and the global rule says so.
- **Unverified: submitting a prompt.** The docs list a prompt-submit call, but its behaviour wasn't read. Sending a message to the own session is the fallback.
- A permanent user install needs a marketplace entry and `/plugin install` from a terminal. The desktop app's `/plugin` command doesn't run, but its + menu has an Add marketplace route.
