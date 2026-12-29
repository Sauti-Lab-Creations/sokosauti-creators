/**
 * The shortest password each flow accepts, one constant per flow. Each is exactly what the flow
 * required before the auth redesign (owner question Q15 decides whether they become one number):
 *
 * - Sign-up had no rule of its own: Supabase Auth refused anything under its minimum, 6 characters
 *   by default. Saying 6 up front refuses nothing Supabase would have accepted; a project set
 *   higher still answers `weak_password`, shown under the field.
 * - /reset-password has always asked for 8.
 */
export const SIGNUP_PASSWORD_MIN = 6;
export const RESET_PASSWORD_MIN = 8;
