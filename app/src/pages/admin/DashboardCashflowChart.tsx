import { useEffect, useRef } from 'react';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { useTheme } from '@/components/ui';
import { formatIdr } from '@/lib/format';

Chart.register(CategoryScale, LinearScale, BarController, BarElement, Tooltip, Legend);

export interface CashflowDayPoint {
  label: string;
  income: number;
  expense: number;
}

export default function DashboardCashflowChart({
  points,
  incomeLabel,
  expenseLabel,
}: {
  points: CashflowDayPoint[];
  incomeLabel: string;
  expenseLabel: string;
}) {
  const { theme } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const isDark = theme === 'Dark';
    const bloodwine = isDark ? '#A8122A' : '#780115';
    const sunflare = '#F7B638';
    const textSecondary = isDark ? '#AAAFB5' : '#4E606F';
    const gridColor = isDark ? '#26272C' : '#E3EAE8';

    chartRef.current = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: points.map((p) => p.label),
        datasets: [
          {
            label: incomeLabel,
            data: points.map((p) => p.income),
            backgroundColor: bloodwine,
            borderRadius: 6,
            maxBarThickness: 28,
          },
          {
            label: expenseLabel,
            data: points.map((p) => p.expense),
            backgroundColor: sunflare,
            borderRadius: 6,
            maxBarThickness: 28,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: {
              color: textSecondary,
              boxWidth: 12,
              boxHeight: 12,
              font: {
                family: "'Plus Jakarta Sans', system-ui, sans-serif",
                size: 12,
                weight: 600,
              },
            },
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const val = typeof ctx.parsed.y === 'number' ? ctx.parsed.y : 0;
                return `${ctx.dataset.label}: ${formatIdr(val)}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: textSecondary,
              maxRotation: 0,
              font: {
                family: "'Plus Jakarta Sans', system-ui, sans-serif",
                size: 11,
              },
            },
          },
          y: {
            beginAtZero: true,
            grid: { color: gridColor },
            ticks: {
              color: textSecondary,
              font: {
                family: "'Plus Jakarta Sans', system-ui, sans-serif",
                size: 11,
              },
              callback(value) {
                const num = Number(value) || 0;
                if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}jt`;
                if (num >= 1000) return `${Math.round(num / 1000)}rb`;
                return String(num);
              },
            },
          },
        },
      },
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [expenseLabel, incomeLabel, points, theme]);

  return (
    <div className="relative w-full min-w-0 h-[240px] sm:h-[280px]">
      <canvas ref={canvasRef} />
    </div>
  );
}
