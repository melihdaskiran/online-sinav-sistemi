"use client";

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";

export default function GradeDistributionChart({ distribution }: {
  distribution: { label: string; count: number }[];
}) {
  const largestBucket = Math.max(1, ...distribution.map(({ count }) => count));

  return (
    <div className="grade-distribution-chart" role="img" aria-label="Puan aralıklarına göre öğrenci sayısı">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart
          data={distribution}
          layout="vertical"
          margin={{ top: 0, right: 32, bottom: 0, left: 0 }}
          accessibilityLayer={false}
        >
          <CartesianGrid horizontal={false} stroke="var(--line)" />
          <XAxis type="number" allowDecimals={false} domain={[0, largestBucket]} axisLine={false} tickLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <YAxis type="category" dataKey="label" width={58} axisLine={false} tickLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <Bar dataKey="count" fill="var(--primary)" radius={[0, 4, 4, 0]} maxBarSize={25} isAnimationActive={false}>
            <LabelList dataKey="count" position="right" fill="var(--ink)" fontSize={12} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
