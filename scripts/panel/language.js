const $ = id => document.getElementById(id)
let language = 'en'
const t = (en, bg) => language === 'bg' ? bg : en
const demoPanel = studyId.startsWith('demo-')
function translate() {
  document.documentElement.lang = language
  $('lang').lang = t('bg', 'en')
  $('lang').textContent = t('Български', 'English')
  $('local').textContent = t('Offline · No automatic uploads', 'Офлайн · Без автоматично изпращане')
  for (const el of document.querySelectorAll('[data-bg]')) {
    if (!el.dataset.en) el.dataset.en = el.textContent
    el.textContent = t(el.dataset.en, el.dataset.bg)
  }
  $('source').textContent = demoPanel
    ? t('Pilot · Synthetic speech', 'Пилотно изследване · Синтезирана реч')
    : t('Recorded English · Synthesized Bulgarian', 'Запис на английски · Синтезирана реч на български')
  refresh()
}
$('lang').onclick = () => {
  language = t('bg', 'en')
  translate()
}
function saveJSON(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.download = name + '.json'
  link.href = URL.createObjectURL(blob)
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
