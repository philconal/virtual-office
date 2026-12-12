import { type FormEvent, useEffect, useState } from "react";
import { acceptInvite, peekInvite, type InvitePeek } from "./api";

export function Invite({ token, onDone }: { token: string; onDone: () => void }) {
  const [peek, setPeek] = useState<InvitePeek | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => { peekInvite(token).then(setPeek, (e) => setError(e.message)); }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!peek) return;
    setSending(true);
    setError("");
    try {
      await acceptInvite(token, peek, { displayName: displayName.trim(), password });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  };

  return (
    <div className="app">
      <form className="hud login" onSubmit={submit}>
        <div className="title">Lời mời vào workspace</div>
        {!peek && !error && <div className="muted">Đang tải…</div>}
        {peek && (
          <>
            <div>Tham gia <b>{peek.workspaceName}</b> với email <b>{peek.email}</b></div>
            {!peek.existingUser && (
              <input placeholder="Tên hiển thị" aria-label="Tên hiển thị" value={displayName}
                onChange={(e) => setDisplayName(e.target.value)} required />
            )}
            <input type="password" placeholder={peek.existingUser ? "Mật khẩu hiện tại" : "Đặt mật khẩu (từ 8 ký tự)"}
              aria-label="Mật khẩu" minLength={peek.existingUser ? undefined : 8} value={password}
              onChange={(e) => setPassword(e.target.value)} required />
          </>
        )}
        {error && <div className="error" role="alert">{error}</div>}
        {peek && <button className="send" disabled={sending}>Tham gia</button>}
      </form>
    </div>
  );
}
