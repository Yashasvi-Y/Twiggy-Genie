import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, Leaf, Sparkles } from "lucide-react";
import { useAuth } from "../hooks/useAuth";

export function AuthScreen() {
  const { login, signup, error, clearError } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearError();
    setSubmitting(true);
    try {
      if (mode === "login") await login(email, password);
      else await signup({ name, email, password, city });
    } catch {
      // AuthProvider exposes the API error in the form.
    } finally {
      setSubmitting(false);
    }
  }

  function switchMode(next: "login" | "signup") {
    setMode(next);
    clearError();
  }

  return (
    <main className="auth-page">
      <section className="auth-story">
        <a className="brand brand-light" href="#" aria-label="Twiggy Genie home">
          <span className="brand-mark"><Leaf size={21} /></span>
          <span>Twiggy <strong>Genie</strong></span>
        </a>
        <div className="auth-story-copy">
          <span className="eyebrow"><Sparkles size={15} /> YOUR TABLE, REIMAGINED</span>
          <h1>Good food.<br /><em>Made personal.</em></h1>
          <p>Tell Genie what you’re craving. We’ll find a dish that fits your taste, your plans, and your day.</p>
        </div>
        <div className="auth-story-note">
          <span className="note-spark">✳</span>
          <span>Thoughtful picks, from first craving to final bite.</span>
        </div>
        <div className="auth-orbit orbit-one" />
        <div className="auth-orbit orbit-two" />
      </section>

      <section className="auth-form-side">
        <div className="auth-mobile-brand">
          <span className="brand-mark"><Leaf size={19} /></span>
          <span>Twiggy <strong>Genie</strong></span>
        </div>
        <div className="auth-form-wrap">
          <div className="auth-heading">
            <span className="eyebrow">WELCOME TO YOUR NEW FAVORITE</span>
            <h2>{mode === "login" ? "A little hungry?" : "Let’s get started."}</h2>
            <p>{mode === "login" ? "Sign in and let’s find something lovely." : "Create an account for food that feels like you."}</p>
          </div>
          <div className="auth-tabs" role="tablist" aria-label="Account access">
            <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "selected" : ""} onClick={() => switchMode("login")}>Sign in</button>
            <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "selected" : ""} onClick={() => switchMode("signup")}>Create account</button>
          </div>
          <form className="auth-form" onSubmit={submit}>
            {mode === "signup" && (
              <label>
                Your name
                <input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Aanya Mehta" required maxLength={120} />
              </label>
            )}
            <label>
              Email address
              <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
            </label>
            {mode === "signup" && (
              <label>
                Your city
                <input value={city} onChange={(event) => setCity(event.target.value)} required maxLength={80} />
              </label>
            )}
            <label>
              Password
              <span className="password-input">
                <input type={showPassword ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 6 characters" minLength={mode === "login" ? 1 : 6} required />
                <button type="button" className="icon-button password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((visible) => !visible)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </span>
            </label>
            {error && <div className="form-error" role="alert">{error}</div>}
            <button className="primary-button auth-submit" type="submit" disabled={submitting}>
              {submitting ? "One moment…" : mode === "login" ? "Sign in" : "Create account"}
              {!submitting && <ArrowRight size={17} />}
            </button>
          </form>
          <p className="auth-privacy">Your profile and food preferences stay private to your account.</p>
        </div>
      </section>
    </main>
  );
}
