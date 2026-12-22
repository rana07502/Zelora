import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message;
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        readable = `Action blocked (${parsed.operationType || 'request'} on ${parsed.path || 'record'}): ${parsed.error}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B1020] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#121933] border border-white/10 rounded-2xl p-8 space-y-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.6)]">
            <h2 className="text-xl font-semibold text-[#F5F3EE]">Something went wrong</h2>
            <p className="text-sm text-[#B8B5AE] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-5 py-3 bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] transition-all cursor-pointer"
            >
              Return to Storefront
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
