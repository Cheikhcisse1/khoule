import { Component, type ReactNode } from 'react';
import { Button, Empty } from './ui';

/** Une page qui échoue affiche un message et un bouton, jamais un écran blanc. Changer d'adresse efface l'erreur. */
export class PageBoundary extends Component<{ path: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidUpdate(prev: { path: string }) {
    if (this.state.failed && prev.path !== this.props.path) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="full-center" role="alert">
        <Empty icon="warning" title="Cette page n’a pas pu s’afficher">
          <p>Vérifiez votre connexion, puis rechargez la page.</p>
          <Button onClick={() => window.location.reload()}>Recharger la page</Button>
        </Empty>
      </main>
    );
  }
}
