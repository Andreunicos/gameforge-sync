import { Component, type ReactNode } from "react";

// Sem isto, um erro de desenho em qualquer tela apagava o app inteiro (janela vazia). Agora mostra o erro e um botão.
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="center-screen">
        <div className="card">
          <h2>Algo travou na tela</h2>
          <p className="muted">Suas salas e arquivos estão salvos. Recarregue para continuar.</p>
          <div className="error-box">{error.stack?.split("\n").slice(0, 6).join("\n") ?? error.message}</div>
          <button className="primary" style={{ marginTop: 14 }} onClick={() => location.reload()}>
            Recarregar
          </button>
        </div>
      </div>
    );
  }
}
