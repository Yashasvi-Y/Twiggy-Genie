import { useEffect, useState } from "react";
import { Sparkles, Activity, CheckCircle2, AlertCircle } from "lucide-react";

interface HealthResponse {
  status: string;
  service: string;
  database: string;
  modules: {
    commerce: string;
    mcp: string;
    genie: string;
  };
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/health`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<HealthResponse>;
      })
      .then((data) => setHealth(data))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Backend unreachable")
      );
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-stone-50">
      <section className="w-full max-w-xl rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <div className="h-10 w-10 rounded-xl bg-orange-500 text-white flex items-center justify-center">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-stone-900">
              Twiggy Genie
            </h1>
            <p className="text-sm text-stone-500">
              Phase 1 scaffold complete — awaiting Phase 2 implementation
            </p>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-stone-200 bg-stone-50 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-stone-700 mb-3">
            <Activity className="h-4 w-4 text-orange-500" />
            <span>Backend Health Check</span>
          </div>

          {health ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2 text-emerald-700 font-medium">
                <CheckCircle2 className="h-4 w-4" />
                <span>API online ({health.service})</span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-stone-600 pt-1">
                <dt>Database</dt>
                <dd className="font-mono text-xs self-center">{health.database}</dd>
                <dt>Commerce</dt>
                <dd className="font-mono text-xs self-center">{health.modules.commerce}</dd>
                <dt>MCP (/mcp)</dt>
                <dd className="font-mono text-xs self-center">{health.modules.mcp}</dd>
                <dt>Genie AI</dt>
                <dd className="font-mono text-xs self-center">{health.modules.genie}</dd>
              </dl>
            </div>
          ) : error ? (
            <div className="flex items-center gap-2 text-sm text-amber-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>API unreachable ({error}). Start the server with npm run dev:server.</span>
            </div>
          ) : (
            <p className="text-sm text-stone-500">Checking backend status...</p>
          )}
        </div>
      </section>
    </main>
  );
}
