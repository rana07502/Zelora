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
        <div className="min-h-screen bg-[#F5EFE6] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#FFFDF9] border border-[#DFD3C3] rounded-xl p-8 space-y-4 shadow-lg">
            <h2 className="text-xl font-bold text-[#231108]">Something went wrong</h2>
            <p className="text-sm text-[#624B3B] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-5 py-3 bg-[#B85312] text-white text-xs font-semibold rounded-[4px] hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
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
