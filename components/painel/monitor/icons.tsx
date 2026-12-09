"use client";

import {
  IconAlertTriangle, IconArrowsExchange, IconBox, IconCheck, IconChevronDown, IconChevronRight, IconCircleCheck, IconCloud,
  IconDatabase, IconDeviceDesktop, IconExclamationMark, IconHistory, IconHourglass, IconLoader2, IconPlayerPause, IconPlayerPlay, IconServer, IconStack2,
  IconWifiOff, IconWorld, IconX, type TablerIcon,
} from "@tabler/icons-react";
import type { IconName } from "@/lib/painel/rows";

const ICONS = {
  world: IconWorld, server: IconServer, box: IconBox, alert: IconAlertTriangle, stack: IconStack2, exchange: IconArrowsExchange,
  cloud: IconCloud, database: IconDatabase, desktop: IconDeviceDesktop, chevR: IconChevronRight, chevD: IconChevronDown,
  check: IconCheck, excl: IconExclamationMark, history: IconHistory, wifiOff: IconWifiOff, loader: IconLoader2,
  hourglass: IconHourglass, circleCheck: IconCircleCheck, close: IconX, pause: IconPlayerPause, play: IconPlayerPlay,
} satisfies Record<IconName, TablerIcon> & Record<string, TablerIcon>;

export type MonitorIconName = keyof typeof ICONS;

/** Ícone Tabler outline (traço 1.75), decorativo. O tamanho vem do CSS (svg.i). */
export function Icon({ name, className }: { name: MonitorIconName; className?: string }) {
  const Component = ICONS[name];
  return <Component className={className ? `i ${className}` : "i"} stroke={1.75} aria-hidden="true" focusable="false" />;
}
