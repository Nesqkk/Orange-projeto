"use client";

import { useState } from "react";
import {
  Activity, ArrowUpRight, Megaphone, Boxes, Cable, CircleHelp, LayoutDashboard,
  LogOut, Menu, ShieldCheck, UsersRound, X, UserCog, BadgeCheck, TicketPercent, ShoppingBag, LineChart, MailCheck, Bug, MapPin, ScrollText, Package,
} from "lucide-react";
import LogoOrange from "@/components/orange/LogoOrange";

export type DashboardView = "overview" | "machines" | "support" | "plans" | "customers" | "broadcasts" | "connection" | "security"
  | "team" | "coupons" | "orders" | "metrics" | "emails" | "errors" | "pickup" | "audit" | "products" | "access";

/** Permissão necessária para ver cada área (ver backend-php/src/permissions.php). */
export const viewPermission: Partial<Record<DashboardView, string>> = {
  overview: "dashboard.view", support: "support.manage", customers: "customers.view", broadcasts: "broadcasts.send",
  plans: "plans.manage", team: "staff.manage", coupons: "coupons.manage", orders: "orders.manage", metrics: "metrics.view",
  emails: "emails.view", errors: "logs.view", pickup: "pickup.manage", audit: "audit.view", products: "products.manage",
};

const items: { id: DashboardView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Visão geral", icon: LayoutDashboard },
  { id: "support", label: "Atendimento", icon: CircleHelp },
  { id: "customers", label: "Clientes", icon: UsersRound },
  { id: "broadcasts", label: "Comunicados", icon: Megaphone },
  { id: "plans", label: "Planos", icon: Activity },
  { id: "products", label: "Kit Founders", icon: Package },
  { id: "orders", label: "Pedidos", icon: ShoppingBag },
  { id: "coupons", label: "Cupons", icon: TicketPercent },
  { id: "metrics", label: "Métricas", icon: LineChart },
  { id: "pickup", label: "Pontos de retirada", icon: MapPin },
];

const system: { id: DashboardView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "team", label: "Equipe", icon: UserCog },
  { id: "emails", label: "E-mails enviados", icon: MailCheck },
  { id: "errors", label: "Erros da API", icon: Bug },
  { id: "audit", label: "Auditoria", icon: ScrollText },
  { id: "security", label: "Segurança", icon: ShieldCheck },
  { id: "access", label: "Meu acesso", icon: BadgeCheck },
];

const upcoming: { id: DashboardView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "machines", label: "Máquinas", icon: Boxes },
  { id: "connection", label: "Integrações", icon: Cable },
];

interface SidebarProps {
  activeView: DashboardView;
  onNavigate: (view: DashboardView) => void;
  onLogout: () => void;
  badges?: Partial<Record<DashboardView, number>>;
  /** Permissões da conta logada; sem a lista (carregando), mostra tudo. */
  permissions?: string[];
}

function Brand() {
  return (
    <a className="brand-lockup" href="/" aria-label="Orange, voltar ao site">
      <span className="brand-mark"><LogoOrange /></span>
      <span className="brand-name">Orange<small>Admin</small></span>
    </a>
  );
}

export function Sidebar({ activeView, onNavigate, onLogout, badges = {}, permissions }: SidebarProps) {
  const allowed = (item: { id: DashboardView }) => !permissions || !viewPermission[item.id] || permissions.includes(viewPermission[item.id] as string);
  const [mobileOpen, setMobileOpen] = useState(false);

  function navigate(view: DashboardView) {
    onNavigate(view);
    setMobileOpen(false);
  }

  function renderItem({ id, label, icon: Icon }: (typeof items)[number], soon = false) {
    const badge = badges[id];
    return (
      <button key={id} type="button" className={`nav-link ${activeView === id ? "nav-link-active" : ""}`} onClick={() => navigate(id)} aria-current={activeView === id ? "page" : undefined}>
        <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
        {soon ? <span className="nav-soon">Em breve</span> : badge ? <span className="nav-badge" aria-label={`${badge} pendentes`}>{badge > 99 ? "99+" : badge}</span> : null}
      </button>
    );
  }

  return (
    <>
      <div className="mobile-bar">
        <Brand />
        <button className="icon-button" type="button" aria-label="Abrir menu" onClick={() => setMobileOpen(true)}><Menu size={21} /></button>
      </div>
      {mobileOpen && <button className="mobile-scrim" type="button" aria-label="Fechar menu" onClick={() => setMobileOpen(false)} />}
      <aside className={`admin-sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-top">
          <Brand />
          <button className="icon-button mobile-close" type="button" aria-label="Fechar menu" onClick={() => setMobileOpen(false)}><X size={20} /></button>
        </div>
        <p className="nav-caption"><span className="eyebrow-dot" />Operação</p>
        <nav className="sidebar-nav" aria-label="Navegação principal">{items.filter(allowed).map((item) => renderItem(item))}</nav>
        <p className="nav-caption">Sistema</p>
        <nav className="sidebar-nav" aria-label="Sistema">{system.filter(allowed).map((item) => renderItem(item))}</nav>
        <p className="nav-caption">Próximas etapas</p>
        <nav className="sidebar-nav" aria-label="Recursos em preparação">{upcoming.map((item) => renderItem(item, true))}</nav>
        <div className="sidebar-spacer" />
        <a className="nav-link" href="/"><ArrowUpRight size={18} strokeWidth={1.8} /><span>Ver o site</span></a>
        <button className="nav-link logout-link" type="button" onClick={onLogout}><LogOut size={18} strokeWidth={1.8} /><span>Sair</span></button>
      </aside>
    </>
  );
}
