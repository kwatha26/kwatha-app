import { createClient } from '@supabase/supabase-js'

const supabaseUrl = window.KWATHA_CONFIG?.supabaseUrl?.trim()
const supabaseAnonKey = window.KWATHA_CONFIG?.supabaseAnonKey?.trim()

const isValidSupabaseUrl = (() => {
  if (!supabaseUrl) return false

  try {
    const url = new URL(supabaseUrl)
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      Boolean(url.hostname)
    )
  } catch {
    return false
  }
})()

export const isSupabaseConfigured = isValidSupabaseUrl && Boolean(supabaseAnonKey)

const supabaseConfigIssues = []
if (!supabaseUrl) supabaseConfigIssues.push('supabaseUrl is missing')
else if (!isValidSupabaseUrl) {
  supabaseConfigIssues.push('supabaseUrl must be a valid HTTP or HTTPS URL')
}
if (!supabaseAnonKey) {
  supabaseConfigIssues.push('supabaseAnonKey is missing')
}

export const supabaseConfigError = isSupabaseConfigured
  ? ''
  : `Supabase authentication is not configured: ${supabaseConfigIssues.join('; ')}. Set supabaseUrl and supabaseAnonKey in supabase-config.js.`

let rememberSession = true

export function setRememberSession(remember) {
  rememberSession = remember
}

const authStorage = {
  async getItem(key) {
    return (
      window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key)
    )
  },
  async setItem(key, value) {
    const storage = rememberSession
      ? window.localStorage
      : window.sessionStorage
    const otherStorage = rememberSession
      ? window.sessionStorage
      : window.localStorage

    otherStorage.removeItem(key)
    storage.setItem(key, value)
  },
  async removeItem(key) {
    window.localStorage.removeItem(key)
    window.sessionStorage.removeItem(key)
  },
}

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storage: authStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    })
  : null
