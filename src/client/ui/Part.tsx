import { Component, Suspense, type ReactNode } from 'react';
import { tx } from '../../shared/i18n/index.js';

/** A part of the app that is loaded on first use. If that fails, only it is missing and not the whole app. */
export class Part extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });

  override render(): ReactNode {
    if (!this.state.failed) return <Suspense fallback={this.props.fallback}>{this.props.children}</Suspense>;
    return (
      <div className="empty-state" role="alert">
        <p>{tx('app.partMissing')}</p>
        {/* The browser remembers that it failed; only a new page asks again. */}
        <button onClick={() => location.reload()}>{tx('app.reloadPage')}</button>
      </div>
    );
  }
}
