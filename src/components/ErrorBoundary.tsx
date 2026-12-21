import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string; path?: string };
        if (parsed?.error) {
          friendly = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
        }
      } catch {
        // Plain error message
      }
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F6F7F9] px-6">
          <div className="max-w-lg w-full bg-white border border-[#E3E6EC] rounded-xl p-8">
            <h1 className="text-2xl font-semibold text-[#141923] mb-3">
              Unable to complete this view
            </h1>
            <p className="text-sm text-[#525B6B] leading-relaxed mb-6">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors cursor-pointer"
            >
              Reload studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
