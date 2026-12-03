import { useId } from 'react';
import { cn } from '@/lib/utils';

export interface RhythmChartProps {
  /** What it counts, which names the chart and its table: "Days done by day of week". */
  label: string;
  /** One count for each column, in order. */
  counts: readonly number[];
  /** Each column's name for a screen reader and the table: "Monday", "7 AM to 8 AM". */
  names: readonly string[];
  /** The text under the columns, where one is shown: every weekday, every sixth hour. */
  ticks: readonly (string | null)[];
  /** A tick stands under its column's middle, or at its start, as an hour starts. */
  tickAlign?: 'middle' | 'start';
  /** Shows each count above its column, where there is room to. */
  countLabels?: boolean;
  /** The column heading of the table: "Day", "Hour". */
  nameHeading: string;
  className?: string;
}

const PLOT_PX = 112;
/** Room for a count above the tallest column. */
const HEADROOM_PX = 18;
const TICKS_PX = 22;
/** Corner of a column's top, as the data's end; its foot stands square on the baseline. */
const RADIUS_PX = 4;
/** A count of none still marks its column, faintly, so the baseline reads as columns. */
const STUB_PX = 2;

/**
 * A column chart drawn by hand: one series in the brand's cobalt on a recessive baseline. Sizes
 * across follow the width in percentages, and heights stay in pixels, so corners and text never
 * stretch. It reads as text too: the SVG is named with its total, and a table, visually hidden,
 * gives every count.
 */
export function RhythmChart({
  label,
  counts,
  names,
  ticks,
  tickAlign = 'middle',
  countLabels = false,
  nameHeading,
  className,
}: RhythmChartProps) {
  const id = useId();
  const most = Math.max(1, ...counts);
  const slot = 100 / counts.length;
  const top = countLabels ? HEADROOM_PX : 4;
  const height = top + PLOT_PX + TICKS_PX;
  const baseline = top + PLOT_PX;
  const total = counts.reduce((sum, count) => sum + count, 0);

  return (
    <figure className={cn('flex flex-col', className)}>
      <svg
        role="img"
        aria-labelledby={`${id}-name`}
        width="100%"
        height={height}
        className="overflow-visible"
        data-chart={label}
      >
        <title id={`${id}-name`}>{`${label}: ${total} in all`}</title>
        <line
          x1="0"
          x2="100%"
          y1={baseline + 0.5}
          y2={baseline + 0.5}
          className="stroke-chart-baseline"
          strokeWidth={1}
        />
        {counts.map((count, index) => {
          const tall = count === 0 ? STUB_PX : Math.max(STUB_PX, (count / most) * PLOT_PX);
          const y = baseline - tall;
          const x = `${index * slot + slot * 0.18}%`;
          const width = `${slot * 0.64}%`;
          const name = names[index] ?? '';
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: columns are fixed positions.
            <g key={index} data-column={name} data-count={count}>
              <title>{`${name}: ${count}`}</title>
              {count === 0 ? (
                <rect x={x} y={y} width={width} height={STUB_PX} className="fill-chart-empty" />
              ) : (
                <>
                  <rect
                    x={x}
                    y={y}
                    width={width}
                    height={tall}
                    rx={Math.min(RADIUS_PX, tall / 2)}
                    className="fill-chart-mark"
                  />
                  {/* Squares off the foot, so only the data's end is rounded. */}
                  <rect
                    x={x}
                    y={baseline - Math.min(RADIUS_PX, tall / 2)}
                    width={width}
                    height={Math.min(RADIUS_PX, tall / 2)}
                    className="fill-chart-mark"
                  />
                </>
              )}
              {countLabels && count > 0 && (
                <text
                  x={`${(index + 0.5) * slot}%`}
                  y={y - 5}
                  textAnchor="middle"
                  className="fill-muted-foreground font-medium text-[0.6875rem] tabular-nums"
                  aria-hidden
                >
                  {count}
                </text>
              )}
            </g>
          );
        })}
        {ticks.map((tick, index) =>
          tick === null ? null : (
            <text
              // biome-ignore lint/suspicious/noArrayIndexKey: ticks are fixed positions.
              key={index}
              x={`${(index + (tickAlign === 'middle' ? 0.5 : 0)) * slot}%`}
              y={baseline + 16}
              textAnchor={tickAlign === 'middle' ? 'middle' : 'start'}
              className="fill-muted-foreground text-[0.6875rem]"
              aria-hidden
            >
              {tick}
            </text>
          ),
        )}
      </svg>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">{nameHeading}</th>
            <th scope="col">Count</th>
          </tr>
        </thead>
        <tbody>
          {counts.map((count, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are fixed positions.
            <tr key={index}>
              <th scope="row">{names[index]}</th>
              <td>{count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
