import { useEffect, useState, type ReactNode } from "react";
import {
  ClerkLoaded,
  ClerkLoading,
  ClerkProvider,
  Show,
  SignIn,
  SignUp,
  useAuth,
  UserButton,
} from "@clerk/react";
import { dark } from "@clerk/themes";
import { AnimatePresence, m } from "motion/react";
import { apiUrl, setAuthTokenProvider } from "../../api/client";
import { WorkspaceSkeleton } from "../../components/ObsidianSkeleton";
import { STRATUM_TRANSITIONS } from "../../styles/motion";
import { LandingPage } from "../landing/LandingPage";

const BUILD_CLERK_KEY = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)?.trim() || "";

const obsidianClerkAppearance = {
  theme: dark,
  variables: {
    colorPrimary: "#66E3C4",
    colorPrimaryForeground: "#090B10",
    colorBackground: "#141923",
    colorForeground: "#F1F5F9",
    colorMutedForeground: "#94A3B8",
    colorInput: "#090B10",
    colorInputForeground: "#F1F5F9",
    colorBorder: "#2A3240",
    borderRadius: "0.375rem",
  },
  elements: {
    card: "bg-[#141923] border border-[#2A3240] shadow-none",
    headerTitle: "text-[#F1F5F9]",
    headerSubtitle: "text-[#94A3B8]",
    formButtonPrimary: "bg-[#66E3C4] text-[#090B10] hover:bg-[#52d1b2] font-semibold",
    socialButtonsBlockButton:
      "bg-[#1B2230] border border-[#2A3240] text-[#F1F5F9] hover:bg-[#232C3D]",
    socialButtonsBlockButtonText: "text-[#F1F5F9] font-medium",
    socialButtonsProviderIcon__github: "invert brightness-125",
    formFieldInput: "bg-[#090B10] border-[#2A3240] text-[#F1F5F9]",
    footerActionLink: "text-[#66E3C4] hover:text-[#52d1b2]",
  },
};

function ClerkTokenBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const [bridgeReady, setBridgeReady] = useState(false);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      setAuthTokenProvider(null);
      setBridgeReady(false);
      return;
    }
    setAuthTokenProvider(() => getToken());
    setBridgeReady(true);
    return () => {
      setAuthTokenProvider(null);
    };
  }, [isLoaded, isSignedIn, getToken]);

  if (!bridgeReady) {
    return (
      <div className="min-h-screen bg-[#090B10] text-[#94A3B8] flex items-center justify-center text-xs font-mono">
        Restoring authenticated session...
      </div>
    );
  }
  return <>{children}</>;
}

function ObsidianAuthGate({ children }: { children: ReactNode }) {
  const [authView, setAuthView] = useState<"landing" | "sign-in" | "sign-up">("landing");
  return (
    <>
      <ClerkLoading>
        <WorkspaceSkeleton label="Connecting STRATUM..." />
      </ClerkLoading>
      <ClerkLoaded>
        <Show when="signed-in">
          <ClerkTokenBridge>{children}</ClerkTokenBridge>
        </Show>
        <Show when="signed-out">
          <AnimatePresence mode="wait">
            {authView === "landing" ? (
              <m.div
                key="landing"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={STRATUM_TRANSITIONS.page}
              >
                <LandingPage
                  onSignIn={() => setAuthView("sign-in")}
                  onSignUp={() => setAuthView("sign-up")}
                />
              </m.div>
            ) : (
              <m.div
                key={authView}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={STRATUM_TRANSITIONS.page}
                className="min-h-screen bg-[#090B10] text-[#F1F5F9] flex flex-col items-center justify-center px-4 py-10"
              >
                <div className="mb-4 w-full max-w-md flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setAuthView("landing")}
                    className="text-xs text-[#94A3B8] hover:text-[#F1F5F9] transition-colors"
                  >
                    ← Back to STRATUM Overview
                  </button>
                  <span className="rounded border border-[#2A3240] bg-[#141923] px-2.5 py-0.5 text-[11px] font-mono text-[#66E3C4]">
                    STRATUM
                  </span>
                </div>
                {authView === "sign-in" ? (
                  <SignIn routing="hash" appearance={obsidianClerkAppearance} />
                ) : (
                  <SignUp routing="hash" appearance={obsidianClerkAppearance} />
                )}
                <div className="mt-4 text-xs text-[#94A3B8]">
                  {authView === "sign-in" ? (
                    <button
                      type="button"
                      onClick={() => setAuthView("sign-up")}
                      className="text-[#66E3C4] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4] rounded px-1"
                    >
                      Need an account? Create one
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAuthView("sign-in")}
                      className="text-[#66E3C4] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#66E3C4] rounded px-1"
                    >
                      Already have an account? Sign in
                    </button>
                  )}
                </div>
              </m.div>
            )}
          </AnimatePresence>
        </Show>
      </ClerkLoaded>
    </>
  );
}

