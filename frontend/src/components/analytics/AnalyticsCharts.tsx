import React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, CheckCircle2, CreditCard, Radio, ShoppingBag } from "lucide-react";
import {
  DELAY_REASON_SERIES,
  HOURLY_ORDERS_SERIES,
  REVENUE_SERIES,
} from "../../data/mockData";
import { formatRelativeMinutes } from "../../lib/utils";
import type { ActivityEvent, Order } from "../../types";
import { Card } from "../ui";

export function RevenueChart() {
  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h3 className="font-display text-base font-bold text-[#231410]">Weekly Revenue</h3>
          <p className="text-xs text-[#6C5249]">Gross order value (₹) across 7 days</p>
        </div>
        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
          +18.4% vs last wk
        </span>
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={REVENUE_SERIES} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
            <defs>
              <linearGradient id="tlOrangeArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#E76814" stopOpacity={0.32} />
                <stop offset="95%" stopColor="#E76814" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5DEC9" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 12, fill: "#6C5249" }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: "#6C5249" }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v / 1000}k`} />
            <Tooltip
              contentStyle={{ borderRadius: 12, borderColor: "#E5DEC9", fontSize: 12 }}
              formatter={(value: number) => [`₹${value.toLocaleString("en-IN")}`, "Revenue"]}
            />
            <Area type="monotone" dataKey="revenue" stroke="#E76814" strokeWidth={2.5} fill="url(#tlOrangeArea)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

export function OrderVolumeChart() {
  return (
    <Card className="p-5">
      <div className="mb-4">
        <h3 className="font-display text-base font-bold text-[#231410]">Hourly Order Volume</h3>
        <p className="text-xs text-[#6C5249]">Peak dinner surge between 7 PM – 9 PM</p>
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={HOURLY_ORDERS_SERIES} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5DEC9" vertical={false} />
            <XAxis dataKey="hour" tick={{ fontSize: 11, fill: "#6C5249" }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: "#6C5249" }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E5DEC9", fontSize: 12 }} />
            <Bar dataKey="orders" fill="#E76814" radius={[8, 8, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

export function StatusDistributionChart({ orders }: { orders: Order[] }) {
  const counts: Record<string, number> = {
    Confirmed: orders.filter((o) => o.status === "CONFIRMED" || o.status === "PLACED").length,
    Preparing: orders.filter((o) => o.status === "PREPARING").length,
    Ready: orders.filter((o) => o.status === "READY_FOR_PICKUP").length,
    "In Transit": orders.filter((o) => o.status === "OUT_FOR_DELIVERY").length,
    Delivered: orders.filter((o) => o.status === "DELIVERED").length,
  };
  const data = Object.entries(counts)
    .map(([name, value]) => ({ name, value }))
    .filter((d) => d.value > 0);
  const colors = ["#DC8236", "#E76814", "#891A10", "#714236", "#10B981"];

  return (
    <Card className="p-5">
      <div className="mb-3">
        <h3 className="font-display text-base font-bold text-[#231410]">Status Distribution</h3>
        <p className="text-xs text-[#6C5249]">Live snapshot of active & completed orders</p>
      </div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={3}>
              {data.map((_, i) => (
                <Cell key={i} fill={colors[i % colors.length]} />
              ))}
            </Pie>
            <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E5DEC9", fontSize: 12 }} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap justify-center gap-3 text-[11px] font-semibold text-[#6C5249]">
        {data.map((d, i) => (
          <span key={d.name} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: colors[i % colors.length] }} />
            {d.name} ({d.value})
          </span>
        ))}
      </div>
    </Card>
  );
}

export function DelayBreakdownChart() {
  return (
    <Card className="p-5">
      <div className="mb-4">
        <h3 className="font-display text-base font-bold text-[#231410]">Delay Reason Breakdown</h3>
        <p className="text-xs text-[#6C5249]">Ops AI classification anchored to SLA rules</p>
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={DELAY_REASON_SERIES} layout="vertical" margin={{ left: 20, right: 16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E5DEC9" horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 11, fill: "#6C5249" }} axisLine={false} tickLine={false} />
            <YAxis dataKey="reason" type="category" width={115} tick={{ fontSize: 11, fill: "#231410" }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E5DEC9", fontSize: 12 }} />
            <Bar dataKey="count" radius={[0, 8, 8, 0]}>
              {DELAY_REASON_SERIES.map((d, i) => (
                <Cell key={i} fill={d.color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

export function ActivityFeed({ events }: { events: ActivityEvent[] }) {
  const meta: Record<ActivityEvent["type"], { icon: React.ReactNode; bg: string }> = {
    ORDER: { icon: <ShoppingBag className="h-3.5 w-3.5" />, bg: "bg-[#E76814]/15 text-[#E76814]" },
    DISPATCH: { icon: <Radio className="h-3.5 w-3.5" />, bg: "bg-[#891A10]/12 text-[#891A10]" },
    PAYMENT: { icon: <CreditCard className="h-3.5 w-3.5" />, bg: "bg-emerald-50 text-emerald-700" },
    DELIVERY: { icon: <CheckCircle2 className="h-3.5 w-3.5" />, bg: "bg-emerald-50 text-emerald-700" },
    ALERT: { icon: <AlertTriangle className="h-3.5 w-3.5" />, bg: "bg-amber-50 text-amber-700" },
  };

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="font-display text-base font-bold text-[#231410]">Live Activity</h3>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" /> Realtime
        </span>
      </div>
      <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
        {events.map((ev) => (
          <div key={ev.id} className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${meta[ev.type].bg}`}>
              {meta[ev.type].icon}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium leading-relaxed text-[#231410]">{ev.message}</p>
              <p className="text-[10px] font-semibold text-[#6C5249]">
                {formatRelativeMinutes(ev.timestamp)}
              </p>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
