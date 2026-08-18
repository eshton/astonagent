"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Chat, type ChatProps } from "./Chat.js";
import { Composer } from "./Composer.js";
import { MessageList } from "./MessageList.js";

export interface ChatWidgetPersona {
  /** Sent to the server so the route can pick a skill set for this persona. */
  id: string;
  /** Tab label. */
  label: string;
  /** Opening line shown before the first message. Falls back to the widget's. */
  greeting?: string;
  /** Starter chips for this persona. Falls back to the widget's. */
  suggestions?: string[];
}

export interface ChatWidgetProps extends Omit<ChatProps, "children" | "components" | "className"> {
  /** Heading shown in the panel. */
  heading?: string;
  /** Accessible name for the launcher button. Defaults to the heading. */
  launcherLabel?: string;
  /** Launcher glyph. A string, or your own node. */
  launcherIcon?: React.ReactNode;
  /** Opening line shown before the first message. */
  greeting?: string;
  /** Starter chips, shown only while the conversation is empty. */
  suggestions?: string[];
  /** Small print under the composer. Say that answers can be wrong. */
  disclaimer?: string;
  /**
   * Personas the visitor can switch between, rendered as tabs. The active
   * persona's `id` is sent on every request as `persona`, which the route's
   * `skills` / `provider` resolvers can read.
   */
  personas?: ChatWidgetPersona[];
  /** Persona selected on first open. Defaults to the first. */
  defaultPersonaId?: string;
  /**
   * What switching persona does to the conversation.
   *
   * - `"new-conversation"` (default): start fresh. Personas have different
   *   system prompts, and swapping one mid-thread leaves earlier turns that
   *   were produced under the old instructions.
   * - `"continue"`: keep the thread and change persona from the next turn on.
   */
  personaSwitch?: "new-conversation" | "continue";
  /** Open on mount. Ignored when `open` is supplied. */
  defaultOpen?: boolean;
  /** Controlled open state. Supply with `onOpenChange`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Which corner the launcher sits in. Default `"bottom-right"`. */
  position?: "bottom-right" | "bottom-left";
  className?: string;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Floating launcher that expands into a chat panel — the shape a marketing
 * site expects, rather than the inline `<Chat>`.
 *
 * Built on `<Chat>`'s render-prop rather than forking it, so the transport,
 * streaming, and error handling stay in one place.
 */
export function ChatWidget({
  heading = "Chat",
  launcherLabel,
  launcherIcon = "💬",
  greeting,
  suggestions,
  disclaimer,
  personas,
  defaultPersonaId,
  personaSwitch = "new-conversation",
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  position = "bottom-right",
  className,
  body,
  placeholder,
  ...chatProps
}: ChatWidgetProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const [personaId, setPersonaId] = useState(
    () => defaultPersonaId ?? personas?.[0]?.id ?? undefined,
  );

  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  // Only pull focus back to the launcher on a close the widget itself drove,
  // never on the initial render.
  const wasOpen = useRef(open);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  // Move focus into the panel when it opens, and back to the launcher when it
  // closes, so keyboard users aren't dropped at the top of the page.
  useEffect(() => {
    if (open) {
      panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    } else if (wasOpen.current) {
      launcherRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (e.key !== "Tab") return;

    // Keep Tab inside the open panel.
    const focusable = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (focusable.length === 0) return;

    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const activePersona = personas?.find((p) => p.id === personaId);
  const activeGreeting = activePersona?.greeting ?? greeting;
  const activeSuggestions = activePersona?.suggestions ?? suggestions;

  // Remounting on persona change is what resets the conversation; under
  // "continue" the key is stable so the thread survives.
  const chatKey = personaSwitch === "new-conversation" ? personaId : undefined;
  const requestBody = personaId ? { ...body, persona: personaId } : body;

  return (
    <div className={["aston-widget", className].filter(Boolean).join(" ")} data-position={position}>
      <button
        ref={launcherRef}
        type="button"
        className="aston-widget-launcher"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={launcherLabel ?? heading}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true">{open ? "✕" : launcherIcon}</span>
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className="aston-widget-panel"
          role="dialog"
          aria-label={heading}
          onKeyDown={onPanelKeyDown}
        >
          <div className="aston-widget-header">
            <span className="aston-widget-heading">{heading}</span>
            <button
              type="button"
              className="aston-widget-close"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
            >
              ✕
            </button>
          </div>

          {personas && personas.length > 1 && (
            <div className="aston-widget-tabs" role="tablist" aria-label="Assistant">
              {personas.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={p.id === personaId}
                  className="aston-widget-tab"
                  onClick={() => setPersonaId(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          <Chat key={chatKey} {...chatProps} body={requestBody}>
            {(state) => (
              <div className="aston-widget-body">
                {activeGreeting && state.messages.length === 0 && (
                  <p className="aston-widget-greeting">{activeGreeting}</p>
                )}

                <MessageList messages={state.messages} />

                {state.error && (
                  <div className="aston-error" role="alert">
                    <span className="aston-error-message">{state.error.message}</span>
                    <button className="aston-error-retry" onClick={state.retry}>
                      Try again
                    </button>
                  </div>
                )}

                {activeSuggestions &&
                  activeSuggestions.length > 0 &&
                  state.messages.length === 0 && (
                    <div className="aston-widget-suggestions">
                      {activeSuggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="aston-widget-chip"
                          onClick={() => state.send(s)}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}

                <Composer
                  onSubmit={(text) => state.send(text)}
                  onStop={state.stop}
                  isStreaming={state.isStreaming}
                  placeholder={placeholder}
                />
              </div>
            )}
          </Chat>

          {disclaimer && <p className="aston-widget-disclaimer">{disclaimer}</p>}
        </div>
      )}
    </div>
  );
}
