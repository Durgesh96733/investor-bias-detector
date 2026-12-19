import { Component, type ReactNode } from 'react';

/** Last line of defence: an unexpected render error shows a recovery screen instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-bold">Something went wrong</h1>
        <p className="mt-2 text-sm">The page hit an unexpected error. Your files were never uploaded anywhere; starting over is safe.</p>
        <button
          type="button"
          onClick={() => window.location.assign(window.location.pathname)}
          className="mt-4 min-h-11 rounded-lg bg-teal-700 px-4 font-semibold text-white"
        >
          Start over
        </button>
      </div>
    );
  }
}
