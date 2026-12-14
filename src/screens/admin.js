import { supabase } from '../lib/supabase.js'
import { disciplines } from '../data/disciplines.js'
import { formatNad } from '../domain/loanCalculations.js'

const sections = [
  ['overview', 'Overview'],
  ['students', 'Students'],
  ['managers', 'Managers'],
  ['resources', 'Resources'],
  ['updates', 'Updates'],
  ['service-requests', 'Service requests'],
  ['loans', 'Loan management'],
]

const resourceCategories = [
  ['past_papers', 'Past papers'],
  ['lecture_notes', 'Lecture notes'],
  ['videos', 'Videos'],
  ['textbooks', 'Textbooks'],
  ['study_guides', 'Study guides'],
  ['lab_manuals', 'Lab manuals'],
  ['other', 'Other resources'],
]

const requiredDocumentOptions = [
  ['identity_document', 'Identity document'],
  ['enrollment_proof', 'Proof of enrolment'],
  ['income_proof', 'Proof of income'],
  ['other', 'Other'],
]

const emptyProduct = {
  name: '',
  description: '',
  eligibility_requirements: '',
  minimum_amount: '50',
  maximum_amount: '400',
  annual_rate_percent: '',
  fixed_fee: '0',
  minimum_repayment_months: '',
  maximum_repayment_months: '',
  required_documents: ['identity_document', 'enrollment_proof', 'income_proof'],
  is_active: false,
}

function tag(name, className, text) {
  const node = document.createElement(name)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

function dateLabel(value) {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? 'Not recorded' : date.toLocaleString()
}

function append(parent, ...children) {
  for (const child of children) if (child) parent.appendChild(child)
  return parent
}

function inputValue(value) {
  return value == null ? '' : String(value)
}

async function fetchAllPages(queryFactory) {
  const rows = []
  const pageSize = 1000
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await queryFactory().range(offset, offset + pageSize - 1)
    if (error) return { data: null, error }
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) return { data: rows, error: null }
  }
}

function statusBadge(status) {
  const badge = tag('span', `loan-status loan-status-${String(status || '').toLowerCase().replaceAll(' ', '-')}`, status)
  return badge
}

