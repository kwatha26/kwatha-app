import './components/vanilla-auth.js'
import { supabase } from './lib/supabase.js'

const app = document.querySelector('#app')
const logoUrl = new URL('./assets/kwatha-logo.png', import.meta.url).href

const state = {
  screen: 'splash',
  session: null,
  authReady: !supabase,
  passwordRecovery: false,
  access: { status: 'idle', role: null, error: '' },
}

let resolutionId = 0
let activeSession = null
let authEventRevision = 0
let authSubscription = null
let mountedScreen = ''
let mountedCleanup = null
let requestedScreen = ''
let dashboardLoadId = 0

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

function showSplash() {
  return `<main class="splash-screen">
    <div class="splash-content">
      <img src="${logoUrl}" alt="KWATHA" class="splash-logo" />
      <span class="splash-kicker">YOUR NEXT CHAPTER STARTS HERE</span>
      <h1>One platform.<br /><span>More possibility.</span></h1>
      <p>Learning, opportunities and digital services, all in one place.</p>
      <button class="splash-welcome" type="button" data-action="welcome">Welcome <span aria-hidden="true">→</span></button>
      <span class="splash-footnote">A smarter way to move forward.</span>
    </div>
    <div class="splash-orb splash-orb-one"></div>
    <div class="splash-orb splash-orb-two"></div>
  </main>`
}

function showLoading(message = '') {
  return `<main class="app-loading" aria-live="polite">
    <span class="loading-spinner" aria-label="${message ? 'Verifying your account' : 'Loading'}"></span>
    ${message ? `<p>${escapeHTML(message)}</p>` : ''}
  </main>`
}

function showAccessMessage() {
  return `<main class="app-access-screen">
    <section class="app-access-card" role="alert">
      <span class="app-access-brand">KWATHA</span>
      <h1>Account verification needed</h1>
      <p>${escapeHTML(state.access.error)}</p>
      <div class="app-access-actions">
        <button type="button" data-action="retry">Try again</button>
        <button class="app-access-secondary" type="button" data-action="sign-out">Sign out</button>
      </div>
    </section>
  </main>`
}

function releaseMountedScreen() {
  dashboardLoadId += 1
  if (typeof mountedCleanup === 'function') mountedCleanup()
  mountedCleanup = null
  mountedScreen = ''
  requestedScreen = ''
}

async function showDashboard() {
  const { session, access } = state
  const role = access.role
  if (!session || access.status !== 'ready' || !role) return

  const screenKey = `${role}:${session.user.id}`
  if (mountedScreen === screenKey || requestedScreen === screenKey) return

  releaseMountedScreen()
  requestedScreen = screenKey
  const loadId = dashboardLoadId
  app.innerHTML = '<div id="dashboard-screen" aria-live="polite"></div>'

  try {
    let module
    let mount
    if (role === 'admin') {
      module = await import('./screens/admin.js')
      mount = module.mountAdminDashboard
    } else if (role === 'manager') {
      module = await import('./screens/manager.js')
      mount = module.mountManagerDashboard
    } else {
      module = await import('./screens/student.js')
      mount = module.mountStudentDashboard
    }

    if (loadId !== dashboardLoadId || !document.querySelector('#dashboard-screen')) return
    requestedScreen = ''
    mountedScreen = screenKey
    const cleanup = await mount(document.querySelector('#dashboard-screen'), {
      session,
      onSignOut: signOut,
    })
    if (loadId !== dashboardLoadId) {
      if (typeof cleanup === 'function') cleanup()
      return
    }
    mountedCleanup = cleanup
  } catch (error) {
    if (loadId !== dashboardLoadId) return
    requestedScreen = ''
    state.access = {
      status: 'error',
      role: null,
      error: error?.message || 'The dashboard could not be loaded.',
    }
    render()
  }
}

