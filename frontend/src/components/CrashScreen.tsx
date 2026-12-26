import { Component, type ReactNode } from "react";

/** A crash while drawing would otherwise leave a blank page. Show what failed and let the person reload; the saved scan is still on the server. */
export class CrashScreen extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" style={{ padding: 24, fontSize: 14, color: "var(--color-ink, inherit)" }}>
        <h1 style={{ fontSize: 18 }}>Something went wrong on this page</h1>
        <p>Your scan is saved. Press Reload. If it happens again, send a picture of this screen.</p>
        <pre style={{ whiteSpace: "pre-wrap", margin: "12px 0" }}>{`${error.message}\n${(error.stack ?? "").split("\n").slice(0, 8).join("\n")}`}</pre>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: "6px 14px", border: "1px solid", borderRadius: 4 }}>Reload</button>
      </div>
    );
  }
}