let runtimeClerkActive = Boolean(BUILD_CLERK_KEY);

export function StratumAuthProvider({ children }: { children: ReactNode }) {
  const [authState, setAuthState] = useState<{
    ready: boolean;
    mode: "local_dev" | "clerk";
    key: string;
    error: string | null;
  }>(() =>
    BUILD_CLERK_KEY
      ? { ready: true, mode: "clerk", key: BUILD_CLERK_KEY, error: null }
      : { ready: false, mode: "local_dev", key: "", error: null }
  );

  useEffect(() => {
    if (BUILD_CLERK_KEY) return;
    let active = true;
    fetch(apiUrl("/api/v1/auth/config"))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((cfg: { authMode?: "local_dev" | "clerk"; clerkPublishableKey?: string }) => {
        if (!active) return;
        const mode = cfg.authMode === "clerk" ? "clerk" : "local_dev";
        const key = (cfg.clerkPublishableKey || "").trim();
        runtimeClerkActive = mode === "clerk" && Boolean(key);
        if (mode === "clerk" && !key) {
          setAuthState({
            ready: true,
            mode: "clerk",
            key: "",
            error: "Authentication is set to clerk mode, but clerkPublishableKey is not configured.",
          });
        } else {
          setAuthState({ ready: true, mode, key, error: null });
        }
      })
      .catch(() => {
        if (!active) return;
        const isLoopback = ["127.0.0.1", "localhost", "::1"].includes(window.location.hostname);
        runtimeClerkActive = false;
        if (!isLoopback) {
          setAuthState({
            ready: true,
            mode: "clerk",
            key: "",
            error: "Unable to reach STRATUM API to load authentication configuration.",
          });
        } else {
          setAuthState({ ready: true, mode: "local_dev", key: "", error: null });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (!authState.ready) {
    return (
      <div className="min-h-screen bg-[#090B10] text-[#94A3B8] flex items-center justify-center text-xs font-mono">
        Initializing STRATUM...
      </div>
    );
  }

  if (authState.error) {
    return (
      <div className="min-h-screen bg-[#090B10] text-[#F1F5F9] flex items-center justify-center px-4">
        <div className="max-w-md rounded-lg border border-red-900/60 bg-red-950/40 p-5 text-sm text-red-200">
          {authState.error}
        </div>
      </div>
    );
  }

  if (authState.mode === "clerk" && authState.key) {
    return (
      <ClerkProvider publishableKey={authState.key} appearance={obsidianClerkAppearance}>
        <ObsidianAuthGate>{children}</ObsidianAuthGate>
      </ClerkProvider>
    );
  }

  return <>{children}</>;
}

export function AccountBadge() {
  if (runtimeClerkActive) {
    return (
      <UserButton
        appearance={{
          theme: dark,
          elements: {
            avatarBox: "h-7 w-7 border border-[#2A3240]",
          },
        }}
      />
    );
  }
  return (
    <span
      className="hidden md:inline-flex items-center rounded border border-[#2A3240] bg-[#141923] px-2 py-1 text-[11px] font-mono text-[#94A3B8]"
      title="Loopback-only offline development mode"
    >
      Local Dev
    </span>
  );
}
