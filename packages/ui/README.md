# @astonagent/ui

React chat UI for astonagent. Theme via CSS variables or a Tailwind preset; swap any component via slot overrides.

## Install

```bash
npm install @astonagent/ui @astonagent/core @astonagent/next
```

## Quick start

```tsx
// app/chat/[id]/page.tsx
import { Chat, ThemeProvider } from "@astonagent/ui";
import "@astonagent/ui/styles.css";

export default function ChatPage({ params }: { params: { id: string } }) {
  return (
    <ThemeProvider theme="aston-default">
      <Chat conversationId={params.id} endpoint="/api/chat" />
    </ThemeProvider>
  );
}
```

## Theming

### CSS variable override (90% of cases)

```css
/* app/globals.css */
@import "@astonagent/ui/styles.css";

[data-aston-theme="my-brand"] {
  --aston-accent: #ff6a3d;
  --aston-bubble-user-bg: var(--aston-accent);
  --aston-bubble-assistant-bg: #1a1a22;
  --aston-radius: 14px;
}
```

```tsx
<ThemeProvider theme="my-brand">...</ThemeProvider>
```

### Tailwind preset

```ts
// tailwind.config.ts
import astonPreset from "@astonagent/ui/tailwind";

export default {
  presets: [astonPreset],
  content: [
    /* yours */
  ],
};
```

Use tokens like `bg-aston-accent`, `text-aston-fg`, `rounded-aston`, `font-aston-mono`.

### Slot overrides (escape hatch)

```tsx
<Chat
  components={{
    UserBubble: ({ message }) => <MyBubble msg={message} />,
    Composer: ({ onSubmit, isStreaming }) => <MyComposer ... />,
  }}
/>
```

## Components

- `<Chat>` — top-level chat widget. Owns transport.
- `<MessageList>`, `<UserBubble>`, `<AssistantBubble>`, `<ToolMessage>`, `<ToolCallCard>`, `<ToolResultCard>`
- `<Composer>` — auto-growing textarea, Enter to send, Shift-Enter for newline
- `<ThemeProvider>` — sets `data-aston-theme`
- `useAstonChat` — re-exported from `@astonagent/next/client`

## `<ChatWidget>` — floating launcher

`<Chat>` renders inline. For a marketing site you usually want a launcher
bubble that expands into a panel:

```tsx
<ChatWidget
  heading="Ask us anything"
  greeting="Hi! How can I help?"
  suggestions={["What do you charge?", "Where are you based?"]}
  disclaimer="AI assistant — answers may be wrong."
  personas={[
    { id: "site", label: "The site's agent", greeting: "Ask about this business." },
    { id: "general", label: "Your agent" },
  ]}
/>
```

It is a wrapper around `<Chat>`, not a fork — same transport, same streaming and
error handling, same CSS variables. Theme one and you have themed both.

- **Suggestions** are chips shown only while the thread is empty; clicking one
  sends it. Personas can override them, and the greeting, per tab.
- **Personas** render as tabs and send `persona` on every request, which the
  route's `skills` / `provider` resolvers can read. Switching persona starts a
  new conversation by default, since personas carry different system prompts and
  swapping mid-thread leaves earlier turns produced under the old instructions.
  Pass `personaSwitch="continue"` to keep the thread instead.
- **Accessibility**: the launcher carries `aria-expanded`, the panel is a
  labelled `dialog` that traps Tab, Escape closes it, and focus returns to the
  launcher on close.
- **Open state** is uncontrolled by default (`defaultOpen`); pass `open` with
  `onOpenChange` to drive it yourself.

Mount it lazily so it never blocks first paint — `client:idle` in Astro,
`next/dynamic` with `ssr: false` in Next.
