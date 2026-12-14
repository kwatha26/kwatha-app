const kwathaLogo = new URL('../assets/kwatha-logo.png', import.meta.url).href
import { disciplines } from '../data/disciplines.js'
import { programmes } from '../data/studyModules.js'
import {
  isSupabaseConfigured,
  setRememberSession,
  supabase,
  supabaseConfigError,
} from '../lib/supabase.js'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const phonePattern = /^\d{7,15}$/
const countries = [
  { code: '+1', name: 'US / Canada' },
  { code: '+44', name: 'United Kingdom' },
  { code: '+61', name: 'Australia' },
  { code: '+91', name: 'India' },
  { code: '+27', name: 'South Africa' },
  { code: '+254', name: 'Kenya' },
  { code: '+256', name: 'Uganda' },
  { code: '+233', name: 'Ghana' },
  { code: '+234', name: 'Nigeria' },
  { code: '+971', name: 'United Arab Emirates' },
]

const initialForm = {
  fullName: '',
  discipline: '',
  academicYear: '',
  programmeType: '',
  email: '',
  phone: '',
  password: '',
  confirmPassword: '',
  newPassword: '',
  confirmNewPassword: '',
}

const googleMark = `
  <svg class="google-mark" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z"/>
    <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.6-5.1c-1.8 1.2-4.1 2-6.9 2-5.3 0-9.8-3.6-11.4-8.5H5.8v5.3A20 20 0 0 0 24 44Z"/>
    <path fill="#FBBC05" d="M12.6 27.6a12 12 0 0 1 0-7.2v-5.3H5.8a20 20 0 0 0 0 17.8l6.8-5.3Z"/>
    <path fill="#EA4335" d="M24 11.9c3 0 5.7 1 7.8 3.1l5.9-5.9C34.1 5.8 29.5 4 24 4A20 20 0 0 0 5.8 15.1l6.8 5.3c1.6-4.9 6.1-8.5 11.4-8.5Z"/>
  </svg>`

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

function pageTitle(mode) {
  if (mode === 'sign-up') return 'Create your account'
  if (mode === 'forgot-password') return 'Forgot your password?'
  if (mode === 'reset-password') return 'Choose a new password'
  if (mode === 'authenticated') return 'You’re signed in'
  return 'Welcome back'
}

function pageDescription(mode) {
  if (mode === 'sign-up') return 'Join KWATHA in just a few simple steps.'
  if (mode === 'forgot-password') return 'Enter your email and we’ll send you a password reset link.'
  if (mode === 'reset-password') return 'Choose a strong new password for your account.'
  if (mode === 'authenticated') return 'You’re all set. Your KWATHA account is ready.'
  return 'Sign in to pick up where you left off.'
}

function getErrorMessage(error) {
  if (error instanceof Error && error.message.trim()) return error.message
  return 'Something went wrong. Please try again.'
}

class KwathaAuth extends HTMLElement {
  static get observedAttributes() {
    return ['initial-mode']
  }

  constructor() {
    super()
    this.mode = 'sign-in'
    this.form = { ...initialForm }
    this.countryCode = '+1'
    this.remember = true
    this.termsAccepted = false
    this.fieldErrors = {}
    this.feedback = null
    this.loading = false
    this.session = null
    this.visiblePasswords = new Set()
    this.onInput = this.onInput.bind(this)
    this.onChange = this.onChange.bind(this)
    this.onClick = this.onClick.bind(this)
    this.onSubmit = this.onSubmit.bind(this)
  }

