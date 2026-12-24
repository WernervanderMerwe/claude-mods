# claude-mods

Plugins that change how Claude Code looks and behaves. There is one so far.

## review-card

A small card pinned above the prompt. Claude posts the things you need to decide, do or know there, so you answer them with a button and don't have to dig them out of a long reply.

- Four item types: decision (Yes), instruction (Done), fyi and warning (Ack).
- Yes on a decision reaches Claude at once. Ack and Done go along with your next prompt.
- Expand puts "expand ac3" in your prompt box, to ask Claude for more detail on that item.
- Shell commands get a Copy button. Slash commands get an Insert button that fills your prompt box and never sends it.
- Answered items move to a history list, where you can reopen them.
- Items survive a restart, a resume and compaction.
- A reply over 5 lines with nothing on the card gets sent back to Claude once, to move the important parts onto the card. Change `MAX_LINES` in `plugins/review-card/hooks/stop.ts` if that is too strict for you.

In the Claude desktop app, the session's sidebar dot also turns on while items are open, and clears when you ack the last one.

### Install

```bash
claude plugin marketplace add WernervanderMerwe/claude-mods
claude plugin install review-card@claude-mods
```

Restart Claude Code, or run `/reload-plugins` in a terminal session.

Built and tested on Claude Code 2.1.353, in the desktop app and the terminal.

### Tell Claude to use it

Claude gets the tools from the plugin, but uses them far more reliably with a line in your `~/.claude/CLAUDE.md`:

```markdown
- Review card: when the review-card tools are loaded, anything I must decide, do or know goes on the card, body 3-5 lines. Before every card_post, call card_list: if an open item covers the same thing, rewrite it with card_update. Chat then says only which ids changed.
```

## Development

```bash
pnpm install
pnpm test
```
