import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { UserManager, WebStorageStateStore } from "oidc-client-ts";
import { startSession } from "./session";
import { WorkoutStore } from "./sync";
import "./style.css";

async function boot() {
  const response = await fetch("/config.json", { cache: "no-store" });
  if (!response.ok) throw Error("App configuration is unavailable.");
  const config = await response.json();
  const local =
    import.meta.env.DEV &&
    config.local === true &&
    location.hostname === "127.0.0.1";
  const manager = local
    ? null
    : new UserManager({
        authority: config.issuer,
        client_id: config.clientId,
        redirect_uri: location.origin + "/",
        response_type: "code",
        scope: "openid email",
        automaticSilentRenew: true,
        userStore: new WebStorageStateStore({ store: sessionStorage }),
        metadata: {
          issuer: config.issuer,
          authorization_endpoint: config.domain + "/oauth2/authorize",
          token_endpoint: config.domain + "/oauth2/token",
          jwks_uri: config.issuer + "/.well-known/jwks.json",
          revocation_endpoint: config.domain + "/oauth2/revoke",
        },
      });
  if (manager && new URL(location.href).searchParams.has("code")) {
    const signedIn = await manager.signinRedirectCallback();
    const id = (signedIn.state as {draft?:string})?.draft;
    history.replaceState({}, "", id && /^[a-f0-9]{64}$/.test(id) ? "/?draft=" + id : "/");
  }
  const draftId = new URL(location.href).searchParams.get("draft");
  const signIn = () => manager!.signinRedirect({state:{draft:draftId}});
  const user = await manager?.getUser();
  const root = createRoot(document.getElementById("root")!);
  if (!local && !user) {
    root.render(
      <main className="mx-auto my-20 max-w-md space-y-4 rounded-2xl border border-pewter/60 bg-white p-6">
        <h1>Workout log</h1>
        <p>Sign in to open your training log.</p>
        <button onClick={signIn}>Sign in</button>
      </main>,
    );
    return;
  }
  const api = async (path: string, options: RequestInit = {}) => {
    let token = await manager?.getUser();
    if (token?.expired) token = await manager!.signinSilent();
    return fetch(config.api + path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token.access_token } : {}),
      },
    });
  };
  function App() {
    const [message, status] = useState("Opening log…"),
      host = useRef<HTMLDivElement>(null);
    const [store] = useState(
      () =>
        new WorkoutStore(
          "workout.cache." + (user?.profile.sub || "local"),
          api,
          status,
        ),
    );
    const [active, setActive] = useState(true);
    useEffect(() => {
      let release: () => void;
      const closed = new Promise<void>((resolve) => (release = resolve));
      navigator.locks.request(
        "workout-editor",
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            setActive(false);
            return;
          }
          await store.sync();
          startSession(host.current, store, async () => {
            if (local) {
              status("Local development session");
              return;
            }
            if (store.pending) {
              alert("Sync or export your pending changes before signing out.");
              return;
            }
            await manager!.removeUser();
            localStorage.removeItem("workout.cache." + user!.profile.sub);
            location.assign(
              config.domain +
                "/logout?client_id=" +
                encodeURIComponent(config.clientId) +
                "&logout_uri=" +
                encodeURIComponent(location.origin + "/"),
            );
          }, {draftId,api});
          if (local)
            host.current!.querySelector<HTMLElement>("#signout")!.hidden = true;
          const sync = () => void store.sync();
          window.addEventListener("online", sync);
          await closed;
          window.removeEventListener("online", sync);
        },
      );
      return () => release();
    }, []);
    if (!active)
      return (
        <main>
          <h1>Workout log</h1>
          <p>
            Your log is open in another tab. Close that tab and reload here to
            edit.
          </p>
        </main>
      );
    return (
      <>
        <aside id="connection" role="status" className="sticky top-0 z-10 border-b border-pewter/35 bg-mist px-4 text-sm text-graphite"><div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-3 sm:px-4">
          {local ? "Local preview · " : ""}
          {message}{" "}
          <button className="ml-auto bg-transparent text-graphite underline underline-offset-4 hover:bg-taupe/25" onClick={() => store.sync()}>
            Sync
          </button>
          {store.conflicts.map((e) => (
            <div key={e.workout.date + e.workout.source}>
              Different edits for {e.workout.date}. Export a backup to keep your
              device copy before choosing.
              <button disabled={!!e.remote?.workout.closedDate} onClick={() => store.resolve(e, true)}>
                Keep device edits
              </button>
              <button onClick={() => store.resolve(e, false)}>
                Use synced version
              </button>
            </div>
          ))}
          {manager && message.includes("expired") && (
            <button onClick={() => manager.signinRedirect()}>
              Sign in again
            </button>
          )}
        </div></aside>
        <div ref={host} />
      </>
    );
  }
  root.render(<App />);
}
boot().catch(() => {
  document.getElementById("root")!.textContent =
    "Could not open your workout log. Check the connection and reload.";
});
