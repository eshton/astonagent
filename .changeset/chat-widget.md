---
"@astonagent/ui": minor
---

`<ChatWidget>` — the floating launcher and overlay panel a marketing site expects, rather than the inline `<Chat>`.

Built as a wrapper around `<Chat>`'s render-prop, not a fork, so transport, streaming, and error handling stay in one place and the existing CSS variables theme both.

- Launcher bubble → overlay panel, with greeting, starter chips (shown only while the thread is empty), and a disclaimer footer.
- **Personas** render as tabs and send `persona` on every request, which the route's `skills` / `provider` resolvers already accept — no core changes needed. Switching persona starts a new conversation by default, since personas carry different system prompts and swapping mid-thread leaves earlier turns produced under the old instructions; `personaSwitch="continue"` keeps the thread.
- Accessible: `aria-expanded` on the launcher, a labelled `dialog` that traps Tab, Escape to close, and focus returned to the launcher on close.
- Uncontrolled via `defaultOpen`, or controlled with `open` + `onOpenChange`.
