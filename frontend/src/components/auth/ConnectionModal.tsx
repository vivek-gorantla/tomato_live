import React, { useState } from "react";
import {
  CheckCircle2,
  Database,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { getApiBaseUrl } from "../../services/apiClient";
import { cn } from "../../lib/utils";
import { Badge, Button, Dialog, Input } from "../ui";

export function ConnectionStatusButton({ className }: { className?: string }) {
  const {
    dataMode,
    backendHealth,
    authSession,
    setConnectionModalOpen,
  } = useApp();

  const isOnline = dataMode === "live" && backendHealth?.ok;
  const label =
    dataMode === "mock"
      ? "Mock"
      : authSession?.mode === "SANDBOX"
        ? "Live · Sandbox"
        : authSession?.user
          ? authSession.user.name.split(" ")[0]
          : isOnline
            ? "Live · Sign In"
            : "Offline";

  return (
    <button
      type="button"
      onClick={() => setConnectionModalOpen(true)}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold transition cursor-pointer whitespace-nowrap",
        dataMode === "mock"
          ? "border-[#D8D4BC] bg-[#F3EFE4] text-[#714236] hover:border-[#E76814]"
          : isOnline
            ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:border-emerald-400"
            : "border-red-200 bg-red-50 text-[#891A10] hover:border-[#B8210F]",
        className
      )}
    >
      <span
        className={cn(
          "h-2 w-2 rounded-full",
          dataMode === "mock"
            ? "bg-[#714236]"
            : isOnline
              ? "bg-emerald-500 animate-pulse"
              : "bg-[#B8210F]"
        )}
      />
      <span>{label}</span>
    </button>
  );
}

export function ConnectionModal() {
  const {
    dataMode,
    setDataMode,
    backendHealth,
    checkingHealth,
    refreshHealth,
    authSession,
    connectionModalOpen,
    setConnectionModalOpen,
    loginWithEmail,
    registerCustomer,
    startLiveSandbox,
    signOut,
    refreshLiveData,
  } = useApp();

  const [tab, setTab] = useState<"SANDBOX" | "LOGIN" | "REGISTER">("SANDBOX");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSandbox = async () => {
    setBusy(true);
    setError(null);
    try {
      await startLiveSandbox();
      setConnectionModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not provision live sandbox actors.");
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await loginWithEmail(email, password);
      setConnectionModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await registerCustomer({ name, email, password });
      setConnectionModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={connectionModalOpen}
      onClose={() => setConnectionModalOpen(false)}
      title="Backend Connection & Auth"
      subtitle={`Connected to ${getApiBaseUrl().replace(/^https?:\/\//, "")}`}
    >
      <div className="space-y-4">
        {/* Live Health Banner */}
        <div className="rounded-2xl border border-[#E5DEC9] bg-[#FBF8F3] p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                backendHealth?.ok ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-[#891A10]"
              )}
            >
              {backendHealth?.ok ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
            </span>
            <div className="min-w-0 text-xs">
              <p className="font-bold text-[#231410]">
                {backendHealth?.ok
                  ? `Railway Healthy · ${backendHealth.latencyMs}ms`
                  : "Backend Unreachable"}
              </p>
              <p className="text-[11px] text-[#6C5249] flex items-center gap-2 mt-0.5">
                <span className="inline-flex items-center gap-1">
                  <Database className="h-3 w-3" /> {backendHealth?.database ?? "—"}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Server className="h-3 w-3" /> {backendHealth?.redis ?? "—"}
                </span>
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={checkingHealth}
            onClick={() => void refreshHealth()}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", checkingHealth && "animate-spin")} />
          </Button>
        </div>

        {/* Mode Toggle */}
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F3EFE4] p-1">
          {(["live", "mock"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setDataMode(mode);
                if (mode === "live") void refreshLiveData();
              }}
              className={cn(
                "rounded-lg py-2 text-xs font-bold transition cursor-pointer",
                dataMode === mode
                  ? "bg-white text-[#231410] shadow-sm"
                  : "text-[#714236] hover:text-[#231410]"
              )}
            >
              {mode === "live" ? "Live Railway API" : "Offline Mock Mode"}
            </button>
          ))}
        </div>

        {/* Current Session Card */}
        {authSession && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <div>
                <p className="font-bold text-emerald-950">
                  {authSession.mode === "SANDBOX"
                    ? "Live Multi-Role Sandbox Active"
                    : `Signed in as ${authSession.user?.name}`}
                </p>
                <p className="text-[11px] text-emerald-800">
                  {authSession.mode === "SANDBOX"
                    ? "Customer, Kitchen & Rider JWTs provisioned on Railway"
                    : `${authSession.user?.email} · ${authSession.user?.role}`}
                </p>
              </div>
            </div>
            <Button size="sm" variant="ghost" onClick={() => void signOut()}>
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}

        {/* Auth Tabs */}
        <div className="flex gap-2 border-b border-[#E5DEC9] pb-2">
          {(
            [
              { id: "SANDBOX", label: "Quick Sandbox" },
              { id: "LOGIN", label: "Sign In" },
              { id: "REGISTER", label: "Register" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-bold transition cursor-pointer",
                tab === t.id
                  ? "bg-[#E76814] text-white"
                  : "text-[#714236] hover:bg-[#F3EFE4]"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#891A10]">
            {error}
          </div>
        )}

        {tab === "SANDBOX" && (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[#6C5249]">
              Calls <code className="rounded bg-[#F3EFE4] px-1 py-0.5">POST /api/eval/actors</code>{" "}
              on Railway to mint real JWT tokens for a <strong>Customer</strong>,{" "}
              <strong>Restaurant</strong> (with menu), and online <strong>Rider</strong> near
              Bengaluru — letting you run the full live order, dispatch, SSE tracking & Azure
              OpenAI support flow in one click.
            </p>
            <Button size="lg" className="w-full" disabled={busy} onClick={() => void handleSandbox()}>
              <Sparkles className="h-4 w-4" />
              {busy ? "Provisioning live actors..." : "Start 1-Click Live Sandbox"}
            </Button>
            <div className="flex flex-wrap gap-1.5 justify-center">
              <Badge tone="orange">Real Postgres</Badge>
              <Badge tone="tomato">Redis GEO + BullMQ</Badge>
              <Badge tone="success">Live SSE + AI</Badge>
            </div>
          </div>
        )}

        {tab === "LOGIN" && (
          <form onSubmit={handleLogin} className="space-y-3">
            <div>
              <label className="text-xs font-bold text-[#714236]">Email</label>
              <Input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#714236]">Password</label>
              <Input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1"
              />
            </div>
            <Button type="submit" size="lg" className="w-full" disabled={busy}>
              <ShieldCheck className="h-4 w-4" />
              {busy ? "Signing in..." : "Sign In"}
            </Button>
          </form>
        )}

        {tab === "REGISTER" && (
          <form onSubmit={handleRegister} className="space-y-3">
            <div>
              <label className="text-xs font-bold text-[#714236]">Full Name</label>
              <Input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ananya Rao"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#714236]">Email</label>
              <Input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ananya@example.com"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-[#714236]">Password</label>
              <Input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 8 chars, upper + lower + number"
                className="mt-1"
              />
            </div>
            <Button type="submit" size="lg" className="w-full" disabled={busy}>
              {busy ? "Creating account..." : "Create Customer Account"}
            </Button>
          </form>
        )}
      </div>
    </Dialog>
  );
}
