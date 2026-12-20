import React from 'react';
import { ErrorState } from './Feedback';

interface Props {
  children: React.ReactNode;
  fallbackTitle?: string;
  fallbackDesc?: string;
  retryLabel?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(err: unknown): State {
    return {
      hasError: true,
      message: err instanceof Error ? err.message : 'Unexpected UI error',
    };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="p-4 max-w-xl mx-auto my-8">
          <ErrorState
            title={this.props.fallbackTitle ?? 'Terjadi Kesalahan Tampilan'}
            description={this.props.fallbackDesc ?? this.state.message}
            retryLabel={this.props.retryLabel ?? 'Muat Ulang'}
            onRetry={() => {
              this.setState({ hasError: false, message: '' });
              window.location.reload();
            }}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
