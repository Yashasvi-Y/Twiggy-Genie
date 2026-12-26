import { AuthProvider, useAuth } from "./hooks/useAuth";
import { AuthScreen } from "./components/AuthScreen";
import { GenieApp } from "./components/GenieApp";

function ProtectedApp() {
  const { user, loading } = useAuth();
  if (loading) {
    return <main className="auth-loading"><span className="brand-mark"><span>✳</span></span><p>Getting things ready…</p></main>;
  }
  return user ? <GenieApp /> : <AuthScreen />;
}

export default function App() {
  return <AuthProvider><ProtectedApp /></AuthProvider>;
}