function render() {
  if (!state.authReady) {
    releaseMountedScreen()
    app.innerHTML = showLoading()
    return
  }

  if (state.passwordRecovery) {
    releaseMountedScreen()
    app.innerHTML = '<kwatha-auth initial-mode="reset-password"></kwatha-auth>'
    return
  }

  if (state.session && ['loading', 'idle'].includes(state.access.status)) {
    releaseMountedScreen()
    app.innerHTML = showLoading('Verifying your KWATHA account…')
    return
  }

  if (state.session && state.access.status === 'error') {
    releaseMountedScreen()
    app.innerHTML = showAccessMessage()
    return
  }

  if (state.session && state.access.status === 'ready') {
    showDashboard()
    return
  }

  releaseMountedScreen()
  app.innerHTML = state.screen === 'auth'
    ? '<kwatha-auth initial-mode="sign-in"></kwatha-auth>'
    : showSplash()
}

async function resolveSessionRole(nextSession) {
  const requestId = ++resolutionId
  activeSession = nextSession
  state.session = nextSession
  state.authReady = true

  if (!nextSession) {
    state.access = { status: 'idle', role: null, error: '' }
    if (state.screen === 'dashboard') state.screen = 'auth'
    render()
    return
  }

  state.screen = 'dashboard'
  state.access = { status: 'loading', role: null, error: '' }
  render()

  if (!supabase) {
    state.access = { status: 'error', role: null, error: 'Authentication is not configured.' }
    render()
    return
  }

  try {
    const user = nextSession.user
    if (!user?.id) throw new Error('Your session is unavailable. Sign in again.')
    const { data: profile, error } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()
    if (error) throw error
    if (!profile) {
      throw new Error('Your account profile is missing. Contact an administrator to restore access.')
    }
    if (!['student', 'manager', 'admin'].includes(profile.role)) {
      throw new Error('Your account has an unsupported role. Contact an administrator.')
    }
    if (requestId === resolutionId && activeSession?.user?.id === user.id) {
      state.access = { status: 'ready', role: profile.role, error: '' }
    }
  } catch (error) {
    if (requestId === resolutionId) {
      state.access = {
        status: 'error',
        role: null,
        error: error?.message || 'KWATHA could not verify your account. Check your connection and retry.',
      }
    }
  }
  render()
}

async function signOut() {
  if (!supabase) return
  const { error } = await supabase.auth.signOut()
  if (error) {
    state.access = { status: 'error', role: null, error: `Sign out failed: ${error.message}` }
    render()
  }
}

app.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]')
  if (!button || !app.contains(button)) return

  if (button.dataset.action === 'welcome') {
    state.screen = 'auth'
    render()
  } else if (button.dataset.action === 'retry') {
    resolveSessionRole(activeSession)
  } else if (button.dataset.action === 'sign-out') {
    signOut()
  }
})

if (supabase) {
  const initialAuthRevision = authEventRevision
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
    authEventRevision += 1
    resolutionId += 1
    activeSession = nextSession
    state.session = nextSession
    state.authReady = true

    if (event === 'PASSWORD_RECOVERY') {
      state.passwordRecovery = true
      state.access = { status: 'idle', role: null, error: '' }
      state.screen = 'auth'
      render()
      return
    }
    if (state.passwordRecovery && ['USER_UPDATED', 'SIGNED_OUT'].includes(event)) {
      state.passwordRecovery = false
    }
    if (nextSession) {
      state.screen = 'dashboard'
      state.access = { status: 'loading', role: null, error: '' }
    } else {
      state.access = { status: 'idle', role: null, error: '' }
      if (state.screen === 'dashboard') state.screen = 'auth'
    }
    render()
    window.setTimeout(() => resolveSessionRole(nextSession), 0)
  })
  authSubscription = subscription

  supabase.auth.getSession().then(({ data, error }) => {
    if (authEventRevision !== initialAuthRevision) return
    if (error) {
      state.authReady = true
      state.access = {
        status: 'error',
        role: null,
        error: 'KWATHA could not restore your session. Please sign in again.',
      }
      render()
    } else if (state.passwordRecovery) {
      state.session = data.session
      state.authReady = true
      render()
    } else {
      resolveSessionRole(data.session)
    }
  }).catch(() => {
    state.authReady = true
    state.access = {
      status: 'error',
      role: null,
      error: 'KWATHA could not restore your session. Please sign in again.',
    }
    render()
  })
} else {
  state.authReady = true
  render()
}

window.addEventListener('pagehide', () => {
  releaseMountedScreen()
  authSubscription?.unsubscribe()
}, { once: true })
