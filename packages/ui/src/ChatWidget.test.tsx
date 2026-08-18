import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatWidget } from "./ChatWidget.js";

// The widget mounts <Chat>, which mounts useAstonChat, which fetches history
// on load. Nothing here exercises the transport — stub it so the tests stay
// about the chrome.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ messages: [] }), { status: 200 })),
  );
});

afterEach(() => {
  // This config doesn't set `globals: true`, so testing-library's automatic
  // cleanup never registers and renders would stack across tests.
  cleanup();
  vi.unstubAllGlobals();
});

const PERSONAS = [
  { id: "yours", label: "Your agent", greeting: "Ask me anything." },
  {
    id: "site",
    label: "The site's agent",
    greeting: "Ask about this business.",
    suggestions: ["What are your opening hours?"],
  },
];

describe("ChatWidget", () => {
  it("starts collapsed and opens on launcher click", () => {
    render(<ChatWidget heading="Help" />);

    const launcher = screen.getByRole("button", { name: "Help" });
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(launcher);

    expect(launcher.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Help" })).toBeDefined();
  });

  it("closes on Escape and returns focus to the launcher", () => {
    render(<ChatWidget heading="Help" />);
    const launcher = screen.getByRole("button", { name: "Help" });
    fireEvent.click(launcher);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(launcher);
  });

  it("shows the greeting and suggestion chips while the thread is empty", () => {
    render(
      <ChatWidget
        heading="Help"
        defaultOpen
        greeting="Hi there"
        suggestions={["What do you charge?", "Where are you based?"]}
      />,
    );

    expect(screen.getByText("Hi there")).toBeDefined();
    expect(screen.getByRole("button", { name: "What do you charge?" })).toBeDefined();
  });

  it("renders the disclaimer", () => {
    render(<ChatWidget defaultOpen disclaimer="AI assistant — may be wrong." />);
    expect(screen.getByText("AI assistant — may be wrong.")).toBeDefined();
  });

  it("renders one tab per persona and marks the first active", () => {
    render(<ChatWidget defaultOpen personas={PERSONAS} />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("false");
  });

  it("switches persona, swapping the greeting", () => {
    render(<ChatWidget defaultOpen personas={PERSONAS} />);

    expect(screen.getByText("Ask me anything.")).toBeDefined();

    fireEvent.click(screen.getByRole("tab", { name: "The site's agent" }));

    expect(screen.getByText("Ask about this business.")).toBeDefined();
    expect(
      screen.getByRole("tab", { name: "The site's agent" }).getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("hides the tab strip when there is only one persona", () => {
    render(<ChatWidget defaultOpen personas={[PERSONAS[0]!]} />);
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("honours a controlled open state", () => {
    const onOpenChange = vi.fn();
    render(<ChatWidget heading="Help" open={false} onOpenChange={onOpenChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Help" }));

    // Controlled: the parent decides, so the panel stays shut until it says so.
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the active persona with each request", async () => {
    render(<ChatWidget defaultOpen personas={PERSONAS} endpoint="/api/chat" />);
    fireEvent.click(screen.getByRole("tab", { name: "The site's agent" }));

    // Send via this persona's starter chip.
    fireEvent.click(screen.getByRole("button", { name: "What are your opening hours?" }));

    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const post = calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    expect(post).toBeDefined();
    const sent = JSON.parse(String((post![1] as RequestInit).body));
    expect(sent.persona).toBe("site");
  });
});
