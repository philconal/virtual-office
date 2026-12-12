import { type FormEvent, useEffect, useState } from "react";
import { changeRole, createInvite, getMembers, removeMember, type Member, type WorkspaceRole } from "./api";

const ROLE_LABEL: Record<WorkspaceRole, string> = { owner: "Chủ sở hữu", member: "Thành viên" };

export function Members({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("member");
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const reload = () => getMembers().then(setList, (e) => setError(e.message));
  useEffect(() => { reload(); }, []);

  const run = async (action: () => Promise<unknown>) => {
    setError("");
    try {
      await action();
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const invite = (e: FormEvent) => {
    e.preventDefault();
    setLink("");
    setCopied(false);
    run(async () => { setLink(await createInvite(email.trim(), role)); setEmail(""); });
  };

  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true), () => setError("Không sao chép được, hãy chọn và copy thủ công"));

  return (
    <div className="page">
      <div className="panel-head">
        <div className="title">Thành viên</div>
        <button className="close" onClick={onClose} aria-label="Đóng">×</button>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {list.map((m) => (
        <div key={m.userId} className="member-row">
          <span className="grow">{m.displayName} <span className="muted">· {m.email}</span></span>
          {removing === m.userId ? (
            <>
              <span>Xoá {m.displayName}?</span>
              <button className="send reject" onClick={() => { setRemoving(null); run(() => removeMember(m.userId)); }}>Xoá</button>
              <button className="send" onClick={() => setRemoving(null)}>Giữ lại</button>
            </>
          ) : (
            <>
              <select aria-label={`Quyền của ${m.displayName}`} value={m.role}
                onChange={(e) => run(() => changeRole(m.userId, e.target.value as WorkspaceRole))}>
                {(Object.keys(ROLE_LABEL) as WorkspaceRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
              <button className="send reject" onClick={() => setRemoving(m.userId)} aria-label={`Xoá ${m.displayName} khỏi workspace`}>Xoá</button>
            </>
          )}
        </div>
      ))}
      <form className="connections" onSubmit={invite}>
        <div className="section">Mời thành viên</div>
        <div className="inline-form">
          <input type="email" placeholder="Email người được mời" aria-label="Email người được mời" value={email}
            onChange={(e) => setEmail(e.target.value)} required />
          <select aria-label="Quyền của người được mời" value={role} onChange={(e) => setRole(e.target.value as WorkspaceRole)}>
            {(Object.keys(ROLE_LABEL) as WorkspaceRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
          <button className="send">Tạo link mời</button>
        </div>
      </form>
      {link && (
        <div>
          <div className="muted">Link chỉ hiện một lần, gửi cho người được mời (hết hạn sau 7 ngày):</div>
          <div className="invite-link">{link}</div>
          <button className="send" onClick={copy}>{copied ? "Đã sao chép" : "Sao chép link"}</button>
        </div>
      )}
    </div>
  );
}
