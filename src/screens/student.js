import { supabase } from '../lib/supabase.js'
import { disciplines } from '../data/disciplines.js'
import { catalogueNotes, programmes, searchModules } from '../data/studyModules.js'
import { calculateLoanTerms, formatNad } from '../domain/loanCalculations.js'

const services = [
  { id: 'education', icon: '✍', title: 'Education & Tutoring', description: 'Personalised support to help you learn with confidence.', tag: 'LEARN' },
  { id: 'loans', icon: '↗', title: 'Student Loans', description: 'Explore funding options for your next step in education.', tag: 'FUNDING' },
  { id: 'assignments', icon: '▤', title: 'Assignment Assistance', description: 'Get thoughtful guidance for your academic work.', tag: 'ACADEMIC' },
  { id: 'apps', icon: '▣', title: 'App Development', description: 'Bring your app idea to life with the right team.', tag: 'DIGITAL' },
  { id: 'websites', icon: '⌘', title: 'Website Development', description: 'Build a polished online home for your business.', tag: 'DIGITAL' },
  { id: 'jobs', icon: '♜', title: 'Jobs & Opportunities', description: 'Find openings and opportunities made for your growth.', tag: 'CAREERS' },
]
const navItems = [['home', 'Home', '⌂'], ['services', 'Services', '▦'], ['activity', 'Activity', '◴'], ['notifications', 'Alerts', '♧'], ['profile', 'Profile', '◉']]
const serviceDescriptions = {
  assignments: 'One-to-one subject guidance, concept explanations, and feedback to help you complete your own academic work.',
  apps: 'Share an app idea and get a follow-up about planning, platform, features, and development options.',
  websites: 'Request a website planning conversation for your business, organisation, or project.',
  jobs: 'Request career guidance or ask about opportunities that may fit your interests. No opening is promised until the team confirms it.',
}
for (const service of services) if (serviceDescriptions[service.id]) service.description = serviceDescriptions[service.id]

const serviceIntake = {
  assignments: 'Describe the subject, topic, and concept you want help understanding. Include your deadline if relevant. Requests are for tutoring, explanations, and feedback on your own work; this service does not complete or submit assignments for you.',
  apps: 'Describe the problem your app should solve, who will use it, the platform you have in mind (Android, iOS, or web), and the main features you need.',
  websites: 'Describe the purpose of the website, who it is for, the pages or features you need, and any example sites or existing domain you want the team to know about.',
  jobs: 'Describe the kind of work or opportunity you are interested in, your skills or experience, and your preferred location or availability. Do not include sensitive personal or financial information.',
}
const requestDocumentTypes = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  txt: 'text/plain',
}
const maxRequestDocumentBytes = 20 * 1024 * 1024
const documentTypes = [['identity_document', 'Identity document'], ['enrollment_proof', 'Proof of enrolment'], ['income_proof', 'Proof of income'], ['other', 'Other supporting document']]
const resourceSections = [
  ['past_papers', 'Past papers', '▤'], ['lecture_notes', 'Lecture notes', '✎'], ['videos', 'Videos', '▶'],
  ['textbooks', 'Textbooks', '▧'], ['study_guides', 'Study guides', '☷'], ['lab_manuals', 'Lab manuals', '⚒'], ['other', 'Other resources', '…'],
]
const studentStylesheets = [
  '../index.css', '../responsive.css',
  '../components/Dashboard.css', '../components/DashboardNav.css', '../components/DashboardReference.css',
  '../components/DashboardDark.css', '../components/DashboardSettings.css', '../components/DashboardTheme.css',
  '../components/Avatar.css',
  '../components/DashboardStudentProfile.css', '../components/StudentStudyProfile.css',
  '../components/StudyHub.css', '../components/Curriculum.css', '../components/CurriculumBrowse.css',
  '../components/ModuleDashboard.css', '../components/EngineeringUpdates.css',
  '../components/LoanDashboard.css', '../components/LoanFollowup.css',
  '../components/ServiceRequest.css',
]
const initialLoanForm = {
  productId: '', institution: '', studentNumber: '', discipline: '', academicYear: '', programmeType: '',
  requestedAmount: '', purpose: '', repaymentMonths: '', employmentStatus: '', monthlyIncome: '',
  otherMonthlyIncome: '0', monthlyExpenses: '', existingMonthlyObligations: '0', phone: '',
}
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])
const safeUrl = (value) => {
  try {
    const url = new URL(value, window.location.href)
    return ['http:', 'https:'].includes(url.protocol) ? escapeHtml(url.href) : '#'
  } catch { return '#' }
}
const dateLabel = (value) => {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? 'Not recorded' : date.toLocaleDateString()
}
const readPref = (key, fallback) => {
  try { return window.localStorage.getItem(key) ?? fallback } catch { return fallback }
}
const greeting = () => {
  const hour = new Date().getHours()
  return hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening'
}
const formatStatus = (status) => `<span class="loan-status loan-status-${escapeHtml(String(status || '').toLowerCase().replaceAll(' ', '-'))}">${escapeHtml(status || 'Unknown')}</span>`
const formatMoney = (value) => formatNad(value)

