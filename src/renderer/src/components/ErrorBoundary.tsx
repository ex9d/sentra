import React from "react";
interface State {
  hasError: boolean;
  error: Error | null;
}
interface Props {
  children?: React.ReactNode;
  onDismiss?: () => void;
  /** "panel" keeps the fallback inside the tab area instead of covering the window. */
  variant?: "page" | "panel";
  /** Resets the boundary whenever this value changes (e.g. the active tab). */
  resetKey?: unknown;
  title?: string;
}
export default class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidUpdate(previous: Props) {
    if (
      this.state.hasError &&
      previous.resetKey !== this.props.resetKey &&
      this.props.resetKey !== undefined
    ) {
      this.setState({ hasError: false, error: null });
    }
  }
  componentDidCatch(error: Error, info: any) {
    console.error("[ErrorBoundary] error", error, info);
  }
  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };
  render() {
    if (this.state.hasError) {
      const isPanel = this.props.variant === "panel";
      const buttonStyle: React.CSSProperties = {
        marginTop: 12,
        padding: "8px 12px",
        borderRadius: 8,
        border: "1px solid var(--color-border-strong)",
        background: "var(--color-surface-hover)",
        color: "var(--color-text-primary)",
        cursor: "pointer",
      };
      return (
        <div
          role="alert"
          style={{
            ...(this.props.onDismiss && !isPanel
              ? { position: "fixed", inset: 0, zIndex: 100 }
              : {}),
            padding: 24,
            color: "var(--color-text-primary)",
            background: "var(--color-app-bg)",
            height: isPanel ? "100%" : "100vh",
            boxSizing: "border-box",
            overflow: "auto",
          }}
        >
          <h2 style={{ marginTop: 0 }}>
            {this.props.title ?? "An unexpected error occurred"}
          </h2>
          <pre
            style={{
              whiteSpace: "pre-wrap",
              color: "var(--color-text-secondary)",
            }}
          >
            {this.state.error?.message ?? String(this.state.error)}
          </pre>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={this.handleReset}
              style={buttonStyle}
            >
              Try again
            </button>
            {this.props.onDismiss && !isPanel && (
              <button
                type="button"
                onClick={this.props.onDismiss}
                style={buttonStyle}
              >
                Close search
              </button>
            )}
          </div>
          <details style={{ color: "var(--color-text-muted)", marginTop: 12 }}>
            <summary>Stack trace</summary>
            <pre style={{ whiteSpace: "pre-wrap" }}>
              {this.state.error?.stack}
            </pre>
          </details>
        </div>
      );
    }
    return this.props.children;
  }
}
