import { Component } from 'react'
import type { ReactNode } from 'react'

export class ErrorBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <main role="alert">
      <h1>Chat stopped unexpectedly</h1>
      <button type="button" onClick={() => this.setState({ failed: false })}>Restart chat</button>
    </main>
  }
}