/** Mount the standalone student app and return an idempotent cleanup callback. */
export function mountStudentDashboard(container, { session, onSignOut } = {}) {
  if (!container) throw new Error('A container element is required.')
  const user = session?.user || {}
  const accountName = user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'there'
  const state = {
    tab: 'home', query: '', selectedService: null, requests: [], requestsLoading: false, requestDraft: '', requestFile: null, requestError: '', requestSaving: false, noticeRead: false, menuOpen: false,
    theme: readPref('kwatha-theme-mode', 'dark'), accent: readPref('kwatha-theme-accent', '#F97316'),
    emailUpdates: readPref('kwatha-email-updates', 'true') === 'true',
    productNews: readPref('kwatha-product-news', 'false') === 'true',
    profileName: accountName, discipline: user.user_metadata?.discipline || '',
    disciplineDraft: user.user_metadata?.discipline || '', academicYear: user.user_metadata?.academic_year || '',
    academicYearDraft: String(user.user_metadata?.academic_year || ''),
    programmeType: user.user_metadata?.programme_type || '', programmeTypeDraft: user.user_metadata?.programme_type || '',
    avatarPath: '', avatarUrl: '', avatarFile: null, settingsMessage: '', saving: false,
    study: { query: '', discipline: user.user_metadata?.discipline || '', programmeType: user.user_metadata?.programme_type || '',
      year: [1, 2].includes(Number(user.user_metadata?.academic_year)) ? String(user.user_metadata.academic_year) : '', semester: '', module: null,
      updates: [], resources: [], resourceError: '', resourceLoading: false, preview: null },
    loan: { view: 'overview', profile: null, products: [], applications: [], loans: [], documents: [], history: [], schedules: [], repayments: [],
      loading: true, saving: false, error: '', notice: '', form: { ...initialLoanForm }, files: {}, responses: {}, additionalFiles: {}, acknowledgements: {} },
  }
  let disposed = false
  let avatarTimer = null
  let clockTimer = null
  let renderTimer = null
  const injectedStyles = []

  for (const path of studentStylesheets) {
    const href = new URL(path, import.meta.url).href
    if ([...document.querySelectorAll('link[rel="stylesheet"]')].some((link) => link.href === href)) continue
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.dataset.kwathaStudentStyle = ''
    document.head.append(link)
    injectedStyles.push(link)
  }

  function persistPreferences() {
    try {
      localStorage.setItem('kwatha-theme-mode', state.theme)
      localStorage.setItem('kwatha-theme-accent', state.accent)
      localStorage.setItem('kwatha-email-updates', String(state.emailUpdates))
      localStorage.setItem('kwatha-product-news', String(state.productNews))
    } catch { /* Preferences still apply until this page is closed. */ }
  }
  function render() {
    if (disposed) return
    const active = document.activeElement
    const focusAttribute = active && container.contains(active)
      ? [
          ['focus', active.dataset.focus],
          ['loanField', active.dataset.loanField],
          ['ack', active.dataset.ack],
        ].find(([, value]) => value !== undefined)
      : null
    const selection = active && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null
    container.innerHTML = dashboardTemplate()
    const app = container.querySelector('.dashboard-app')
    if (app) {
      app.dataset.theme = ['dark', 'light'].includes(state.theme) ? state.theme : 'dark'
      app.style.setProperty('--theme-accent', /^#[\da-f]{6}$/i.test(state.accent) ? state.accent : '#F97316')
    }
    if (focusAttribute) {
      const [attribute, focusKey] = focusAttribute
      const replacement = [...container.querySelectorAll(`[data-${attribute.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}]`)]
        .find((node) => node.dataset[attribute] === focusKey)
      if (replacement && replacement.type !== 'file') {
        replacement.focus()
        if (selection && typeof replacement.setSelectionRange === 'function') replacement.setSelectionRange(...selection)
      }
    }
  }
  function scheduleRender() {
    if (renderTimer) clearTimeout(renderTimer)
    renderTimer = setTimeout(() => {
      renderTimer = null
      render()
    }, 0)
  }
  function serviceCard(service, compact = false) {
    return `<button class="service-card${compact ? ' service-card-compact' : ''}" data-action="service" data-id="${escapeHtml(service.id)}"><span class="service-icon" aria-hidden="true">${escapeHtml(service.icon)}</span><span class="service-tag">${escapeHtml(service.tag)}</span><strong>${escapeHtml(service.title)}</strong><span class="service-description">${escapeHtml(service.description)}</span><span class="service-arrow" aria-hidden="true">↗</span></button>`
  }
  function heading(eyebrow, title, action = '', target = '') {
    return `<div class="dash-section-heading"><div><span>${escapeHtml(eyebrow)}</span><h2>${escapeHtml(title)}</h2></div>${action ? `<button class="text-action" data-action="tab" data-tab="${target}">${escapeHtml(action)} <span aria-hidden="true">→</span></button>` : ''}</div>`
  }
  function requestsTemplate(items) {
    return `<div class="request-list">${items.map((item) => `<article class="request-row"><span class="request-symbol" aria-hidden="true">↗</span><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.date)}</small></div><span class="request-status"><i></i>${escapeHtml(item.status)}</span></article>`).join('')}</div>`
  }
  async function loadServiceRequests() {
    if (!user.id || !supabase) return
    state.requestsLoading = true
    state.requestError = ''
    const { data, error } = await supabase.from('service_requests').select('id, service_id, service_title, details, status, admin_response, created_at').eq('student_id', user.id).order('created_at', { ascending: false })
    if (disposed) return
    state.requestsLoading = false
    if (error) { state.requestError = `Service request history is unavailable: ${error.message}`; render(); return }
    state.requests = (data || []).map((item) => ({ title: item.service_title, date: `${dateLabel(item.created_at)}${item.admin_response ? ` · ${item.admin_response}` : ''}`, status: item.status }))
    render()
  }
  async function submitServiceRequest(form) {
    const service = state.selectedService
    if (!service || !user.id || !supabase || state.requestSaving) return
    const details = String(new FormData(form).get('details') || '').trim()
    state.requestDraft = details
    if (details.length < 10) { state.requestError = 'Please add at least 10 characters so the team can understand your request.'; render(); return }
    if (details.length > 3000) { state.requestError = 'Please keep your request under 3,000 characters.'; render(); return }
    const file = service.id === 'assignments' ? state.requestFile : null
    const extension = file?.name.split('.').pop()?.toLowerCase()
    const contentType = extension ? requestDocumentTypes[extension] : null
    if (file && !contentType) { state.requestError = 'Attach a PDF, DOC, DOCX, ODT, or TXT file.'; render(); return }
    if (file && (!file.size || file.size > maxRequestDocumentBytes)) { state.requestError = 'The attachment must be 20 MB or smaller.'; render(); return }
    state.requestSaving = true; state.requestError = ''; render()
    const requestId = crypto.randomUUID()
    let storagePath = null
    if (file) {
      const cleanName = file.name.replace(/[^\w.-]/g, '_').slice(-120)
      storagePath = `${user.id}/${requestId}/${Date.now()}-${cleanName}`
      const { error: uploadError } = await supabase.storage.from('service-request-documents').upload(storagePath, file, { contentType, upsert: false })
      if (uploadError) {
        state.requestSaving = false
        state.requestError = `The attachment could not be uploaded: ${uploadError.message}`
        render()
        return
      }
    }
    const { error } = await supabase.from('service_requests').insert({
      id: requestId, student_id: user.id, service_id: service.id, service_title: service.title, details,
      ...(file ? { document_storage_path: storagePath, document_file_name: file.name, document_content_type: contentType, document_size_bytes: file.size } : {}),
    })
    state.requestSaving = false
    if (error) {
      const cleanup = storagePath ? await supabase.storage.from('service-request-documents').remove([storagePath]) : null
      state.requestError = `Your request could not be saved: ${error.message}${cleanup?.error ? ` The uploaded document could not be removed: ${cleanup.error.message}` : ''}`
      render()
      return
    }
    state.selectedService = null; state.requestDraft = ''; state.requestFile = null; state.tab = 'activity'
    await loadServiceRequests()
  }
  function profileTemplate() {
    const fullName = state.profileName || accountName
    const variants = programmes.find((item) => item.discipline === state.disciplineDraft)?.variants || []
    return `<div class="page-intro"><span class="page-eyebrow">YOUR ACCOUNT</span><h1>Profile &amp; settings</h1><p>Personalise your KWATHA account and app experience.</p></div>
      <section class="settings-section"><div class="settings-section-heading"><span class="settings-step">01</span><div><h2>Account details</h2><p>Update how your profile appears.</p></div></div><div class="settings-card">
      <div class="settings-account-summary"><span class="profile-avatar">${state.avatarUrl ? `<img src="${safeUrl(state.avatarUrl)}" alt="">` : escapeHtml(fullName.split(' ')[0]?.charAt(0).toUpperCase() || 'K')}</span><div><strong>${escapeHtml(fullName)}</strong><span>${escapeHtml(user.email)}</span></div></div>
      <form class="settings-form" data-form="avatar"><label for="profile-picture">Profile picture</label><div class="settings-input-row avatar-input-row"><input id="profile-picture" data-focus="avatarFile" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><button type="submit" ${state.saving ? 'disabled' : ''}>Save picture</button></div>${state.avatarFile ? `<small>${escapeHtml(state.avatarFile.name)}</small>` : ''}</form>
      <form class="settings-form" data-form="name"><label for="profile-name">Display name</label><div class="settings-input-row"><input id="profile-name" data-focus="profileName" name="profileName" value="${escapeHtml(state.profileName)}" autocomplete="name"><button type="submit" ${state.saving ? 'disabled' : ''}>Save name</button></div></form></div></section>
      <section class="settings-section"><div class="settings-section-heading"><span class="settings-step">02</span><div><h2>Study profile</h2><p>Choose the discipline, programme and year used to filter your Study Hub.</p></div></div><div class="settings-card"><form class="settings-form study-profile-form" data-form="study-profile">
      <label for="profile-discipline">Engineering discipline</label><select id="profile-discipline" class="settings-select" data-focus="disciplineDraft"><option value="">Choose your discipline</option>${disciplines.map((item) => `<option value="${escapeHtml(item)}" ${state.disciplineDraft === item ? 'selected' : ''}>${escapeHtml(item)}</option>`).join('')}</select>
      <label for="profile-programme">Programme</label><select id="profile-programme" class="settings-select" data-focus="programmeTypeDraft" ${state.disciplineDraft ? '' : 'disabled'}><option value="">Choose your programme</option>${variants.map((item) => `<option value="${escapeHtml(item.programmeType)}" ${state.programmeTypeDraft === item.programmeType ? 'selected' : ''}>${escapeHtml(item.type)}</option>`).join('')}</select>
      <label for="profile-year">Current year of study</label><select id="profile-year" class="settings-select" data-focus="academicYearDraft"><option value="">Choose your year</option>${[1,2,3,4,5].map((year) => `<option value="${year}" ${String(state.academicYearDraft) === String(year) ? 'selected' : ''}>Year ${year}</option>`).join('')}</select>
      <button type="submit" ${state.saving ? 'disabled' : ''}>Save study profile</button>${state.discipline ? `<small>Current selection: ${escapeHtml(state.discipline)}, Year ${escapeHtml(state.academicYear || 'not set')}, ${escapeHtml(state.programmeType || 'programme not set')}.</small>` : ''}</form></div></section>
      <section class="settings-section"><div class="settings-section-heading"><span class="settings-step">03</span><div><h2>Appearance</h2><p>Choose a surface and an accent color for your app.</p></div></div><div class="settings-card appearance-settings">
      <div class="settings-row"><div><strong>Surface</strong><span>Choose a dark or white app background.</span></div><div class="surface-options" role="group" aria-label="App surface"><button data-action="theme" data-value="dark" class="${state.theme === 'dark' ? 'selected' : ''}" aria-pressed="${state.theme === 'dark'}"><i class="surface-swatch surface-dark"></i>Dark</button><button data-action="theme" data-value="light" class="${state.theme === 'light' ? 'selected' : ''}" aria-pressed="${state.theme === 'light'}"><i class="surface-swatch surface-light"></i>White</button></div></div>
      <div class="settings-row settings-color-row"><div><strong>Theme color</strong><span>Pick a preset or choose any color.</span></div><div class="color-controls"><div class="theme-swatches" role="group" aria-label="Preset theme colors">${[['Orange','#F97316'],['Pink','#EC4899'],['Blue','#3B82F6'],['Violet','#8B5CF6'],['Green','#22C55E'],['Emerald Green','#10B981']].map(([name,value]) => `<button class="theme-swatch ${state.accent.toLowerCase() === value.toLowerCase() ? 'selected' : ''}" style="--swatch-color:${value}" aria-label="${name} theme" aria-pressed="${state.accent.toLowerCase() === value.toLowerCase()}" data-action="accent" data-value="${value}"></button>`).join('')}</div><label class="custom-color-label">Custom<input data-focus="customColor" type="color" value="${escapeHtml(state.accent)}" aria-label="Choose a custom theme color"></label></div></div></div></section>
      <section class="settings-section"><div class="settings-section-heading"><span class="settings-step">04</span><div><h2>Notifications</h2><p>Choose which updates you’d like to receive.</p></div></div><div class="settings-card notification-settings">
      <label class="settings-toggle"><span><strong>Service request updates</strong><small>Updates about services you request.</small></span><input type="checkbox" data-focus="emailUpdates" ${state.emailUpdates ? 'checked' : ''}><i></i></label><label class="settings-toggle"><span><strong>KWATHA news and updates</strong><small>New services, features, and opportunities.</small></span><input type="checkbox" data-focus="productNews" ${state.productNews ? 'checked' : ''}><i></i></label></div></section>
      <section class="settings-section"><div class="settings-section-heading"><span class="settings-step">05</span><div><h2>Security</h2><p>Keep your account access up to date.</p></div></div><div class="settings-card security-settings"><div><strong>Password</strong><span>Send a secure password reset link to ${escapeHtml(user.email)}.</span></div><button data-action="password-reset">Send reset link <span>→</span></button></div></section>
      ${state.settingsMessage ? `<p class="settings-feedback" role="status">${escapeHtml(state.settingsMessage)}</p>` : ''}<button class="signout-button" data-action="signout">Sign out <span>↗</span></button>`
  }
  function studyTemplate() {
    const s = state.study
    const available = programmes.find((item) => item.discipline === s.discipline)?.variants || []
    const filteredProgrammes = available.filter((item) => !s.programmeType || item.programmeType === s.programmeType)
    const modules = searchModules(s.query, { discipline: s.discipline, academicYear: s.year, semester: s.semester, programmeType: s.programmeType }).filter((item) => [1,2].includes(item.academicYear))
    if (s.module) return moduleTemplate(s.module)
    const moduleCards = (items) => `<div class="study-module-list">${items.map((item, index) => `<button type="button" class="study-module-card study-module-open" data-action="open-module" data-index="${modules.indexOf(item)}" aria-label="Open ${escapeHtml(item.moduleName)} dashboard">${item.moduleCode ? `<span class="study-module-code">${escapeHtml(item.moduleCode)}</span>` : ''}<h3>${escapeHtml(item.moduleName)}</h3><p>${item.programmeType ? `${item.programmeType === 'normal' ? 'Normal' : 'Extended'} programme` : 'Not specified in prospectus'} · Year ${escapeHtml(item.academicYear ?? 'Not specified in prospectus')} · Semester ${escapeHtml(item.semester ?? 'Not specified in prospectus')}</p><span class="curriculum-module-type">${escapeHtml(item.classifications?.join(' · ') || 'Not specified in prospectus')}</span><span class="study-module-open-hint">Open module dashboard <span>→</span></span></button>`).join('')}</div>`
    const common = modules.filter((item) => item.classifications?.includes('common-engineering'))
    const specific = modules.filter((item) => !item.classifications?.includes('common-engineering'))
    return `<section class="study-hub"><div class="page-intro"><span class="page-eyebrow">UNAM · SCHOOL OF ENGINEERING AND THE BUILT ENVIRONMENT</span><h1>Engineering curriculum</h1><p>Browse the curriculum by discipline, programme, academic year, and semester.</p></div>
      <section class="engineering-updates" aria-labelledby="engineering-updates-title"><div class="study-module-heading"><div><span>FROM YOUR SCHOOL</span><h2 id="engineering-updates-title">Engineering updates</h2></div></div>${s.updates.length ? `<div class="engineering-updates-list">${s.updates.map((item) => `<article class="engineering-update-card"><div><h3>${escapeHtml(item.title)}</h3><time datetime="${escapeHtml(item.created_at)}">${escapeHtml(dateLabel(item.created_at))}</time></div><p>${escapeHtml(item.body)}</p>${item.discipline ? `<span>${escapeHtml(item.discipline)}</span>` : ''}</article>`).join('')}</div>` : '<p class="engineering-updates-empty">No updates yet.</p>'}</section>
      <div class="curriculum-filters curriculum-browse-filters"><label>Discipline<select data-focus="catalogueDiscipline"><option value="">All disciplines</option>${disciplines.map((item) => `<option ${s.discipline === item ? 'selected' : ''}>${escapeHtml(item)}</option>`).join('')}</select></label><label>Programme<select data-focus="catalogueProgramme"><option value="">Normal and extended</option><option value="normal" ${s.programmeType === 'normal' ? 'selected' : ''}>Normal</option><option value="extended" ${s.programmeType === 'extended' ? 'selected' : ''}>Extended</option></select></label><label>Academic year<select data-focus="catalogueYear"><option value="">First and second year</option>${[1,2].map((year) => `<option value="${year}" ${s.year === String(year) ? 'selected' : ''}>Year ${year}</option>`).join('')}</select></label><label>Semester<select data-focus="catalogueSemester"><option value="">All semesters</option><option value="1" ${s.semester === '1' ? 'selected' : ''}>Semester 1</option><option value="2" ${s.semester === '2' ? 'selected' : ''}>Semester 2</option></select></label></div>
      ${s.discipline ? `<div class="study-discipline-card"><span class="study-discipline-icon">▦</span><div><span>ENGINEERING DISCIPLINE</span><strong>${escapeHtml(s.discipline)}</strong></div><button data-action="tab" data-tab="profile">Update study profile</button></div><section class="curriculum-programmes"><div class="study-module-heading"><div><span>PROGRAMME STRUCTURE</span><h2>Programme options</h2></div></div><div class="curriculum-programme-grid">${filteredProgrammes.map((v) => `<article class="curriculum-programme-card"><span class="curriculum-programme-type">${escapeHtml(v.type)}</span><dl><div><dt>Qualification code</dt><dd>${escapeHtml(v.qualificationCode ?? 'Awaiting prospectus verification')}</dd></div><div><dt>Degree duration</dt><dd>${escapeHtml(v.duration ?? 'Awaiting prospectus verification')}</dd></div></dl></article>`).join('')}</div></section>` : `<div class="study-empty-state"><span class="study-empty-icon">▦</span><h2>All seven disciplines</h2><p>Select a discipline above to view its normal and extended programme structures. Search and filters can be used across the catalogue.</p><button data-action="tab" data-tab="profile">Complete study profile <span>→</span></button></div>`}
      <section class="curriculum-module-section"><div class="study-module-heading"><div><span>SEARCHABLE MODULE CATALOGUE</span><h2 id="modules-heading">${modules.length} modules</h2></div></div><div class="curriculum-filters"><label class="curriculum-search">Search modules<input data-focus="studyQuery" value="${escapeHtml(s.query)}" placeholder="Module name or code"></label></div>
      ${modules.length ? `${common.length ? `<section class="curriculum-module-group"><h3>Common engineering modules</h3>${moduleCards(common)}</section>` : ''}${specific.length ? `<section class="curriculum-module-group"><h3>Discipline-specific modules</h3>${moduleCards(specific)}</section>` : ''}` : `<div class="curriculum-pending" role="status"><span class="study-empty-icon">⌕</span><h3>${catalogueNotes.status === 'awaiting-prospectus' ? 'Curriculum data is awaiting verification' : s.query ? 'No matching modules' : 'No modules match the selected filters'}</h3><p>${escapeHtml(catalogueNotes.message)} Module names, codes, credits, prerequisites, and programme structures will be shown after they are checked against the source.</p></div>`}</section></section>`
  }
  function moduleTemplate(module) {
    const unavailable = 'Not specified in prospectus'
    const fields = [['Programme', module.programmeType || unavailable], ['NQF level', module.nqfLevel ?? unavailable], ['NQF credits', module.nqfCredits ?? unavailable], ['Academic year', module.academicYear ?? unavailable], ['Semester', module.semester ?? unavailable],
      ['Prerequisites', module.prerequisites === null ? unavailable : module.prerequisites?.length ? module.prerequisites.join(', ') : 'None listed'], ['Co-requisites', module.coRequisites === null ? unavailable : module.coRequisites?.length ? module.coRequisites.join(', ') : 'None listed'],
      ['Classification', module.classifications?.join(', ') || unavailable], ['Description', module.description || unavailable], ['Learning outcomes', module.learningOutcomes?.length ? module.learningOutcomes.join('; ') : unavailable]]
    const resources = state.study.resources
    return `<section class="module-dashboard"><button class="module-dashboard-back" data-action="back-curriculum"><span>←</span> Back to curriculum</button><header class="module-dashboard-heading"><span class="page-eyebrow">${escapeHtml(module.discipline)}</span><h1>${escapeHtml(module.moduleName)}</h1>${module.moduleCode ? `<span class="study-module-code">${escapeHtml(module.moduleCode)}</span>` : ''}</header><dl class="study-module-details">${fields.map(([name,value]) => `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>
      <div class="module-resource-grid">${resourceSections.map(([category,label,icon], index) => { const items = resources.filter((item) => item.category === category); return `<section class="module-resource-card" aria-labelledby="resource-${index}"><div class="module-resource-heading"><span>${icon}</span><div><h2 id="resource-${index}">${label}</h2><small>${items.length} ${items.length === 1 ? 'resource' : 'resources'}</small></div></div>${items.length ? `<ul>${items.map((item) => `<li><strong>${escapeHtml(item.title ?? item.file_name ?? 'Resource')}</strong>${item.file_name ? `<small class="module-resource-filename">${escapeHtml(item.file_name)}</small>` : ''}${item.viewUrl ? `<div class="module-resource-actions"><button data-action="preview-resource" data-id="${escapeHtml(item.id)}">View in app <span>▶</span></button><a href="${safeUrl(item.downloadUrl || item.viewUrl)}" download="${escapeHtml(item.file_name || '')}">Download <span>⬇</span></a></div>` : ''}${item.linkError ? `<small class="module-resource-link-error">File link unavailable: ${escapeHtml(item.linkError)}</small>` : ''}${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}</li>`).join('')}</ul>` : `<p class="module-resource-empty">${state.study.resourceLoading ? 'Checking for resources…' : `No ${label.toLowerCase()} are linked to this module yet. Upload them from the manager/admin workspace using this discipline, module, and resource type.`}</p>`}</section>`}).join('')}</div>
      ${state.study.resourceLoading ? '<p class="curriculum-source-note" role="status">Loading module resources…</p>' : ''}${state.study.resourceError ? `<p class="curriculum-source-note" role="alert">${escapeHtml(state.study.resourceError)}</p>` : ''}
      ${state.study.preview ? previewTemplate(state.study.preview) : ''}</section>`
  }
  function previewTemplate(item) {
    let content = `<div class="module-preview-unsupported"><h2>Preview isn’t available for this file type</h2><p>Download the file to open it with a compatible app.</p><a href="${safeUrl(item.downloadUrl || item.viewUrl)}" download="${escapeHtml(item.file_name || '')}">Download ${escapeHtml(item.file_name || 'file')}</a></div>`
    if (/\.pdf$/i.test(item.file_name || '') || item.content_type === 'application/pdf') content = `<iframe class="module-preview-frame" src="${safeUrl(item.viewUrl)}" title="PDF preview: ${escapeHtml(item.title || item.file_name)}"></iframe>`
    else if (item.content_type?.startsWith('image/')) content = `<div class="module-preview-image-wrap"><img src="${safeUrl(item.viewUrl)}" alt="${escapeHtml(item.title || item.file_name || 'Resource preview')}"></div>`
    else if (item.content_type?.startsWith('video/')) content = `<div class="module-preview-media-wrap"><video src="${safeUrl(item.viewUrl)}" controls>Video playback is not supported in this browser.</video></div>`
    return `<div class="module-preview-backdrop" data-action="close-preview"><section class="module-preview-dialog" role="dialog" aria-modal="true" aria-label="Preview ${escapeHtml(item.title || item.file_name)}"><header class="module-preview-header"><div><strong>${escapeHtml(item.title || item.file_name || 'Resource preview')}</strong><small>${escapeHtml(item.file_name)}</small></div><div class="module-preview-controls"><a href="${safeUrl(item.downloadUrl || item.viewUrl)}" download="${escapeHtml(item.file_name || '')}">Download</a><button data-action="close-preview" aria-label="Close preview">×</button></div></header>${content}</section></div>`
  }
  function loanTemplate() {
    const l = state.loan
    const product = l.products.find((item) => item.id === l.form.productId) || l.products[0] || null
    let estimate = null
    if (product && l.form.requestedAmount && l.form.repaymentMonths) {
      try { estimate = calculateLoanTerms({ principal: l.form.requestedAmount, annualRatePercent: product.annual_rate_percent, fixedFee: product.fixed_fee, months: l.form.repaymentMonths }) } catch { estimate = null }
    }
    const outstanding = l.loans.reduce((sum, item) => sum + Number(item.outstanding_balance || 0), 0)
    const activeLoans = l.loans.filter((item) => ['Active','Disbursed'].includes(item.status)).length
    const activeApplications = l.applications.filter((item) => item.status !== 'Cancelled')
    const profile = l.profile
    const formField = (label, name, type = 'text', options = {}) => `<label${options.wide ? ' class="loan-field-wide"' : ''}>${label}${type === 'select' ? `<select name="${name}" data-focus="loan-${name}" data-loan-field="${name}" ${options.required ? 'required' : ''} ${options.disabled ? 'disabled' : ''}>${options.options}</select>` : type === 'textarea' ? `<textarea name="${name}" data-focus="loan-${name}" data-loan-field="${name}" rows="${options.rows || 3}" ${options.required ? 'required' : ''} maxlength="${options.max || ''}">${escapeHtml(l.form[name])}</textarea>` : `<input name="${name}" data-focus="loan-${name}" data-loan-field="${name}" type="${type}" value="${escapeHtml(l.form[name])}" ${options.required ? 'required' : ''} ${options.min !== undefined ? `min="${options.min}"` : ''} ${options.max !== undefined ? `max="${options.max}"` : ''} ${type === 'text' && options.max ? `maxlength="${options.max}"` : ''} ${options.step ? `step="${options.step}"` : ''} ${options.autocomplete ? `autocomplete="${options.autocomplete}"` : ''}>`}</label>`
    const detailRows = (rows, cls = '') => `<dl${cls ? ` class="${cls}"` : ''}>${rows.map(([k,v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>`
    const loanViews = [['overview','Overview'],['apply','Apply'],['applications','Applications'],['loans','My loans']]
    let body = ''
    if (l.loading) body = '<p class="loan-empty" role="status">Loading your secure loan information…</p>'
    else if (l.view === 'overview') body = `<div class="loan-summary-grid"><article><span>Open applications</span><strong>${activeApplications.length}</strong></article><article><span>Active loans</span><strong>${activeLoans}</strong></article><article><span>Outstanding balance</span><strong>${escapeHtml(formatMoney(outstanding))}</strong></article></div>
      <section class="loan-panel"><div class="loan-panel-heading"><div><span>AVAILABLE PRODUCTS</span><h2>Loan products</h2></div><button data-action="loan-view" data-view="apply">Start application</button></div>${l.products.length ? `<div class="loan-product-grid">${l.products.map((item) => `<article class="loan-product-card"><span class="loan-product-kicker">CONFIGURED PRODUCT TERMS</span><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.description)}</p>${detailRows([['Amount range',`${formatMoney(item.minimum_amount)} – ${formatMoney(item.maximum_amount)}`],['Annual rate',`${Number(item.annual_rate_percent).toFixed(2)}%`],['Fixed fee',formatMoney(item.fixed_fee)],['Repayment period',`${item.minimum_repayment_months}–${item.maximum_repayment_months} months`]])}<p class="loan-product-eligibility"><strong>Eligibility:</strong> ${escapeHtml(item.eligibility_requirements)}</p><small>Indicative pricing is configurable and does not state that a rate is legally permitted. Approval requires an affordability review and written agreement.</small></article>`).join('')}</div>` : '<p class="loan-empty">No loan products are currently available.</p>'}</section>
      <section class="loan-panel"><div class="loan-panel-heading"><div><span>RECENT ACTIVITY</span><h2>Applications</h2></div><button data-action="loan-view" data-view="applications">View all</button></div>${activeApplications.slice(0,3).map((a) => `<article class="loan-list-row"><div><strong>${escapeHtml(a.application_number)}</strong><small>${escapeHtml(dateLabel(a.created_at))}</small></div>${formatStatus(a.status)}</article>`).join('')}${!activeApplications.length ? '<p class="loan-empty">Your application updates will appear here.</p>' : ''}</section>`
    else if (l.view === 'apply') {
      const requiredDocs = product?.required_documents || []
      const net = Number(l.form.monthlyIncome || 0) + Number(l.form.otherMonthlyIncome || 0) - Number(l.form.monthlyExpenses || 0) - Number(l.form.existingMonthlyObligations || 0)
      body = `<section class="loan-panel"><div class="loan-panel-heading"><div><span>SECURE APPLICATION</span><h2>Apply for a loan</h2></div></div>${!l.products.length ? '<p class="loan-empty">There are no active products to apply for.</p>' : `<form class="loan-application-form" data-form="loan-apply">
        <fieldset><legend>Applicant profile</legend><div class="loan-profile-summary"><div><span>Full name</span><strong>${escapeHtml(profile?.full_name || user.user_metadata?.full_name || user.email)}</strong></div><div><span>Email</span><strong>${escapeHtml(user.email)}</strong></div></div>${profile?.phone_number ? `<label>Phone number<input value="${escapeHtml(profile.phone_number)}" readonly></label>` : formField('Phone number','phone','tel',{required:true,autocomplete:'tel'})}</fieldset>
        <fieldset><legend>Study information</legend>${formField('Institution','institution','text',{required:true,max:160})}${formField('Student number','studentNumber','text',{required:true,max:80})}
        ${formField('Engineering discipline','discipline','select',{required:true,disabled:Boolean(profile?.discipline),options:`<option value="">Choose discipline</option>${disciplines.map((x) => `<option value="${escapeHtml(x)}" ${((l.form.discipline || profile?.discipline) === x) ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')}`})}
        ${formField('Academic year','academicYear','select',{required:true,disabled:Boolean(profile?.academic_year),options:`<option value="">Choose year</option>${[1,2,3,4,5].map((x) => `<option value="${x}" ${String(l.form.academicYear || profile?.academic_year || '') === String(x) ? 'selected' : ''}>Year ${x}</option>`).join('')}`})}
        ${formField('Programme type','programmeType','select',{required:true,disabled:Boolean(profile?.programme_type),options:`<option value="">Choose programme</option><option value="normal" ${(l.form.programmeType || profile?.programme_type) === 'normal' ? 'selected' : ''}>Normal</option><option value="extended" ${(l.form.programmeType || profile?.programme_type) === 'extended' ? 'selected' : ''}>Extended</option>`})}</fieldset>
        <fieldset><legend>Loan request</legend>${formField('Loan product','productId','select',{required:true,options:`<option value="">Choose product</option>${l.products.map((p) => `<option value="${escapeHtml(p.id)}" ${(l.form.productId || l.products[0]?.id) === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}`})}
        ${formField('Requested amount (NAD)','requestedAmount','number',{required:true,min:product?.minimum_amount || '0.01',max:product?.maximum_amount,step:'0.01'})}${formField('Preferred repayment period (months)','repaymentMonths','number',{required:true,min:product?.minimum_repayment_months || 1,max:product?.maximum_repayment_months,step:'1'})}${formField('Purpose of loan','purpose','textarea',{required:true,max:2000,wide:true})}</fieldset>
        <fieldset><legend>Affordability information</legend>${formField('Employment status','employmentStatus','select',{required:true,options:`<option value="">Choose status</option>${[['employed','Employed'],['self-employed','Self-employed'],['part-time','Part-time'],['unemployed','Unemployed'],['other','Other']].map(([v,n]) => `<option value="${v}" ${l.form.employmentStatus === v ? 'selected' : ''}>${n}</option>`).join('')}`})}${formField('Monthly income (NAD)','monthlyIncome','number',{required:true,min:0,step:'0.01'})}${formField('Other monthly income (NAD)','otherMonthlyIncome','number',{min:0,step:'0.01'})}${formField('Monthly expenses (NAD)','monthlyExpenses','number',{required:true,min:0,step:'0.01'})}${formField('Existing monthly financial obligations (NAD)','existingMonthlyObligations','number',{min:0,step:'0.01'})}<p class="loan-affordability-note${net < 0 ? ' loan-affordability-negative' : ''}">Declared monthly income after expenses and existing obligations: <strong>${escapeHtml(formatMoney(net))}</strong>. This is information for review, not an automated credit decision.</p></fieldset>
        <fieldset><legend>Required supporting documents</legend><p>Files are stored in a private Supabase bucket. Only your account and authorised administrators can access them.</p>${requiredDocs.map((type) => `<label class="loan-document-field">${escapeHtml(documentTypes.find(([value]) => value === type)?.[1] || type)}<input type="file" data-loan-file="${escapeHtml(type)}" accept="application/pdf,image/jpeg,image/png,image/webp" ${l.files[type] ? '' : 'required'}><small>PDF, JPEG, PNG or WebP; maximum 10 MB.</small>${l.files[type] ? `<small>${escapeHtml(l.files[type].name)}</small>` : ''}</label>`).join('')}</fieldset>
        ${estimate ? `<section class="loan-calculator-card" aria-live="polite"><div><span>CALCULATOR PREVIEW</span><h3>Estimated repayment</h3></div>${detailRows([['Principal',formatMoney(estimate.principal)],['Finance charge',formatMoney(estimate.financeCharge)],['Total repayment',formatMoney(estimate.totalRepayment)],['Repayment period',`${estimate.months} months`],['Estimated instalment',formatMoney(estimate.instalmentAmount)]])}<small>Calculated using the product’s administrator-configured annual rate and fixed fee under a fixed monthly amortisation estimate. The final offer may differ after affordability and legal review. No funds are transferred by submitting this form.</small></section>` : ''}
        ${product?.eligibility_requirements ? `<p class="loan-disclosure"><strong>Eligibility requirements:</strong> ${escapeHtml(product.eligibility_requirements)}</p>` : ''}<button class="loan-primary-button" type="submit" ${l.saving ? 'disabled' : ''}>${l.saving ? 'Submitting securely…' : 'Submit loan application'}</button></form>`}</section>`
    } else if (l.view === 'applications') body = `<section class="loan-panel"><div class="loan-panel-heading"><div><span>APPLICATION TRACKER</span><h2>My applications</h2></div><button data-action="loan-view" data-view="apply">New application</button></div>${l.applications.length ? l.applications.map((a) => {
      const history = l.history.filter((x) => x.application_id === a.id), docs = l.documents.filter((x) => x.application_id === a.id)
      return `<article class="loan-application-card"><header><div><span>${escapeHtml(a.application_number)}</span><h3>${escapeHtml(a.institution)} · ${escapeHtml(a.discipline)}</h3></div>${formatStatus(a.status)}</header><p>${escapeHtml(formatMoney(a.requested_amount))} requested · Submitted ${escapeHtml(dateLabel(a.submitted_at || a.created_at))}</p>${a.decision ? `<p class="loan-decision-note"><strong>Decision: ${escapeHtml(a.decision)}.</strong> ${escapeHtml(a.decision_reason)}</p>` : a.decision_reason ? `<p class="loan-decision-note"><strong>Review note:</strong> ${escapeHtml(a.decision_reason)}</p>` : ''}${a.additional_information_request ? `<p class="loan-decision-note"><strong>Additional information requested:</strong> ${escapeHtml(a.additional_information_request)}</p>` : ''}${a.additional_information_response ? `<p class="loan-decision-note"><strong>Your response:</strong> ${escapeHtml(a.additional_information_response)}</p>` : ''}
      ${history.length ? `<details class="loan-history"><summary>Status history</summary><ol>${history.map((h) => `<li><strong>${escapeHtml(h.new_status)}</strong><span>${escapeHtml(dateLabel(h.changed_at))}</span>${h.reason ? `<p>${escapeHtml(h.reason)}</p>` : ''}</li>`).join('')}</ol></details>` : ''}${docs.length ? `<div class="loan-document-list"><strong>Supporting documents</strong>${docs.map((d) => `<p>${d.signedUrl ? `<a href="${safeUrl(d.signedUrl)}" target="_blank" rel="noreferrer">${escapeHtml(d.file_name)}</a>` : escapeHtml(d.file_name)} ${formatStatus(d.review_status)}${d.linkError ? `<small role="alert">${escapeHtml(d.linkError)}</small>` : ''}</p>`).join('')}</div>` : ''}
      ${a.status === 'Additional Information Required' ? `<form class="loan-additional-info-form" data-form="loan-additional" data-application="${escapeHtml(a.id)}"><strong>Respond to the administrator</strong><label>Response<textarea data-response="${escapeHtml(a.id)}" rows="3" required>${escapeHtml(l.responses[a.id] || '')}</textarea></label>${documentTypes.map(([type,label]) => `<label>${label}<input type="file" data-additional-file="${escapeHtml(a.id)}:${type}" accept="application/pdf,image/jpeg,image/png,image/webp">${l.additionalFiles[`${a.id}:${type}`] ? `<small>${escapeHtml(l.additionalFiles[`${a.id}:${type}`].name)}</small>` : ''}</label>`).join('')}<button class="loan-primary-button" type="submit" ${l.saving ? 'disabled' : ''}>${l.saving ? 'Submitting…' : 'Resubmit application'}</button></form>` : ''}${['Draft','Submitted'].includes(a.status) ? `<button class="loan-secondary-button" data-action="cancel-application" data-id="${escapeHtml(a.id)}">Cancel application</button>` : ''}</article>`
    }).join('') : '<p class="loan-empty">You have not submitted a loan application.</p>'}</section>`
    else body = `<section class="loan-panel"><div class="loan-panel-heading"><div><span>LOAN ACCOUNT</span><h2>My loans and repayments</h2></div></div>${l.loans.length ? l.loans.map((loan) => {
      const schedules = l.schedules.filter((x) => x.loan_id === loan.id), payments = l.repayments.filter((x) => x.loan_id === loan.id)
      const docs = l.documents.filter((x) => x.loan_id === loan.id && x.student_visible)
      const history = l.history.filter((x) => x.loan_id === loan.id)
      const agreementReady = docs.some((x) => x.document_type === 'agreement' && x.review_status === 'Accepted')
      return `<article class="loan-account-card"><header><div><span>LOAN ACCOUNT</span><h3>${escapeHtml(formatMoney(loan.principal))} principal</h3></div>${formatStatus(loan.status)}</header>${detailRows([['Finance charge',formatMoney(loan.finance_charge)],['Total repayment',formatMoney(loan.total_repayment)],['Instalment estimate',formatMoney(loan.instalment_amount)],['Outstanding balance',formatMoney(loan.outstanding_balance)],['Annual rate (snapshot)',`${Number(loan.annual_rate_percent_snapshot).toFixed(2)}%`],['Period',`${loan.repayment_months_snapshot} months`],''].filter((x) => x.length).map((x) => x), 'loan-account-summary')}
      ${docs.map((d) => `<p class="loan-agreement-link">${d.signedUrl ? `<a href="${safeUrl(d.signedUrl)}" target="_blank" rel="noreferrer">${escapeHtml(d.file_name)}</a>` : escapeHtml(d.file_name)}${d.linkError ? `<small role="alert">${escapeHtml(d.linkError)}</small>` : ''}</p>`).join('')}
      ${loan.status === 'Agreement Pending' && agreementReady ? `<label class="loan-agreement-ack"><input type="checkbox" data-ack="${escapeHtml(loan.id)}" ${l.acknowledgements[loan.id] ? 'checked' : ''}>I have reviewed the written agreement above and acknowledge its terms.</label><button class="loan-primary-button" data-action="acknowledge" data-id="${escapeHtml(loan.id)}" ${l.acknowledgements[loan.id] ? '' : 'disabled'}>Acknowledge agreement</button>` : ''}
      ${loan.status === 'Agreement Pending' && !agreementReady ? '<p class="loan-disclosure">A reviewed written agreement will appear here when an administrator provides it. No agreement has been generated.</p>' : ''}${loan.status === 'Ready for Disbursement' ? '<p class="loan-disclosure">Your agreement is acknowledged. An administrator can now record the approved disbursement. Recording keeps the transaction details; this app does not transfer funds.</p>' : ''}
      ${Number(loan.disbursed_amount) > 0 ? detailRows([['Amount recorded',formatMoney(loan.disbursed_amount)],['Disbursement date',dateLabel(loan.disbursed_at)],['Transaction reference',loan.disbursement_reference],['Payment method',loan.disbursement_method || 'Not recorded'],['Recorded by administrator',loan.disbursed_by]],'loan-disbursement-record') : ''}
      ${history.length ? `<details class="loan-history"><summary>Loan status history</summary><ol>${history.map((h) => `<li><strong>${escapeHtml(h.new_status)}</strong><span>${escapeHtml(dateLabel(h.changed_at))}</span></li>`).join('')}</ol></details>` : ''}
      ${schedules.length ? `<div class="loan-table-wrap"><table class="loan-table"><thead><tr><th>Instalment</th><th>Due</th><th>Amount</th><th>Paid</th><th>Status</th></tr></thead><tbody>${schedules.map((x) => `<tr><td>${escapeHtml(x.instalment_number)}</td><td>${escapeHtml(dateLabel(x.due_date))}</td><td>${escapeHtml(formatMoney(x.amount_due))}</td><td>${escapeHtml(formatMoney(x.amount_paid))}</td><td>${formatStatus(x.status)}</td></tr>`).join('')}</tbody></table></div>` : ''}${payments.length ? `<div class="loan-table-wrap"><table class="loan-table"><thead><tr><th>Payment date</th><th>Reference</th><th>Method</th><th>Amount</th></tr></thead><tbody>${payments.map((x) => `<tr><td>${escapeHtml(dateLabel(x.paid_at))}</td><td>${escapeHtml(x.payment_reference)}</td><td>${escapeHtml(x.payment_method)}</td><td>${escapeHtml(formatMoney(x.amount))}</td></tr>`).join('')}</tbody></table></div>` : ''}<button class="loan-secondary-button" data-action="statement" data-id="${escapeHtml(loan.id)}">Download payment statement</button></article>`
    }).join('') : '<p class="loan-empty">Approved loans, written agreements, and repayment details will appear here.</p>'}</section>`
    return `<section class="loan-dashboard"><header class="loan-page-intro"><span class="page-eyebrow">KWATHA / STUDENT FINANCE</span><h1>Student loans</h1><p>KWATHA is an independent student-support initiative, not an official university or government funding programme. Explore the initial N$50–N$400 lending range, estimate repayments, apply securely, and track your loan activity.</p></header><nav class="loan-view-tabs" aria-label="Student loan sections">${loanViews.map(([id,label]) => `<button type="button" class="${l.view === id ? 'active' : ''}" data-action="loan-view" data-view="${id}">${label}</button>`).join('')}</nav>${l.error ? `<p class="loan-feedback loan-error" role="alert">${escapeHtml(l.error)}</p>` : ''}${l.notice ? `<p class="loan-feedback" role="status">${escapeHtml(l.notice)}</p>` : ''}${!l.loading && l.error && !l.applications.length ? '<p class="loan-empty">If this is your first visit, confirm the loan database migration has been applied and try again.</p>' : ''}${body}</section>`
  }
  function mainContent() {
    if (state.tab === 'study-hub') return studyTemplate()
    if (state.tab === 'loans') return loanTemplate()
    const filtered = services.filter((item) => `${item.title} ${item.description}`.toLowerCase().includes(state.query.toLowerCase()))
    if (state.tab === 'home') {
      const firstName = (state.profileName || accountName).split(' ')[0]
      return `<div class="home-intro"><span class="page-eyebrow">YOUR NEXT CHAPTER STARTS HERE</span><h1>${greeting()}, ${escapeHtml(firstName)}<span class="intro-spark">✦</span></h1><p>Learning, opportunities and digital services, all in one place.</p></div>
      <label class="dashboard-search"><span>⌕</span><input data-focus="serviceQuery" value="${escapeHtml(state.query)}" placeholder="What are you looking for?" aria-label="Search KWATHA services">${state.query ? '<button data-action="clear-query" aria-label="Clear search">×</button>' : ''}</label>
      ${!state.query ? '<section class="welcome-banner"><div class="banner-copy"><span class="banner-eyebrow">ONE PLATFORM. MORE POSSIBILITY.</span><h2>Everything you need.<br>One platform.</h2><p>From your studies to your next big idea, find the support and services to move forward.</p><button data-action="tab" data-tab="services">Explore services <span>→</span></button></div><div class="banner-art" aria-hidden="true"><div class="banner-ring ring-one"></div><div class="banner-ring ring-two"></div><span class="banner-spark">✦</span><b>MAKE<br>YOUR NEXT<br><strong>MOVE.</strong></b></div><span class="banner-index">KWATHA / 01</span></section>' : ''}
      ${heading(state.query ? 'SEARCH RESULTS' : 'A GOOD PLACE TO START', state.query ? `${filtered.length} services found` : 'Explore services', state.query ? '' : 'View all','services')}
      ${filtered.length ? `<div class="service-grid">${filtered.map((item) => serviceCard(item)).join('')}</div>` : '<div class="empty-card"><span>⌕</span><strong>No services found</strong><p>Try another search term.</p></div>'}
      ${!state.query ? `<section class="featured-section">${heading('SELECTED FOR YOU','Featured services','Explore all','services')}<div class="featured-grid">${[services[0],services[5]].map((item) => serviceCard(item,true)).join('')}</div></section><section class="activity-section">${heading('YOUR KWATHA JOURNEY','Recent activity','See activity','activity')}${state.requests.length ? requestsTemplate(state.requests.slice(0,2)) : '<div class="activity-empty"><span class="activity-empty-icon">◴</span><div><strong>Your recent requests will appear here</strong><p>Start with a service and follow your request from this space.</p></div><button data-action="tab" data-tab="services">Find a service <span>→</span></button></div>'}</section>` : ''}`
    }
    if (state.tab === 'services') return `<div class="page-intro"><span class="page-eyebrow">MADE FOR YOUR NEXT STEP</span><h1>All services</h1><p>Find the support, skills and opportunities you need.</p></div><label class="dashboard-search"><span>⌕</span><input data-focus="serviceQuery" value="${escapeHtml(state.query)}" placeholder="What are you looking for?" aria-label="Search services"></label>${filtered.length ? `<div class="service-grid services-page-grid">${filtered.map((item) => serviceCard(item)).join('')}</div>` : '<div class="empty-card"><strong>No services found</strong><p>Try another search term.</p></div>'}`
    if (state.tab === 'activity') return `<div class="page-intro"><span class="page-eyebrow">YOUR KWATHA JOURNEY</span><h1>Recent activity</h1><p>Keep track of your service requests and their progress.</p><button class="text-action" data-action="refresh-requests" ${state.requestsLoading ? "disabled" : ""}>${state.requestsLoading ? "Refreshing..." : "Refresh updates"}</button></div>${state.requestError ? "<p class=service-request-error role=alert>" + escapeHtml(state.requestError) + "</p>" : ""}${state.requests.length ? requestsTemplate(state.requests) : '<div class="large-empty"><span>◴</span><h2>Nothing here just yet</h2><p>When you request a service, you’ll find updates and progress here.</p><button data-action="tab" data-tab="services">Explore services <span>→</span></button></div>'}`
    if (state.tab === 'notifications') return `<div class="page-intro"><span class="page-eyebrow">STAY IN THE LOOP</span><h1>Notifications</h1><p>Updates to help you stay on top of things.</p></div>${!state.noticeRead ? '<div class="notification-card"><span class="notification-icon">✦</span><div><strong>Welcome to KWATHA</strong><p>Your next opportunity is just around the corner. Explore our services to get started.</p><small>Just now</small></div><i></i></div>' : ''}${state.requests.map((r) => `<div class="notification-card"><span class="notification-icon">◴</span><div><strong>Request received</strong><p>Your ${escapeHtml(r.title.toLowerCase())} request is in your activity.</p><small>${escapeHtml(r.date)}</small></div></div>`).join('')}${state.noticeRead && !state.requests.length ? '<div class="large-empty"><span>♧</span><h2>You’re all caught up</h2><p>New updates will appear here.</p></div>' : ''}`
    return profileTemplate()
  }
  function dashboardTemplate() {
    const currentTab = state.tab
    return `<main class="dashboard-app" data-theme="${['dark','light'].includes(state.theme) ? state.theme : 'dark'}" style="--theme-accent:${/^#[\da-f]{6}$/i.test(state.accent) ? state.accent : '#F97316'}"><header class="dashboard-header dashboard-menu-header"><button class="hamburger-button" data-action="menu-toggle" aria-label="Open navigation menu" aria-expanded="${state.menuOpen}"><span></span><span></span><span></span></button></header>
      <div class="dashboard-layout" data-active-tab="${escapeHtml(currentTab)}"><aside class="dashboard-rail-left" aria-label="Service shortcuts"><div class="rail-card rail-shortcuts"><span class="rail-eyebrow">YOUR NEXT STEP</span><h2>What can we help with?</h2>${services.slice(0,4).map((item) => `<button class="rail-service" data-action="service" data-id="${item.id}"><span>${item.icon}</span><span>${escapeHtml(item.title)}</span><b>↗</b></button>`).join('')}<button class="rail-link" data-action="tab" data-tab="services">All services <span>→</span></button></div><div class="rail-card rail-note"><span class="rail-note-icon">✦</span><strong>Small steps add up.</strong><p>Explore a service and find the right support for where you’re going.</p></div></aside>
      <section class="dashboard-main">${mainContent()}</section><aside class="dashboard-aside"><div class="aside-card aside-tip"><span class="aside-label">A LITTLE INSPIRATION</span><span class="tip-mark">“</span><blockquote>Small steps every day lead to big changes.</blockquote><span class="tip-credit">THE KWATHA WAY</span><div class="tip-lines"><i></i><i></i><i></i></div></div><div class="aside-card aside-help"><span class="help-icon">✦</span><strong>Here to help you move forward.</strong><p>Explore a service and tell us what you need. We’ll take it from there.</p><button data-action="tab" data-tab="services">Browse services <span>→</span></button></div><div class="aside-card aside-progress"><span class="aside-label">YOUR PROGRESS</span><strong>${state.requests.length ? `${state.requests.length} request${state.requests.length === 1 ? '' : 's'} started` : 'Your journey starts here'}</strong><p>${state.requests.length ? 'Your latest request is ready to follow.' : 'Choose a service to take your first step.'}</p><button data-action="tab" data-tab="${state.requests.length ? 'activity' : 'services'}">${state.requests.length ? 'View activity' : 'Find your service'} <span>→</span></button></div><div class="aside-footer">KWATHA <span>·</span> YOUR NEXT CHAPTER</div></aside></div>
      <nav class="bottom-nav" aria-label="Main navigation">${navItems.map(([id,label,icon]) => `<button class="${state.tab === id ? 'active' : ''}" data-action="tab" data-tab="${id}" ${state.tab === id ? 'aria-current="page"' : ''}><span class="nav-icon">${icon}${id === 'notifications' && !state.noticeRead ? '<i></i>' : ''}</span><span>${label}</span></button>`).join('')}</nav>
      ${state.menuOpen ? `<div class="menu-backdrop" data-action="close-menu"><nav class="menu-drawer" aria-label="Dashboard menu"><div class="menu-drawer-heading"><span>KWATHA</span><button data-action="close-menu" aria-label="Close menu">×</button></div><button class="menu-item ${state.tab === 'study-hub' ? 'active' : ''}" data-action="tab" data-tab="study-hub">✍ Study Hub</button>${navItems.map(([id,label,icon]) => `<button class="menu-item ${state.tab === id ? 'active' : ''}" data-action="tab" data-tab="${id}">${icon} ${label}</button>`).join('')}</nav></div>` : ''}
      ${state.selectedService ? `<div class="modal-backdrop" data-action="close-service"><section class="service-modal" role="dialog" aria-modal="true" aria-labelledby="service-modal-title"><button class="modal-close" data-action="close-service" aria-label="Close">×</button><span class="service-icon modal-service-icon">${escapeHtml(state.selectedService.icon)}</span><span class="service-tag">${escapeHtml(state.selectedService.tag)}</span><h2 id="service-modal-title">${escapeHtml(state.selectedService.title)}</h2><p>${escapeHtml(state.selectedService.description)} Tell us what you’re looking for and our team will help you take the next step.</p><p class="service-intake-guidance">${escapeHtml(serviceIntake[state.selectedService.id] || "Describe what you need and what outcome you are hoping for.")}</p><form class="service-request-form" data-form="service-request"><label for="service-request-details">Tell us what you need</label><textarea id="service-request-details" name="details" data-focus="requestDraft" rows="5" minlength="10" maxlength="3000" required placeholder="Add the details that will help the team respond.">${escapeHtml(state.requestDraft)}</textarea>${state.selectedService.id === "assignments" ? "<label class=service-request-upload for=service-request-file>Attach assignment document (optional)<input id=service-request-file type=file data-focus=requestFile accept=.pdf,.doc,.docx,.odt,.txt><small>" + (state.requestFile ? escapeHtml(state.requestFile.name) : "PDF, DOC, DOCX, ODT, or TXT; up to 20 MB") + "</small></label>" : ""}${state.requestError ? "<p class=service-request-error role=alert>" + escapeHtml(state.requestError) + "</p>" : ""}<button class="modal-cta" type="submit" ${state.requestSaving ? "disabled" : ""}>${state.requestSaving ? "Sending..." : "Send request"} <span>&rarr;</span></button></form><small>Staff review requests and post updates in your activity. Avoid sharing sensitive personal or financial information.</small></section></div>` : ''}</main>`
  }

  async function loadLoanData() {
    if (!user.id) throw new Error('Sign in to load your loan information.')
    const [profileResult, productsResult, applicationsResult, loansResult] = await Promise.all([
      supabase.from('profiles').select('full_name, phone_number, discipline, academic_year, programme_type').eq('id', user.id).single(),
      supabase.from('loan_products').select('*').eq('is_active', true).order('name'),
      supabase.from('loan_applications').select('*').eq('student_id', user.id).order('created_at', { ascending: false }),
      supabase.from('loans').select('*').eq('student_id', user.id).order('created_at', { ascending: false }),
    ])
    const failed = [profileResult, productsResult, applicationsResult, loansResult].find((item) => item.error)
    if (failed) throw failed.error
    const loans = loansResult.data || []
    const loanIds = loans.map((item) => item.id)
    const [documentResult, historyResult, scheduleResult, repaymentResult] = await Promise.all([
      supabase.from('loan_documents').select('*').eq('student_id', user.id).order('created_at', { ascending: false }),
      supabase.from('loan_status_history').select('*').eq('student_id', user.id).order('changed_at', { ascending: false }),
      loanIds.length ? supabase.from('loan_repayment_schedules').select('*').in('loan_id', loanIds).order('due_date') : Promise.resolve({ data: [], error: null }),
      loanIds.length ? supabase.from('loan_repayments').select('*').eq('student_id', user.id).in('loan_id', loanIds).order('paid_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
    ])
    const relatedFailure = [documentResult, historyResult, scheduleResult, repaymentResult].find((item) => item.error)
    if (relatedFailure) throw relatedFailure.error
    const documents = await Promise.all((documentResult.data || []).map(async (document) => {
      const { data, error } = await supabase.storage.from('loan-documents').createSignedUrl(document.storage_path, 3600)
      return { ...document, signedUrl: data?.signedUrl || null, linkError: error?.message || '' }
    }))
    Object.assign(state.loan, {
      profile: profileResult.data, products: productsResult.data || [], applications: applicationsResult.data || [],
      loans, documents, history: historyResult.data || [], schedules: scheduleResult.data || [], repayments: repaymentResult.data || [],
      loading: false,
    })
  }
  async function refreshLoans() {
    try { await loadLoanData() } catch (error) { state.loan.error = error?.message || 'Loan information could not be refreshed.' }
    render()
  }
  async function loadEngineeringUpdates() {
    const { data } = await supabase.from('engineering_updates').select('id, title, body, discipline, created_at')
      .order('created_at', { ascending: false }).limit(50)
    if (disposed || state.tab !== 'study-hub') return
    state.study.updates = (data || []).filter((item) => !item.discipline || item.discipline === state.study.discipline)
    render()
  }
  async function loadModuleResources(module) {
    state.study.resourceLoading = true
    state.study.resources = []
    state.study.resourceError = ''
    render()
    try {
      const { data, error } = await supabase.from('module_resources').select('*').eq('discipline', module.discipline).order('created_at', { ascending: false })
      if (error) throw error
      const normalize = (value) => (value || '').trim().toLocaleLowerCase().replace(/\s+/g, ' ')
      const name = normalize(module.moduleName), code = normalize(module.moduleCode)
      const matches = (data || []).filter((item) => {
        const storedName = normalize(item.module_name), storedCode = normalize(item.module_code)
        return storedName === name || (code && (storedName === code || storedCode === code))
      })
      const resources = await Promise.all(matches.map(async (item) => {
        const storage = supabase.storage.from('engineering-resources')
        const [view, download] = await Promise.all([
          storage.createSignedUrl(item.storage_path, 3600),
          storage.createSignedUrl(item.storage_path, 3600, { download: item.file_name || true }),
        ])
        return { ...item, viewUrl: view.data?.signedUrl || null, downloadUrl: download.data?.signedUrl || null, linkError: view.error?.message || download.error?.message || '' }
      }))
      if (disposed || state.study.module !== module) return
      state.study.resources = resources
      const failed = resources.find((item) => item.linkError)
      if (failed) state.study.resourceError = `A lecture file could not be opened: ${failed.linkError}`
    } catch (error) {
      if (!disposed) state.study.resourceError = error?.message || 'Resources could not be loaded. Check your connection and access policies.'
    } finally {
      if (!disposed) {
        state.study.resourceLoading = false
        render()
      }
    }
  }
  async function saveName() {
    state.settingsMessage = ''
    const nextName = state.profileName.trim()
    if (nextName.length < 2) { state.settingsMessage = 'Please enter a name with at least 2 characters.'; render(); return }
    state.saving = true; render()
    try {
      const { error } = await supabase.auth.updateUser({ data: { full_name: nextName } })
      state.settingsMessage = error ? error.message : 'Your profile name has been updated.'
    } catch { state.settingsMessage = 'Your profile could not be updated. Please try again.' }
    finally { state.saving = false; render() }
  }
  async function saveAvatar() {
    state.settingsMessage = ''
    const file = state.avatarFile
    if (!file) { state.settingsMessage = 'Choose an image to upload.'; render(); return }
    if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)) { state.settingsMessage = 'Choose a JPEG, PNG, WebP, or GIF image.'; render(); return }
    if (file.size > 5 * 1024 * 1024) { state.settingsMessage = 'Choose an image smaller than 5 MB.'; render(); return }
    state.saving = true; render()
    try {
      const extension = { 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp', 'image/gif':'gif' }[file.type]
      const path = `${user.id}/${crypto.randomUUID()}.${extension}`
      const { error: uploadError } = await supabase.storage.from('profile-avatars').upload(path, file, { contentType: file.type, cacheControl: '0' })
      if (uploadError) { state.settingsMessage = uploadError.message; return }
      const { error: profileError } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', user.id)
      if (profileError) { state.settingsMessage = 'The image uploaded, but its profile link could not be saved. Please try saving again.'; return }
      state.avatarPath = path
      const { data } = await supabase.storage.from('profile-avatars').createSignedUrl(path, 3600)
      state.avatarUrl = data?.signedUrl || ''
      state.avatarFile = null
      state.settingsMessage = 'Your profile picture has been saved.'
      scheduleAvatarRefresh()
    } catch { state.settingsMessage = 'Your profile picture could not be saved. Please try again.' }
    finally { state.saving = false; render() }
  }
  async function saveStudyProfile() {
    state.settingsMessage = ''
    const year = Number(state.academicYearDraft)
    if (!disciplines.includes(state.disciplineDraft)) { state.settingsMessage = 'Choose an engineering discipline.'; render(); return }
    if (!Number.isInteger(year) || year < 1 || year > 5) { state.settingsMessage = 'Choose your current year of study.'; render(); return }
    if (!['normal','extended'].includes(state.programmeTypeDraft)) { state.settingsMessage = 'Choose your programme.'; render(); return }
    state.saving = true; render()
    try {
      const profile = { discipline: state.disciplineDraft, academic_year: year, programme_type: state.programmeTypeDraft }
      const { error } = await supabase.auth.updateUser({ data: profile })
      if (error) { state.settingsMessage = error.message; return }
      state.discipline = profile.discipline; state.academicYear = profile.academic_year; state.programmeType = profile.programme_type
      state.study.discipline = profile.discipline; state.study.year = [1,2].includes(year) ? String(year) : ''
      state.study.programmeType = profile.programme_type
      const { error: profileError } = await supabase.from('profiles').update(profile).eq('id', user.id)
      state.settingsMessage = profileError
        ? 'Your study profile is saved to your KWATHA account, but the profile table needs the latest migration.'
        : 'Your study profile has been saved.'
      if (state.tab === 'study-hub') loadEngineeringUpdates()
    } catch { state.settingsMessage = 'Your study profile could not be saved. Please try again.' }
    finally { state.saving = false; render() }
  }
  async function sendPasswordReset() {
    state.settingsMessage = ''
    if (!user.email) { state.settingsMessage = 'There is no email address on this account.'; render(); return }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(user.email, { redirectTo: window.location.origin })
      state.settingsMessage = error ? error.message : 'Password reset instructions have been sent to your email.'
    } catch { state.settingsMessage = 'The password reset link could not be sent. Please try again.' }
    render()
  }
  function scheduleAvatarRefresh() {
    if (avatarTimer) clearInterval(avatarTimer)
    if (!state.avatarPath) return
    const load = async () => {
      const { data, error } = await supabase.storage.from('profile-avatars').createSignedUrl(state.avatarPath, 3600)
      if (!disposed && !error) { state.avatarUrl = data?.signedUrl || ''; render() }
    }
    load()
    avatarTimer = setInterval(load, 55 * 60 * 1000)
  }
  async function submitLoanApplication(event) {
    event.preventDefault()
    const l = state.loan, form = l.form
    l.error = ''; l.notice = ''
    const product = l.products.find((item) => item.id === form.productId) || l.products[0]
    if (!product) l.error = 'Choose an available loan product.'
    const required = product?.required_documents || []
    const missing = required.filter((type) => !l.files[type])
    if (!l.error && missing.length) l.error = `Upload each required document: ${missing.map((type) => documentTypes.find(([value]) => value === type)?.[1] || type).join(', ')}.`
    const invalid = Object.values(l.files).find((file) => file && (!['application/pdf','image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024))
    if (!l.error && invalid) l.error = 'Supporting documents must be PDF, JPEG, PNG, or WebP files no larger than 10 MB.'
    let estimate = null
    try { if (product && form.requestedAmount && form.repaymentMonths) estimate = calculateLoanTerms({ principal: form.requestedAmount, annualRatePercent: product.annual_rate_percent, fixedFee: product.fixed_fee, months: form.repaymentMonths }) } catch { /* Validation message below. */ }
    if (!l.error && (!estimate || estimate.principal < Number(product.minimum_amount) || estimate.principal > Number(product.maximum_amount))) l.error = 'Enter an amount within this product’s limits and choose a repayment period.'
    const profile = l.profile
    if (!l.error && (!form.institution.trim() || !form.studentNumber.trim() || !form.purpose.trim() || !form.employmentStatus
      || form.monthlyIncome === '' || form.monthlyExpenses === '' || (!profile?.phone_number && !form.phone.trim())
      || !(profile?.discipline || form.discipline) || !(profile?.academic_year || form.academicYear) || !(profile?.programme_type || form.programmeType))) {
      l.error = 'Complete all required application fields before continuing.'
    }
    if (l.error) { render(); return }
    l.saving = true; render()
    try {
      const { data: application, error } = await supabase.from('loan_applications').insert({
        student_id: user.id, product_id: product.id, contact_phone: profile?.phone_number ? null : form.phone.trim(),
        institution: form.institution.trim(), student_number: form.studentNumber.trim(), discipline: profile?.discipline || form.discipline,
        academic_year: Number(profile?.academic_year || form.academicYear), programme_type: profile?.programme_type || form.programmeType,
        requested_amount: estimate.principal, purpose: form.purpose.trim(), repayment_months: Number(form.repaymentMonths),
        employment_status: form.employmentStatus, monthly_income: Number(form.monthlyIncome), other_monthly_income: Number(form.otherMonthlyIncome || 0),
        monthly_expenses: Number(form.monthlyExpenses), existing_monthly_obligations: Number(form.existingMonthlyObligations || 0),
      }).select('id, application_number').single()
      if (error) throw error
      for (const [type, file] of Object.entries(l.files)) {
        if (!file) continue
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
        const path = `${user.id}/${application.id}/${crypto.randomUUID()}-${safeName}`
        const { error: uploadError } = await supabase.storage.from('loan-documents').upload(path, file, { contentType: file.type, upsert: false })
        if (uploadError) throw new Error(`Could not upload ${file.name}: ${uploadError.message}`)
        const { error: documentError } = await supabase.from('loan_documents').insert({ student_id: user.id, application_id: application.id, document_type: type, storage_path: path, file_name: file.name, content_type: file.type, file_size_bytes: file.size, uploaded_by: user.id })
        if (documentError) {
          await supabase.storage.from('loan-documents').remove([path])
          throw new Error(`The file uploaded but its secure document record could not be saved: ${documentError.message}`)
        }
      }
      const { error: submitError } = await supabase.rpc('submit_loan_application', { p_application_id: application.id })
      if (submitError) throw new Error(`Draft ${application.application_number} and its documents are saved, but submission failed: ${submitError.message}`)
      l.notice = `Application ${application.application_number} submitted successfully.`
      l.files = {}; l.form = { ...initialLoanForm }; await loadLoanData(); l.view = 'applications'
    } catch (error) { l.error = error?.message || 'The loan application could not be submitted.' }
    finally { l.saving = false; render() }
  }
  async function cancelApplication(id) {
    const l = state.loan; l.error = ''; l.notice = ''
    try {
      const { error } = await supabase.rpc('cancel_loan_application', { p_application_id: id })
      if (error) throw error
      l.notice = 'Application cancelled.'
      await loadLoanData()
    } catch (error) { l.error = error?.message || 'The application could not be cancelled.' }
    render()
  }
  async function resubmitApplication(event, id) {
    event.preventDefault()
    const l = state.loan; l.error = ''; l.notice = ''
    const response = (l.responses[id] || '').trim()
    const selected = documentTypes.map(([type]) => [type, l.additionalFiles[`${id}:${type}`]]).filter(([,file]) => file)
    if (!response || !selected.length) { l.error = 'Write a response and attach at least one requested supporting document before resubmitting.'; render(); return }
    if (selected.some(([,file]) => !['application/pdf','image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)) {
      l.error = 'Supporting documents must be PDF, JPEG, PNG, or WebP files no larger than 10 MB.'; render(); return
    }
    l.saving = true; render()
    try {
      const { error } = await supabase.from('loan_applications').update({ additional_information_response: response }).eq('id', id)
      if (error) throw error
      for (const [type,file] of selected) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
        const path = `${user.id}/${id}/${crypto.randomUUID()}-${safeName}`
        const { error: uploadError } = await supabase.storage.from('loan-documents').upload(path, file, { contentType: file.type, upsert: false })
        if (uploadError) throw new Error(`Could not upload ${file.name}: ${uploadError.message}`)
        const { error: docError } = await supabase.from('loan_documents').insert({ student_id: user.id, application_id: id, document_type: type, storage_path: path, file_name: file.name, content_type: file.type, file_size_bytes: file.size, uploaded_by: user.id })
        if (docError) {
          await supabase.storage.from('loan-documents').remove([path])
          throw new Error(`The file uploaded but its secure document record could not be saved: ${docError.message}`)
        }
      }
      const { error: submitError } = await supabase.rpc('resubmit_loan_application', { p_application_id: id })
      if (submitError) throw new Error(`Your response and files are saved, but resubmission failed: ${submitError.message}`)
      const app = l.applications.find((item) => item.id === id)
      l.notice = `Application ${app?.application_number || ''} resubmitted for review.`
      l.responses[id] = ''
      for (const key of Object.keys(l.additionalFiles)) if (key.startsWith(`${id}:`)) delete l.additionalFiles[key]
      await loadLoanData()
    } catch (error) { l.error = error?.message || 'The additional information could not be submitted.' }
    finally { l.saving = false; render() }
  }
  async function acknowledgeAgreement(id) {
    const l = state.loan; l.error = ''; l.notice = ''
    try {
      const { error } = await supabase.rpc('accept_loan_agreement', { p_loan_id: id })
      if (error) throw error
      l.notice = 'Agreement acknowledgement recorded. This does not mean funds have been transferred.'
      await loadLoanData()
    } catch (error) { l.error = error?.message || 'The agreement acknowledgement could not be recorded.' }
    render()
  }
  function downloadStatement(loan) {
    const schedule = state.loan.schedules.filter((item) => item.loan_id === loan.id)
    const payments = state.loan.repayments.filter((item) => item.loan_id === loan.id)
    const rows = [['KWATHA loan statement',loan.id],['Status',loan.status],['Principal',loan.principal],['Finance charge',loan.finance_charge],['Total repayment',loan.total_repayment],['Outstanding balance',loan.outstanding_balance],[],['Instalment','Due date','Amount due','Amount paid','Status'],...schedule.map((x) => [x.instalment_number,x.due_date,x.amount_due,x.amount_paid,x.status]),[],['Payment date','Reference','Method','Amount'],...payments.map((x) => [x.paid_at,x.payment_reference,x.payment_method,x.amount])]
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"','""')}"`).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `kwatha-loan-statement-${loan.id}.csv`; anchor.click(); URL.revokeObjectURL(url)
  }
  function onInput(event) {
    const target = event.target
    if (target.dataset.loanField) {
      state.loan.form[target.dataset.loanField] = target.value
      if (target.dataset.loanField === 'productId') {
        const product = state.loan.products.find((item) => item.id === target.value)
        state.loan.form.requestedAmount = ''
        state.loan.form.repaymentMonths = product ? String(product.minimum_repayment_months) : ''
      }
      scheduleRender()
      return
    }
    if (target.dataset.response) { state.loan.responses[target.dataset.response] = target.value; return }
    if (target.dataset.focus === 'serviceQuery') state.query = target.value
    else if (target.dataset.focus === 'requestDraft') { state.requestDraft = target.value; state.requestError = '' }
    else if (target.dataset.focus === 'studyQuery') state.study.query = target.value
    else if (target.dataset.focus === 'profileName') state.profileName = target.value
    else if (target.dataset.focus === 'disciplineDraft') { state.disciplineDraft = target.value; state.programmeTypeDraft = '' }
    else if (target.dataset.focus === 'programmeTypeDraft') state.programmeTypeDraft = target.value
    else if (target.dataset.focus === 'academicYearDraft') state.academicYearDraft = target.value
    else if (target.dataset.focus === 'customColor') { state.accent = target.value; persistPreferences() }
    else if (target.dataset.focus === 'emailUpdates') { state.emailUpdates = target.checked; persistPreferences() }
    else if (target.dataset.focus === 'productNews') { state.productNews = target.checked; persistPreferences() }
    else return
    scheduleRender()
  }
  function onChange(event) {
    const target = event.target
    if (target.dataset.focus === 'requestFile') { state.requestFile = target.files?.[0] || null; state.requestError = ''; render(); return }
    if (target.dataset.loanFile) { state.loan.files[target.dataset.loanFile] = target.files?.[0] || null; scheduleRender(); return }
    if (target.dataset.additionalFile) { state.loan.additionalFiles[target.dataset.additionalFile] = target.files?.[0] || null; scheduleRender(); return }
    if (target.id === 'profile-picture') { state.avatarFile = target.files?.[0] || null; scheduleRender(); return }
    if (target.dataset.focus?.startsWith('catalogue')) {
      const key = target.dataset.focus
      if (key === 'catalogueDiscipline') state.study.discipline = target.value
      if (key === 'catalogueProgramme') state.study.programmeType = target.value
      if (key === 'catalogueYear') state.study.year = target.value
      if (key === 'catalogueSemester') state.study.semester = target.value
      scheduleRender()
      if (key === 'catalogueDiscipline') loadEngineeringUpdates()
      return
    }
    if (target.dataset.ack) { state.loan.acknowledgements[target.dataset.ack] = target.checked; scheduleRender(); return }
  }
  function onClick(event) {
    const control = event.target.closest('[data-action]')
    if (!control || !container.contains(control)) return
    const action = control.dataset.action
    if (action === 'tab') {
      state.tab = control.dataset.tab
      state.menuOpen = false
      if (state.tab === 'notifications') state.noticeRead = true
      render()
      if (state.tab === 'study-hub') loadEngineeringUpdates()
      if (state.tab === 'loans' && state.loan.loading) {
        loadLoanData().catch((error) => { state.loan.error = error?.message || 'Loan information could not be loaded.' })
          .finally(() => { state.loan.loading = false; render() })
      }
    } else if (action === 'service') {
      const service = services.find((item) => item.id === control.dataset.id)
      if (service?.id === 'education') { state.query = ''; state.tab = 'study-hub'; state.menuOpen = false; render(); loadEngineeringUpdates() }
      else if (service?.id === 'loans') {
        state.tab = 'loans'; state.menuOpen = false; render()
        if (state.loan.loading) loadLoanData().catch((error) => { state.loan.error = error?.message || 'Loan information could not be loaded.' }).finally(() => { state.loan.loading = false; render() })
      } else if (service) { state.selectedService = service; state.requestDraft = ''; state.requestFile = null; state.requestError = ''; render() }
    } else if (action === 'menu-toggle') { state.menuOpen = !state.menuOpen; render() }
    else if (action === 'close-menu') { if ((control.classList.contains('menu-backdrop') && event.target === control) || control.closest('.menu-drawer-heading')) { state.menuOpen = false; render() } }
    else if (action === 'clear-query') { state.query = ''; render() }
    else if (action === 'refresh-requests') loadServiceRequests()
    else if (action === 'close-service') { if (state.requestSaving) return; if ((control.classList.contains('modal-backdrop') && event.target === control) || control.classList.contains('modal-close')) { state.selectedService = null; state.requestDraft = ''; state.requestFile = null; state.requestError = ''; render() } }
    else if (action === 'theme') { state.theme = control.dataset.value; persistPreferences(); render() }
    else if (action === 'accent') { state.accent = control.dataset.value; persistPreferences(); render() }
    else if (action === 'password-reset') sendPasswordReset()
    else if (action === 'signout') { if (typeof onSignOut === 'function') onSignOut() }
    else if (action === 'open-module') {
      const modules = searchModules(state.study.query, { discipline: state.study.discipline, academicYear: state.study.year, semester: state.study.semester, programmeType: state.study.programmeType }).filter((item) => [1,2].includes(item.academicYear))
      const module = modules[Number(control.dataset.index)]
      if (module) { state.study.module = module; state.study.preview = null; render(); loadModuleResources(module) }
    } else if (action === 'back-curriculum') { state.study.module = null; state.study.preview = null; render() }
    else if (action === 'preview-resource') {
      state.study.preview = state.study.resources.find((item) => String(item.id) === control.dataset.id) || null
      render()
    } else if (action === 'close-preview') {
      if ((control.classList.contains('module-preview-backdrop') && event.target === control) || control.tagName === 'BUTTON') { state.study.preview = null; render() }
    } else if (action === 'loan-view') { state.loan.view = control.dataset.view; state.loan.error = ''; state.loan.notice = ''; render() }
    else if (action === 'cancel-application') cancelApplication(control.dataset.id)
    else if (action === 'acknowledge') acknowledgeAgreement(control.dataset.id)
    else if (action === 'statement') {
      const loan = state.loan.loans.find((item) => String(item.id) === control.dataset.id)
      if (loan) downloadStatement(loan)
    }
  }
  function onSubmit(event) {
    const form = event.target
    const kind = form.dataset.form
    if (!kind) return
    event.preventDefault()
    if (kind === 'name') saveName()
    else if (kind === 'service-request') submitServiceRequest(form)
    else if (kind === 'avatar') saveAvatar()
    else if (kind === 'study-profile') saveStudyProfile()
    else if (kind === 'loan-apply') submitLoanApplication(event)
    else if (kind === 'loan-additional') resubmitApplication(event, form.dataset.application)
  }
  function onKeydown(event) {
    if (event.key === 'Escape') {
      if (state.study.preview) { state.study.preview = null; render() }
      else if (state.selectedService && !state.requestSaving) { state.selectedService = null; state.requestDraft = ''; state.requestFile = null; state.requestError = ''; render() }
      else if (state.menuOpen) { state.menuOpen = false; render() }
    }
  }

  container.addEventListener('input', onInput)
  container.addEventListener('change', onChange)
  container.addEventListener('click', onClick)
  container.addEventListener('submit', onSubmit)
  window.addEventListener('keydown', onKeydown)
  render()
  loadServiceRequests()
  if (user.id) {
    supabase.from('profiles').select('avatar_path').eq('id', user.id).single().then(({ data, error }) => {
      if (!disposed && !error) { state.avatarPath = data?.avatar_path || ''; scheduleAvatarRefresh() }
    }).catch(() => {})
  }
  clockTimer = setInterval(() => { if (!disposed && state.tab === 'home') render() }, 60_000)
  return function cleanupStudentDashboard() {
    if (disposed) return
    disposed = true
    if (avatarTimer) clearInterval(avatarTimer)
    if (clockTimer) clearInterval(clockTimer)
    if (renderTimer) clearTimeout(renderTimer)
    window.removeEventListener('keydown', onKeydown)
    container.removeEventListener('input', onInput)
    container.removeEventListener('change', onChange)
    container.removeEventListener('click', onClick)
    container.removeEventListener('submit', onSubmit)
    injectedStyles.forEach((link) => link.remove())
    container.replaceChildren()
  }
}
