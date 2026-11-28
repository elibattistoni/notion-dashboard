// DOM ids shared by the prototype layout (Server Component) and the modal (Client Component).
// Kept out of "use client" modules so the server layout gets the plain string.

/** The app frame behind the task modal; the modal makes it inert while open. */
export const APP_FRAME_ID = "prototype-frame"