export function mountAdminDashboard(container, { session, onSignOut } = {}) {
  if (!container) throw new Error('An administrator dashboard container is required.')

  const user = session?.user
  const state = {
    activeSection: 'overview',
    profiles: [],
    recentRegistrations: [],
    resources: [],
    updates: [],
    serviceRequests: [],
    serviceRequestError: '',
    counts: { student: 0, manager: 0, admin: 0 },
    loading: true,
    busy: false,
    error: '',
    notice: '',
    search: '',
    disciplineFilter: '',
    yearFilter: '',
    programmeFilter: '',
    selectedProfile: null,
    confirmation: null,
    uploadDiscipline: disciplines[0],
    uploadModule: '',
    uploadCategory: 'past_papers',
    uploadTitle: '',
    uploadDescription: '',
    uploadFile: null,
    updateTitle: '',
    updateBody: '',
    updateDiscipline: '',
    applications: [],
    products: [],
    loans: [],
    schedules: [],
    repayments: [],
    documents: [],
    disbursementAdministrators: {},
    loanLoading: true,
    loanError: '',
    loanNotice: '',
    loanQuery: '',
    loanStatusFilter: '',
    dateFrom: '',
    dateTo: '',
    selectedApplicationId: '',
    reviewReason: '',
    approvedAmount: '',
    approvedMonths: '',
    affordabilityAssessed: false,
    productForm: { ...emptyProduct, required_documents: [...emptyProduct.required_documents] },
    editingProductId: '',
    disbursementForm: { loanId: '', amount: '', date: '', reference: '', method: '' },
    repaymentForm: { scheduleId: '', amount: '', date: '', reference: '', method: '', notes: '' },
    agreementForm: { loanId: '', file: null, reviewed: false },
    defaultForm: { loanId: '', reason: '' },
  }

  const root = tag('div')
  container.replaceChildren(root)
  let inputRenderTimer = null
  let pendingInputFocus = null

  function scheduleInputRender(target, field) {
    pendingInputFocus = {
      field,
      selectionStart: typeof target.selectionStart === 'number' ? target.selectionStart : null,
      selectionEnd: typeof target.selectionEnd === 'number' ? target.selectionEnd : null,
    }
    if (inputRenderTimer) clearTimeout(inputRenderTimer)
    inputRenderTimer = setTimeout(() => {
      inputRenderTimer = null
      if (!container.contains(root)) return
      const focus = pendingInputFocus
      pendingInputFocus = null
      render()
      const replacement = root.querySelector(`[data-field="${CSS.escape(focus.field)}"]`)
      if (replacement) {
        replacement.focus()
        if (focus.selectionStart !== null && typeof replacement.setSelectionRange === 'function') {
          replacement.setSelectionRange(focus.selectionStart, focus.selectionEnd)
        }
      }
    }, 0)
  }

  function setError(message) {
    state.error = message || ''
  }

  function setNotice(message) {
    state.notice = message || ''
  }

  function setLoanError(message) {
    state.loanError = message || ''
  }

  function setLoanNotice(message) {
    state.loanNotice = message || ''
  }

  async function withServiceDocumentLinks(requests = []) {
    return Promise.all(requests.map(async (request) => {
      if (!request.document_storage_path) return { ...request, documentUrl: null, documentLinkError: '' }
      const { data, error } = await supabase.storage.from('service-request-documents').createSignedUrl(request.document_storage_path, 3600)
      return { ...request, documentUrl: data?.signedUrl || null, documentLinkError: error?.message || '' }
    }))
  }

  async function loadAdmin(initial = false) {
    if (!supabase) {
      setError('Supabase is not configured. Administrator data cannot be loaded.')
      state.loading = false
      render()
      return
    }
    if (initial) state.loading = true
    setError('')
    const [profileResult, registrationsResult, resourcesResult, updatesResult, studentCount, managerCount, adminCount] =
      await Promise.all([
        fetchAllPages(() => supabase.from('profiles').select('id, full_name, email, discipline, academic_year, programme_type, role, created_at').in('role', ['student', 'manager']).order('full_name')),
        supabase.from('profiles').select('id, full_name, email, discipline, role, created_at').order('created_at', { ascending: false }).limit(8),
        fetchAllPages(() => supabase.from('module_resources').select('id, discipline, module_name, module_code, category, title, file_name, storage_path, uploaded_by, created_at, description, content_type').order('created_at', { ascending: false })),
        fetchAllPages(() => supabase.from('engineering_updates').select('id, title, body, discipline, posted_by, created_at').order('created_at', { ascending: false })),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'student'),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'manager'),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin'),
      ])
    const failed = [profileResult, registrationsResult, resourcesResult, updatesResult, studentCount, managerCount, adminCount].find((result) => result.error)
    if (failed) setError(failed.error.message || 'The administrator data could not be loaded.')
    else {
      state.profiles = profileResult.data ?? []
      state.recentRegistrations = registrationsResult.data ?? []
      state.resources = resourcesResult.data ?? []
      state.updates = updatesResult.data ?? []
      const requestsResult = await fetchAllPages(() => supabase.from('service_requests').select('id, student_id, service_id, service_title, details, status, admin_response, created_at, document_storage_path, document_file_name, document_content_type, document_size_bytes, profiles(full_name, email)').order('created_at', { ascending: false }))
      state.serviceRequestError = requestsResult.error?.message || ''
      state.serviceRequests = await withServiceDocumentLinks(requestsResult.data ?? [])
      state.counts = {
        student: studentCount.count ?? 0,
        manager: managerCount.count ?? 0,
        admin: adminCount.count ?? 0,
      }
    }
    state.loading = false
    render()
  }

  async function loadLoans() {
    if (!supabase) {
      setLoanError('Supabase is not configured. Loan management data cannot be loaded.')
      state.loanLoading = false
      render()
      return
    }
    state.loanLoading = true
    setLoanError('')
    try {
      const [applicationsResult, productsResult, loansResult, schedulesResult, repaymentsResult, documentsResult] = await Promise.all([
        fetchAllPages(() => supabase.from('loan_applications').select('*, profiles(full_name, email)').order('created_at', { ascending: false })),
        fetchAllPages(() => supabase.from('loan_products').select('*').order('created_at', { ascending: false })),
        fetchAllPages(() => supabase.from('loans').select('*').order('created_at', { ascending: false })),
        fetchAllPages(() => supabase.from('loan_repayment_schedules').select('*').order('due_date')),
        fetchAllPages(() => supabase.from('loan_repayments').select('*').order('paid_at', { ascending: false })),
        fetchAllPages(() => supabase.from('loan_documents').select('*').order('created_at', { ascending: false })),
      ])
      const failed = [applicationsResult, productsResult, loansResult, schedulesResult, repaymentsResult, documentsResult].find((result) => result.error)
      if (failed) throw failed.error

      const documentsWithUrls = await Promise.all((documentsResult.data ?? []).map(async (document) => {
        const { data, error } = await supabase.storage.from('loan-documents').createSignedUrl(document.storage_path, 3600)
        return { ...document, signedUrl: data?.signedUrl ?? null, linkError: error?.message ?? '' }
      }))
      state.applications = applicationsResult.data ?? []
      state.products = productsResult.data ?? []
      state.loans = loansResult.data ?? []
      state.schedules = schedulesResult.data ?? []
      state.repayments = repaymentsResult.data ?? []
      state.documents = documentsWithUrls

      const ids = [...new Set(state.loans.map((loan) => loan.disbursed_by).filter(Boolean))]
      if (ids.length) {
        const { data: administrators, error } = await supabase.from('profiles').select('id, full_name, email').in('id', ids)
        if (error) throw error
        state.disbursementAdministrators = Object.fromEntries((administrators ?? []).map((profile) => [profile.id, profile]))
      } else state.disbursementAdministrators = {}
    } catch (error) {
      setLoanError(error.message || 'Loan management data could not be loaded.')
    } finally {
      state.loanLoading = false
      render()
    }
  }

  function requestConfirmation(title, message, confirmLabel, action) {
    state.confirmation = { title, message, confirmLabel, action }
    render()
  }

  function renderConfirmation() {
    if (!state.confirmation) return null
    const backdrop = tag('div', 'kwatha-modal-backdrop')
    backdrop.setAttribute('role', 'presentation')
    backdrop.dataset.action = 'confirmation-backdrop'
    const dialog = tag('section', 'kwatha-confirm-modal')
    dialog.setAttribute('role', 'alertdialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-labelledby', 'kwatha-confirm-title')
    dialog.setAttribute('aria-describedby', 'kwatha-confirm-message')
    const icon = tag('span', 'kwatha-confirm-icon', '!'); icon.setAttribute('aria-hidden', 'true')
    append(dialog, icon, tag('span', 'kwatha-confirm-eyebrow', 'KWATHA CONFIRMATION'),
      tag('h2', null, state.confirmation.title),
      tag('p', null, state.confirmation.message))
    dialog.querySelector('h2').id = 'kwatha-confirm-title'
    dialog.querySelector('p').id = 'kwatha-confirm-message'
    const actions = tag('div', 'kwatha-confirm-actions')
    const cancel = tag('button', 'kwatha-confirm-cancel', 'Cancel'); cancel.type = 'button'; cancel.dataset.action = 'confirmation-cancel'
    const confirm = tag('button', 'kwatha-confirm-destructive', state.confirmation.confirmLabel); confirm.type = 'button'; confirm.dataset.action = 'confirmation-confirm'
    append(actions, cancel, confirm); append(dialog, actions); append(backdrop, dialog)
    window.setTimeout(() => cancel.focus(), 0)
    return backdrop
  }

  function statCard(label, value, note) {
    const card = tag('article', 'admin-stat-card')
    append(card, tag('span', null, label), tag('strong', null, value), tag('small', null, note))
    return card
  }

  function renderHeader(main) {
    const header = tag('header', 'role-dashboard-header')
    const brand = tag('a', 'role-dashboard-brand', 'KWATHA ')
    brand.href = '#admin'
    brand.setAttribute('aria-label', 'KWATHA Administrator Dashboard')
    append(brand, tag('span', null, 'ADMINISTRATION'))
    const account = tag('div', 'role-dashboard-account')
    append(account, tag('span', null, user?.email || ''))
    const out = tag('button', null, 'Sign out'); out.type = 'button'; out.dataset.action = 'sign-out'
    append(account, out); append(header, brand, account); append(main, header)
  }

  function renderOverview() {
    const fragment = document.createDocumentFragment()
    const stats = tag('div', 'admin-stats-grid')
    append(stats,
      statCard('Students', state.loading ? '—' : state.counts.student, 'Accounts with student access'),
      statCard('Managers', state.loading ? '—' : state.counts.manager, 'Accounts with resource access'),
      statCard('Administrators', state.loading ? '—' : state.counts.admin, 'Accounts with admin access'),
      statCard('Engineering disciplines', disciplines.length, 'Disciplines in the curriculum catalog'))
    append(fragment, stats)

    const grid = tag('div', 'admin-overview-grid')
    const registrations = tag('section', 'admin-panel')
    const head1 = tag('div', 'admin-panel-heading')
    append(head1, append(tag('div'), tag('span', null, 'ACCOUNT ACTIVITY'), tag('h2', null, 'Recent registrations')))
    const manage = tag('button', null, 'Manage students'); manage.dataset.action = 'nav'; manage.dataset.section = 'students'
    append(head1, manage)
    append(registrations, head1)
    if (state.recentRegistrations.length) {
      const list = tag('div', 'admin-list')
      for (const profile of state.recentRegistrations) {
        const row = tag('article', 'admin-list-row')
        const avatar = tag('span', 'admin-avatar', (profile.full_name || profile.email || 'K').slice(0, 1).toUpperCase())
        const info = tag('div')
        append(info, tag('strong', null, profile.full_name || 'Name not provided'), tag('small', null, profile.email || 'Email not available'))
        append(row, avatar, info, tag('span', 'admin-role-chip', profile.role), tag('time', null, dateLabel(profile.created_at)))
        append(list, row)
      }
      append(registrations, list)
    } else append(registrations, tag('p', 'admin-empty', 'No registration records are available.'))

    const activity = tag('section', 'admin-panel')
    append(activity, append(tag('div', 'admin-panel-heading'), append(tag('div'), tag('span', null, 'PLATFORM EVENTS'), tag('h2', null, 'Recent activity'))))
    const recentActivity = [
      ...state.resources.map((item) => ({ id: `resource-${item.id}`, type: 'Resource uploaded', title: item.title, detail: `${item.module_name} · ${item.discipline}`, created_at: item.created_at })),
      ...state.updates.map((item) => ({ id: `update-${item.id}`, type: 'Engineering update', title: item.title, detail: item.discipline || 'All engineering students', created_at: item.created_at })),
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 8)
    if (recentActivity.length) {
      const list = tag('div', 'admin-list')
      for (const item of recentActivity) {
        const row = tag('article', 'admin-activity-row')
        append(row, tag('span', 'admin-activity-dot'))
        const info = tag('div')
        append(info, tag('small', null, item.type), tag('strong', null, item.title), tag('span', null, item.detail), tag('time', null, dateLabel(item.created_at)))
        append(row, info); append(list, row)
      }
      append(activity, list)
    } else append(activity, tag('p', 'admin-empty', 'No resource or update activity is recorded.'))
    append(grid, registrations, activity); append(fragment, grid)
    return fragment
  }

  function renderPeople() {
    const section = tag('section', 'admin-panel')
    const heading = tag('div', 'admin-panel-heading')
    const title = append(tag('div'), tag('span', null, 'ACCOUNT DIRECTORY'), tag('h2', null, state.activeSection === 'managers' ? 'Manager access' : 'Student accounts'))
    const count = tag('span', 'admin-result-count')
    const query = state.search.trim().toLowerCase()
    const filtered = state.profiles.filter((profile) => {
      const matchesSearch = !query || `${profile.full_name || ''} ${profile.email || ''}`.toLowerCase().includes(query)
      const matchesDiscipline = !state.disciplineFilter || profile.discipline === state.disciplineFilter
      const matchesYear = !state.yearFilter || String(profile.academic_year ?? '') === state.yearFilter
      const matchesProgramme = !state.programmeFilter || profile.programme_type === state.programmeFilter
      const matchesSection = state.activeSection === 'managers' ? profile.role === 'manager' : state.activeSection === 'students' ? profile.role === 'student' : true
      return matchesSearch && matchesDiscipline && matchesYear && matchesProgramme && matchesSection
    })
    count.textContent = `${filtered.length} shown`
    append(heading, title, count); append(section, heading)

    const filters = tag('div', 'admin-filters')
    const searchLabel = tag('label', null, 'Search'); const searchInput = tag('input'); searchInput.placeholder = 'Name or email'; searchInput.dataset.field = 'search'; searchInput.value = state.search
    append(searchLabel, searchInput)
    const disciplineLabel = tag('label', null, 'Discipline'); const disciplineSelect = tag('select'); disciplineSelect.dataset.field = 'disciplineFilter'
    append(disciplineSelect, tag('option', null, 'All disciplines')).firstChild.value = ''
    for (const item of disciplines) { const option = tag('option', null, item); option.value = item; option.selected = state.disciplineFilter === item; append(disciplineSelect, option) }
    append(disciplineLabel, disciplineSelect)
    const yearLabel = tag('label', null, 'Academic year'); const yearSelect = tag('select'); yearSelect.dataset.field = 'yearFilter'
    append(yearSelect, tag('option', null, 'All years')).firstChild.value = ''
    for (let year = 1; year <= 5; year += 1) { const option = tag('option', null, `Year ${year}`); option.value = String(year); option.selected = state.yearFilter === String(year); append(yearSelect, option) }
    append(yearLabel, yearSelect)
    const programmeLabel = tag('label', null, 'Programme'); const programmeSelect = tag('select'); programmeSelect.dataset.field = 'programmeFilter'
    append(programmeSelect, tag('option', null, 'All programmes')).firstChild.value = ''
    for (const [value, label] of [['normal', 'Normal'], ['extended', 'Extended']]) { const option = tag('option', null, label); option.value = value; option.selected = state.programmeFilter === value; append(programmeSelect, option) }
    append(programmeLabel, programmeSelect)
    append(filters, searchLabel, disciplineLabel, yearLabel, programmeLabel); append(section, filters)

    if (state.loading) append(section, tag('p', 'admin-empty', 'Loading accounts…'))
    else if (filtered.length) {
      const wrap = tag('div', 'admin-table-wrap'); const table = tag('table', 'admin-table')
      const thead = tag('thead'); append(thead, append(tag('tr'), ...['Student', 'Discipline', 'Year / programme', 'Role', 'Access'].map((label) => tag('th', null, label))))
      table.appendChild(thead); const tbody = tag('tbody')
      for (const profile of filtered) {
        const tr = tag('tr')
        const student = tag('td'); const person = tag('button', 'admin-person-link'); person.dataset.action = 'profile'; person.dataset.profileId = profile.id
        append(person, tag('strong', null, profile.full_name || 'Name not provided'), tag('small', null, profile.email || 'Email not available')); append(student, person)
        const discipline = tag('td', null, profile.discipline || 'Not set')
        const year = tag('td', null, profile.academic_year ? `Year ${profile.academic_year}` : 'Not set')
        append(year, tag('small', 'admin-table-subline', profile.programme_type || 'Programme not set'))
        const role = tag('td'); append(role, tag('span', `admin-role-chip role-${profile.role}`, profile.role))
        const access = tag('td'); const action = tag('button', 'admin-row-action', profile.role === 'manager' ? 'Remove manager' : 'Make manager')
        action.disabled = state.busy; action.dataset.action = 'manager-access'; action.dataset.profileId = profile.id; append(access, action)
        append(tr, student, discipline, year, role, access); append(tbody, tr)
      }
      append(table, tbody); append(wrap, table); append(section, wrap)
    } else append(section, tag('p', 'admin-empty', 'No accounts match these filters.'))
    return section
  }

  function renderResources() {
    const fragment = document.createDocumentFragment()
    const form = tag('form', 'admin-panel admin-upload-form'); form.dataset.form = 'resource-upload'
    const heading = tag('div', 'admin-panel-heading')
    append(heading, append(tag('div'), tag('span', null, 'ENGINEERING LIBRARY'), tag('h2', null, 'Upload a resource')))
    append(form, heading)
    const grid = tag('div', 'admin-upload-grid')

    const disciplineLabel = tag('label', null, 'Discipline'); const discipline = tag('select'); discipline.dataset.field = 'uploadDiscipline'
    for (const item of disciplines) { const option = tag('option', null, item); option.selected = state.uploadDiscipline === item; append(discipline, option) }
    append(disciplineLabel, discipline)
    const moduleLabel = tag('label', null, 'Module name'); const module = tag('input'); module.required = true; module.dataset.field = 'uploadModule'; module.value = state.uploadModule; module.placeholder = 'Enter module name'; append(moduleLabel, module)
    const categoryLabel = tag('label', null, 'Category'); const category = tag('select'); category.dataset.field = 'uploadCategory'
    for (const [value, label] of resourceCategories) { const option = tag('option', null, label); option.value = value; option.selected = state.uploadCategory === value; append(category, option) }
    append(categoryLabel, category)
    const titleLabel = tag('label', null, 'Title'); const title = tag('input'); title.dataset.field = 'uploadTitle'; title.value = state.uploadTitle; title.placeholder = 'Optional title'; append(titleLabel, title)
    const descriptionLabel = tag('label', 'admin-upload-description', 'Description'); const description = tag('textarea'); description.rows = 2; description.dataset.field = 'uploadDescription'; description.value = state.uploadDescription; description.placeholder = 'Optional details for students'; append(descriptionLabel, description)
    const fileLabel = tag('label', null, 'File'); const file = tag('input'); file.type = 'file'; file.required = true; file.dataset.field = 'uploadFile'; append(fileLabel, file)
    append(grid, disciplineLabel, moduleLabel, categoryLabel, titleLabel, descriptionLabel, fileLabel); append(form, grid)
    const submit = tag('button', 'role-dashboard-button', state.busy ? 'Uploading…' : 'Upload and share'); submit.type = 'submit'; submit.disabled = state.busy; append(form, submit)
    append(fragment, form)

    const panel = tag('section', 'admin-panel')
    const listHeading = tag('div', 'admin-panel-heading')
    append(listHeading, append(tag('div'), tag('span', null, 'ENGINEERING LIBRARY'), tag('h2', null, 'Uploaded resources')), tag('span', 'admin-result-count', `${state.resources.length} total`))
    append(panel, listHeading)
    if (state.resources.length) {
      const wrap = tag('div', 'admin-table-wrap'); const table = tag('table', 'admin-table')
      const thead = tag('thead'); append(thead, append(tag('tr'), ...['Resource', 'Discipline / module', 'Category', 'Added', ''].map((label) => tag('th', null, label))))
      append(table, thead); const tbody = tag('tbody')
      for (const resource of state.resources) {
        const tr = tag('tr')
        const resourceCell = tag('td'); append(resourceCell, tag('strong', null, resource.title), tag('small', 'admin-table-subline', resource.file_name))
        const moduleCell = tag('td', null, resource.discipline); append(moduleCell, tag('small', 'admin-table-subline', resource.module_code || resource.module_name))
        const categoryCell = tag('td', null, String(resource.category).replaceAll('_', ' '))
        const dateCell = tag('td', null, dateLabel(resource.created_at))
        const deleteCell = tag('td'); const remove = tag('button', 'admin-delete-button', 'Delete'); remove.disabled = state.busy; remove.dataset.action = 'delete-resource'; remove.dataset.resourceId = resource.id; append(deleteCell, remove)
        append(tr, resourceCell, moduleCell, categoryCell, dateCell, deleteCell); append(tbody, tr)
      }
      append(table, tbody); append(wrap, table); append(panel, wrap)
    } else append(panel, tag('p', 'admin-empty', 'No uploaded resources are recorded.'))
    append(fragment, panel)
    return fragment
  }

  function renderUpdates() {
    const fragment = document.createDocumentFragment()
    const form = tag('form', 'admin-panel admin-update-form'); form.dataset.form = 'publish-update'
    const heading = tag('div', 'admin-panel-heading')
    append(heading, append(tag('div'), tag('span', null, 'STUDENT COMMUNICATION'), tag('h2', null, 'Publish an announcement')))
    append(form, heading)
    const fields = tag('div', 'admin-update-fields')
    const audienceLabel = tag('label', null, 'Audience'); const audience = tag('select'); audience.dataset.field = 'updateDiscipline'
    const all = tag('option', null, 'All engineering students'); all.value = ''; all.selected = !state.updateDiscipline; append(audience, all)
    for (const item of disciplines) { const option = tag('option', null, item); option.selected = state.updateDiscipline === item; append(audience, option) }
    append(audienceLabel, audience)
    const titleLabel = tag('label', null, 'Title'); const title = tag('input'); title.required = true; title.maxLength = 140; title.dataset.field = 'updateTitle'; title.value = state.updateTitle; append(titleLabel, title)
    const bodyLabel = tag('label', null, 'Message'); const body = tag('textarea'); body.required = true; body.rows = 4; body.dataset.field = 'updateBody'; body.value = state.updateBody; append(bodyLabel, body)
    append(fields, audienceLabel, titleLabel, bodyLabel); append(form, fields)
    const submit = tag('button', 'role-dashboard-button', state.busy ? 'Publishing…' : 'Publish update'); submit.type = 'submit'; submit.disabled = state.busy; append(form, submit)
    append(fragment, form)

    const panel = tag('section', 'admin-panel')
    const listHeading = tag('div', 'admin-panel-heading')
    append(listHeading, append(tag('div'), tag('span', null, 'STUDENT COMMUNICATION'), tag('h2', null, 'Engineering updates')), tag('span', 'admin-result-count', `${state.updates.length} total`))
    append(panel, listHeading, tag('p', 'admin-support-note', 'Editing is unavailable because the current database permissions support publishing and deletion only.'))
    if (state.updates.length) {
      const list = tag('div', 'admin-update-list')
      for (const update of state.updates) {
        const card = tag('article', 'admin-update-card'); const copy = tag('div')
        append(copy, tag('span', null, `${update.discipline || 'All engineering students'} · ${dateLabel(update.created_at)}`), tag('h3', null, update.title), tag('p', null, update.body))
        const remove = tag('button', 'admin-delete-button', 'Delete'); remove.disabled = state.busy; remove.dataset.action = 'delete-update'; remove.dataset.updateId = update.id
        append(card, copy, remove); append(list, card)
      }
      append(panel, list)
    } else append(panel, tag('p', 'admin-empty', 'No engineering updates are recorded.'))
    append(fragment, panel)
    return fragment
  }

  function makeLabel(labelText, control) {
    const label = tag('label', null, labelText)
    append(label, control)
    return label
  }

  function filteredApplications() {
    const needle = state.loanQuery.trim().toLowerCase()
    return state.applications.filter((application) => {
      const matchesQuery = !needle || [
        application.application_number, application.applicant_name, application.applicant_email,
        application.student_number, application.profiles?.full_name, application.profiles?.email,
      ].some((value) => value?.toLowerCase().includes(needle))
      const created = new Date(application.created_at)
      const matchesFrom = !state.dateFrom || created >= new Date(`${state.dateFrom}T00:00:00`)
      const matchesTo = !state.dateTo || created < new Date(`${state.dateTo}T23:59:59.999`)
      return matchesQuery && (!state.loanStatusFilter || application.status === state.loanStatusFilter) && matchesFrom && matchesTo
    })
  }

  function renderLoanMetrics() {
    const today = new Date().toISOString().slice(0, 10)
    const overdueSchedules = state.schedules.filter((schedule) => schedule.due_date < today && Number(schedule.amount_paid) < Number(schedule.amount_due))
    const buckets = new Map()
    for (const application of state.applications) {
      const month = String(application.created_at || '').slice(0, 7)
      if (!month) continue
      const bucket = buckets.get(month) || { month, applications: 0, approved: 0, declined: 0 }
      bucket.applications += 1
      if (application.decision === 'Approved') bucket.approved += 1
      if (application.decision === 'Declined') bucket.declined += 1
      buckets.set(month, bucket)
    }
    const monthlyReport = [...buckets.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12)
    const metrics = {
      applications: state.applications.length,
      pending: state.applications.filter((item) => ['Submitted', 'Under Review', 'Additional Information Required'].includes(item.status)).length,
      approved: state.applications.filter((item) => item.decision === 'Approved').length,
      declined: state.applications.filter((item) => item.decision === 'Declined').length,
      disbursed: state.loans.reduce((total, item) => total + Number(item.disbursed_amount || 0), 0),
      outstanding: state.loans.reduce((total, item) => total + Number(item.outstanding_balance || 0), 0),
      repayments: state.repayments.reduce((total, item) => total + Number(item.amount || 0), 0),
      overdue: new Set(overdueSchedules.map((item) => item.loan_id)).size,
    }

    const section = tag('section', 'loan-admin-section')
    const heading = tag('div', 'loan-admin-heading')
    append(heading, append(tag('div'), tag('span', null, 'PORTFOLIO OVERVIEW'), tag('h2', null, 'Loan metrics')))
    const refresh = tag('button', null, 'Refresh'); refresh.type = 'button'; refresh.dataset.action = 'loan-refresh'; append(heading, refresh)
    append(section, heading)
    const metricGrid = tag('div', 'loan-admin-metrics')
    for (const [label, value] of [
      ['Total applications', metrics.applications], ['Pending applications', metrics.pending],
      ['Approved applications', metrics.approved], ['Declined applications', metrics.declined],
      ['Funds recorded as disbursed', formatNad(metrics.disbursed)], ['Outstanding balances', formatNad(metrics.outstanding)],
      ['Repayments recorded', formatNad(metrics.repayments)], ['Overdue accounts', metrics.overdue],
    ]) { const article = tag('article'); append(article, tag('span', null, label), tag('strong', null, value)); append(metricGrid, article) }
    append(section, metricGrid)

    const grid = tag('div', 'loan-admin-report-grid')
    const monthly = tag('section', 'loan-panel'); append(monthly, tag('h3', null, 'Applications by month'))
    const wrap = tag('div', 'loan-table-wrap'); const table = tag('table', 'loan-table')
    const thead = tag('thead'); append(thead, append(tag('tr'), ...['Month', 'Applications', 'Approved', 'Declined'].map((label) => tag('th', null, label))))
    append(table, thead); const tbody = tag('tbody')
    for (const row of monthlyReport) append(tbody, append(tag('tr'), tag('td', null, row.month), tag('td', null, row.applications), tag('td', null, row.approved), tag('td', null, row.declined)))
    append(table, tbody); append(wrap, table); append(monthly, wrap)
    if (!monthlyReport.length) append(monthly, tag('p', 'loan-empty', 'No application activity to report.'))

    const totals = tag('section', 'loan-panel'); append(totals, tag('h3', null, 'Portfolio totals'))
    const summary = tag('dl', 'loan-account-summary')
    for (const [label, value] of [['Disbursements', formatNad(metrics.disbursed)], ['Collections', formatNad(metrics.repayments)], ['Outstanding', formatNad(metrics.outstanding)], ['Overdue schedule items', overdueSchedules.length]]) {
      const row = tag('div'); append(row, tag('dt', null, label), tag('dd', null, value)); append(summary, row)
    }
    append(totals, summary); append(grid, monthly, totals); append(section, grid)
    return section
  }

  function renderApplications() {
    const section = tag('section', 'loan-admin-section')
    const heading = tag('div', 'loan-admin-heading')
    append(heading, append(tag('div'), tag('span', null, 'APPLICATION REVIEW'), tag('h2', null, 'Applications')), tag('span', null, `${filteredApplications().length} shown`))
    append(section, heading)
    const filters = tag('div', 'loan-admin-filters')
    const queryInput = tag('input'); queryInput.placeholder = 'Name, email, number or student ID'; queryInput.dataset.field = 'loanQuery'; queryInput.value = state.loanQuery
    append(filters, makeLabel('Search', queryInput))
    const statusSelect = tag('select'); statusSelect.dataset.field = 'loanStatusFilter'
    append(statusSelect, tag('option', null, 'All statuses')).firstChild.value = ''
    for (const status of ['Draft', 'Submitted', 'Under Review', 'Additional Information Required', 'Approved', 'Declined', 'Agreement Pending', 'Ready for Disbursement', 'Disbursed', 'Active', 'Fully Repaid', 'Defaulted', 'Cancelled']) {
      const option = tag('option', null, status); option.value = status; option.selected = state.loanStatusFilter === status; append(statusSelect, option)
    }
    append(filters, makeLabel('Status', statusSelect))
    const from = tag('input'); from.type = 'date'; from.dataset.field = 'dateFrom'; from.value = state.dateFrom
    const to = tag('input'); to.type = 'date'; to.dataset.field = 'dateTo'; to.value = state.dateTo
    append(filters, makeLabel('From', from), makeLabel('To', to)); append(section, filters)

    const layout = tag('div', 'loan-admin-review-layout')
    const list = tag('div', 'loan-admin-application-list')
    for (const application of filteredApplications()) {
      const button = tag('button'); button.type = 'button'; button.dataset.action = 'select-application'; button.dataset.applicationId = application.id
      if ((state.selectedApplicationId || state.applications[0]?.id) === application.id) button.className = 'selected'
      append(button,
        tag('span', null, application.application_number),
        tag('strong', null, application.applicant_name || application.profiles?.full_name || 'Applicant details pending'),
        tag('small', null, `${application.applicant_email || application.profiles?.email || application.student_number} · ${dateLabel(application.created_at)}`),
        statusBadge(application.status))
      append(list, button)
    }
    if (!filteredApplications().length) append(list, tag('p', 'loan-empty', 'No applications match these filters.'))
    append(layout, list)

    const selected = state.applications.find((item) => item.id === state.selectedApplicationId) || state.applications[0]
    if (selected) {
      const detail = tag('article', 'loan-admin-application-detail')
      const detailHeader = tag('header'); const headerCopy = tag('div')
      append(headerCopy, tag('span', null, selected.application_number), tag('h3', null, selected.applicant_name || selected.profiles?.full_name || 'Applicant'), tag('small', null, `${selected.applicant_email || selected.profiles?.email} · ${selected.applicant_phone}`))
      append(detailHeader, headerCopy, statusBadge(selected.status)); append(detail, detailHeader)
      const selectedProduct = state.products.find((product) => product.id === selected.product_id)
      const dl = tag('dl', 'loan-admin-detail-grid')
      for (const [label, value] of [
        ['Institution / student number', `${selected.institution} · ${selected.student_number}`],
        ['Study profile', `${selected.discipline} · Year ${selected.academic_year} · ${selected.programme_type}`],
        ['Product', selectedProduct?.name || 'Product unavailable'],
        ['Requested', `${formatNad(selected.requested_amount)} · ${selected.repayment_months} months`],
        ['Employment', selected.employment_status],
        ['Monthly income', formatNad(Number(selected.monthly_income) + Number(selected.other_monthly_income))],
        ['Monthly expenses', formatNad(selected.monthly_expenses)],
        ['Existing obligations', formatNad(selected.existing_monthly_obligations)],
        ['Declared net monthly amount', formatNad(Number(selected.monthly_income) + Number(selected.other_monthly_income) - Number(selected.monthly_expenses) - Number(selected.existing_monthly_obligations))],
        ['Purpose', selected.purpose],
      ]) { const row = tag('div'); append(row, tag('dt', null, label), tag('dd', null, value)); append(dl, row) }
      append(detail, dl)

      const docs = state.documents.filter((document) => document.application_id === selected.id || (document.loan_id && state.loans.some((loan) => loan.id === document.loan_id && loan.application_id === selected.id)))
      if (docs.length) {
        const documentsBox = tag('div', 'loan-admin-documents'); append(documentsBox, tag('h4', null, 'Supporting documents and agreements'))
        for (const document of docs) {
          const row = tag('div'); append(row, tag('span', null, `${document.file_name} · ${document.document_type} · ${document.review_status}`))
          if (document.signedUrl) { const open = tag('a', null, 'Open securely'); open.href = document.signedUrl; open.target = '_blank'; open.rel = 'noreferrer'; append(row, open) }
          if (document.linkError) {
            const linkError = tag('small', null, `Secure link unavailable: ${document.linkError}`)
            linkError.setAttribute('role', 'alert')
            append(row, linkError)
          }
          if (document.review_status === 'Pending') {
            const actions = tag('span', 'loan-doc-actions')
            const accept = tag('button', null, 'Accept'); accept.type = 'button'; accept.dataset.action = 'review-document'; accept.dataset.documentId = document.id; accept.dataset.status = 'Accepted'
            const reject = tag('button', null, 'Reject'); reject.type = 'button'; reject.dataset.action = 'review-document'; reject.dataset.documentId = document.id; reject.dataset.status = 'Rejected'
            append(actions, accept, reject); append(row, actions)
          }
          append(documentsBox, row)
        }
        append(detail, documentsBox)
      }

      if (['Submitted', 'Under Review', 'Additional Information Required'].includes(selected.status)) {
        const form = tag('form', 'loan-admin-review-form'); form.dataset.form = 'review-application'
        append(form, tag('h4', null, 'Record review decision'))
        const reason = tag('textarea'); reason.rows = 2; reason.required = true; reason.dataset.field = 'reviewReason'; reason.value = state.reviewReason
        append(form, makeLabel('Review reason / information request', reason))
        const amountMonth = tag('div', 'loan-admin-form-grid')
        const amount = tag('input'); amount.type = 'number'; amount.min = '0.01'; amount.step = '0.01'; amount.dataset.field = 'approvedAmount'; amount.value = inputValue(state.approvedAmount || selected.requested_amount)
        const months = tag('input'); months.type = 'number'; months.min = '1'; months.step = '1'; months.dataset.field = 'approvedMonths'; months.value = inputValue(state.approvedMonths || selected.repayment_months)
        append(amountMonth, makeLabel('Approved amount (NAD)', amount), makeLabel('Repayment period (months)', months)); append(form, amountMonth)
        const assessed = tag('label', 'loan-admin-check'); const check = tag('input'); check.type = 'checkbox'; check.dataset.field = 'affordabilityAssessed'; check.checked = state.affordabilityAssessed
        append(assessed, check, document.createTextNode('I completed and recorded an affordability assessment.')); append(form, assessed)
        const actions = tag('div', 'loan-admin-actions')
        for (const [actionName, label, extra] of [['Under Review', 'Mark under review', ''], ['Additional Information Required', 'Request information', ''], ['Declined', 'Decline', ''], ['Approved', 'Approve', 'loan-admin-approve']]) {
          const button = tag('button', extra || null, label); button.type = 'button'; button.dataset.action = 'review-application'; button.dataset.reviewAction = actionName
          button.disabled = state.busy || !state.reviewReason.trim() || (actionName === 'Approved' && !state.affordabilityAssessed)
          append(actions, button)
        }
        append(form, actions); append(detail, form)
      }
      append(layout, detail)
    } else append(layout, tag('p', 'loan-empty', 'Select an application to review.'))
    append(section, layout)
    return section
  }

  function renderProductsAndOperations() {
    const grid = tag('div', 'loan-admin-report-grid')
    const productSection = tag('section', 'loan-admin-section')
    const heading = tag('div', 'loan-admin-heading')
    append(heading, append(tag('div'), tag('span', null, 'PRODUCT CONFIGURATION'), tag('h2', null, 'Loan products')))
    append(productSection, heading)
    const form = tag('form', 'loan-admin-product-form'); form.dataset.form = 'save-product'
    append(form, tag('h3', null, state.editingProductId ? 'Edit product terms' : 'Create product'))
    const name = tag('input'); name.required = true; name.maxLength = 120; name.dataset.field = 'productName'; name.value = state.productForm.name
    const description = tag('textarea'); description.required = true; description.rows = 2; description.dataset.field = 'productDescription'; description.value = state.productForm.description
    const eligibility = tag('textarea'); eligibility.required = true; eligibility.rows = 2; eligibility.dataset.field = 'productEligibility'; eligibility.value = state.productForm.eligibility_requirements
    append(form, makeLabel('Product name', name), makeLabel('Description', description), makeLabel('Eligibility requirements', eligibility))
    const terms = tag('div', 'loan-admin-form-grid')
    for (const [labelText, field, min, max, step] of [
      ['Minimum amount (NAD)', 'minimum_amount', '50', '400', '0.01'],
      ['Maximum amount (NAD)', 'maximum_amount', '50', '400', '0.01'],
      ['Annual rate (%)', 'annual_rate_percent', '0', null, '0.0001'],
      ['Fixed fee (NAD)', 'fixed_fee', '0', null, '0.01'],
      ['Minimum period (months)', 'minimum_repayment_months', '1', null, '1'],
      ['Maximum period (months)', 'maximum_repayment_months', '1', null, '1'],
    ]) {
      const control = tag('input'); control.type = 'number'; control.min = min; if (max) control.max = max; control.step = step; control.required = true
      control.dataset.field = `product_${field}`; control.value = state.productForm[field]
      append(terms, makeLabel(labelText, control))
    }
    append(form, terms)
    const docsFieldset = tag('fieldset'); append(docsFieldset, tag('legend', null, 'Required supporting documents'))
    for (const [value, labelText] of requiredDocumentOptions) {
      const label = tag('label', 'loan-admin-check'); const check = tag('input'); check.type = 'checkbox'; check.dataset.field = 'productDocument'; check.dataset.documentType = value; check.checked = state.productForm.required_documents.includes(value)
      append(label, check, document.createTextNode(labelText)); append(docsFieldset, label)
    }
    append(form, docsFieldset)
    const activeLabel = tag('label', 'loan-admin-check'); const active = tag('input'); active.type = 'checkbox'; active.dataset.field = 'productActive'; active.checked = state.productForm.is_active
    append(activeLabel, active, document.createTextNode('Make this product available to students')); append(form, activeLabel)
    append(form, tag('p', 'loan-admin-note', 'Set clear product terms and explain charges before activation. Initial product limits are N$50–N$400.'))
    const actions = tag('div', 'loan-admin-actions')
    const save = tag('button', null, state.busy ? 'Saving…' : state.editingProductId ? 'Save product changes' : 'Create product'); save.type = 'submit'; save.disabled = state.busy
    append(actions, save)
    if (state.editingProductId) { const cancel = tag('button', null, 'Cancel edit'); cancel.type = 'button'; cancel.dataset.action = 'cancel-product-edit'; append(actions, cancel) }
    append(form, actions); append(productSection, form)
    const productList = tag('div', 'loan-admin-product-list')
    for (const product of state.products) {
      const article = tag('article'); const copy = tag('div')
      append(copy, tag('strong', null, product.name), tag('small', null, `${formatNad(product.minimum_amount)}–${formatNad(product.maximum_amount)} · ${Number(product.annual_rate_percent).toFixed(2)}% · ${product.minimum_repayment_months}–${product.maximum_repayment_months} months`))
      append(article, copy, statusBadge(product.is_active ? 'Active' : 'Inactive'))
      const edit = tag('button', null, 'Edit'); edit.type = 'button'; edit.dataset.action = 'edit-product'; edit.dataset.productId = product.id
      const toggle = tag('button', null, product.is_active ? 'Deactivate' : 'Activate'); toggle.type = 'button'; toggle.dataset.action = 'toggle-product'; toggle.dataset.productId = product.id; toggle.disabled = state.busy
      append(article, edit, toggle); append(productList, article)
    }
    append(productSection, productList); append(grid, productSection)

    const operationSection = tag('section', 'loan-admin-section')
    append(operationSection, append(tag('div', 'loan-admin-heading'), append(tag('div'), tag('span', null, 'AGREEMENTS AND DISBURSEMENTS'), tag('h2', null, 'Loan operations'))))

    const agreement = tag('form', 'loan-admin-operation-form'); agreement.dataset.form = 'upload-agreement'
    append(agreement, tag('h3', null, 'Share written agreement'))
    const agreementSelect = tag('select'); agreementSelect.required = true; agreementSelect.dataset.field = 'agreementLoanId'
    append(agreementSelect, tag('option', null, 'Choose loan')).firstChild.value = ''
    for (const loan of state.loans.filter((item) => item.status === 'Agreement Pending')) { const option = tag('option', null, `${loan.id} · ${formatNad(loan.principal)}`); option.value = loan.id; option.selected = state.agreementForm.loanId === loan.id; append(agreementSelect, option) }
    append(agreement, makeLabel('Approved loan', agreementSelect))
    const agreementFile = tag('input'); agreementFile.type = 'file'; agreementFile.accept = 'application/pdf,image/jpeg,image/png,image/webp'; agreementFile.required = true; agreementFile.dataset.field = 'agreementFile'
    append(agreement, makeLabel('Actual written agreement file', agreementFile))
    const agreementCheck = tag('label', 'loan-admin-check'); const agreementReviewed = tag('input'); agreementReviewed.type = 'checkbox'; agreementReviewed.dataset.field = 'agreementReviewed'; agreementReviewed.checked = state.agreementForm.reviewed
    append(agreementCheck, agreementReviewed, document.createTextNode('I confirm this is the reviewed written agreement approved for this student.')); append(agreement, agreementCheck)
    const agreementSubmit = tag('button', null, state.busy ? 'Uploading…' : 'Upload agreement'); agreementSubmit.type = 'submit'; agreementSubmit.disabled = state.busy || !state.agreementForm.reviewed; append(agreement, agreementSubmit)
    append(operationSection, agreement)

    const disbursement = tag('form', 'loan-admin-operation-form'); disbursement.dataset.form = 'record-disbursement'
    append(disbursement, tag('h3', null, 'Record approved loan disbursement'), tag('p', 'loan-admin-note', 'Choose an approved loan that is ready for disbursement. This records the transaction only; it does not transfer funds.'))
    const disbursementSelect = tag('select'); disbursementSelect.required = true; disbursementSelect.dataset.field = 'disbursementLoanId'
    append(disbursementSelect, tag('option', null, 'Choose loan')).firstChild.value = ''
    for (const loan of state.loans.filter((item) => item.status === 'Ready for Disbursement')) { const option = tag('option', null, `${loan.id} · Student ${loan.student_id} · ${formatNad(loan.principal)}`); option.value = loan.id; option.selected = state.disbursementForm.loanId === loan.id; append(disbursementSelect, option) }
    append(disbursement, makeLabel('Approved loan', disbursementSelect))
    const disbGrid = tag('div', 'loan-admin-form-grid')
    const disbAmount = tag('input'); disbAmount.type = 'number'; disbAmount.min = '0.01'; disbAmount.step = '0.01'; disbAmount.required = true; disbAmount.dataset.field = 'disbursementAmount'; disbAmount.value = state.disbursementForm.amount
    const disbDate = tag('input'); disbDate.type = 'date'; disbDate.required = true; disbDate.dataset.field = 'disbursementDate'; disbDate.value = state.disbursementForm.date
    append(disbGrid, makeLabel('Amount (NAD)', disbAmount), makeLabel('Date', disbDate)); append(disbursement, disbGrid)
    for (const [labelText, field] of [['Payment reference', 'disbursementReference'], ['Payment method', 'disbursementMethod']]) {
      const control = tag('input'); control.required = true; control.dataset.field = field; control.value = state.disbursementForm[field === 'disbursementReference' ? 'reference' : 'method']; append(disbursement, makeLabel(labelText, control))
    }
    const disbSubmit = tag('button', null, state.busy ? 'Recording…' : 'Record disbursement'); disbSubmit.type = 'submit'; disbSubmit.disabled = state.busy || !state.disbursementForm.loanId; append(disbursement, disbSubmit)
    append(operationSection, disbursement)

    const defaultForm = tag('form', 'loan-admin-operation-form'); defaultForm.dataset.form = 'mark-default'
    append(defaultForm, tag('h3', null, 'Mark active loan as defaulted'))
    const defaultSelect = tag('select'); defaultSelect.required = true; defaultSelect.dataset.field = 'defaultLoanId'
    append(defaultSelect, tag('option', null, 'Choose loan')).firstChild.value = ''
    for (const loan of state.loans.filter((item) => item.status === 'Active')) { const option = tag('option', null, `${loan.id} · ${formatNad(loan.outstanding_balance)}`); option.value = loan.id; option.selected = state.defaultForm.loanId === loan.id; append(defaultSelect, option) }
    append(defaultForm, makeLabel('Active loan', defaultSelect))
    const reason = tag('textarea'); reason.required = true; reason.rows = 2; reason.dataset.field = 'defaultReason'; reason.value = state.defaultForm.reason
    append(defaultForm, makeLabel('Reason', reason))
    const defaultSubmit = tag('button', null, 'Record default status'); defaultSubmit.type = 'submit'; defaultSubmit.disabled = state.busy; append(defaultForm, defaultSubmit)
    append(operationSection, defaultForm); append(grid, operationSection)
    return grid
  }

  function renderRepaymentsAndSchedules() {
    const section = tag('section', 'loan-admin-section')
    const heading = tag('div', 'loan-admin-heading')
    append(heading, append(tag('div'), tag('span', null, 'REPAYMENT LEDGER'), tag('h2', null, 'Repayments and schedules')))
    append(section, heading)
    const grid = tag('div', 'loan-admin-report-grid')
    const form = tag('form', 'loan-admin-operation-form'); form.dataset.form = 'record-repayment'
    append(form, tag('h3', null, 'Record repayment transaction'))
    const scheduleSelect = tag('select'); scheduleSelect.required = true; scheduleSelect.dataset.field = 'repaymentScheduleId'
    append(scheduleSelect, tag('option', null, 'Choose instalment')).firstChild.value = ''
    for (const schedule of state.schedules.filter((item) => Number(item.amount_paid) < Number(item.amount_due))) {
      const remaining = Number(schedule.amount_due) - Number(schedule.amount_paid)
      const option = tag('option', null, `${schedule.loan_id} · instalment ${schedule.instalment_number} · ${formatNad(remaining)} due`)
      option.value = schedule.id; option.selected = state.repaymentForm.scheduleId === schedule.id; append(scheduleSelect, option)
    }
    append(form, makeLabel('Unpaid instalment', scheduleSelect))
    const repayGrid = tag('div', 'loan-admin-form-grid')
    const amount = tag('input'); amount.type = 'number'; amount.min = '0.01'; amount.step = '0.01'; amount.required = true; amount.dataset.field = 'repaymentAmount'; amount.value = state.repaymentForm.amount
    const date = tag('input'); date.type = 'date'; date.required = true; date.dataset.field = 'repaymentDate'; date.value = state.repaymentForm.date
    append(repayGrid, makeLabel('Amount (NAD)', amount), makeLabel('Payment date', date)); append(form, repayGrid)
    for (const [labelText, field, key] of [['Payment reference', 'repaymentReference', 'reference'], ['Payment method', 'repaymentMethod', 'method']]) {
      const control = tag('input'); control.required = true; control.dataset.field = field; control.value = state.repaymentForm[key]; append(form, makeLabel(labelText, control))
    }
    const notes = tag('textarea'); notes.rows = 2; notes.dataset.field = 'repaymentNotes'; notes.value = state.repaymentForm.notes
    append(form, makeLabel('Notes', notes))
    const submit = tag('button', null, state.busy ? 'Recording…' : 'Record repayment'); submit.type = 'submit'; submit.disabled = state.busy; append(form, submit)

    const transactions = tag('section', 'loan-panel'); append(transactions, tag('h3', null, 'Recent payment transactions'))
    const transactionsWrap = tag('div', 'loan-table-wrap'); const transactionTable = tag('table', 'loan-table')
    const transactionHead = tag('thead'); append(transactionHead, append(tag('tr'), ...['Date', 'Loan', 'Reference', 'Amount'].map((label) => tag('th', null, label))))
    append(transactionTable, transactionHead); const transactionBody = tag('tbody')
    for (const repayment of state.repayments.slice(0, 30)) append(transactionBody, append(tag('tr'), tag('td', null, dateLabel(repayment.paid_at)), tag('td', null, repayment.loan_id), tag('td', null, repayment.payment_reference), tag('td', null, formatNad(repayment.amount))))
    append(transactionTable, transactionBody); append(transactionsWrap, transactionTable); append(transactions, transactionsWrap)
    if (!state.repayments.length) append(transactions, tag('p', 'loan-empty', 'No repayment transactions recorded.'))
    append(grid, form, transactions); append(section, grid)

    const schedulePanel = tag('section', 'loan-panel'); append(schedulePanel, tag('h3', null, 'Repayment schedule'))
    const scheduleWrap = tag('div', 'loan-table-wrap'); const scheduleTable = tag('table', 'loan-table')
    const scheduleHead = tag('thead'); append(scheduleHead, append(tag('tr'), ...['Loan', 'Instalment', 'Due', 'Amount due', 'Paid', 'Status'].map((label) => tag('th', null, label))))
    append(scheduleTable, scheduleHead); const scheduleBody = tag('tbody'); const today = new Date().toISOString().slice(0, 10)
    for (const schedule of state.schedules) {
      const overdue = schedule.due_date < today && Number(schedule.amount_paid) < Number(schedule.amount_due)
      append(scheduleBody, append(tag('tr'),
        tag('td', null, schedule.loan_id), tag('td', null, schedule.instalment_number),
        tag('td', null, dateLabel(schedule.due_date)), tag('td', null, formatNad(schedule.amount_due)),
        tag('td', null, formatNad(schedule.amount_paid)), append(tag('td'), statusBadge(overdue ? 'Overdue' : schedule.status))))
    }
    append(scheduleTable, scheduleBody); append(scheduleWrap, scheduleTable); append(schedulePanel, scheduleWrap)
    if (!state.schedules.length) append(schedulePanel, tag('p', 'loan-empty', 'Schedules are generated only after a completed manual disbursement has been recorded.'))
    append(section, schedulePanel)
    return section
  }

  function renderDisbursements() {
    const section = tag('section', 'loan-admin-section')
    const heading = tag('div', 'loan-admin-heading')
    append(heading, append(tag('div'), tag('span', null, 'TRANSACTION HISTORY'), tag('h2', null, 'Recorded disbursements')), tag('span', null, `${state.loans.filter((loan) => Number(loan.disbursed_amount) > 0).length} recorded`))
    append(section, heading)
    const panel = tag('section', 'loan-panel loan-table-wrap')
    const table = tag('table', 'loan-table')
    const thead = tag('thead'); append(thead, append(tag('tr'), ...['Student', 'Loan', 'Amount', 'Date', 'Reference', 'Payment method', 'Recorded by'].map((label) => tag('th', null, label))))
    append(table, thead); const tbody = tag('tbody')
    for (const loan of state.loans.filter((item) => Number(item.disbursed_amount) > 0)) {
      const application = state.applications.find((item) => item.id === loan.application_id)
      const administrator = state.disbursementAdministrators[loan.disbursed_by]
      const student = tag('td'); append(student, document.createTextNode(application?.applicant_name || application?.profiles?.full_name || 'Student'), tag('small', null, application?.applicant_email || application?.profiles?.email || loan.student_id))
      append(tbody, append(tag('tr'), student, tag('td', null, loan.id), tag('td', null, formatNad(loan.disbursed_amount)), tag('td', null, dateLabel(loan.disbursed_at)), tag('td', null, loan.disbursement_reference), tag('td', null, loan.disbursement_method || 'Not recorded'), tag('td', null, administrator?.full_name || administrator?.email || loan.disbursed_by || 'Not recorded')))
    }
    append(table, tbody); append(panel, table)
    if (!state.loans.some((loan) => Number(loan.disbursed_amount) > 0)) append(panel, tag('p', 'loan-empty', 'No disbursement transactions have been recorded.'))
    append(section, panel)
    return section
  }

  function renderLoanAdmin() {
    const loanAdmin = tag('section', 'loan-admin')
    if (state.loanLoading) append(loanAdmin, tag('p', 'loan-empty', 'Loading loan management…'))
    else {
      if (state.loanError) {
        const feedback = tag('p', 'loan-feedback loan-error', state.loanError)
        feedback.setAttribute('role', 'alert')
        append(loanAdmin, feedback)
      }
      if (state.loanNotice) {
        const feedback = tag('p', 'loan-feedback', state.loanNotice)
        feedback.setAttribute('role', 'status')
        append(loanAdmin, feedback)
      }
      const banner = tag('section', 'loan-panel loan-regulatory-banner')
      const bannerCopy = tag('div')
      append(bannerCopy, tag('span', null, 'INDEPENDENT STUDENT SUPPORT'), tag('h2', null, 'Transparent lending records'),
        tag('p', null, 'KWATHA is an independent student-support initiative, not an official university or government funding programme. The initial lending range is N$50–N$400. Disbursement recording is available for approved loans; it records the transaction and does not transfer funds.'))
      append(banner, bannerCopy); append(loanAdmin, banner)
      append(loanAdmin, renderLoanMetrics(), renderApplications(), renderProductsAndOperations(), renderRepaymentsAndSchedules(), renderDisbursements())
    }
    return loanAdmin
  }

  async function changeManagerAccess(profile) {
    if (!supabase) { setError('Supabase is not configured.'); render(); return }
    const makeManager = profile.role !== 'manager'
    state.busy = true; setError(''); setNotice(''); render()
    const { error } = await supabase.rpc('set_student_manager', { p_student_id: profile.id, p_make_manager: makeManager })
    if (error) setError(error.message || 'Manager access could not be changed.')
    else {
      setNotice(`${profile.full_name || profile.email || 'Account'} ${makeManager ? 'is now a manager' : 'is now a student'}.`)
      await loadAdmin()
    }
    state.busy = false
    render()
  }

  async function deleteResource(resource) {
    if (!supabase) { setError('Supabase is not configured.'); render(); return }
    state.busy = true; setError(''); setNotice(''); render()
    const { error: fileError } = await supabase.storage.from('engineering-resources').remove([resource.storage_path])
    if (fileError) { setError(`The stored file could not be removed: ${fileError.message}`); state.busy = false; render(); return }
    const { error: rowError } = await supabase.from('module_resources').delete().eq('id', resource.id)
    if (rowError) setError(`The file was removed, but its resource record could not be deleted: ${rowError.message}`)
    else { setNotice('Resource and stored file deleted.'); await loadAdmin() }
    state.busy = false
    render()
  }

  async function deleteUpdate(update) {
    if (!supabase) { setError('Supabase is not configured.'); render(); return }
    state.busy = true; setError(''); setNotice(''); render()
    const { error } = await supabase.from('engineering_updates').delete().eq('id', update.id)
    if (error) setError(error.message || 'The update could not be deleted.')
    else { setNotice('Engineering update deleted.'); await loadAdmin() }
    state.busy = false
    render()
  }

  async function uploadResource() {
    setError(''); setNotice('')
    if (!supabase) { setError('Supabase is not configured.'); render(); return }
    if (!state.uploadFile || !state.uploadModule) { setError('Choose a module and a resource file.'); render(); return }
    state.busy = true; render()
    try {
      const safeName = state.uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const storagePath = `${Date.now()}-${safeName}`
      const { error: storageError } = await supabase.storage.from('engineering-resources').upload(storagePath, state.uploadFile, { contentType: state.uploadFile.type || undefined })
      if (storageError) throw storageError
      const { error: insertError } = await supabase.from('module_resources').insert({
        discipline: state.uploadDiscipline,
        module_name: state.uploadModule,
        module_code: null,
        category: state.uploadCategory,
        title: state.uploadTitle.trim() || state.uploadFile.name,
        description: state.uploadDescription.trim() || null,
        storage_path: storagePath,
        file_name: state.uploadFile.name,
        content_type: state.uploadFile.type || null,
        uploaded_by: user.id,
      })
      if (insertError) {
        await supabase.storage.from('engineering-resources').remove([storagePath])
        throw insertError
      }
      setNotice('Resource uploaded and shared with students.')
      state.uploadFile = null; state.uploadTitle = ''; state.uploadDescription = ''
      await loadAdmin()
    } catch (error) {
      setError(error.message || 'The resource could not be uploaded.')
    } finally {
      state.busy = false
      render()
    }
  }

  async function publishUpdate() {
    if (!supabase) { setError('Supabase is not configured.'); render(); return }
    state.busy = true; setError(''); setNotice(''); render()
    const { error } = await supabase.from('engineering_updates').insert({
      title: state.updateTitle.trim(),
      body: state.updateBody.trim(),
      discipline: state.updateDiscipline || null,
      posted_by: user.id,
    })
    if (error) setError(error.message || 'The engineering update could not be published.')
    else {
      setNotice('Engineering update published.')
      state.updateTitle = ''; state.updateBody = ''; state.updateDiscipline = ''
      await loadAdmin()
    }
    state.busy = false
    render()
  }

  async function reviewApplication(action) {
    const selected = state.applications.find((item) => item.id === state.selectedApplicationId) || state.applications[0]
    if (!selected || !supabase) { setLoanError(!selected ? 'Select an application to review.' : 'Supabase is not configured.'); render(); return }
    state.busy = true; setLoanError(''); setLoanNotice(''); render()
    try {
      const { data, error } = await supabase.rpc('review_loan_application', {
        p_application_id: selected.id,
        p_action: action,
        p_reason: state.reviewReason.trim(),
        p_approved_amount: action === 'Approved' ? Number(state.approvedAmount || selected.requested_amount) : null,
        p_repayment_months: action === 'Approved' ? Number(state.approvedMonths || selected.repayment_months) : null,
        p_affordability_assessed: action === 'Approved' && state.affordabilityAssessed,
      })
      if (error) throw error
      setLoanNotice(action === 'Approved'
        ? (data ? `Application approved and loan ${data} created. No funds have been transferred.` : 'Application approved. A loan record was created with a snapshot of these terms; no funds have been transferred.')
        : `Application moved to ${action}.`)
      state.reviewReason = ''; state.affordabilityAssessed = false
      await loadLoans()
    } catch (error) {
      setLoanError(error.message || 'The application review could not be saved.')
    } finally {
      state.busy = false
      render()
    }
  }

  async function reviewDocument(documentRow, reviewStatus) {
    if (!supabase) { setLoanError('Supabase is not configured.'); render(); return }
    const note = window.prompt(`Optional review note for ${documentRow.file_name}:`, '') || null
    setLoanError('')
    const { error } = await supabase.from('loan_documents').update({
      review_status: reviewStatus,
      reviewed_by: user.id,
      review_note: note,
      student_visible: documentRow.document_type === 'agreement' && reviewStatus === 'Accepted',
    }).eq('id', documentRow.id)
    if (error) setLoanError(error.message || 'Document review could not be saved.')
    else { setLoanNotice(`Document marked ${reviewStatus.toLowerCase()}.`); await loadLoans() }
  }

  async function saveProduct() {
    const form = state.productForm
    setLoanError(''); setLoanNotice('')
    if (!supabase) { setLoanError('Supabase is not configured.'); render(); return }
    if (Number(form.minimum_amount) < 50 || Number(form.maximum_amount) > 400 || Number(form.minimum_amount) > Number(form.maximum_amount)) {
      setLoanError('Product amounts must stay within the initial N$50–N$400 lending limits.'); render(); return
    }
    state.busy = true; render()
    const values = {
      ...form,
      minimum_amount: Number(form.minimum_amount),
      maximum_amount: Number(form.maximum_amount),
      annual_rate_percent: Number(form.annual_rate_percent),
      fixed_fee: Number(form.fixed_fee),
      minimum_repayment_months: Number(form.minimum_repayment_months),
      maximum_repayment_months: Number(form.maximum_repayment_months),
      created_by: user.id,
    }
    try {
      const request = state.editingProductId
        ? supabase.from('loan_products').update(values).eq('id', state.editingProductId)
        : supabase.from('loan_products').insert(values)
      const { error } = await request
      if (error) throw error
      setLoanNotice(state.editingProductId ? 'Loan product updated.' : 'Loan product created.')
      state.productForm = { ...emptyProduct, required_documents: [...emptyProduct.required_documents] }
      state.editingProductId = ''
      await loadLoans()
    } catch (error) {
      setLoanError(error.message || 'The loan product could not be saved.')
    } finally {
      state.busy = false
      render()
    }
  }

  async function toggleProduct(product) {
    if (!supabase) { setLoanError('Supabase is not configured.'); render(); return }
    setLoanError(''); setLoanNotice('')
    const { error } = await supabase.from('loan_products').update({ is_active: !product.is_active }).eq('id', product.id)
    if (error) setLoanError(error.message || 'The product status could not be changed.')
    else { setLoanNotice(product.is_active ? 'Loan product deactivated.' : 'Loan product activated.'); await loadLoans() }
  }

  async function uploadAgreement() {
    setLoanError(''); setLoanNotice('')
    if (!supabase) { setLoanError('Supabase is not configured.'); render(); return }
    const loan = state.loans.find((item) => item.id === state.agreementForm.loanId)
    const file = state.agreementForm.file
    if (!loan || !file || !state.agreementForm.reviewed) {
      setLoanError('Choose an approved loan, provide the actual written agreement, and confirm it is ready to share.'); render(); return
    }
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setLoanError('Agreement must be a PDF, JPEG, PNG, or WebP no larger than 10 MB.'); render(); return
    }
    state.busy = true; render()
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const storagePath = `${loan.student_id}/${loan.application_id}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from('loan-documents').upload(storagePath, file, { contentType: file.type, upsert: false })
      if (uploadError) throw uploadError
      const { data: documentRow, error: insertError } = await supabase.from('loan_documents').insert({
        student_id: loan.student_id,
        application_id: loan.application_id,
        loan_id: loan.id,
        document_type: 'agreement',
        storage_path: storagePath,
        file_name: file.name,
        content_type: file.type,
        file_size_bytes: file.size,
        uploaded_by: user.id,
      }).select('id').single()
      if (insertError) {
        await supabase.storage.from('loan-documents').remove([storagePath])
        throw insertError
      }
      const { error: reviewError } = await supabase.from('loan_documents').update({
        review_status: 'Accepted',
        reviewed_by: user.id,
        review_note: 'Administrator confirmed this is the written agreement to share with the student.',
        student_visible: true,
      }).eq('id', documentRow.id)
      if (reviewError) throw reviewError
      state.agreementForm = { loanId: '', file: null, reviewed: false }
      setLoanNotice('Written agreement uploaded and shared with the student.')
      await loadLoans()
    } catch (error) {
      setLoanError(error.message || 'The written agreement could not be uploaded.')
    } finally {
      state.busy = false
      render()
    }
  }

  async function recordDisbursement() {
    if (!supabase) { setLoanError('Supabase is not configured.'); render(); return }
    setLoanError(''); setLoanNotice(''); state.busy = true; render()
    try {
      const { error } = await supabase.rpc('record_loan_disbursement', {
        p_loan_id: state.disbursementForm.loanId,
        p_amount: Number(state.disbursementForm.amount),
        p_disbursed_at: new Date(`${state.disbursementForm.date}T12:00:00`).toISOString(),
        p_reference: state.disbursementForm.reference.trim(),
        p_method: state.disbursementForm.method.trim(),
      })
      if (error) throw error
      state.disbursementForm = { loanId: '', amount: '', date: '', reference: '', method: '' }
      setLoanNotice('Disbursement transaction recorded with administrator, student, date, and reference. This app did not transfer funds.')
      await loadLoans()
    } catch (error) {
      setLoanError(error.message || 'Disbursement record could not be saved.')
    } finally {
      state.busy = false
      render()
    }
  }

  async function recordRepayment() {
    if (!supabase) { setLoanError('Supabase is not configured.'); render(); return }
    setLoanError(''); setLoanNotice(''); state.busy = true; render()
    try {
      const { error } = await supabase.rpc('record_loan_repayment', {
        p_schedule_id: state.repaymentForm.scheduleId,
        p_amount: Number(state.repaymentForm.amount),
        p_paid_at: new Date(`${state.repaymentForm.date}T12:00:00`).toISOString(),
        p_reference: state.repaymentForm.reference.trim(),
        p_method: state.repaymentForm.method.trim(),
        p_notes: state.repaymentForm.notes.trim() || null,
      })
      if (error) throw error
      state.repaymentForm = { scheduleId: '', amount: '', date: '', reference: '', method: '', notes: '' }
      setLoanNotice('Repayment transaction recorded.')
      await loadLoans()
    } catch (error) {
      setLoanError(error.message || 'Repayment could not be recorded.')
    } finally {
      state.busy = false
      render()
    }
  }

  async function markDefaulted() {
    if (!supabase) { setLoanError('Supabase is not configured.'); render(); return }
    setLoanError(''); setLoanNotice(''); state.busy = true
    const { error } = await supabase.rpc('mark_loan_defaulted', {
      p_loan_id: state.defaultForm.loanId,
      p_reason: state.defaultForm.reason.trim(),
    })
    if (error) setLoanError(error.message || 'Loan status could not be updated.')
    else {
      setLoanNotice('Loan marked as defaulted with a recorded reason.')
      state.defaultForm = { loanId: '', reason: '' }
      await loadLoans()
    }
    state.busy = false
    render()
  }

  function renderProfileModal() {
    if (!state.selectedProfile) return null
    const backdrop = tag('div', 'admin-modal-backdrop'); backdrop.dataset.action = 'profile-backdrop'
    const dialog = tag('section', 'admin-profile-modal'); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true')
    const close = tag('button', 'admin-modal-close', '×'); close.setAttribute('aria-label', 'Close profile details'); close.dataset.action = 'close-profile'; append(dialog, close)
    append(dialog, tag('span', 'admin-profile-kicker', 'STUDENT PROFILE'), tag('h2', null, state.selectedProfile.full_name || 'Name not provided'))
    dialog.querySelector('h2').id = 'admin-profile-title'
    const dl = tag('dl')
    for (const [label, value] of [
      ['Email', state.selectedProfile.email || 'Not provided'],
      ['Discipline', state.selectedProfile.discipline || 'Not set'],
      ['Academic year', state.selectedProfile.academic_year || 'Not set'],
      ['Programme', state.selectedProfile.programme_type || 'Not set'],
      ['Account role', state.selectedProfile.role],
      ['Registered', dateLabel(state.selectedProfile.created_at)],
      ['Profile UUID', state.selectedProfile.id],
    ]) { const row = tag('div'); append(row, tag('dt', null, label), tag('dd', null, value)); append(dl, row) }
    append(dialog, dl)
    const closeButton = tag('button', 'role-dashboard-button', 'Close profile'); closeButton.dataset.action = 'close-profile'; append(dialog, closeButton)
    append(backdrop, dialog)
    return backdrop
  }

  function renderServiceRequests() {
    const panel = tag('section', 'admin-panel')
    const heading = tag('div', 'admin-panel-heading')
    append(heading, append(tag('div'), tag('span', null, 'STUDENT SUPPORT'), tag('h2', null, 'Service request queue')), tag('span', 'admin-result-count', `${state.serviceRequests.length} total`))
    append(panel, heading)
    if (state.serviceRequestError) append(panel, tag('p', 'admin-feedback admin-error', `Service request storage is unavailable. Apply the service request migration to enable this queue. (${state.serviceRequestError})`))
    if (!state.serviceRequests.length) { append(panel, tag('p', 'admin-empty', 'There are no service requests yet.')); return panel }
    const list = tag('div', 'admin-update-list')
    for (const request of state.serviceRequests) {
      const card = tag('article', 'admin-update-card')
      const profile = request.profiles || {}
      append(card, tag('span', null, `${profile.full_name || profile.email || 'Student'} · ${dateLabel(request.created_at)}`), tag('h3', null, request.service_title), tag('p', null, request.details))
      if (request.document_file_name) {
        const attachment = tag('p', 'admin-service-request-file')
        if (request.documentUrl) {
          const link = tag('a', null, `Download attachment: ${request.document_file_name}`)
          link.href = request.documentUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; append(attachment, link)
        } else append(attachment, tag('span', null, `Attachment unavailable: ${request.documentLinkError || request.document_file_name}`))
        append(card, attachment)
      }
      const form = tag('form', 'admin-update-form'); form.dataset.form = 'service-request-review'; form.dataset.requestId = request.id
      const fields = tag('div', 'admin-update-fields')
      const statusLabel = tag('label', null, 'Status'); const status = tag('select'); status.name = 'status'
      for (const value of ['Received', 'In Progress', 'Completed', 'Declined']) { const option = tag('option', null, value); option.value = value; option.selected = request.status === value; append(status, option) }
      append(statusLabel, status)
      const responseLabel = tag('label', null, 'Reply to student'); const response = tag('textarea'); response.name = 'admin_response'; response.rows = 2; response.maxLength = 2000; response.value = request.admin_response || ''; append(responseLabel, response)
      append(fields, statusLabel, responseLabel); append(form, fields)
      const save = tag('button', 'role-dashboard-button', 'Save update'); save.type = 'submit'; save.disabled = state.busy; append(form, save)
      append(card, form); append(list, card)
    }
    append(panel, list)
    return panel
  }

  function render() {
    const main = tag('main', 'role-dashboard admin-dashboard')
    renderHeader(main)
    const shell = tag('div', 'admin-shell')
    const aside = tag('aside', 'admin-sidebar'); aside.setAttribute('aria-label', 'Administrator sections')
    append(aside, append(tag('div', 'admin-sidebar-heading'), tag('span', null, 'WORKSPACE'), tag('strong', null, 'Platform control')))
    for (const [id, label] of sections) {
      const button = tag('button', state.activeSection === id ? 'active' : null, label)
      button.dataset.action = 'nav'; button.dataset.section = id
      append(aside, button)
    }
    const footer = tag('div', 'admin-sidebar-footer')
    append(footer, tag('span', null, 'AUTHENTICATED AS'), tag('strong', null, 'Administrator'), tag('small', null, user?.email || ''))
    append(aside, footer)
    const sectionMain = tag('section', 'admin-main')
    const pageHeading = tag('header', 'admin-page-heading')
    const headingCopy = append(tag('div'), tag('span', null, 'KWATHA / ADMINISTRATION'), tag('h1', null, sections.find(([id]) => id === state.activeSection)?.[1]), tag('p', null, 'Manage Kwatha accounts and engineering content.'))
    const refresh = tag('button', 'admin-refresh', state.loading ? 'Loading…' : 'Refresh data'); refresh.disabled = state.loading || state.busy; refresh.dataset.action = 'refresh-admin'
    append(pageHeading, headingCopy, refresh); append(sectionMain, pageHeading)
    if (state.error) {
      const feedback = tag('p', 'admin-feedback admin-error', state.error)
      feedback.setAttribute('role', 'alert')
      append(sectionMain, feedback)
    }
    if (state.notice) {
      const feedback = tag('p', 'admin-feedback', state.notice)
      feedback.setAttribute('role', 'status')
      append(sectionMain, feedback)
    }

    if (state.activeSection === 'overview') append(sectionMain, renderOverview())
    else if (state.activeSection === 'students' || state.activeSection === 'managers') append(sectionMain, renderPeople())
    else if (state.activeSection === 'resources') append(sectionMain, renderResources())
    else if (state.activeSection === 'updates') append(sectionMain, renderUpdates())
    else if (state.activeSection === 'service-requests') append(sectionMain, renderServiceRequests())
    else if (state.activeSection === 'loans') append(sectionMain, renderLoanAdmin())
    append(shell, aside, sectionMain); append(main, shell)
    const profileModal = renderProfileModal(); if (profileModal) append(main, profileModal)
    const confirmation = renderConfirmation(); if (confirmation) append(main, confirmation)
    root.replaceChildren(main)
  }

  function getProfile(id) {
    return state.profiles.find((profile) => profile.id === id)
  }

  function getResource(id) {
    return state.resources.find((resource) => resource.id === id)
  }

  function getUpdate(id) {
    return state.updates.find((update) => update.id === id)
  }

  function getDocument(id) {
    return state.documents.find((document) => document.id === id)
  }

  async function handleClick(event) {
    const target = event.target.closest('[data-action]')
    if (!target) {
      if (event.target === target) return
      return
    }
    const action = target.dataset.action
    if (action === 'sign-out') {
      if (typeof onSignOut === 'function') await onSignOut()
      return
    }
    if (action === 'nav') {
      state.activeSection = target.dataset.section
      if (state.activeSection === 'loans' && state.loanLoading) loadLoans()
      render()
      return
    }
    if (action === 'refresh-admin') { await loadAdmin(true); return }
    if (action === 'loan-refresh') { await loadLoans(); return }
    if (action === 'profile') {
      state.selectedProfile = getProfile(target.dataset.profileId) || null
      render()
      return
    }
    if (action === 'close-profile') { state.selectedProfile = null; render(); return }
    if (action === 'manager-access') {
      const profile = getProfile(target.dataset.profileId)
      if (profile) await changeManagerAccess(profile)
      return
    }
    if (action === 'delete-resource') {
      const resource = getResource(target.dataset.resourceId)
      if (resource) requestConfirmation('Delete resource?', `Delete “${resource.title}” and its stored file?`, 'Delete resource', () => deleteResource(resource))
      return
    }
    if (action === 'delete-update') {
      const update = getUpdate(target.dataset.updateId)
      if (update) requestConfirmation('Delete update?', `Delete the update “${update.title}”?`, 'Delete update', () => deleteUpdate(update))
      return
    }
    if (action === 'confirmation-cancel') { state.confirmation = null; render(); return }
    if (action === 'confirmation-confirm') {
      const confirmation = state.confirmation
      state.confirmation = null
      render()
      if (confirmation?.action) confirmation.action()
      return
    }
    if (action === 'confirmation-backdrop' && event.target === target) { state.confirmation = null; render(); return }
    if (action === 'profile-backdrop' && event.target === target) { state.selectedProfile = null; render(); return }
    if (action === 'select-application') {
      const application = state.applications.find((item) => item.id === target.dataset.applicationId)
      if (application) {
        state.selectedApplicationId = application.id
        state.approvedAmount = String(application.requested_amount)
        state.approvedMonths = String(application.repayment_months)
        state.reviewReason = ''
        state.affordabilityAssessed = false
      }
      render()
      return
    }
    if (action === 'review-application') {
      await reviewApplication(target.dataset.reviewAction)
      return
    }
    if (action === 'review-document') {
      const documentRow = getDocument(target.dataset.documentId)
      if (documentRow) await reviewDocument(documentRow, target.dataset.status)
      return
    }
    if (action === 'edit-product') {
      const product = state.products.find((item) => item.id === target.dataset.productId)
      if (product) {
        state.editingProductId = product.id
        state.productForm = {
          name: product.name,
          description: product.description,
          eligibility_requirements: product.eligibility_requirements,
          minimum_amount: String(product.minimum_amount),
          maximum_amount: String(product.maximum_amount),
          annual_rate_percent: String(product.annual_rate_percent),
          fixed_fee: String(product.fixed_fee),
          minimum_repayment_months: String(product.minimum_repayment_months),
          maximum_repayment_months: String(product.maximum_repayment_months),
          required_documents: product.required_documents || [],
          is_active: product.is_active,
        }
        render()
      }
      return
    }
    if (action === 'cancel-product-edit') {
      state.editingProductId = ''
      state.productForm = { ...emptyProduct, required_documents: [...emptyProduct.required_documents] }
      render()
      return
    }
    if (action === 'toggle-product') {
      const product = state.products.find((item) => item.id === target.dataset.productId)
      if (product) await toggleProduct(product)
    }
  }

  function handleInput(event) {
    const target = event.target
    const field = target.dataset?.field
    if (!field) return
    if (field === 'search') state.search = target.value
    else if (field === 'disciplineFilter') state.disciplineFilter = target.value
    else if (field === 'yearFilter') state.yearFilter = target.value
    else if (field === 'programmeFilter') state.programmeFilter = target.value
    else if (field === 'uploadDiscipline') {
      state.uploadDiscipline = target.value
      state.uploadModule = ''
    }
    else if (field === 'uploadModule') state.uploadModule = target.value
    else if (field === 'uploadCategory') state.uploadCategory = target.value
    else if (field === 'uploadTitle') state.uploadTitle = target.value
    else if (field === 'uploadDescription') state.uploadDescription = target.value
    else if (field === 'uploadFile') state.uploadFile = target.files?.[0] || null
    else if (field === 'updateDiscipline') state.updateDiscipline = target.value
    else if (field === 'updateTitle') state.updateTitle = target.value
    else if (field === 'updateBody') state.updateBody = target.value
    else if (field === 'loanQuery') state.loanQuery = target.value
    else if (field === 'loanStatusFilter') state.loanStatusFilter = target.value
    else if (field === 'dateFrom') state.dateFrom = target.value
    else if (field === 'dateTo') state.dateTo = target.value
    else if (field === 'reviewReason') state.reviewReason = target.value
    else if (field === 'approvedAmount') state.approvedAmount = target.value
    else if (field === 'approvedMonths') state.approvedMonths = target.value
    else if (field === 'affordabilityAssessed') state.affordabilityAssessed = target.checked
    else if (field === 'productName') state.productForm.name = target.value
    else if (field === 'productDescription') state.productForm.description = target.value
    else if (field === 'productEligibility') state.productForm.eligibility_requirements = target.value
    else if (field?.startsWith('product_')) state.productForm[field.slice('product_'.length)] = target.value
    else if (field === 'productDocument') {
      state.productForm.required_documents = target.checked
        ? [...new Set([...state.productForm.required_documents, target.dataset.documentType])]
        : state.productForm.required_documents.filter((value) => value !== target.dataset.documentType)
    } else if (field === 'productActive') state.productForm.is_active = target.checked
    else if (field === 'agreementLoanId') state.agreementForm.loanId = target.value
    else if (field === 'agreementFile') state.agreementForm.file = target.files?.[0] || null
    else if (field === 'agreementReviewed') state.agreementForm.reviewed = target.checked
    else if (field === 'disbursementLoanId') {
      state.disbursementForm.loanId = target.value
      const loan = state.loans.find((item) => item.id === target.value)
      if (loan) state.disbursementForm.amount = String(loan.principal)
    } else if (field === 'disbursementAmount') state.disbursementForm.amount = target.value
    else if (field === 'disbursementDate') state.disbursementForm.date = target.value
    else if (field === 'disbursementReference') state.disbursementForm.reference = target.value
    else if (field === 'disbursementMethod') state.disbursementForm.method = target.value
    else if (field === 'defaultLoanId') state.defaultForm.loanId = target.value
    else if (field === 'defaultReason') state.defaultForm.reason = target.value
    else if (field === 'repaymentScheduleId') {
      state.repaymentForm.scheduleId = target.value
      const schedule = state.schedules.find((item) => item.id === target.value)
      if (schedule) state.repaymentForm.amount = String(Number(schedule.amount_due) - Number(schedule.amount_paid))
    } else if (field === 'repaymentAmount') state.repaymentForm.amount = target.value
    else if (field === 'repaymentDate') state.repaymentForm.date = target.value
    else if (field === 'repaymentReference') state.repaymentForm.reference = target.value
    else if (field === 'repaymentMethod') state.repaymentForm.method = target.value
    else if (field === 'repaymentNotes') state.repaymentForm.notes = target.value

    if ([
      'search', 'disciplineFilter', 'yearFilter', 'programmeFilter',
      'uploadDiscipline',
      'loanQuery', 'loanStatusFilter', 'dateFrom', 'dateTo',
      'reviewReason', 'approvedAmount', 'approvedMonths', 'affordabilityAssessed',
      'agreementLoanId', 'agreementReviewed',
      'disbursementLoanId', 'repaymentScheduleId',
    ].includes(field)) {
      scheduleInputRender(target, field)
    }
  }

  async function handleSubmit(event) {
    const form = event.target.closest('[data-form]')
    if (!form) return
    event.preventDefault()
    const type = form.dataset.form
    if (type === 'service-request-review') {
      const values = new FormData(form)
      state.busy = true; setError(''); setNotice(''); render()
      const { error } = await supabase.from('service_requests').update({ status: values.get('status'), admin_response: String(values.get('admin_response') || '').trim() || null, reviewed_by: user.id }).eq('id', form.dataset.requestId)
      state.busy = false
      if (error) setError(error.message || 'The service request could not be updated.')
      else { setNotice('Service request updated.'); const result = await supabase.from('service_requests').select('id, student_id, service_id, service_title, details, status, admin_response, created_at, document_storage_path, document_file_name, document_content_type, document_size_bytes, profiles(full_name, email)').order('created_at', { ascending: false }); if (result.error) setError(result.error.message); else state.serviceRequests = await withServiceDocumentLinks(result.data || []) }
      render(); return
    }
    if (type === 'resource-upload') await uploadResource()
    else if (type === 'publish-update') await publishUpdate()
    else if (type === 'save-product') await saveProduct()
    else if (type === 'upload-agreement') await uploadAgreement()
    else if (type === 'record-disbursement') await recordDisbursement()
    else if (type === 'record-repayment') await recordRepayment()
    else if (type === 'mark-default') await markDefaulted()
  }

  function handleKeydown(event) {
    if (!state.confirmation) return
    if (event.key === 'Escape') {
      event.preventDefault()
      state.confirmation = null
      render()
      return
    }
    if (event.key === 'Tab') {
      const cancel = root.querySelector('.kwatha-confirm-cancel')
      const confirm = root.querySelector('.kwatha-confirm-destructive')
      if (event.shiftKey && document.activeElement === cancel) {
        event.preventDefault()
        confirm?.focus()
      } else if (!event.shiftKey && document.activeElement === confirm) {
        event.preventDefault()
        cancel?.focus()
      }
    }
  }

  container.addEventListener('click', handleClick)
  container.addEventListener('input', handleInput)
  container.addEventListener('change', handleInput)
  container.addEventListener('submit', handleSubmit)
  window.addEventListener('keydown', handleKeydown)

  render()
  loadAdmin(true)

  return function cleanup() {
    if (inputRenderTimer) clearTimeout(inputRenderTimer)
    container.removeEventListener('click', handleClick)
    container.removeEventListener('input', handleInput)
    container.removeEventListener('change', handleInput)
    container.removeEventListener('submit', handleSubmit)
    window.removeEventListener('keydown', handleKeydown)
    if (container.contains(root)) container.replaceChildren()
  }
}

export default mountAdminDashboard
