import { MessageSquarePlus, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export default function EmptyBanner({
  icon: Icon,
  title,
  text,
  ctaLabel,
  ctaTo = "/me?tab=requests&kind=CHANNEL",
  ctaIcon: CtaIcon = MessageSquarePlus,
  className,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  ctaLabel?: string;
  ctaTo?: string;
  ctaIcon?: LucideIcon;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <div className={className ? `banner banner-empty ${className}` : "banner banner-empty"}>
      <div className="hero-logo">
        <Icon size={42} style={{ color: "var(--accent)" }} />
        <span>{title}</span>
      </div>
      <p>{text}</p>
      {(ctaLabel || actions) && (
        <div className="banner-actions">
          {actions}
          {ctaLabel && (
            <Link to={ctaTo} style={{ textDecoration: "none" }}>
              <button className={actions ? "ghost" : "primary"} type="button">
                <CtaIcon size={16} />
                <span>{ctaLabel}</span>
              </button>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