  connectedCallback() {
    this.mode = this.getAttribute('initial-mode') || 'sign-in'
    this.addEventListener('input', this.onInput)
    this.addEventListener('change', this.onChange)
    this.addEventListener('click', this.onClick)
    this.addEventListener('submit', this.onSubmit)
    this.render()

    if (supabase) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
        this.session = nextSession
        if (event === 'PASSWORD_RECOVERY') {
          this.feedback = null
          this.mode = 'reset-password'
        } else if (nextSession) {
          this.mode = 'authenticated'
        } else if (event === 'SIGNED_OUT') {
          this.mode = 'sign-in'
        }
        this.render()
      })
      this.authSubscription = subscription
    }
  }

  disconnectedCallback() {
    this.removeEventListener('input', this.onInput)
    this.removeEventListener('change', this.onChange)
    this.removeEventListener('click', this.onClick)
    this.removeEventListener('submit', this.onSubmit)
    this.authSubscription?.unsubscribe()
  }

  onInput(event) {
    const field = event.target.dataset.field
    if (!field || event.target.type === 'checkbox') return
    this.updateForm(field, event.target.value)
  }

  onChange(event) {
    const { field } = event.target.dataset
    if (field && event.target.type === 'checkbox') {
      if (field === 'remember') this.remember = event.target.checked
      if (field === 'terms') {
        this.termsAccepted = event.target.checked
        this.fieldErrors.terms = ''
        this.feedback = null
      }
      this.render(true)
      return
    }

    if (field && event.target.tagName === 'SELECT') {
      if (field === 'countryCode') {
        this.countryCode = event.target.value
        this.render(true, event.target.id)
        return
      }

      this.form[field] = event.target.value
      this.fieldErrors[field] = ''
      if (field === 'password') this.fieldErrors.confirmPassword = ''
      if (field === 'newPassword') this.fieldErrors.confirmNewPassword = ''
      if (field === 'discipline') {
        this.form.programmeType = ''
        this.fieldErrors.programmeType = ''
      }
      this.feedback = null
      this.render(true, event.target.id)
    }
  }

  onClick(event) {
    const button = event.target.closest('button[data-action]')
    if (!button || !this.contains(button)) return

    const { action, mode, field } = button.dataset
    if (action === 'mode') this.changeMode(mode)
    if (action === 'google') this.handleGoogleSignIn()
    if (action === 'sign-out') this.handleSignOut()
    if (action === 'toggle-password') {
      if (this.visiblePasswords.has(field)) this.visiblePasswords.delete(field)
      else this.visiblePasswords.add(field)
      this.render(true, button.id)
    }
  }

  onSubmit(event) {
    const form = event.target.closest('form[data-mode]')
    if (!form) return
    event.preventDefault()

    if (form.dataset.mode === 'sign-in') this.handleSignIn()
    if (form.dataset.mode === 'sign-up') this.handleSignUp()
    if (form.dataset.mode === 'forgot-password') this.handleForgotPassword()
    if (form.dataset.mode === 'reset-password') this.handleResetPassword()
  }

  updateForm(field, value) {
    this.form[field] = value
    this.fieldErrors[field] = ''
    if (field === 'password') this.fieldErrors.confirmPassword = ''
    if (field === 'newPassword') this.fieldErrors.confirmNewPassword = ''
    this.feedback = null
    const fields = [field]
    if (field === 'password') fields.push('confirmPassword')
    if (field === 'newPassword') fields.push('confirmNewPassword')
    for (const name of fields) {
      const input = [...this.querySelectorAll('[data-field]')].find((item) => item.dataset.field === name)
      const wrapper = input?.closest('.form-field, .checkbox-field')
      wrapper?.classList.remove('has-error')
      wrapper?.querySelector('.field-error')?.remove()
      input?.setAttribute('aria-invalid', 'false')
      input?.removeAttribute('aria-describedby')
    }
    this.querySelector('.feedback')?.remove()
  }

  changeMode(nextMode) {
    this.mode = nextMode
    this.feedback = null
    this.fieldErrors = {}
    this.visiblePasswords.clear()
    this.form = {
      ...this.form,
      password: '',
      confirmPassword: '',
      newPassword: '',
      confirmNewPassword: '',
    }
    this.render()
  }

  validate(targetMode) {
    const errors = {}
    const email = this.form.email.trim()

    if (['sign-in', 'sign-up', 'forgot-password'].includes(targetMode)) {
      if (!email) errors.email = 'Enter your email address.'
      else if (!emailPattern.test(email)) errors.email = 'Enter a valid email address.'
    }
    if (targetMode === 'sign-in' && !this.form.password) {
      errors.password = 'Enter your password.'
    }
    if (targetMode === 'sign-up') {
      if (this.form.fullName.trim().length < 2) errors.fullName = 'Enter your full name.'
      if (!disciplines.includes(this.form.discipline)) {
        errors.discipline = 'Choose your engineering discipline.'
      }
      if (!['1', '2'].includes(this.form.academicYear)) {
        errors.academicYear = 'Choose first or second year of study.'
      }
      if (!['normal', 'extended'].includes(this.form.programmeType)) {
        errors.programmeType = 'Choose your programme.'
      }
      if (!phonePattern.test(this.form.phone.replace(/[\s().-]/g, ''))) {
        errors.phone = 'Enter a valid phone number.'
      }
      if (this.form.password.length < 8) errors.password = 'Use at least 8 characters.'
      if (!this.form.confirmPassword) errors.confirmPassword = 'Confirm your password.'
      else if (this.form.confirmPassword !== this.form.password) {
        errors.confirmPassword = 'Passwords do not match.'
      }
      if (!this.termsAccepted) {
        errors.terms = 'Please accept the Terms and Conditions to continue.'
      }
    }
    if (targetMode === 'reset-password') {
      if (this.form.newPassword.length < 8) errors.newPassword = 'Use at least 8 characters.'
      if (!this.form.confirmNewPassword) {
        errors.confirmNewPassword = 'Confirm your new password.'
      } else if (this.form.confirmNewPassword !== this.form.newPassword) {
        errors.confirmNewPassword = 'Passwords do not match.'
      }
    }

    this.fieldErrors = errors
    this.render()
    return Object.keys(errors).length === 0
  }

  ensureSupabaseConfigured() {
    if (isSupabaseConfigured && supabase) return true
    this.feedback = { type: 'error', text: supabaseConfigError }
    this.render()
    return false
  }

  async handleSignIn() {
    this.feedback = null
    if (!this.validate('sign-in') || !this.ensureSupabaseConfigured()) return

    this.loading = true
    setRememberSession(this.remember)
    this.render()
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: this.form.email.trim(),
        password: this.form.password,
      })
      if (error) this.feedback = { type: 'error', text: error.message }
      else if (data.session) {
        this.session = data.session
        this.mode = 'authenticated'
        this.form.password = ''
        this.form.confirmPassword = ''
      } else {
        this.feedback = {
          type: 'error',
          text: 'KWATHA could not complete sign in. Please try again.',
        }
      }
    } catch (error) {
      this.feedback = { type: 'error', text: getErrorMessage(error) }
    } finally {
      this.loading = false
      this.render()
    }
  }

  async handleSignUp() {
    this.feedback = null
    if (!this.validate('sign-up') || !this.ensureSupabaseConfigured()) return

    this.loading = true
    setRememberSession(true)
    this.render()
    try {
      const { data, error } = await supabase.auth.signUp({
        email: this.form.email.trim(),
        password: this.form.password,
        options: {
          data: {
            full_name: this.form.fullName.trim(),
            discipline: this.form.discipline,
            academic_year: Number(this.form.academicYear),
            programme_type: this.form.programmeType,
            phone_number: `${this.countryCode}${this.form.phone.replace(/[\s().-]/g, '')}`,
          },
        },
      })
      if (error) this.feedback = { type: 'error', text: error.message }
      else if (data.session) {
        this.session = data.session
        this.mode = 'authenticated'
        this.form.password = ''
        this.form.confirmPassword = ''
      } else if (data.user) {
        this.form.password = ''
        this.form.confirmPassword = ''
        this.feedback = {
          type: 'success',
          text: 'Account created. Check your email to confirm your address before signing in.',
        }
      } else {
        this.form.password = ''
        this.form.confirmPassword = ''
        this.feedback = {
          type: 'error',
          text: 'KWATHA could not confirm the account request. Please try again.',
        }
      }
    } catch (error) {
      this.feedback = { type: 'error', text: getErrorMessage(error) }
    } finally {
      this.loading = false
      this.render()
    }
  }

  async handleGoogleSignIn() {
    this.feedback = null
    if (!this.ensureSupabaseConfigured()) return

    this.loading = true
    setRememberSession(this.remember)
    this.render()
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          skipBrowserRedirect: true,
        },
      })
      if (error) {
        this.feedback = { type: 'error', text: error.message }
        this.loading = false
      } else if (data.url) {
        window.location.assign(data.url)
        return
      } else {
        this.feedback = {
          type: 'error',
          text: 'Google sign in could not be started. Please try again.',
        }
        this.loading = false
      }
    } catch (error) {
      this.feedback = { type: 'error', text: getErrorMessage(error) }
      this.loading = false
    }
    this.render()
  }

  async handleForgotPassword() {
    this.feedback = null
    if (!this.validate('forgot-password') || !this.ensureSupabaseConfigured()) return

    this.loading = true
    this.render()
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(
        this.form.email.trim(),
        { redirectTo: window.location.origin },
      )
      this.feedback = error
        ? { type: 'error', text: error.message }
        : {
            type: 'success',
            text: 'If an account exists for this email, a password reset link is on its way.',
          }
    } catch (error) {
      this.feedback = { type: 'error', text: getErrorMessage(error) }
    } finally {
      this.loading = false
      this.render()
    }
  }

  async handleResetPassword() {
    this.feedback = null
    if (!this.validate('reset-password') || !this.ensureSupabaseConfigured()) return

    this.loading = true
    this.render()
    try {
      const { error } = await supabase.auth.updateUser({
        password: this.form.newPassword,
      })
      if (error) this.feedback = { type: 'error', text: error.message }
      else {
        this.form.newPassword = ''
        this.form.confirmNewPassword = ''
        this.feedback = { type: 'success', text: 'Your password has been updated.' }
        this.mode = 'authenticated'
      }
    } catch (error) {
      this.feedback = { type: 'error', text: getErrorMessage(error) }
    } finally {
      this.loading = false
      this.render()
    }
  }

  async handleSignOut() {
    if (!this.ensureSupabaseConfigured()) return

    this.loading = true
    this.feedback = null
    this.render()
    try {
      const { error } = await supabase.auth.signOut()
      if (error) this.feedback = { type: 'error', text: error.message }
      else {
        this.session = null
        this.mode = 'sign-in'
        this.form = { ...initialForm }
        this.visiblePasswords.clear()
      }
    } catch (error) {
      this.feedback = { type: 'error', text: getErrorMessage(error) }
    } finally {
      this.loading = false
      this.render()
    }
  }

  textField(id, label, options = {}) {
    const error = this.fieldErrors[id]
    const errorId = error ? `${id}-error` : ''
    const type = id.toLowerCase().includes('password') && !this.visiblePasswords.has(id)
      ? 'password'
      : (options.type || 'text')
    const prefix = options.prefix || ''
    const toggle = id.toLowerCase().includes('password')
      ? `<button id="toggle-${id}" class="password-toggle" type="button" data-action="toggle-password" data-field="${id}" aria-label="${this.visiblePasswords.has(id) ? 'Hide' : 'Show'} password" aria-pressed="${this.visiblePasswords.has(id)}">
          ${this.visiblePasswords.has(id)
            ? '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3l18 18M10.6 10.7a2 2 0 002.7 2.7"/><path d="M9.9 5.2A10.7 10.7 0 0112 5c5.2 0 8.6 4.5 9.5 6-.4.7-1.3 2-2.7 3.2M6.2 6.3C4 7.6 2.8 9.6 2.5 11c.5.8 3.8 6 9.5 6 1 0 2-.2 2.8-.5"/></svg>'
            : '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>'}
        </button>`
      : ''
    const autocomplete = options.autoComplete ? ` autocomplete="${options.autoComplete}"` : ''
    const placeholder = options.placeholder ? ` placeholder="${escapeHTML(options.placeholder)}"` : ''

    return `<div class="form-field${error ? ' has-error' : ''}">
      <label for="${id}">${label}</label>
      <div class="input-shell">${prefix}
        <input id="${id}" name="${id}" data-field="${id}" type="${type}" value="${escapeHTML(this.form[id])}"${placeholder}${autocomplete} required aria-invalid="${Boolean(error)}"${errorId ? ` aria-describedby="${errorId}"` : ''} />
        ${toggle}
      </div>
      ${error ? `<span class="field-error" id="${errorId}">${escapeHTML(error)}</span>` : ''}
    </div>`
  }

  checkboxField(id, label, checked, error = '') {
    return `<div class="checkbox-field${error ? ' has-error' : ''}">
      <label for="${id}">
        <input id="${id}" data-field="${id}" type="checkbox" ${checked ? 'checked' : ''} aria-invalid="${Boolean(error)}" />
        <span class="custom-checkbox" aria-hidden="true"></span>
        <span>${label}</span>
      </label>
      ${error ? `<span class="field-error">${escapeHTML(error)}</span>` : ''}
    </div>`
  }

  submitButton(label) {
    return `<button class="submit-button" type="submit"${this.loading ? ' disabled aria-busy="true"' : ''}>
      ${this.loading ? '<span class="loading-spinner" aria-hidden="true"></span>Please wait…' : label}
    </button>`
  }

  feedbackMarkup() {
    if (!this.feedback) return ''
    return `<div class="feedback feedback-${this.feedback.type}" role="${this.feedback.type === 'error' ? 'alert' : 'status'}">${escapeHTML(this.feedback.text)}</div>`
  }

  formMarkup(mode) {
    if (mode === 'sign-in') {
      return `<form class="auth-form" data-mode="sign-in" novalidate>
        ${this.textField('email', 'Email address', { type: 'email', placeholder: 'you@example.com', autoComplete: 'email' })}
        ${this.textField('password', 'Password', { placeholder: 'Enter your password', autoComplete: 'current-password' })}
        <div class="form-options">
          ${this.checkboxField('remember', 'Remember me', this.remember)}
          <button class="inline-link" type="button" data-action="mode" data-mode="forgot-password">Forgot password?</button>
        </div>
        ${this.submitButton('Sign in')}
      </form>
      <div class="divider"><span>OR</span></div>
      <button class="secondary-button google-button" type="button" data-action="google"${this.loading ? ' disabled aria-busy="true"' : ''}>
        ${this.loading ? '<span class="loading-spinner" aria-hidden="true"></span>' : googleMark}
        ${this.loading ? 'Connecting to Google…' : 'Continue with Google'}
      </button>
      <p class="auth-switch">New to KWATHA? <button class="inline-link" type="button" data-action="mode" data-mode="sign-up">Create an account</button></p>`
    }

    if (mode === 'sign-up') {
      const disciplineError = this.fieldErrors.discipline
      const yearError = this.fieldErrors.academicYear
      const programmeError = this.fieldErrors.programmeType
      const selectedProgramme = programmes.find((item) => item.discipline === this.form.discipline)
      const programmeOptions = selectedProgramme?.variants ?? []
      const disciplineOptions = disciplines.map((discipline) =>
        `<option value="${escapeHTML(discipline)}"${this.form.discipline === discipline ? ' selected' : ''}>${escapeHTML(discipline)}</option>`,
      ).join('')
      const programmeMarkup = programmeOptions.map((variant) => {
        const type = variant.id.endsWith(':normal') ? 'normal' : 'extended'
        return `<option value="${type}"${this.form.programmeType === type ? ' selected' : ''}>${escapeHTML(variant.type)}</option>`
      }).join('')
      const countryOptions = countries.map((country) =>
        `<option value="${country.code}"${this.countryCode === country.code ? ' selected' : ''}>${country.code} ${escapeHTML(country.name)}</option>`,
      ).join('')

      return `<form class="auth-form signup-form" data-mode="sign-up" novalidate>
        ${this.textField('fullName', 'Full name', { placeholder: 'Your full name', autoComplete: 'name' })}
        <div class="form-field${disciplineError ? ' has-error' : ''}">
          <label for="discipline">Engineering discipline</label>
          <div class="input-shell"><select id="discipline" data-field="discipline" class="discipline-select" aria-invalid="${Boolean(disciplineError)}"${disciplineError ? ' aria-describedby="discipline-error"' : ''}>
            <option value="">Choose your discipline</option>${disciplineOptions}
          </select></div>
          ${disciplineError ? `<span class="field-error" id="discipline-error">${escapeHTML(disciplineError)}</span>` : ''}
        </div>
        <div class="form-field${yearError ? ' has-error' : ''}">
          <label for="academicYear">Current year of study</label>
          <div class="input-shell"><select id="academicYear" data-field="academicYear" class="discipline-select" aria-invalid="${Boolean(yearError)}">
            <option value="">Choose your year</option>
            <option value="1"${this.form.academicYear === '1' ? ' selected' : ''}>Year 1</option>
            <option value="2"${this.form.academicYear === '2' ? ' selected' : ''}>Year 2</option>
          </select></div>
          ${yearError ? `<span class="field-error">${escapeHTML(yearError)}</span>` : ''}
        </div>
        <div class="form-field${programmeError ? ' has-error' : ''}">
          <label for="programmeType">Programme</label>
          <div class="input-shell"><select id="programmeType" data-field="programmeType" class="discipline-select" aria-invalid="${Boolean(programmeError)}"${this.form.discipline ? '' : ' disabled'}>
            <option value="">${this.form.discipline ? 'Choose your programme' : 'Choose a discipline first'}</option>${programmeMarkup}
          </select></div>
          ${programmeError ? `<span class="field-error">${escapeHTML(programmeError)}</span>` : ''}
        </div>
        ${this.textField('email', 'Email address', { type: 'email', placeholder: 'you@example.com', autoComplete: 'email' })}
        ${this.textField('phone', 'Phone number', {
          type: 'tel',
          placeholder: 'Phone number',
          autoComplete: 'tel-national',
          prefix: `<select id="countryCode" class="country-select" data-field="countryCode" aria-label="Country calling code">${countryOptions}</select>`,
        })}
        ${this.textField('password', 'Password', { autoComplete: 'new-password' })}
        ${this.textField('confirmPassword', 'Confirm password', { autoComplete: 'new-password' })}
        ${this.checkboxField('terms', 'I agree to KWATHA’s Terms and Conditions.', this.termsAccepted, this.fieldErrors.terms)}
        ${this.submitButton('Create account')}
      </form>
      <p class="auth-switch">Already have an account? <button class="inline-link" type="button" data-action="mode" data-mode="sign-in">Sign in</button></p>`
    }

    if (mode === 'forgot-password') {
      return `<form class="auth-form" data-mode="forgot-password" novalidate>
        ${this.textField('email', 'Email address', { type: 'email', placeholder: 'you@example.com', autoComplete: 'email' })}
        ${this.submitButton('Send reset link')}
      </form>
      <p class="auth-switch">Remembered it? <button class="inline-link" type="button" data-action="mode" data-mode="sign-in">Sign in</button></p>`
    }

    if (mode === 'reset-password') {
      return `<form class="auth-form" data-mode="reset-password" novalidate>
        ${this.textField('newPassword', 'New password', { autoComplete: 'new-password' })}
        ${this.textField('confirmNewPassword', 'Confirm new password', { autoComplete: 'new-password' })}
        ${this.submitButton('Update password')}
      </form>`
    }

    return ''
  }

  contentMarkup() {
    const pageMode = this.mode === 'authenticated' && !this.session ? 'sign-in' : this.mode
    const heading = `<div class="auth-heading">${pageMode === 'sign-up' ? '<span class="form-eyebrow">GET STARTED</span>' : ''}
      <h1 id="auth-title">${pageTitle(pageMode)}</h1>
      <p>${pageDescription(pageMode)}</p>
    </div>`

    if (pageMode === 'authenticated') {
      const email = this.session?.user?.email || ''
      const avatar = escapeHTML(email[0]?.toUpperCase() || 'K')
      return `${heading}${this.feedback?.type === 'success' ? this.feedbackMarkup() : ''}
        <div class="signed-in-card">
          <span class="signed-in-avatar" aria-hidden="true">${avatar}</span>
          <div><span class="signed-in-label">SIGNED IN AS</span><strong>${escapeHTML(email)}</strong></div>
        </div>
        ${this.feedback?.type === 'error' ? this.feedbackMarkup() : ''}
        <button class="secondary-button sign-out-button" type="button" data-action="sign-out"${this.loading ? ' disabled' : ''}>${this.loading ? 'Signing out…' : 'Sign out'}</button>`
    }

    return `${heading}${this.feedbackMarkup()}${this.formMarkup(pageMode)}`
  }

  render(preserveFocus = false, focusId = '') {
    let activeId = focusId
    let selectionStart = null
    let selectionEnd = null
    if (preserveFocus && !activeId) {
      const active = this.querySelector(':focus')
      activeId = active?.id || ''
      if (active && typeof active.selectionStart === 'number') {
        selectionStart = active.selectionStart
        selectionEnd = active.selectionEnd
      }
    }

    this.innerHTML = `<main class="auth-page">
      <div class="auth-shell">
        <header class="brand-panel"><img class="brand-logo" src="${kwathaLogo}" alt="KWATHA" /></header>
        <section class="auth-panel" aria-labelledby="auth-title">
          <div class="auth-content">${this.contentMarkup()}</div>
        </section>
      </div>
    </main>`

    if (activeId) {
      const active = this.querySelector(`#${CSS.escape(activeId)}`)
      active?.focus()
      if (active && selectionStart !== null && typeof active.setSelectionRange === 'function') {
        active.setSelectionRange(selectionStart, selectionEnd)
      }
    }
  }
}

if (!customElements.get('kwatha-auth')) {
  customElements.define('kwatha-auth', KwathaAuth)
}
