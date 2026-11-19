import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button.js';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Uncaught UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center p-6">
          <div className="surface-card max-w-md rounded-2xl p-6 text-center">
            <h1 className="font-display text-[1.375rem] font-semibold">Something went wrong</h1>
            <p className="mt-2 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
              An unexpected error interrupted this screen. Reload to continue safely.
            </p>
            <div className="mt-5 flex justify-center">
              <Button onClick={() => window.location.reload()}>Reload App</Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
