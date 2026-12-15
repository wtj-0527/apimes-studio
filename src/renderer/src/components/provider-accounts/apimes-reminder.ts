import { useSyncExternalStore } from 'react'
const key = 'apimes.loginReminderUntil'
const changed = 'apimes-login-reminder-changed'
let fallback = 0
export function snoozeLoginReminder(): void {
  fallback = Date.now() + 30 * 24 * 60 * 60 * 1000
  try {
    localStorage.setItem(key, String(fallback))
  } catch {
    /* Keep the dismissal in memory. */
  }
  window.dispatchEvent(new Event(changed))
}
export function loginReminderHidden(): boolean {
  try {
    return Number(localStorage.getItem(key) ?? fallback) > Date.now()
  } catch {
    return fallback > Date.now()
  }
}
function subscribe(update: () => void): () => void {
  window.addEventListener(changed, update)
  window.addEventListener('storage', update)
  return () => {
    window.removeEventListener(changed, update)
    window.removeEventListener('storage', update)
  }
}
export function useLoginReminderHidden(): boolean {
  return useSyncExternalStore(subscribe, loginReminderHidden)
}
