// The look of every calendar window (the date field of the admin forms, the «go to date» window of the schedule), in one
// place so they cannot drift apart. The windows open outside their page, so the positioner carries the dark theme itself.

export const CALENDAR_POSITIONER_CLASS = "admin-theme z-50";
export const CALENDAR_POPUP_CLASS = "w-[320px] max-w-[calc(100vw-32px)] rounded-2xl border border-line-strong bg-surface p-4 text-fg shadow-xl outline-none";
export const CALENDAR_NAV_CLASS = "flex size-control-md shrink-0 items-center justify-center rounded-lg text-fg hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-30";
export const CALENDAR_SELECT_CLASS = "h-control-md min-w-0 rounded-lg bg-surface-raised px-2 text-sm focus-visible:outline-2 focus-visible:outline-brand";
