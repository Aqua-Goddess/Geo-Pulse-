import { Component, type ReactNode } from "react";
import { StateMessage } from "./components";
/** Keeps one failing screen from blanking the app; shows a plain error state with a retry. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page"><StateMessage kind="error" title="This screen could not be displayed">{this.state.error.message}. Your saved data is unaffected. <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button></StateMessage></div>;
  }
}
