import { supabase } from '../lib/supabase.js'
import { disciplines } from '../data/disciplines.js'

const resourceCategories = [
  ['past_papers', 'Past papers'],
  ['lecture_notes', 'Lecture notes'],
  ['videos', 'Videos'],
  ['textbooks', 'Textbooks'],
  ['study_guides', 'Study guides'],
  ['lab_manuals', 'Lab manuals'],
  ['other', 'Other resources'],
]

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

function errorMessage(error, fallback) {
  return error?.message || fallback
}

export function mountManagerDashboard(container, { session, onSignOut }) {
  const user = session?.user
  let busy = false

  container.innerHTML = `
    <main class="role-dashboard manager-dashboard">
      <header class="role-dashboard-header">
        <a class="role-dashboard-brand" href="#home" aria-label="KWATHA Manager Workspace">KWATHA <span>MANAGER</span></a>
        <div class="role-dashboard-account"><span>${escapeHTML(user?.email)}</span><button type="button" data-action="sign-out">Sign out</button></div>
      </header>
      <div class="role-dashboard-content">
        <div class="role-dashboard-welcome"><span>ENGINEERING COMMUNITY</span><h1>Manager workspace</h1><p>Share learning resources and updates with engineering students.</p></div>
        <section class="manager-console">
          <div class="page-intro"><span class="page-eyebrow">KWATHA / ENGINEERING</span><h1 data-console-title>Manager tools</h1><p>Share course resources and updates with engineering students.</p></div>
          <div class="manager-forms-grid">
            <form class="manager-panel manager-form" data-form="resource">
              <header><span>MODULE LIBRARY</span><h2>Upload a resource</h2><p>Choose a discipline, module, and resource type.</p></header>
              <label>Discipline<select name="discipline">${disciplines.map((item) => `<option>${escapeHTML(item)}</option>`).join('')}</select></label>
              <label>Module name<input name="moduleName" placeholder="Enter module name" required /></label>
              <label>Resource type<select name="category">${resourceCategories.map(([value, label]) => `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`).join('')}</select></label>
              <label>Title<input name="resourceTitle" placeholder="Optional title" /></label>
              <label>Description<textarea name="resourceDescription" rows="3" placeholder="Optional details for students"></textarea></label>
              <label>File<input name="file" type="file" required /></label>
              <button type="submit">Upload and share</button>
            </form>

            <form class="manager-panel manager-form" data-form="update">
              <header><span>STUDENT UPDATES</span><h2>Post an update</h2><p>Share an announcement with all students or one discipline.</p></header>
              <label>Audience<select name="updateDiscipline"><option value="">All engineering students</option>${disciplines.map((item) => `<option value="${escapeHTML(item)}">${escapeHTML(item)}</option>`).join('')}</select></label>
              <label>Title<input name="updateTitle" required maxlength="140" /></label>
              <label>Message<textarea name="updateBody" rows="6" required></textarea></label>
              <button type="submit">Share update</button>
            </form>
          </div>
          <div data-feedback aria-live="polite"></div>
        </section>
      </div>
    </main>`

  function showFeedback(message, isError) {
    const feedback = container.querySelector('[data-feedback]')
    if (!feedback) return
    feedback.replaceChildren()
    if (!message) return
    const paragraph = document.createElement('p')
    paragraph.className = `manager-feedback${isError ? ' manager-error' : ''}`
    paragraph.setAttribute('role', isError ? 'alert' : 'status')
    paragraph.textContent = message
    feedback.append(paragraph)
  }

  function setBusy(nextBusy) {
    busy = nextBusy
    container.querySelectorAll('.manager-form button').forEach((button) => {
      button.disabled = busy
      if (button.closest('.manager-form')) {
        button.dataset.defaultLabel ||= button.textContent
        button.textContent = busy ? 'Working…' : button.dataset.defaultLabel
      }
    })
  }

  async function uploadResource(form) {
    const formData = new FormData(form)
    const file = formData.get('file')
    const moduleName = String(formData.get('moduleName') || '')
    showFeedback('', false)
    if (!file?.name || !moduleName) {
      showFeedback('Choose a module and a file to upload.', true)
      return
    }
    if (!supabase) {
      showFeedback('Supabase is not configured. The resource could not be uploaded.', true)
      return
    }
    setBusy(true)
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const storagePath = `${Date.now()}-${safeName}`
    try {
      const { error: uploadError } = await supabase.storage.from('engineering-resources')
        .upload(storagePath, file, { contentType: file.type || undefined })
      if (uploadError) throw uploadError
      const { error: rowError } = await supabase.from('module_resources').insert({
        discipline: formData.get('discipline'),
        module_name: moduleName,
        module_code: null,
        category: formData.get('category'),
        title: String(formData.get('resourceTitle') || '').trim() || file.name,
        description: String(formData.get('resourceDescription') || '').trim() || null,
        storage_path: storagePath,
        file_name: file.name,
        content_type: file.type || null,
        uploaded_by: user?.id,
      })
      if (rowError) {
        const { error: cleanupError } = await supabase.storage.from('engineering-resources').remove([storagePath])
        if (cleanupError) {
          throw new Error(`${rowError.message} The uploaded file could not be removed: ${cleanupError.message}`)
        }
        throw rowError
      }
      form.elements.moduleName.value = ''
      form.elements.resourceTitle.value = ''
      form.elements.resourceDescription.value = ''
      form.elements.file.value = ''
      showFeedback('Resource uploaded and shared with students.', false)
    } catch (error) {
      showFeedback(errorMessage(error, 'The resource could not be uploaded.'), true)
    } finally {
      setBusy(false)
    }
  }

  async function postUpdate(form) {
    const formData = new FormData(form)
    showFeedback('', false)
    if (!supabase) {
      showFeedback('Supabase is not configured. The update could not be posted.', true)
      return
    }
    setBusy(true)
    try {
      const { error: insertError } = await supabase.from('engineering_updates').insert({
        title: String(formData.get('updateTitle') || '').trim(),
        body: String(formData.get('updateBody') || '').trim(),
        discipline: formData.get('updateDiscipline') || null,
        posted_by: user?.id,
      })
      if (insertError) throw insertError
      form.elements.updateTitle.value = ''
      form.elements.updateBody.value = ''
      showFeedback('Update shared with students.', false)
    } catch (error) {
      showFeedback(errorMessage(error, 'The update could not be posted.'), true)
    } finally {
      setBusy(false)
    }
  }

  function handleSubmit(event) {
    const form = event.target.closest('form[data-form]')
    if (!form) return
    event.preventDefault()
    if (busy) return
    if (form.dataset.form === 'resource') uploadResource(form)
    else if (form.dataset.form === 'update') postUpdate(form)
  }

  function handleClick(event) {
    const button = event.target.closest('button[data-action]')
    if (!button) return
    if (button.dataset.action === 'sign-out') {
      onSignOut?.()
      return
    }
  }

  function handleChange(event) {
    if (event.target.name === 'discipline') {
      const moduleInput = event.target.form?.elements.moduleName
      if (moduleInput) moduleInput.value = ''
    }
  }

  container.addEventListener('submit', handleSubmit)
  container.addEventListener('click', handleClick)
  container.addEventListener('change', handleChange)
  if (!supabase) showFeedback('Supabase is not configured. Manager actions are unavailable.', true)
  else if (!user?.id) showFeedback('Your session is unavailable. Sign in again.', true)

  return () => {
    container.removeEventListener('submit', handleSubmit)
    container.removeEventListener('click', handleClick)
    container.removeEventListener('change', handleChange)
    container.replaceChildren()
  }
}
