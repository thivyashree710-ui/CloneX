import { useEffect, useState } from "react";
import { Workspace } from "./pages/Workspace";
import { api, ApiError } from "./services/api";
import type { Session } from "./types";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [err, setErr] = useState<ApiError | Error | null>(null);
  useEffect(() => { api.session().then(setSession).catch(setErr); }, []);
  if (err) {
    const expired = err instanceof ApiError && err.status === 401;
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div role="alert" className="max-w-md rounded-lg border border-line bg-panel p-6">
          <h1 className="text-[16px]">{expired ? "Your session has expired" : "Can’t reach the local server"}</h1>
          <p className="mt-2 text-ink-dim">{expired ? "Open CloneX again from the link printed by the start script. It contains a one-time token." : err.message}</p>
        </div>
      </div>
    );
  }
  if (!session) return <div className="flex h-full items-center justify-center text-ink-dim" role="status">Starting…</div>;
  return <Workspace session={session} />;
}
