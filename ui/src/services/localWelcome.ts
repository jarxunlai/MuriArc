export const LOCAL_WELCOME_SESSION_KEY = 'muriarc.local-space.entered.v1'

// Local entry confirms an operator, not an authentication boundary.
let enteredInThisView = false

export function hasEnteredLocalSpace(): boolean {
  if (enteredInThisView) return true
  try {
    return sessionStorage.getItem(LOCAL_WELCOME_SESSION_KEY) === 'true'
  } catch {
    return false
  }
}

export function markLocalSpaceEntered(): void {
  enteredInThisView = true
  try {
    sessionStorage.setItem(LOCAL_WELCOME_SESSION_KEY, 'true')
  } catch {
    // Hardened WebViews may disable sessionStorage. Navigation still works,
    // but a refresh can show the non-security welcome page again.
  }
}
