// DOM ids shared by the app shell and the task modal.
// Kept out of "use client" modules so Server Components can import the plain string too.

/** The app frame behind the task modal; the modal makes it inert while open. */
export const APP_FRAME_ID = "app-frame"

/** The sidebar; its resize handle points at it (aria-controls). */
export const SIDEBAR_ID = "sidebar"
