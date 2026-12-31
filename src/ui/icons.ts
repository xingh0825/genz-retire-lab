/**
 * 统一线性矢量图标集（Phosphor 风格，1.5px 等宽描边，默认 aria-hidden="true"）。
 * 严格遵循 ui-ux-pro-max 规范：不使用 Emoji 充当结构图标。
 */
const BASE_ATTRS =
  'width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

export const ICONS = {
  shield: `<svg ${BASE_ATTRS}><path d="M12 3l7 3v5.5c0 4.6-3 8.8-7 10-4-1.2-7-5.4-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>`,
  chart: `<svg ${BASE_ATTRS}><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>`,
  sliders: `<svg ${BASE_ATTRS}><path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/></svg>`,
  book: `<svg ${BASE_ATTRS}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5V5.5z"/><path d="M8 7h8M8 11h6"/></svg>`,
  sun: `<svg ${BASE_ATTRS}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
  moon: `<svg ${BASE_ATTRS}><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>`,
  download: `<svg ${BASE_ATTRS}><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16"/></svg>`,
  upload: `<svg ${BASE_ATTRS}><path d="M12 15V3m0 0L8 7m4-4l4 4M4 19h16"/></svg>`,
  plus: `<svg ${BASE_ATTRS}><path d="M12 5v14M5 12h14"/></svg>`,
  trash: `<svg ${BASE_ATTRS}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`,
  alert: `<svg ${BASE_ATTRS}><path d="M12 3l9 16H3L12 3z"/><path d="M12 9v4M12 17h.01"/></svg>`,
  check: `<svg ${BASE_ATTRS}><circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>`,
  info: `<svg ${BASE_ATTRS}><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>`,
  close: `<svg ${BASE_ATTRS}><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  trendUp: `<svg ${BASE_ATTRS}><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>`,
  heart: `<svg ${BASE_ATTRS}><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>`,
  users: `<svg ${BASE_ATTRS}><circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14a5 5 0 0 1 5.5 5"/></svg>`,
  lock: `<svg ${BASE_ATTRS}><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`,
  mapPin: `<svg ${BASE_ATTRS}><path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z"/><circle cx="12" cy="11" r="2"/></svg>`,
  branch: `<svg ${BASE_ATTRS}><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7M8.5 6H12a4 4 0 0 1 4 4v-.5"/></svg>`,
} as const;
