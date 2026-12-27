import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, Search, X } from "lucide-react";
import { cn } from "../../lib/utils";
import type { ToastMessage } from "../../types";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg" | "icon";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", children, ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
      primary:
        "bg-[#E76814] text-white hover:bg-[#D25A0D] shadow-sm shadow-[#E76814]/25 active:scale-[0.98]",
      secondary:
        "bg-[#F3EFE4] text-[#231410] hover:bg-[#D8D4BC]/80 active:scale-[0.98]",
      outline:
        "border border-[#D8D4BC] bg-white text-[#231410] hover:border-[#E76814] hover:text-[#E76814]",
      ghost: "bg-transparent text-[#714236] hover:bg-[#F3EFE4] hover:text-[#231410]",
      danger:
        "bg-[#B8210F] text-white hover:bg-[#891A10] shadow-sm shadow-[#B8210F]/20 active:scale-[0.98]",
    };

    const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
      sm: "h-8 px-3 text-xs rounded-lg gap-1.5",
      md: "h-10 px-4 text-sm rounded-xl gap-2",
      lg: "h-12 px-6 text-base rounded-xl gap-2.5",
      icon: "h-10 w-10 rounded-xl p-0",
    };

    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center font-semibold transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E76814]/50 focus-visible:ring-offset-2",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: React.ReactNode;
  tone?: "orange" | "tomato" | "cream" | "success" | "warning" | "danger" | "neutral";
  className?: string;
}) {
  const tones = {
    orange: "bg-[#E76814]/12 text-[#B84A06] border-[#E76814]/25",
    tomato: "bg-[#891A10]/10 text-[#891A10] border-[#891A10]/20",
    cream: "bg-[#F3EFE4] text-[#714236] border-[#D8D4BC]",
    success: "bg-emerald-50 text-emerald-700 border-emerald-200",
    warning: "bg-amber-50 text-amber-800 border-amber-200",
    danger: "bg-red-50 text-[#B8210F] border-red-200",
    neutral: "bg-stone-100 text-stone-700 border-stone-200",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide whitespace-nowrap",
        tones[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-[#E5DEC9] bg-white shadow-[var(--shadow-card)]",
        className
      )}
    >
      {children}
    </div>
  );
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-10 w-full rounded-xl border border-[#E5DEC9] bg-white px-3.5 text-sm text-[#231410] placeholder:text-[#9A857C] transition-colors focus:border-[#E76814] focus:outline-none focus:ring-2 focus:ring-[#E76814]/20",
      className
    )}
    {...props}
  />
));
Input.displayName = "Input";

export function SearchInput({
  value,
  onChange,
  placeholder = "Search...",
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#714236]/70" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="pl-10 pr-8"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#714236] hover:bg-[#F3EFE4]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  delta,
  icon,
  accent = "orange",
}: {
  label: string;
  value: string | number;
  delta?: string;
  icon: React.ReactNode;
  accent?: "orange" | "tomato" | "brown" | "emerald";
}) {
  const [displayNum, setDisplayNum] = useState<number | null>(
    typeof value === "number" ? 0 : null
  );

  useEffect(() => {
    if (typeof value !== "number") {
      setDisplayNum(null);
      return;
    }
    const target = value;
    const duration = 550;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplayNum(Math.round(target * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  const accentBg = {
    orange: "bg-[#E76814]/12 text-[#E76814]",
    tomato: "bg-[#891A10]/12 text-[#891A10]",
    brown: "bg-[#714236]/12 text-[#714236]",
    emerald: "bg-emerald-50 text-emerald-700",
  };

  return (
    <Card className="p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#6C5249]">
            {label}
          </p>
          <p className="mt-2 font-display text-2xl font-extrabold text-[#231410]">
            {displayNum !== null ? displayNum.toLocaleString("en-IN") : value}
          </p>
          {delta && (
            <p className="mt-1 text-xs font-medium text-emerald-700">{delta}</p>
          )}
        </div>
        <div className={cn("flex h-10 w-10 items-center justify-center rounded-xl", accentBg[accent])}>
          {icon}
        </div>
      </div>
    </Card>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-xl bg-gradient-to-r from-[#F3EFE4] via-[#E9E4D3] to-[#F3EFE4]",
        className
      )}
    />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#D8D4BC] bg-[#FBF8F3] px-6 py-14 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F3EFE4] text-[#714236]">
        {icon}
      </div>
      <h3 className="font-display text-lg font-bold text-[#231410]">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-[#6C5249]">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-[#231410]/45 backdrop-blur-[2px]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
            className={cn(
              "relative z-10 w-full rounded-2xl border border-[#E5DEC9] bg-white shadow-[var(--shadow-floating)] overflow-hidden max-h-[90vh] flex flex-col",
              maxWidth
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#E5DEC9] px-6 py-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#231410]">{title}</h2>
                {subtitle && <p className="mt-0.5 text-xs text-[#6C5249]">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[#714236] hover:bg-[#F3EFE4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto p-6">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  const icons = {
    success: <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />,
    info: <Info className="h-4 w-4 text-[#E76814] shrink-0" />,
    warning: <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />,
    error: <AlertCircle className="h-4 w-4 text-[#B8210F] shrink-0" />,
  };
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[320px] max-w-[calc(100vw-2rem)]">
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, x: 24, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24, scale: 0.95 }}
            className="flex items-start gap-2.5 rounded-xl border border-[#E5DEC9] bg-white px-4 py-3 shadow-[var(--shadow-floating)]"
          >
            {icons[toast.tone]}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#231410]">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-xs text-[#6C5249] truncate">{toast.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="text-[#714236]/60 hover:text-[#231410]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
