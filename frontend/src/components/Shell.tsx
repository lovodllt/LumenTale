import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  Bot,
  Boxes,
  ChevronDown,
  Compass,
  Images,
  Library,
  MessageSquare,
  Moon,
  UserRound,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun
} from "lucide-react";

type ShellProps = {
  title: string;
  error: string | null;
  theme: "light" | "dark";
  onThemeToggle: () => void;
  children: ReactNode;
};

const navItems = [
  { to: "/library", label: "资料库", icon: Library },
  { to: "/explore", label: "探索", icon: Compass },
  { to: "/chat", label: "聊天", icon: MessageSquare },
  { to: "/characters", label: "角色卡", icon: Bot },
  { to: "/worldpacks", label: "世界", icon: Boxes },
  { to: "/assets", label: "素材库", icon: Images },
  { to: "/presets", label: "预设", icon: SlidersHorizontal },
  { to: "/settings", label: "设置", icon: Settings }
];

export function Shell({ title, error, theme, onThemeToggle, children }: ShellProps) {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand" to="/chat">
          <span className="brand-mark">
            <Sparkles size={18} />
          </span>
          <span>LumenTale</span>
          <ChevronDown size={14} />
        </Link>

        <nav className="nav-list">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink key={item.to} to={item.to} className="nav-item">
                <Icon size={18} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <NavLink to="/me" className="nav-item sidebar-bottom-link">
            <UserRound size={18} />
            <span>我的</span>
          </NavLink>
          <div className="sidebar-status">
            <div className="status-dot" />
            <span>本地运行</span>
          </div>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">AI Club Workspace</p>
            <h1>{title}</h1>
          </div>
          <div className="topbar-actions">
            <button
              className="icon-button"
              title={theme === "dark" ? "切换浅色模式" : "切换暗夜模式"}
              onClick={onThemeToggle}
              aria-label={theme === "dark" ? "切换浅色模式" : "切换暗夜模式"}
            >
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <span className="local-badge">本地运行</span>
          </div>
        </header>

        {error && <div className="error-banner">{error}</div>}
        {children}
      </main>
    </div>
  );
}

export function Avatar({ name, color, imageUrl }: { name: string; color?: string; imageUrl?: string }) {
  return (
    <div className="avatar" style={{ background: imageUrl ? "transparent" : color ?? "#8fb8c9" }}>
      {imageUrl ? <img src={imageUrl} alt="" /> : name.slice(0, 1)}
    </div>
  );
}

export function PageCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`page-card ${className}`}>{children}</section>;
}

export function EmptyState({ icon: Icon = Boxes, title }: { icon?: typeof Boxes; title: string }) {
  return (
    <div className="empty-state">
      <Icon size={28} />
      <p>{title}</p>
    </div>
  );
}
