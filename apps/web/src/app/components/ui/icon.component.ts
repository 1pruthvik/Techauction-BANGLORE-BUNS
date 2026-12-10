import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

const ICONS: Record<string, string[]> = {
  cursor: ['M4 3l7 17 2.3-6.7L20 11z'],
  square: ['M4 4h16v16H4z'],
  wall: ['M3 5h18v14H3z', 'M3 10h18', 'M9 5v5', 'M15 10v9'],
  door: ['M6 21V4h12v17', 'M14 12h.01', 'M3 21h18'],
  window: ['M4 4h16v14H4z', 'M12 4v14', 'M4 11h16'],
  wifi: ['M2.5 8.6a15 15 0 0 1 19 0', 'M5.6 12.2a10 10 0 0 1 12.8 0', 'M8.7 15.7a5 5 0 0 1 6.6 0', 'M12 19h.01'],
  pin: ['M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z', 'M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'],
  layers: ['M12 3l9 5-9 5-9-5 9-5z', 'M3 13l9 5 9-5', 'M3 17l9 5 9-5'],
  stack: ['M12 3l9 4-9 4-9-4z', 'M3 12l9 4 9-4', 'M3 17l9 4 9-4'],
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2', 'M12 20v2', 'M4.9 4.9l1.4 1.4', 'M17.7 17.7l1.4 1.4', 'M2 12h2', 'M20 12h2', 'M4.9 19.1l1.4-1.4', 'M17.7 6.3l1.4-1.4'],
  moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4 7 7 0 1 0 20 14.5z'],
  share: ['M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7', 'M12 15V3', 'M8 7l4-4 4 4'],
  undo: ['M9 7H5V3', 'M5 7a8 8 0 1 1 2 10'],
  redo: ['M15 7h4V3', 'M19 7a8 8 0 1 0-2 10'],
  download: ['M12 3v12', 'M7 10l5 5 5-5', 'M5 21h14'],
  upload: ['M12 21V9', 'M7 14l5-5 5 5', 'M5 3h14'],
  cloud: ['M7 18a4 4 0 0 1 .4-8 5.5 5.5 0 0 1 10.4 1.6A3.5 3.5 0 0 1 17.5 18z'],
  check: ['M5 13l4 4L19 7'],
  sparkles: ['M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z', 'M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z'],
  help: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M9.2 9a3 3 0 1 1 4.6 2.6c-.9.6-1.3 1-1.3 2', 'M12 18h.01'],
  chevronRight: ['M9 6l6 6-6 6'],
  chevronDown: ['M6 9l6 6 6-6'],
  chevronUp: ['M6 15l6-6 6 6'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  target: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 12h.01'],
  chart: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  activity: ['M3 12h4l3-8 4 16 3-8h4'],
  server: ['M3 5h18v6H3z', 'M3 13h18v6H3z', 'M7 8h.01', 'M7 16h.01'],
  database: ['M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
  zap: ['M13 2L4 14h7l-1 8 9-12h-7z'],
  lock: ['M6 11h12v10H6z', 'M9 11V7a3 3 0 0 1 6 0v4'],
  unlock: ['M6 11h12v10H6z', 'M9 11V7a3 3 0 0 1 5.6-1.4'],
  refresh: ['M20 11a8 8 0 0 0-14-4L4 9', 'M4 4v5h5', 'M4 13a8 8 0 0 0 14 4l2-2', 'M20 20v-5h-5'],
  copy: ['M9 9h11v11H9z', 'M4 15V4h11'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
  maximize: ['M4 9V4h5', 'M20 15v5h-5', 'M20 9V4h-5', 'M4 15v5h5'],
  rotate: ['M20 8a8 8 0 1 0 1 6', 'M20 3v5h-5'],
  box: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
  grid: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'],
  eye: ['M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  eyeOff: ['M3 3l18 18', 'M10.6 6.2A9.7 9.7 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.8', 'M6.3 6.4A17 17 0 0 0 2 12s4 6 10 6a9.7 9.7 0 0 0 4.2-.9'],
  play: ['M7 4l13 8-13 8z'],
  settings: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z'],
  folder: ['M3 6h6l2 2h10v11H3z'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M19 14v6H4V4h6'],
  clipboard: ['M9 4h6v3H9z', 'M7 5H5v16h14V5h-2', 'M9 12h6', 'M9 16h4'],
  alert: ['M12 3l9 17H3z', 'M12 9v5', 'M12 17h.01'],
  ruler: ['M3 8l5-5 13 13-5 5z', 'M8 8l2 2', 'M11 5l2 2', 'M5 11l2 2', 'M14 11l2 2'],
  router: ['M3 14h18v6H3z', 'M6 17h.01', 'M9 17h.01', 'M12 7v7', 'M8 5l4 3 4-3'],
  building: ['M4 21V5h10v16', 'M14 9h6v12', 'M7 8h.01', 'M7 12h.01', 'M7 16h.01', 'M17 13h.01', 'M17 17h.01'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  compass: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M15.5 8.5l-2 5-5 2 2-5z'],
  move: ['M12 3v18', 'M3 12h18', 'M9 6l3-3 3 3', 'M9 18l3 3 3-3', 'M6 9l-3 3 3 3', 'M18 9l3 3-3 3'],
  level: ['M3 18h18', 'M6 14h12', 'M9 10h6', 'M12 4v6'],
};

@Component({
  selector: 'sf-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      @for (d of paths; track $index) {
        <path [attr.d]="d" />
      }
    </svg>
  `,
  styles: [':host{display:inline-flex;align-items:center;justify-content:center} svg{width:1em;height:1em;display:block}'],
})
export class IconComponent {
  @Input({ required: true }) set name(value: string) {
    this.paths = ICONS[value] ?? ICONS['square'];
  }
  paths: string[] = ICONS['square'];
}
