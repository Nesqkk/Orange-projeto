"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Download, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

// Botão "Exportar CSV" da tela de Clientes. Abre os filtros e baixa o arquivo gerado pela API
// (GET /api/admin/exports/customers.csv): todos os clientes do filtro, não só os carregados na tela,
// com BOM UTF-8 para o Excel, proteção contra fórmulas e registro na auditoria.

export type ExportStatus = "" | "confirmed" | "unconfirmed" | "blocked" | "google";
type Choice = "" | "1" | "0";
type Login = "" | "google" | "email";
type Format = "sheet" | "meta";

interface AdminExportButtonProps {
  /** Busca por nome ou e-mail da tela de Clientes. */
  search?: string;
  /** Filtro da tela de Clientes (vazio = todos). Serve de ponto de partida dos filtros. */
  status?: ExportStatus;
}

type Draft = {
  verified: Choice;
  unsubscribed: Choice;
  login: Login;
  from: string;
  to: string;
  useSearch: boolean;
  format: Format;
};

function draftFrom(status: ExportStatus, search: string): Draft {
  return {
    verified: status === "confirmed" ? "1" : status === "unconfirmed" ? "0" : "",
    unsubscribed: "",
    login: status === "google" ? "google" : "",
    from: "",
    to: "",
    useSearch: search.trim() !== "",
    format: "sheet",
  };
}

function filenameFrom(response: Response, fallback: string) {
  const header = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1] ?? fallback;
}

async function errorMessage(response: Response) {
  const text = await response.text().catch(() => "");
  try {
    const payload = JSON.parse(text) as { message?: string; error?: string };
    if (payload.message || payload.error) return payload.message ?? payload.error ?? "";
  } catch {
    // resposta sem JSON
  }
  return `Não foi possível exportar (erro ${response.status}).`;
}

export function AdminExportButton({ search = "", status = "" }: AdminExportButtonProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(status, search));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const term = search.trim();
  const meta = draft.format === "meta";

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  function openDialog() {
    setDraft(draftFrom(status, search));
    setError("");
    setDone("");
    setOpen(true);
  }

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setError("A data inicial precisa ser igual ou anterior à data final.");
      return;
    }
    setBusy(true);
    setError("");
    setDone("");
    const params = new URLSearchParams();
    if (draft.useSearch && term) params.set("q", term.slice(0, 120));
    if (meta) {
      params.set("meta", "1");
    } else {
      if (draft.verified) params.set("verified", draft.verified);
      if (draft.unsubscribed) params.set("unsubscribed", draft.unsubscribed);
    }
    if (draft.login) params.set("login", draft.login);
    if (draft.from) params.set("from", draft.from);
    if (draft.to) params.set("to", draft.to);
    try {
      const query = params.toString();
      const response = await apiFetch(`/api/admin/exports/customers.csv${query ? `?${query}` : ""}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filenameFrom(response, `clientes-orange-${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDone(`Arquivo ${link.download} baixado.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível exportar os clientes.");
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  return <>
    <button className="secondary-button" type="button" onClick={openDialog}>
      <Download size={15} /> Exportar CSV
    </button>

    {open && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="export-modal-title">
        <div className="modal-heading">
          <div><p className="panel-kicker">EXPORTAR CLIENTES</p><h2 id="export-modal-title">Baixar CSV</h2></div>
          <button className="icon-button" type="button" aria-label="Fechar" onClick={() => setOpen(false)} disabled={busy}><X size={19} /></button>
        </div>
        <form className="modal-form" onSubmit={download}>
          <label htmlFor="export-format">Formato</label>
          <select id="export-format" value={draft.format} onChange={(event) => set("format", event.target.value as Format)} disabled={busy}>
            <option value="sheet">Planilha completa (Excel)</option>
            <option value="meta">Público personalizado da Meta</option>
          </select>
          {meta && <p className="field-hint">Só e-mail, nome e país. Entram apenas clientes confirmados, inscritos nos comunicados e não bloqueados.</p>}

          <div className="form-row">
            <div>
              <label htmlFor="export-verified">E-mail</label>
              <select id="export-verified" value={meta ? "1" : draft.verified} onChange={(event) => set("verified", event.target.value as Choice)} disabled={busy || meta}>
                <option value="">Todos</option>
                <option value="1">Confirmados</option>
                <option value="0">Não confirmados</option>
              </select>
            </div>
            <div>
              <label htmlFor="export-unsubscribed">Comunicados</label>
              <select id="export-unsubscribed" value={meta ? "0" : draft.unsubscribed} onChange={(event) => set("unsubscribed", event.target.value as Choice)} disabled={busy || meta}>
                <option value="">Todos</option>
                <option value="0">Inscritos</option>
                <option value="1">Descadastrados</option>
              </select>
            </div>
          </div>

          <label htmlFor="export-login">Como entra</label>
          <select id="export-login" value={draft.login} onChange={(event) => set("login", event.target.value as Login)} disabled={busy}>
            <option value="">Google ou e-mail</option>
            <option value="google">Com Google</option>
            <option value="email">Só e-mail e senha</option>
          </select>

          <div className="form-row">
            <div>
              <label htmlFor="export-from">Cadastro de</label>
              <input id="export-from" type="date" value={draft.from} max={draft.to || undefined} onChange={(event) => set("from", event.target.value)} disabled={busy} />
            </div>
            <div>
              <label htmlFor="export-to">Até</label>
              <input id="export-to" type="date" value={draft.to} min={draft.from || undefined} onChange={(event) => set("to", event.target.value)} disabled={busy} />
            </div>
          </div>

          {term && <label className="field-hint">
            <input type="checkbox" checked={draft.useSearch} onChange={(event) => set("useSearch", event.target.checked)} disabled={busy} />{" "}
            Só quem bate com a busca &quot;{term.slice(0, 40)}{term.length > 40 ? "…" : ""}&quot;
          </label>}

          {error && <p className="customer-form-error" role="alert">{error}</p>}
          {done && !error && <p className="field-hint" role="status">{done}</p>}

          <div className="modal-actions">
            <button className="secondary-button" type="button" onClick={() => setOpen(false)} disabled={busy}>Fechar</button>
            <button className="primary-button" type="submit" disabled={busy}>
              {busy ? "Gerando…" : <><Download size={16} /> Baixar CSV</>}
            </button>
          </div>
        </form>
      </section>
    </div>}
  </>;
}
