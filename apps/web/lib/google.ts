/** The address Google sends people back to. APP_URL is used where it is set, as it must match the one registered with Google. */
export const googleReturn = (request: Request): string => `${(process.env.APP_URL ?? new URL(request.url).origin).replace(/\/$/, '')}/auth/google/callback`
