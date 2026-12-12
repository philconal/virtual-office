import { type ReactNode, useEffect, useState } from "react";
import { archiveAgent, GONE, getAgent, getModels, getTools, type AgentDetail, type ApprovalMode, type Catalog, type CatalogTool, type ToolConfig } from "./api";
import { defaultApproval, emptyForm, formFromAgent, PROMPT_MAX, save, validate, type AgentForm } from "./builderForm";
import { STATUS_LABEL, type Agent, type Seat } from "./officeState";
import "./builder.css";

function Field({ label, error, wide, children }: { label: string; error?: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={`b-field ${wide ? "wide" : ""}`}>
      {label}
      {children}
      {error && <span className="error">{error}</span>}
    </label>
  );
}

export function Builder({ slug, agents, seats, onClose }: { slug: string | null; agents: Agent[]; seats: Seat[]; onClose: () => void }) {
  const [form, setForm] = useState<AgentForm>(emptyForm);
  const [detail, setDetail] = useState<AgentDetail | null>(null);
  const [catalog, setCatalog] = useState<Catalog>({ builtin: [], connections: [] });
  const [models, setModels] = useState<string[]>([]);
  const [typing, setTyping] = useState(false);
  const [loading, setLoading] = useState(!!slug);
  const [error, setError] = useState("");
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    getTools().then(setCatalog, (e) => setError(e.message));
    getModels().then(setModels, () => {});
    if (slug) getAgent(slug).then((a) => { setDetail(a); setForm(formFromAgent(a)); }, (e) => setError(e.message)).finally(() => setLoading(false));
  }, [slug]);

  const set = (patch: Partial<AgentForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setServerErrors((s) => Object.fromEntries(Object.entries(s).filter(([k]) => !(k in patch))));
  };
  const others = agents.filter((a) => a.id !== slug);
  const errors = validate(form, catalog, others.length);
  const shown: Record<string, string> = { ...(tried ? errors : {}), ...serverErrors };
  const gone = !!detail && !agents.some((a) => a.id === slug);
  const message = gone ? GONE : error;
  const desks = seats.filter((s) => s.id.startsWith("workspace-"));
  const status = agents.find((a) => a.id === slug)?.status ?? "idle";
  const asks = form.tools.filter((t) => t.approval === "ask").length;
  const custom = typing || (models.length > 0 && !models.includes(form.model));

  const enabled = (name: string, connection?: string) =>
    form.tools.find((t) => t.name === name && (t.connection ?? undefined) === connection);
  const toggle = (tool: CatalogTool, connection?: string) => {
    const on = enabled(tool.name, connection);
    const approval = defaultApproval(tool);
    set({ tools: on ? form.tools.filter((t) => t !== on) : [...form.tools, connection ? { name: tool.name, approval, connection } : { name: tool.name, approval }] });
  };
  const setApproval = (cfg: ToolConfig, approval: ApprovalMode) => set({ tools: form.tools.map((t) => (t === cfg ? { ...t, approval } : t)) });
  const groups = [
    { id: "builtin", name: "Có sẵn", meta: "built-in", connection: undefined, tools: catalog.builtin },
    ...catalog.connections.map((c) => ({ id: c.id, name: c.name, meta: `${c.kind} · đã kết nối`, connection: c.id, tools: c.tools })),
  ];

  const orphans = catalog.builtin.length
    ? form.tools.filter((t) => !groups.some((g) => (g.connection ?? null) === (t.connection ?? null) && g.tools.some((c) => c.name === t.name)))
    : [];

  const submit = async () => {
    setTried(true);
    if (Object.keys(errors).length) return;
    setBusy(true);
    setError("");
    setServerErrors({});
    const r = await save(form, detail && { id: detail.id, version: detail.version });
    setBusy(false);
    if (!r.error) return onClose();
    const [, field, text] = r.error.match(/^(\w+): (.+)$/) ?? [];
    if (field && field in emptyForm()) setServerErrors({ [field]: text });
    else setError(r.error);
  };
  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await archiveAgent(detail!.id);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setConfirming(false);
      setBusy(false);
    }
  };

  return (
    <div className="builder">
      <header className="b-head">
        <button className="b-link" onClick={onClose}>← Về văn phòng</button>
        <span className="muted">/ Agents / {detail?.name ?? slug ?? "Agent mới"}</span>
        <div className="b-grow" />
        <button className="b-ghost" onClick={onClose}>Huỷ</button>
        <button className="send" disabled={busy || loading || gone || (!!slug && !detail)} onClick={submit}>Lưu agent</button>
      </header>

      <div className="b-body">
        <div className="b-main">
          <div className="b-intro">
            <h1>Cấu hình agent</h1>
            <p className="muted">Agent là dữ liệu: tên, prompt, model, công cụ và quyền duyệt. Thay đổi chỉ áp dụng cho task mới; task đang chạy giữ cấu hình cũ.</p>
            {message && <div className="error" role="alert">{message}</div>}
            {tried && Object.keys(errors).length > 0 && <div className="error" role="alert">Còn {Object.keys(errors).length} mục cần sửa.</div>}
          </div>

          {loading ? <div className="muted">Đang tải…</div> : (
            <>
              <section className="b-card">
                <h2>1. Danh tính</h2>
                <div className="b-row">
                  <Field label="Tên" error={shown.name}>
                    <input value={form.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} aria-invalid={!!shown.name} />
                  </Field>
                  <Field label="Vị trí bàn" error={shown.deskSeat}>
                    <select value={form.deskSeat} onChange={(e) => set({ deskSeat: e.target.value })}>
                      <option value="">Không có bàn (đứng ở lễ tân)</option>
                      {desks.map((s) => {
                        const owner = others.find((a) => a.deskSeat === s.id);
                        return (
                          <option key={s.id} value={s.id} disabled={!!owner}>
                            AI Workspace – bàn {s.id.slice("workspace-".length)} · {owner ? owner.name : "trống"}
                          </option>
                        );
                      })}
                    </select>
                  </Field>
                </div>
                <Field label="Mô tả ngắn" error={shown.role} wide>
                  <input value={form.role} maxLength={120} onChange={(e) => set({ role: e.target.value })} aria-invalid={!!shown.role} />
                </Field>
                <span className="b-label">Avatar</span>
                <div className="b-row">
                  {(["human", "robot"] as const).map((av) => (
                    <button key={av} className={`b-avatar ${form.avatar === av ? "on" : ""}`} aria-pressed={form.avatar === av}
                      onClick={() => set({ avatar: av })}>
                      <span className={`b-figure ${av}`} style={{ background: form.avatarColor }} />
                      {av === "human" ? "Người" : "Robot"}
                    </button>
                  ))}
                  <Field label="Màu" error={shown.avatarColor}>
                    <input type="color" className="b-color" value={form.avatarColor} onChange={(e) => set({ avatarColor: e.target.value })} />
                  </Field>
                </div>
              </section>

              <section className="b-card">
                <h2>2. Bộ não</h2>
                <div className="b-row">
                  <Field label="Model" error={custom ? undefined : shown.model}>
                    <select value={custom ? "" : form.model}
                      onChange={(e) => { setTyping(!e.target.value); set({ model: e.target.value || form.model }); }}>
                      {models.map((m) => <option key={m} value={m}>{m}</option>)}
                      <option value="">Khác (tự nhập)…</option>
                    </select>
                  </Field>
                  <Field label={`Temperature · ${form.temperature.toFixed(1)}`} error={shown.temperature}>
                    <input type="range" min={0} max={1} step={0.1} value={form.temperature}
                      onChange={(e) => set({ temperature: Number(e.target.value) })} />
                  </Field>
                </div>
                {custom && (
                  <Field label="Model tự nhập" error={shown.model} wide>
                    <input value={form.model} placeholder="ollama:<tên> hoặc anthropic:<tên>" onChange={(e) => set({ model: e.target.value })}
                      aria-invalid={!!shown.model} />
                  </Field>
                )}
                <Field label="System prompt" error={shown.systemPrompt} wide>
                  <textarea rows={8} value={form.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} aria-invalid={!!shown.systemPrompt} />
                </Field>
                <span className={`b-count ${form.systemPrompt.length > PROMPT_MAX ? "error" : "muted"}`} aria-live="polite">
                  {form.systemPrompt.length.toLocaleString("vi-VN")} / {PROMPT_MAX.toLocaleString("vi-VN")} ký tự
                </span>
              </section>

              <section className="b-card">
                <h2>3. Công cụ &amp; quyền duyệt</h2>
                {shown.tools && <div className="error">{shown.tools}</div>}
                {orphans.map((t) => (
                  <div key={`${t.name}-${t.connection}`} className="b-tool">
                    <label className="b-tool-name">
                      <input type="checkbox" checked onChange={() => set({ tools: form.tools.filter((x) => x !== t) })} />
                      <span><code>{t.name}</code><span className="muted">Không còn khả dụng, bỏ chọn để lưu được</span></span>
                    </label>
                  </div>
                ))}
                {groups.map((g) => (
                  <div key={g.id} className="b-group">
                    <div className="b-group-name">{g.name} <span className="muted">{g.meta}</span></div>
                    {g.tools.length === 0 && <div className="muted">Chưa có công cụ.</div>}
                    {g.tools.map((t) => {
                      const cfg = enabled(t.name, g.connection);
                      const mode = cfg?.approval ?? defaultApproval(t);
                      return (
                        <div key={t.name} className="b-tool">
                          <label className="b-tool-name">
                            <input type="checkbox" checked={!!cfg} onChange={() => toggle(t, g.connection)} />
                            <span>
                              <code>{t.name}</code>
                              <span className="muted">{t.description}</span>
                            </span>
                          </label>
                          <div className="b-seg" role="group" aria-label={`Quyền duyệt ${t.name}`}>
                            {(["auto", "ask"] as const).map((m) => (
                              <button key={m} className={mode === m ? `on ${m}` : ""} aria-pressed={mode === m} disabled={!cfg}
                                onClick={() => cfg && setApproval(cfg, m)}>
                                {m === "auto" ? "Tự động" : "Hỏi trước"}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </section>

              <section className="b-card">
                <h2>4. Giới hạn</h2>
                <div className="b-row">
                  <Field label="Số bước tối đa mỗi task (1–50)" error={shown.maxSteps}>
                    <input type="number" min={1} max={50} step={1} value={Number.isNaN(form.maxSteps) ? "" : form.maxSteps}
                      onChange={(e) => set({ maxSteps: e.target.valueAsNumber })} aria-invalid={!!shown.maxSteps} />
                  </Field>
                </div>
              </section>
            </>
          )}
        </div>

        <aside className="b-side">
          <div className="b-preview">
            <span className="b-pill"><span className={`dot ${status}`} /> {form.name || "Agent mới"} · {STATUS_LABEL[status]}</span>
            <span className={`b-figure big ${form.avatar}`} style={{ background: form.avatarColor }} />
            <span className="muted">Xem trước trong văn phòng</span>
          </div>
          <div className="b-card b-summary">
            <span className="b-kicker">TÓM TẮT</span>
            <div><span className="muted">Công cụ bật</span><span>{form.tools.length}</span></div>
            <div><span className="muted">Cần duyệt trước</span><span className="b-accent">{asks}</span></div>
            <div><span className="muted">Model</span><code>{form.model || "—"}</code></div>
            <div><span className="muted">Bàn</span><span>{form.deskSeat || "Không có"}</span></div>
            <div><span className="muted">Số bước tối đa</span><span>{Number.isNaN(form.maxSteps) ? "—" : form.maxSteps}</span></div>
            <div><span className="muted">Phiên bản cấu hình</span><span>{detail ? `v${detail.version}` : "mới"}</span></div>
          </div>
          <div className="b-note">
            Công cụ có tác dụng phụ (ghi, gửi, xoá) mặc định là <b>Hỏi trước</b>. Token kết nối được mã hoá và không bao giờ gửi xuống trình duyệt.
          </div>
          {detail && !gone && <button className="b-danger" onClick={() => setConfirming(true)}>Xoá agent</button>}
        </aside>
      </div>

      {confirming && detail && (
        <div className="b-overlay" onKeyDown={(e) => { if (e.key === "Escape") setConfirming(false); }}>
          <div className="b-dialog" role="alertdialog" aria-modal="true" aria-labelledby="b-del-title" aria-describedby="b-del-text">
            <h2 id="b-del-title">Xoá {detail.name}?</h2>
            <p id="b-del-text" className="muted">Agent rời văn phòng và không nhận task mới. Task cũ vẫn giữ lịch sử.</p>
            <div className="b-row end">
              <button className="b-ghost" autoFocus onClick={() => setConfirming(false)}>Huỷ</button>
              <button className="b-danger" disabled={busy} onClick={remove}>Xoá</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
